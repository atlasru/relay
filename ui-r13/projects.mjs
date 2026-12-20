import {t} from './i18n.mjs';
import {$,node,btn,modal,native,call,toggle} from './dom.mjs';
import {icon} from './icons.mjs';
import {errorText} from './model.mjs';

const key=(r,s)=>JSON.stringify([r,s]);
const engines=new Set(['dsh','opencode','local']);
export function initProjects({getActive,onSelect,onChange}){
  let loaded=false,loading=null,failure='',retry=null, activeDialog=null;
  const rows=new Map(), bindings=new Map();
  const belongs=(r,s)=>bindings.get(key(r,s))?.projectId??'';
  const params=(r,s)=>belongs(r,s)?{projectId:belongs(r,s)}:{};
  const get=id=>rows.get(id);
  const localBind=(r,s,id,workspaceMode='chat')=>{
    if(!id||!rows.has(id)||!engines.has(r)||typeof s!=='string')return;
    bindings.set(key(r,s),{projectId:id,engine:r,sessionId:s,workspaceMode});
  };
  function render(){
    const id=getActive(), items=[];
    const row=(name,projectId,img,total)=>{
      const b=btn('',()=>void onSelect(projectId),'navrow project-row');
      b.dataset.projectId=projectId;
      b.append(icon(img), node('span','project-name',name));
      if(total)b.append(node('span','project-count',String(total)));
      b.title=name;
      if(projectId===id)b.setAttribute('aria-current','page');
      return b;
    };
    if(loaded){
      items.push(row(t("Личное","Personal"),'','chat',0));
      const counts=new Map();
      for(const v of bindings.values())counts.set(v.projectId,(counts.get(v.projectId)??0)+1);
      for(const p of rows.values())items.push(row(p.name,p.id,'folder',counts.get(p.id)));
    }
    const list=$('project-list');
    const focused=list.contains(document.activeElement)?document.activeElement?.dataset.projectId:null;
    list.replaceChildren(...items);
    if(focused!==null)items.find(i=>i.dataset.projectId===focused)?.focus({preventScroll:true});
    const p=get(id), crumb=$('project-crumb');
    $('project-label').textContent=p?.name??'';
    $('project-label').title=p?.name??'';
    toggle(crumb,!!p);
    $('session-label').textContent=p?t("Чаты проекта","Project chats"):t("Личные чаты","Personal chats");
    const status=$('project-load-status');
    status.replaceChildren();
    if(!loaded){
      status.append(document.createTextNode(failure?t("Проекты недоступны. ","Projects unavailable. "):t("Загружаю проекты…","Loading projects…")));
      if(failure){
        retry=btn(t("Повторить","Retry"),()=>void refresh(),'inline-button'); status.append(retry);
      }
    }
    toggle(status,!loaded);
    $('project-create').disabled=!loaded;
  }
  async function refresh(){
    if(loading)return loading;
    failure='';render();
    loading=(async()=>{
      try{
        const result=await call('projects','list');
        if(!Array.isArray(result?.projects)||!Array.isArray(result?.bindings))throw Error(t("Некорректный список проектов","Invalid project list"));
        rows.clear();bindings.clear();
        for(const row of result.projects)if(typeof row?.id==='string'&&typeof row.name==='string')rows.set(row.id,row);
        for(const entry of result.bindings)if(rows.has(entry?.projectId)&&typeof entry.sessionId==='string'&&engines.has(entry.engine))
          localBind(entry.engine,entry.sessionId,entry.projectId,entry.workspaceMode);
        loaded=true;return true;
      }catch(err){failure=errorText(err);loaded=false;return false;}
      finally{loading=null;render();onChange();}
    })();
    return loading;
  }
  const matchFolder=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
  const dialog=$('project-dialog'), name=$('project-name'), instructions=$('project-instructions'), context=$('project-context');
  const pick=$('project-pick-workspace'), clear=$('project-clear-workspace'), save=$('project-save');
  function feedback(text=''){
    const el=$('project-status');el.textContent=text;toggle(el,!!text);
  }
  function drawForm(state){
    if(activeDialog!==state)return;
    $('project-folder-path').textContent=state.workspace||t("Не выбрана","No folder selected");
    $('project-folder-note').textContent=state.folderLocked
      ? t("Папка зафиксирована: в проекте уже есть чаты. Для другой папки создай новый проект.","This project has chats, so its folder is fixed. Create another project to use a different folder.")
      : t("Путь в настройках не даёт модели доступ к файлам.","Selecting a path does not grant file access.");
    const busy=state.saving||state.picking;
    name.disabled=instructions.disabled=context.disabled=!!state.saving;
    pick.disabled=!!busy||state.folderLocked;clear.disabled=!!busy||state.folderLocked;save.disabled=!!busy;
    $('project-cancel').disabled=!!state.saving;
    dialog.querySelector('.dialog-head [data-dismiss]').disabled=!!state.saving;
    toggle(clear,!!state.workspace&&!state.folderLocked);
    save.textContent=state.saving?t("Сохраняю…","Saving…"):state.id?t("Сохранить","Save"):t("Создать","Create");
  }
  function open(id=''){
    if(!loaded)return;
    const project=get(id);
    if(id&&!project)return;
    activeDialog={id,workspace:project?.workspace??'',originalWorkspace:project?.workspace??'',folderLocked:!!id&&[...bindings.values()].some(e=>e.projectId===id)};
    name.value=project?.name??'';instructions.value=project?.instructions??'';context.value=project?.context??'';
    $('project-dialog-title').textContent=id?t("Настройки проекта","Project settings"):t("Новый проект","New project");
    feedback();drawForm(activeDialog);modal(dialog);name.focus();
  }
  pick.onclick=async()=>{
    const s=activeDialog;if(!s||s.saving||s.picking||s.folderLocked)return;
    s.picking=true;drawForm(s);
    try{
      const path=await native('pick_path',{kind:'workspace'});
      if(dialog.open&&activeDialog===s&&typeof path==='string'&&path){s.workspace=path;feedback();}
    }catch(error){if(activeDialog===s)feedback(errorText(error));}
    finally{s.picking=false;drawForm(s);}
  };
  clear.onclick=()=>{const s=activeDialog;if(!s||s.saving||s.picking||s.folderLocked)return;s.workspace='';drawForm(s);};
  $('project-form').onsubmit=async ev=>{
    ev.preventDefault();
    const s=activeDialog;if(!s||s.saving||s.picking||!name.value.trim())return;
    const payload={name:name.value.trim(),instructions:instructions.value,context:context.value};
    if(s.id)payload.id=s.id;
    if(!matchFolder(s.workspace,s.originalWorkspace))payload.workspace=s.workspace;
    s.saving=true;feedback();drawForm(s);
    try{
      const result=await call('projects',s.id?'update':'create',payload);
      const project=result?.project??result;
      if(typeof project?.id!=='string'||typeof project?.name!=='string')throw Error(t("Проект не сохранился","Could not save project"));
      rows.set(project.id,project);
      if(activeDialog===s&&dialog.open){
        dialog.close();
        if(!s.id)await onSelect(project.id);
      }
      render();onChange();
    }catch(err){if(activeDialog===s)feedback(errorText(err));}
    finally{s.saving=false;drawForm(s);}
  };
  dialog.addEventListener('cancel',e=>{if(activeDialog?.saving)e.preventDefault();});
  dialog.addEventListener('close',()=>{activeDialog=null;});
  $('project-create').onclick=()=>open();$('project-edit').onclick=()=>open(getActive());
  return {belongs,params,get,localBind,open,render,refresh,ready:()=>loaded,
    hiddenFileChats:(projectId,engine,visibleIds)=>[...bindings.values()].filter(b=>b.projectId===projectId&&b.engine===engine&&b.workspaceMode==='project'&&!visibleIds.has(b.sessionId)).length,
    folderMatches:(id,path)=>matchFolder(get(id)?.workspace,path)};
}
