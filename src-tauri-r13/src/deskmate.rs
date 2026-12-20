use super::{approval_text, check_main, local_origin, Relay, Result};
use serde_json::{json,Value};
use std::{path::PathBuf, sync::{mpsc,Mutex,atomic::{AtomicU64,Ordering}}, thread, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri::utils::config::Color;
#[path="deskmate_window.rs"]
mod popup;
use popup::{Applied,Layout};
use windows_sys::Win32::{
    System::Threading::GetCurrentThreadId,
    UI::{Input::KeyboardAndMouse::{RegisterHotKey,UnregisterHotKey,MOD_CONTROL,MOD_SHIFT,MOD_NOREPEAT,VK_SPACE},
      WindowsAndMessaging::{GetMessageW,PeekMessageW,PostThreadMessageW,MSG,PM_NOREMOVE,WM_HOTKEY,WM_QUIT}},
};

const LABEL: &str = "deskmate";
const HOTKEY: i32 = 4262;
const ACTION_EVENT: &str = "deskmate-action";
const STATE_EVENT: &str = "deskmate-state";
const SURFACE_EVENT: &str = "deskmate-surface";
#[derive(Default)]
pub(crate) struct DeskMate {
    open_lock: Mutex<()>,
    hotkey: Mutex<Option<Hotkey>>,
    epoch: AtomicU64,
    next: AtomicU64,
    painted: AtomicU64,
    revealed: AtomicU64,
    last_layout: Mutex<Option<Applied>>,
}
struct Hotkey { id: u32 }
impl Drop for Hotkey {
    fn drop(&mut self) { unsafe { PostThreadMessageW(self.id,WM_QUIT,0,0); } }
}
fn local_companion(url:&tauri::Url)->bool {
    local_origin(url) && url.path()=="/deskmate.html" && url.query().is_none()
}
pub(crate) fn check_companion(window:&WebviewWindow)->Result<()> {
    if window.label()!=LABEL||!window.url().ok().as_ref().is_some_and(local_companion) {
        return Err("Команда доступна только в DeskMate.".into());
    }
    Ok(())
}
pub(crate) fn epoch(app:&AppHandle)->Option<u64>{
    app.try_state::<DeskMate>().map(|s|s.epoch.load(Ordering::Acquire)).filter(|x|*x>0)
}
pub(crate) fn is_epoch(app:&AppHandle,id:u64)->bool{epoch(app)==Some(id)}
fn place_on_ui(app:&AppHandle,window:&WebviewWindow,layout:Layout,cursor:bool)->Result<Applied>{
    let state=app.state::<DeskMate>();
    let mut last=state.last_layout.lock().unwrap();
    let applied=popup::place(app,window,layout,cursor,*last)?;
    *last=Some(applied);
    Ok(applied)
}
fn reveal_painted(app:&AppHandle,window:&WebviewWindow,identity:u64)->Result<()> {
    let state=app.state::<DeskMate>();
    let relay=app.state::<std::sync::Arc<Relay>>();
    if !is_epoch(app,identity)||state.painted.load(Ordering::Acquire)!=identity{return Ok(())}
    let last={*state.last_layout.lock().unwrap()};
    let Some(quick)=last else{return Ok(())};
    if state.revealed.compare_exchange(0,identity,Ordering::AcqRel,Ordering::Acquire).is_err(){return Ok(())}
    if let Some(start)=relay.qa {
        // QA only: exercise real HWND expansion and restore without making it
        // visible, seeking consent or starting any model/capture/voice work.
        let initial=popup::measure(window,quick)?;
        let large=place_on_ui(app,window,Layout::request("visual",None).expect("known constant"),false)?;
        let expanded=popup::measure(window,large)?;
        let ask=place_on_ui(app,window,Layout::request("ask",Some(218.)).expect("known constant"),false)?;
        let reply=popup::measure(window,ask)?;
        let small=place_on_ui(app,window,Layout::QUICK,false)?;
        let restored=popup::measure(window,small)?;
        let mut evidence=initial;
        let object=evidence.as_object_mut().ok_or("Invalid DeskMate geometry measurement.")?;
        object.insert("native".into(),json!(true));
        object.insert("sameProcess".into(),json!(true));
        object.insert("elapsedMs".into(),json!(start.elapsed().as_millis()));
        object.insert("expanded".into(),expanded);
        object.insert("reply".into(),reply);
        object.insert("restored".into(),restored);
        std::fs::write(relay.data.join("deskmate-ready.json"),evidence.to_string())
            .map_err(|_|"Could not record DeskMate UI evidence.")?;
        return Ok(())
    }
    window.show().and_then(|_|if window.is_minimized()?{window.unminimize()}else{Ok(())}).and_then(|_|window.set_focus())
        .map_err(|_|"Не удалось открыть DeskMate.".into())
}
pub(crate) fn show(app:&AppHandle, qa_dir:Option<PathBuf>)->Result<()> {
    let state=app.state::<DeskMate>();
    let _opening=state.open_lock.lock().unwrap();
    if app.get_webview_window("main").is_none(){return Err("Окно Relay уже закрыто.".into());}
    if let Some(window)=app.get_webview_window(LABEL) {
        let Some(identity)=epoch(app) else{return Ok(())};
        // Do not expose an empty WebView during its initial paint.
        if state.painted.load(Ordering::Acquire)!=identity{return Ok(())}
        let handle=app.clone();
        let testing=qa_dir.is_some();
        return app.run_on_main_thread(move||{
            if !is_epoch(&handle,identity){return}
            if !window.is_visible().unwrap_or(false)||!window.is_focused().unwrap_or(false){
                if window.hide().is_err(){return}
                if let Ok(owner)=window.hwnd(){super::voice::shutdown_for(&handle,owner.0 as usize);}
                super::visual::retire(&handle,identity);
                if place_on_ui(&handle,&window,Layout::QUICK,!testing).is_err(){let _=window.close();return}
                let state=handle.state::<DeskMate>();
                state.painted.store(0,Ordering::Release);
                state.revealed.store(0,Ordering::Release);
                if window.emit(SURFACE_EVENT,json!({"stage":"quick"})).is_err(){let _=window.close();}
                return;
            }
            if !testing{
                let _=window.show().and_then(|_|if window.is_minimized()?{window.unminimize()}else{Ok(())}).and_then(|_|window.set_focus());
            }
        }).map_err(|_|"Не удалось открыть DeskMate.".into())
    }
    let testing=qa_dir.is_some();
    let mut builder=WebviewWindowBuilder::new(app,LABEL,WebviewUrl::App(PathBuf::from("deskmate.html")))
        .title("DeskMate · Relay").inner_size(popup::WIDTH,popup::HEIGHT)
        .always_on_top(true).visible(false).focused(false).skip_taskbar(true)
        .decorations(false).resizable(false).shadow(false).transparent(true)
        .background_color(Color(0,0,0,0))
        .on_navigation(local_companion)
        .on_new_window(|_,_|tauri::webview::NewWindowResponse::Deny);
    if let Some(directory)=qa_dir{builder=builder.data_directory(directory);}
    let identity=state.next.fetch_add(1,Ordering::AcqRel)+1;
    state.painted.store(0,Ordering::Release);
    state.revealed.store(0,Ordering::Release);
    *state.last_layout.lock().unwrap()=None;
    state.epoch.store(identity,Ordering::Release);
    let desk=match builder.build(){
        Ok(w)=>w,
        Err(e)=>{let _=state.epoch.compare_exchange(identity,0,Ordering::AcqRel,Ordering::Acquire);
          return Err(format!("Не удалось открыть DeskMate: {e}"));}
    };
    let handle=app.clone();
    let owner=desk.hwnd().ok().map(|h|h.0 as usize);
    desk.on_window_event(move |event| {
        if matches!(event,WindowEvent::Focused(false)|WindowEvent::CloseRequested{..}|WindowEvent::Destroyed){
            if let Some(owner)=owner {super::voice::shutdown_for(&handle,owner);}
        }
        if matches!(event,WindowEvent::CloseRequested{..}|WindowEvent::Destroyed) {
            let current=handle.state::<DeskMate>();
            if current.epoch.compare_exchange(identity,0,Ordering::AcqRel,Ordering::Acquire).is_ok(){
                super::visual::retire(&handle,identity);
                let _=handle.emit_to("main",ACTION_EVENT,json!({"action":"closed"}));
            }
        }
    });
    let handle=app.clone();
    app.run_on_main_thread(move||{
        if !is_epoch(&handle,identity){return}
        if place_on_ui(&handle,&desk,Layout::QUICK,!testing).is_err(){let _=desk.close();return}
        let _=reveal_painted(&handle,&desk,identity);
    }).map_err(|_|"Не удалось разместить DeskMate.".into())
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
                    if let Some(w)=relay_app.get_webview_window(LABEL).filter(|w|w.is_focused().unwrap_or(false)){
                        let _=w.close();
                    }else{let _=show(&relay_app,None);}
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
#[tauri::command]
pub(crate) async fn deskmate_layout(window:WebviewWindow,app:AppHandle,stage:String,height:Option<f64>)->Result<Value> {
    check_companion(&window)?;
    let layout=Layout::request(&stage,height).ok_or("Неизвестный размер DeskMate.")?;
    let identity=epoch(&app).ok_or("DeskMate уже закрыт.")?;
    let handle=app.clone();
    let (tx,rx)=mpsc::sync_channel(1);
    app.run_on_main_thread(move||{
        let result=if !is_epoch(&handle,identity){Err("DeskMate уже закрыт.".into())}
        else if layout.surface!=popup::Surface::Quick&&handle.state::<DeskMate>().revealed.load(Ordering::Acquire)!=identity{
            Err("Сначала открой DeskMate.".into())
        }else{place_on_ui(&handle,&window,layout,false).map(|applied|json!({"material":applied.material()}))};
        let _=tx.send(result);
    }).map_err(|_|"Не удалось разместить DeskMate.")?;
    tauri::async_runtime::spawn_blocking(move||rx.recv_timeout(Duration::from_secs(3))
        .unwrap_or_else(|_|Err("DeskMate не успел изменить размер.".into()))).await
        .map_err(|_|"DeskMate не изменил размер.".to_owned())?
}
fn checked_action(action:&str,text:Option<String>,context:Option<u64>)->Result<Value> {
    match action {
        "ready"|"painted"|"stop"|"model"|"full"|"close" if text.is_none()&&context.is_none() => Ok(json!({"action":action})),
        "ask"|"agent" => {
            let text=text.unwrap_or_default();
            if action=="ask"&&(text.trim().is_empty()||context.filter(|x|*x>0&&*x<1_000_000_000).is_none()) {
                return Err("Введи вопрос и выбери модель.".into());
            }
            if action!="ask"&&context.is_some() {return Err("Некорректный контекст DeskMate.".into());}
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
        let identity=epoch(&app).ok_or("DeskMate уже закрыт.")?;
        app.state::<DeskMate>().painted.store(identity,Ordering::Release);
        let handle=app.clone();
        app.run_on_main_thread(move||{let _=reveal_painted(&handle,&window,identity);})
            .map_err(|_|"Не удалось открыть DeskMate.")?;
        return Ok(());
    }
    if action=="close" {
        return window.close().map_err(|_|"Не удалось закрыть DeskMate.".into());
    }
    if matches!(action.as_str(),"model"|"full"|"agent") {
        main.show().and_then(|_|main.unminimize()).and_then(|_|main.set_focus())
            .map_err(|_|"Не удалось открыть окно Relay.")?;
        if let Some(id)=epoch(&app){super::visual::retire(&app,id);}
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

