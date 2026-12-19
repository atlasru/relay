use super::{approval_text, check_main, local_origin, Relay, Result};
use serde_json::{json,Value};
use std::{path::PathBuf, sync::{mpsc,Mutex}, thread, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use windows_sys::Win32::{
    System::Threading::GetCurrentThreadId,
    UI::{Input::KeyboardAndMouse::{RegisterHotKey,UnregisterHotKey,MOD_CONTROL,MOD_SHIFT,MOD_NOREPEAT,VK_SPACE},
      WindowsAndMessaging::{GetMessageW,PeekMessageW,PostThreadMessageW,MSG,PM_NOREMOVE,WM_HOTKEY,WM_QUIT}},
};

const LABEL: &str = "deskmate";
const HOTKEY: i32 = 4262;
const ACTION_EVENT: &str = "deskmate-action";
const STATE_EVENT: &str = "deskmate-state";
#[derive(Default)]
pub(crate) struct DeskMate {
    open_lock: Mutex<()>,
    hotkey: Mutex<Option<Hotkey>>,
}
struct Hotkey { id: u32 }
impl Drop for Hotkey {
    fn drop(&mut self) { unsafe { PostThreadMessageW(self.id,WM_QUIT,0,0); } }
}
fn local_companion(url:&tauri::Url)->bool {
    local_origin(url) && url.path()=="/deskmate.html" && url.query().is_none()
}
fn check_companion(window:&WebviewWindow)->Result<()> {
    if window.label()!=LABEL||!window.url().ok().as_ref().is_some_and(local_companion) {
        return Err("Команда доступна только в DeskMate.".into());
    }
    Ok(())
}
pub(crate) fn show(app:&AppHandle, qa_dir:Option<PathBuf>)->Result<()> {
    let state=app.state::<DeskMate>();
    let _opening=state.open_lock.lock().unwrap();
    if app.get_webview_window("main").is_none(){return Err("Окно Relay уже закрыто.".into());}
    if let Some(window)=app.get_webview_window(LABEL) {
        return window.show().and_then(|_|window.unminimize()).and_then(|_|window.set_focus())
            .map_err(|_|"Не удалось открыть DeskMate.".into());
    }
    let testing=qa_dir.is_some();
    let mut builder=WebviewWindowBuilder::new(app,LABEL,WebviewUrl::App(PathBuf::from("deskmate.html")))
        .title("DeskMate · Relay").inner_size(448.,360.).min_inner_size(345.,270.)
        .always_on_top(true).center().visible(!testing).focused(!testing).skip_taskbar(!testing)
        .on_navigation(local_companion)
        .on_new_window(|_,_|tauri::webview::NewWindowResponse::Deny);
    if let Some(directory)=qa_dir{builder=builder.data_directory(directory);}
    let desk=builder.build().map_err(|e|format!("Не удалось открыть DeskMate: {e}"))?;
    let handle=app.clone();
    desk.on_window_event(move |event| {
        if matches!(event,WindowEvent::Destroyed) {
            let _=handle.emit_to("main",ACTION_EVENT,json!({"action":"closed"}));
        }
    });
    Ok(())
}
#[tauri::command]
pub(crate) async fn deskmate_open(window:WebviewWindow,app:AppHandle,state:State<'_,std::sync::Arc<Relay>>)->Result<()> {
    check_main(&window)?;
    let qa_dir=state.qa.map(|_|state.data.join("DeskWebView"));
    tauri::async_runtime::spawn_blocking(move||show(&app,qa_dir)).await
        .map_err(|_|"Запуск DeskMate не завершился.".to_owned())?
}
#[tauri::command]
pub(crate) async fn deskmate_shortcut(window:WebviewWindow,app:AppHandle,state:State<'_,DeskMate>,enabled:bool)->Result<bool> {
    check_main(&window)?;
    if app.state::<std::sync::Arc<Relay>>().qa.is_some() {return Ok(false);}
    let relay_app=app.clone();
    let mut control=state.hotkey.lock().unwrap();
    if !enabled {control.take();return Ok(false);}
    if control.is_some() {return Ok(true);}
    let (tx,rx)=mpsc::sync_channel(1);
    thread::spawn(move|| unsafe {
        let mut message:MSG=std::mem::zeroed();
        // Create only this thread's message queue. No global keyboard hook.
        PeekMessageW(&mut message,std::ptr::null_mut(),0,0,PM_NOREMOVE);
        if RegisterHotKey(std::ptr::null_mut(),HOTKEY,MOD_CONTROL|MOD_SHIFT|MOD_NOREPEAT,u32::from(VK_SPACE))==0 {
            let _=tx.send(None);return;
        }
        if tx.send(Some(GetCurrentThreadId())).is_ok() {
            while GetMessageW(&mut message,std::ptr::null_mut(),0,0)>0 {
                if message.message==WM_HOTKEY&&message.wParam==HOTKEY as usize {
                    let _=show(&relay_app,None);
                }
            }
        }
        UnregisterHotKey(std::ptr::null_mut(),HOTKEY);
    });
    let id=rx.recv_timeout(Duration::from_secs(2)).ok().flatten()
        .ok_or("Ctrl+Shift+Пробел уже занят другим приложением.")?;
    *control=Some(Hotkey{id});
    Ok(true)
}
fn checked_action(action:&str,text:Option<String>,context:Option<u64>)->Result<Value> {
    match action {
        "ready"|"painted"|"stop"|"model"|"full"|"close" if text.is_none()&&context.is_none() => Ok(json!({"action":action})),
        "ask"|"freefall"|"agent" => {
            let text=text.unwrap_or_default();
            if action=="ask"&&(text.trim().is_empty()||context.filter(|x|*x>0&&*x<1_000_000_000).is_none()) {
                return Err("Введи вопрос и выбери модель.".into());
            }
            if action!="ask"&&context.is_some() {return Err("Некорректный контекст DeskMate.".into());}
            if action=="freefall"&&text.chars().count()>2_000 {return Err("Задача для окна длиннее 2 000 символов.".into());}
            let clean=if text.is_empty(){String::new()}else{approval_text(&text,24_000).ok_or("Некорректный запрос DeskMate.")?};
            Ok(json!({"action":action,"text":clean,"context":context}))
        },
        _=>Err("Неизвестное действие DeskMate.".into()),
    }
}
#[tauri::command]
pub(crate) fn deskmate_action(window:WebviewWindow,app:AppHandle,action:String,text:Option<String>,context:Option<u64>)->Result<()> {
    check_companion(&window)?;
    let payload=checked_action(&action,text,context)?;
    let main=app.get_webview_window("main").ok_or("Окно Relay закрыто.")?;
    if action=="painted" {
        let state=app.state::<std::sync::Arc<Relay>>();
        if let Some(start)=state.qa {
            std::fs::write(state.data.join("deskmate-ready.json"),json!({"native":true,"sameProcess":true,"elapsedMs":start.elapsed().as_millis()}).to_string())
                .map_err(|_|"Could not record DeskMate UI evidence.")?;
        }
        return Ok(());
    }
    if action=="close" {
        return window.close().map_err(|_|"Не удалось закрыть DeskMate.".into());
    }
    if matches!(action.as_str(),"model"|"full"|"freefall"|"agent") {
        main.show().and_then(|_|main.unminimize()).and_then(|_|main.set_focus())
            .map_err(|_|"Не удалось открыть окно Relay.")?;
        // Hand off the draft and hide, but keep the companion's own draft and answer.
        let _=window.hide();
    }
    app.emit_to("main", ACTION_EVENT,payload).map_err(|_|"Не удалось передать запрос в Relay.".into())
}
#[tauri::command]
pub(crate) fn deskmate_publish(window:WebviewWindow,app:AppHandle,payload:Value)->Result<()> {
    check_main(&window)?;
    if !payload.is_object() || payload.to_string().len()>100_000 {
        return Err("Некорректное состояние DeskMate.".into());
    }
    if app.get_webview_window(LABEL).is_some() {
        app.emit_to(LABEL,STATE_EVENT,payload).map_err(|_|"Не удалось обновить DeskMate.".into())
    }else{Ok(())}
}
pub(crate) fn shutdown(app:&AppHandle) {
    if let Some(state)=app.try_state::<DeskMate>() {state.hotkey.lock().unwrap().take();}
    if let Some(w)=app.get_webview_window(LABEL) {let _=w.destroy();}
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_bounded_companion_intents(){
        assert!(checked_action("ask",Some("Задача\nстрока".into()),Some(7)).is_ok());
        assert!(checked_action("ask",Some("вопрос".into()),None).is_err());
        assert!(checked_action("ask",Some("a".repeat(24_001)),Some(7)).is_err());
        assert!(checked_action("ask",Some("a\u{202e}".into()),Some(7)).is_err());
        assert!(checked_action("freefall",Some("a".repeat(2_001)),None).is_err());
        assert!(checked_action("full",Some("silent submit".into()),None).is_err());
        for action in ["exec","permission","approve","capture","click","engine_call","run","closed"] {
            assert!(checked_action(action,None,None).is_err());
        }
    }
    #[test]
    fn only_embedded_companion_url(){
        for url in ["http://tauri.localhost/index.html","https://example.com/deskmate.html","http://tauri.localhost/deskmate.html?x=y"] {
            assert!(!local_companion(&tauri::Url::parse(url).unwrap()));
        }
        assert!(local_companion(&tauri::Url::parse("http://tauri.localhost/deskmate.html").unwrap()));
    }
}

