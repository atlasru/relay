//! One reviewed frame and one native approval; no generic engine capability.
use super::{approval_text,check_main,deskmate,freefall_destination,one_line_field,valid_image_stamp,Relay,Result,Sidecar};
use serde_json::{json,Value};
use std::{sync::{Arc,Mutex},time::{Duration,Instant}};
use tauri::{AppHandle,Manager,State,WebviewWindow};
use tauri_plugin_dialog::{DialogExt,MessageDialogButtons,MessageDialogKind};
use super::canonical_selection;

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum Owner { Main, Desk(u64) }
impl Owner {
    fn current(self,app:&AppHandle)->bool {
        match self {Self::Main=>app.get_webview_window("main").is_some(),Self::Desk(id)=>deskmate::is_epoch(app,id)}
    }
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
struct Slot { owner:Owner,id:u64,generation:u64 }
struct Approval {
    scope:Slot,
    id:String,
    since:Instant,
    capture_disclosure:Option<String>,
    summary:String,
    stage:Stage,
}
#[derive(Clone,Copy,PartialEq,Eq)]
enum Stage { Prepared, Capturing, Reviewed, Confirming }
struct ImageGrant {owner:Owner,generation:u64,path:String,stamp:Value}
#[derive(Default)]
struct Inner { count:u64,slot:Option<Slot>,approval:Option<Approval>,image:Option<ImageGrant> }
#[derive(Default)]
pub(crate) struct Visual { inner:Mutex<Inner> }
impl Visual {
    pub(crate) fn reset(&self){
        let mut inner=self.inner.lock().unwrap();
        inner.slot=None;inner.approval=None;inner.image=None;
    }
    fn reserve(&self,owner:Owner,generation:u64)->Result<Slot>{
        let mut inner=self.inner.lock().unwrap();
        // A stale approval can't reserve a second capture. Cancel expires via
        // the frontend/closed-window path; lazy expiry prevents a lost renderer
        // message from making screen help permanently unavailable.
        if inner.approval.as_ref().is_some_and(|a|matches!(a.stage,Stage::Prepared|Stage::Reviewed)&&a.since.elapsed()>Duration::from_secs(120)){
            inner.approval=None;inner.slot=None;
        }
        if inner.slot.is_some(){return Err(crate::ui_copy("Сначала закончи или отмени текущий просмотр окна.","Finish or cancel the current window review first.").into());}
        inner.count=inner.count.wrapping_add(1);
        let scope=Slot{owner,id:inner.count,generation};
        inner.slot=Some(scope);Ok(scope)
    }
    fn release(&self,scope:Slot){
        let mut inner=self.inner.lock().unwrap();
        if inner.slot==Some(scope){inner.slot=None;inner.approval=None;}
    }
    fn current_slot(&self,scope:Slot,app:&AppHandle)->bool{
        scope.owner.current(app)&&self.inner.lock().unwrap().slot==Some(scope)
    }
    pub(crate) fn grant_image(&self,owner:Owner,generation:u64,path:&str,stamp:Value){
        self.inner.lock().unwrap().image=Some(ImageGrant{owner,generation,path:path.to_lowercase(),stamp});
    }
    fn image_stamp(&self,owner:Owner,generation:u64,path:&str)->Option<Value>{
        self.inner.lock().unwrap().image.as_ref()
          .filter(|g|g.owner==owner&&g.generation==generation&&g.path==path.to_lowercase()).map(|g|g.stamp.clone())
    }
    fn stop(&self,owner:Owner,side:Option<Arc<Sidecar>>,forget_file:bool)->Result<Value>{
        let scope={
            let mut inner=self.inner.lock().unwrap();
            if forget_file && inner.image.as_ref().is_some_and(|g|g.owner==owner){inner.image=None;}
            let slot=inner.slot.filter(|x|x.owner==owner);
            if slot.is_some(){inner.approval=None;}
            slot
        };
        let Some(scope)=scope else{return Ok(json!({"stopping":false}));};
        let result=if let Some(engine)=side.filter(|s|s.generation==scope.generation){
            engine.request("freefall","stop",json!({}),Duration::from_secs(20))
        }else{Ok(json!({"stopping":false}))};
        self.release(scope);
        result
    }
}
fn active_side(s:&Relay)->Option<Arc<Sidecar>> {s.runtime.lock().unwrap().as_ref().cloned()}
pub(crate) fn retire(app:&AppHandle,id:u64){
    if let Some(s)=app.try_state::<Arc<Relay>>(){
        let s=s.inner().clone();
        tauri::async_runtime::spawn_blocking(move||{let _=s.visual.stop(Owner::Desk(id),active_side(&s),true);});
    }
}
fn cancel_frame(side:&Sidecar,id:&str){
    let _=side.request("freefall","cancelPrepare",json!({"consentId":id}),Duration::from_secs(8));
}
fn origin(window:&WebviewWindow)->Result<Owner>{
    if window.label()=="main"{check_main(window)?;return Ok(Owner::Main);}
    deskmate::check_companion(window)?;
    if !window.is_visible().unwrap_or(false)||window.is_minimized().unwrap_or(true){return Err(crate::ui_copy("Открой DeskMate, чтобы продолжить.","Open DeskMate to continue.").into());}
    Ok(Owner::Desk(deskmate::epoch(window.app_handle()).ok_or(crate::ui_copy("DeskMate закрыт.","DeskMate is closed."))?))
}
pub(crate) fn allowed(method:&str)->bool{
    matches!(method,"status"|"targets"|"visionModels"|"checkModel"|"prepare"|"stop")
}
pub(crate) async fn request(s:Arc<Relay>,owner:Owner,method:String,params:Value)->Result<Value>{
    if !allowed(&method)||!params.is_object(){return Err(crate::ui_copy("Неизвестная команда помощи по окну.","Unknown window guidance command.").into());}
    tauri::async_runtime::spawn_blocking(move||{
        if !owner.current(&s.app){return Err(crate::ui_copy("Окно помощника закрыто.","DeskMate window is closed.").into());}
        if method=="stop"{return s.visual.stop(owner,active_side(&s),owner!=Owner::Main);}
        let side=s.sidecar()?;
        if method!="prepare"{
            let response=side.request("freefall",&method,params,Duration::from_secs(35))?;
            if !owner.current(&s.app){return Err(crate::ui_copy("Окно помощника закрыто.","DeskMate window is closed.").into());}
            return Ok(response);
        }
        let scope=s.visual.reserve(owner,side.generation)?;
        let checked=prepare(&s,&side,scope,params);
        if checked.is_err(){s.visual.release(scope);}
        checked
    }).await.map_err(|_|crate::ui_copy("Подготовка окна прервана.","Window preparation interrupted.").to_owned())?
}
fn prepare(s:&Relay,side:&Sidecar,scope:Slot,mut params:Value)->Result<Value>{
    let obj=params.as_object_mut().unwrap();
    // No renderer may supply native approval or file identity.
    obj.retain(|key,_|matches!(key.as_str(),"source"|"app"|"imagePath"|"endpoint"|"model"|"apiKey"|"prompt"|"localModelID"));
    let image_path=match obj.get("source").and_then(Value::as_str) {
        Some("window")=>{obj.remove("imagePath");None}
        Some("file")=>{
            obj.remove("app");
            let path=obj.get("imagePath").and_then(Value::as_str).ok_or(crate::ui_copy("Выбери локальный снимок.","Choose a local image."))?.to_owned();
            let stamp=s.visual.image_stamp(scope.owner,side.generation,&path).ok_or(crate::ui_copy("Выбери снимок ещё раз.","Choose the image again."))?;
            obj.insert("nativeFileGranted".into(),Value::Bool(true));
            obj.insert("nativeFileStamp".into(),stamp);
            Some(path)
        }
        _=>return Err(crate::ui_copy("Выбери одно окно или файл.","Choose one window or file.").into()),
    };
    let task=approval_text(obj.get("prompt").and_then(Value::as_str).unwrap_or_default(),8_000)
        .ok_or(crate::ui_copy("Добавь задачу для модели.","Describe what you need help with."))?;
    if !s.visual.current_slot(scope,&s.app){return Err(crate::ui_copy("Выбор отменён.","Selection cancelled.").into());}
    let data=side.request("freefall","prepare",params,Duration::from_secs(30))?;
    let id=one_line_field(&data,"consentId",128)?;
    let approval=(||{
        let target=one_line_field(&data,"target",1800)?;
        let model=one_line_field(&data,"model",320)?;
        let destination=one_line_field(&data,"destination",3000)?;
        let (destination,remote)=freefall_destination(&destination).ok_or(crate::ui_copy("Адрес модели не поддерживается.","Model endpoint is not supported."))?;
        let seconds=data.get("seconds").and_then(Value::as_u64).filter(|v|*v>=1&&*v<=120).ok_or(crate::ui_copy("Неподдерживаемое время запроса.","Unsupported request timeout."))?;
        if data.get("source").and_then(Value::as_str)!=Some(if image_path.is_some(){"file"}else{"window"}){
            return Err(crate::ui_copy("Источник снимка изменился.","The screenshot source changed.").to_owned());
        }
        let (subject,capture_disclosure)=if let Some(path)=image_path{
            if !target.eq_ignore_ascii_case(&path){return Err(crate::ui_copy("Файл изменился.","The file changed.").into());}
            (format!("{}: {path}",crate::ui_copy("Файл","File")),None)
        }else{
            let subject=format!("{}: {target}",crate::ui_copy("Окно","Window"));
            let text=format!("{subject}\n\n{}",crate::ui_copy("Получить один кадр только этого окна? Пока ничего не отправится модели.","Capture one frame from this window only? Nothing is sent to the model yet."));
            (subject,Some(text))
        };
        let one_line=task.split_whitespace().collect::<Vec<_>>().join(" ");
        let task_preview:String=one_line.chars().take(320).collect();
        let tail=if one_line.chars().count()>320{"…"}else{""};
        let transport=if remote{crate::ui_copy("Кадр и задача уйдут выбранному внешнему API.","The screenshot and request will go to the selected external API.")}else{crate::ui_copy("Кадр и задача уйдут указанному локальному серверу.","The screenshot and request will go to the specified local server.")};
        let summary=format!("{subject}\n\n{}: {model}\n{}: {destination}\n{}: {task_preview}{tail}\n{}: {seconds} s\n\n{transport}\n{}",crate::ui_copy("Модель","Model"),crate::ui_copy("Адрес","Endpoint"),crate::ui_copy("Задача","Request"),crate::ui_copy("Лимит ожидания","Timeout"),crate::ui_copy("Отправить именно показанный кадр?","Send the exact frame shown in the preview?"));
        Ok::<Approval,String>(Approval{scope,id:id.clone(),since:Instant::now(),capture_disclosure,summary,stage:Stage::Prepared})
    })();
    let approval=match approval{Ok(a)=>a,Err(e)=>{cancel_frame(side,&id);return Err(e);}};
    {
        let mut inner=s.visual.inner.lock().unwrap();
        if inner.slot==Some(scope)&&scope.owner.current(&s.app){
            inner.approval=Some(approval);
            return Ok(data);
        }
    }
    cancel_frame(side,&id);
    Err(crate::ui_copy("Просмотр отменён.","Review cancelled.").into())
}
fn begin(s:&Relay,owner:Owner,generation:u64,id:&str,from:Stage,to:Stage)->Result<(Slot,Option<String>,String)>{
    let mut inner=s.visual.inner.lock().unwrap();
    let active=inner.slot;
    let a=inner.approval.as_mut().filter(|a|Some(a.scope)==active && a.scope.owner==owner &&
        a.scope.generation==generation && a.since.elapsed()<=Duration::from_secs(120) &&
        a.id==id && a.stage==from && owner.current(&s.app)).ok_or(crate::ui_copy("Просмотр устарел. Выбери новый снимок.","The review expired. Choose a new screenshot."))?;
    a.stage=to;
    Ok((a.scope,a.capture_disclosure.clone(),a.summary.clone()))
}
fn still_active(s:&Relay,scope:Slot,id:&str,stage:Stage)->bool{
    let inner=s.visual.inner.lock().unwrap();
    inner.slot==Some(scope)&&inner.approval.as_ref().is_some_and(|a|a.scope==scope&&a.id==id&&
      a.stage==stage&&a.since.elapsed()<=Duration::from_secs(120))&&scope.owner.current(&s.app)
}
#[tauri::command]
pub(crate) async fn deskmate_visual(window:WebviewWindow,state:State<'_,Arc<Relay>>,method:String,params:Value)->Result<Value>{
    let Owner::Desk(id)=origin(&window)?else{return Err(crate::ui_copy("Эта команда только для DeskMate.","This command is only for DeskMate.").into());};
    request(state.inner().clone(),Owner::Desk(id),method,params).await
}
#[tauri::command]
pub(crate) async fn review_freefall(window:WebviewWindow,state:State<'_,Arc<Relay>>,consent_id:String)->Result<Value>{
    let owner=origin(&window)?;
    let s=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||{
        let side=s.sidecar()?;
        let (scope,disclosure,_)=begin(&s,owner,side.generation,&consent_id,Stage::Prepared,Stage::Capturing)?;
        let allowed=s.qa.is_none()&&disclosure.as_ref().is_none_or(|text|
            s.app.dialog().message(text).parent(&window).title(crate::ui_copy("DeskMate: снимок окна","DeskMate: Capture window"))
               .buttons(MessageDialogButtons::OkCancel).blocking_show());
        let result=if allowed&&still_active(&s,scope,&consent_id,Stage::Capturing){
            side.request("freefall","review",json!({"consentId":consent_id,"nativeApproved":true}),Duration::from_secs(30))
        }else{Ok(json!({"status":"cancelled"}))};
        if result.as_ref().ok().and_then(|r|r.get("status")).and_then(Value::as_str)==Some("review"){
            let mut inner=s.visual.inner.lock().unwrap();
            let valid=inner.slot==Some(scope)&&owner.current(&s.app);
            if let Some(a)=inner.approval.as_mut().filter(|a|valid&&a.stage==Stage::Capturing&&a.id==consent_id){
                a.stage=Stage::Reviewed;
                return result;
            }
        }
        cancel_frame(&side,&consent_id);s.visual.release(scope);
        if result.as_ref().ok().and_then(|r|r.get("status")).and_then(Value::as_str)==Some("review"){
            return Ok(json!({"status":"cancelled"})); // Never return a late frame to a replaced WebView.
        }
        result
    }).await.map_err(|_|crate::ui_copy("Просмотр прерван.","Review interrupted.").to_owned())?
}
#[tauri::command]
pub(crate) async fn confirm_freefall(window:WebviewWindow,state:State<'_,Arc<Relay>>,consent_id:String)->Result<Value>{
    let owner=origin(&window)?;
    let s=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||{
        let side=s.sidecar()?;
        let (scope,_,summary)=begin(&s,owner,side.generation,&consent_id,Stage::Reviewed,Stage::Confirming)?;
        let yes=s.qa.is_none()&&s.app.dialog().message(summary).parent(&window)
            .title(crate::ui_copy("DeskMate: отправка снимка","DeskMate: Send screenshot")).kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancel).blocking_show();
        let result=if yes&&still_active(&s,scope,&consent_id,Stage::Confirming){
            // Keep the approval invalid for replay. The sidecar consumes that exact ID before model egress.
            side.request("freefall","run",json!({"consentId":consent_id,"nativeApproved":true}),Duration::from_secs(300))
        }else{cancel_frame(&side,&consent_id);Ok(json!({"status":"cancelled"}))};
        s.visual.release(scope);
        result
    }).await.map_err(|_|crate::ui_copy("Отправка снимка прервана.","Screenshot submission interrupted.").to_owned())?
}
#[tauri::command]
pub(crate) async fn deskmate_image(window:WebviewWindow,state:State<'_,Arc<Relay>>)->Result<Option<String>>{
    let Owner::Desk(id)=origin(&window)?else{return Err(crate::ui_copy("Выбор только для DeskMate.","This picker is only for DeskMate.").into());};
    let owner=Owner::Desk(id);
    let s=state.inner().clone();
    tauri::async_runtime::spawn_blocking(move||{
        if s.qa.is_some() || !owner.current(&s.app) {return Ok(None);}
        let picked=s.app.dialog().file().set_parent(&window).set_title(crate::ui_copy("Выбрать снимок","Choose screenshot"))
            .add_filter("PNG/JPEG",&["png","jpg","jpeg"]).blocking_pick_file();
        let Some(file)=picked.and_then(|p|p.into_path().ok())else{return Ok(None);};
        let (path,_)=canonical_selection(&file.to_string_lossy(),"image")?;
        let side=s.sidecar()?;
        let inspected=side.request("freefall","probeImageGrant",
          json!({"imagePath":path,"nativeFileGranted":true}),Duration::from_secs(20))?;
        let stamp=inspected.get("stamp").and_then(Value::as_str).filter(|x|valid_image_stamp(x))
            .ok_or(crate::ui_copy("Не удалось проверить выбранный снимок.","Could not validate the selected screenshot."))?;
        if !owner.current(&s.app){return Ok(None);}
        s.visual.grant_image(owner,side.generation,&path,json!(stamp));
        Ok(Some(path))
    }).await.map_err(|_|crate::ui_copy("Выбор снимка прерван.","Screenshot selection interrupted.").to_owned())?
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn companion_visual_commands_do_not_include_execution_or_approvals(){
        for denied in ["run","review","probeImageGrant","engine_call","pick_path","prompt","permission","click"]{
            assert!(!allowed(denied));
        }
        assert!(allowed("visionModels"));
    }
    #[test]
    fn one_slot_and_file_grant_is_per_webview_lifetime_and_sidecar(){
        let v=Visual::default();
        let a=Owner::Desk(7);let b=Owner::Desk(9);
        let slot=v.reserve(a,40).unwrap();
        assert!(v.reserve(a,40).is_err());assert!(v.reserve(b,40).is_err());
        v.grant_image(a,40,"C:\\synthetic\\same.png",json!("stamp"));
        assert!(v.image_stamp(a,40,"c:\\synthetic\\same.png").is_some());
        assert!(v.image_stamp(b,40,"c:\\synthetic\\same.png").is_none());
        assert!(v.image_stamp(a,41,"c:\\synthetic\\same.png").is_none());
        assert!(v.reserve(b,40).is_err());
        v.stop(b,None,true).unwrap();assert!(v.reserve(b,40).is_err());
        v.release(slot);assert_ne!(v.reserve(b,40).unwrap().id,slot.id);
    }
}

