//! Picker-owned local text explorer. These commands are separate from engine_call.
use crate::{check_main, ui_copy, Relay, Result};
use serde_json::{json, Value};
use std::{sync::Arc, os::windows::fs::MetadataExt};
use std::time::Duration;
use tauri::State;
use tauri_plugin_dialog::DialogExt;

fn check_token(token: &str) -> Result<()> {
    if token.len()!=36 || !token.bytes().enumerate().all(|(i,b)| {
        if matches!(i,8|13|18|23) { b==b'-' } else { b.is_ascii_hexdigit() && !b.is_ascii_uppercase() }
    }) { return Err("Workspace access is no longer granted.".into()); }
    Ok(())
}
fn check_relative(path: &str) -> Result<()> {
    if path.is_empty() || path.len()>880 || path.contains('\0') {
        return Err("Choose a project-relative path.".into());
    }
    Ok(())
}
fn checked_selection(path: &std::path::Path) -> Result<String> {
    // Don't canonicalize a selected symlink to its target. The sidecar guard
    // verifies the actual native-picker path, every ancestor and final file.
    let text=path.to_str().filter(|v|!v.is_empty()&&v.len()<=960)
        .ok_or("Unsupported local path.")?;
    let bytes=text.as_bytes();
    if bytes.len()<3||!bytes[0].is_ascii_alphabetic()||bytes[1]!=b':'||bytes[2]!=b'\\'||
       text.contains('/')||text[3..].contains(':')||text.contains('\0'){
        return Err("Choose an exact local path with the native picker.".into());
    }
    let drive: Vec<u16>=text[..3].encode_utf16().chain(std::iter::once(0)).collect();
    if !matches!(unsafe{crate::GetDriveTypeW(drive.as_ptr())},2|3|6){
        return Err("Only local fixed or removable drives are supported.".into());
    }
    Ok(text.to_owned())
}
fn check_visible_ancestors(path: &std::path::Path) -> Result<()> {
    let ancestors:Vec<_>=path.ancestors().filter(|p|p.parent().is_some()).collect();
    for entry in ancestors.into_iter().rev(){
        let info=std::fs::symlink_metadata(entry).map_err(|_|"Selected path no longer exists.")?;
        if info.file_attributes() & (0x400|0x2|0x4) != 0 {
            return Err("Choose a visible, local file or folder, not a redirected, hidden or system item.".into());
        }
    }
    Ok(())
}
#[tauri::command]
pub(crate) async fn workspace_open(
    window: tauri::WebviewWindow, state: State<'_, Arc<Relay>>, kind: String
) -> Result<Value> {
    check_main(&window)?;
    if !matches!(kind.as_str(),"folder"|"file") { return Err("Invalid workspace picker.".into()); }
    let s=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||{
        if s.qa.is_some() {return Ok(Value::Null);}
        let dialog=s.app.dialog().file();
        let choice=if kind=="folder" {
            dialog.set_title(ui_copy("Выбрать папку для просмотра","Open a workspace folder for reading")).blocking_pick_folder()
        } else {
            dialog.set_title(ui_copy("Открыть текстовый файл","Open a local text file")).blocking_pick_file()
        };
        let Some(path)=choice.and_then(|p|p.into_path().ok()) else {return Ok(Value::Null);};
        let selected=checked_selection(&path)?;
        check_visible_ancestors(&path)?;
        s.sidecar()?.workspace_request("open",json!({"kind":kind,"selected":selected}),Duration::from_secs(30))
    }).await.map_err(|_|"Workspace picker stopped.".to_owned())?
}
async fn one_file_operation(
    window: tauri::WebviewWindow, state: State<'_, Arc<Relay>>, token: String,
    path: String, method: &'static str
) -> Result<Value> {
    check_main(&window)?;
    check_token(&token)?;
    check_relative(&path)?;
    let s=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||{
        s.sidecar()?.workspace_request(method,json!({"token":token,"path":path}),Duration::from_secs(30))
    }).await.map_err(|_|"Workspace reader stopped.".to_owned())?
}
#[tauri::command]
pub(crate) async fn workspace_list(
    window: tauri::WebviewWindow, state: State<'_, Arc<Relay>>, token: String, path: String
) -> Result<Value> {
    one_file_operation(window,state,token,path,"list").await
}
#[tauri::command]
pub(crate) async fn workspace_read(
    window: tauri::WebviewWindow, state: State<'_, Arc<Relay>>, token: String, path: String
) -> Result<Value> {
    one_file_operation(window,state,token,path,"read").await
}
#[tauri::command]
pub(crate) async fn workspace_save_as(
    window: tauri::WebviewWindow, state: State<'_, Arc<Relay>>, token: String, text: String
) -> Result<Value> {
    check_main(&window)?;
    check_token(&token)?;
    if text.len()>128*1024 || text.contains('\0') {return Err("Use UTF-8 text up to 128 KiB.".into());}
    let s=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||{
        if s.qa.is_some() {return Ok(Value::Null);}
        let side=s.sidecar()?;
        let scope=side.workspace_request("describe",json!({"token":token}),Duration::from_secs(30))?;
        let root=scope.get("root").and_then(Value::as_str).ok_or("Workspace access is no longer granted.")?;
        let dialog=s.app.dialog().file().set_title(ui_copy("Создать новый файл в выбранной папке","Save a new file in the selected workspace"))
            .set_directory(root).set_file_name("untitled.txt");
        let Some(path)=dialog.blocking_save_file().and_then(|p|p.into_path().ok()) else {
            return Ok(Value::Null);
        };
        // Destination comes only from the native dialog. Even if the dialog permits
        // choosing an existing name, the handle-relative guard never overwrites it.
        let destination=checked_selection(&path)?;
        check_visible_ancestors(path.parent().ok_or("Choose a workspace file.")?)?;
        side.workspace_request("saveAs",json!({"token":token,"destination":destination,"text":text}),Duration::from_secs(180))
    }).await.map_err(|_|"Workspace save stopped; check the chosen filename before retrying.".to_owned())?
}
#[tauri::command]
pub(crate) async fn workspace_close(
    window: tauri::WebviewWindow, state: State<'_, Arc<Relay>>, token: String
) -> Result<Value> {
    check_main(&window)?;
    check_token(&token)?;
    let s=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||{
        s.sidecar()?.workspace_request("close",json!({"token":token}),Duration::from_secs(30))
    }).await.map_err(|_|"Workspace close stopped.".to_owned())?
}
