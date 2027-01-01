import { $,node,btn,toggle,modal,native,call } from './dom.mjs';
import { initSettings } from './settings.mjs';
import { initWorkspace } from './workspace.mjs';
import { initWorkspacePanes } from './workspace-panes.mjs';
import { t, getLanguage, localizeStatic } from './i18n.mjs';
import { engines,listOf,asStatus,asSession,asMessage,asProviders,sessionTime,filename,errorText } from './model.mjs';
import { initProjects } from './projects.mjs';
import { initCatalog } from './catalog.mjs';
import { initEffort,inferenceProgress } from './effort.mjs';
import { initFreefall } from './freefall.mjs';
import { initDeskWorkflow } from './desk-workflow.mjs';
import { renderMarkdown } from './markdown.mjs';
import { icon,hydrateIcons } from './icons.mjs';
import { resizeFrom,settleResize,firstStreamReveal,patchStreamBody } from './live.mjs';

const chatRoutes=['opencode','dsh','local'];
const map=Object.fromEntries(chatRoutes.map(k=>[k,{
  title:engines[k].title,status:'unknown',sessions:[],archivedSessions:[],selected:null,providers:[],sessionID:null,
  histories:new Map(),streams:new Map(),pending:new Map(),permissions:new Map(),messageLoads:new Map(),
  draft:'',drafts:new Map(),workspace:'',workspaceChoice:'',workspaceGrants:new Set(),nextMode:'chat',toolTrail:new Map(),version:'',error:'',readyJob:null,startup:false,creating:false,
  sessionLoads:0,scroll:0,notice:'',bad:false
}]));
function readPref(key){try{return localStorage.getItem(key);}catch{return null;}}
function savePref(key,value){try{localStorage.setItem(key,value);}catch{}}
function revisionPref(key){return readPref('relay-r12-'+key)??readPref('relay-r11-'+key)??readPref('relay-r10-'+key)??readPref('relay-r9-'+key)??readPref('relay-r8-'+key)??readPref('relay-r7-'+key);}
const storedEngine=revisionPref('engine'), desktop=window.matchMedia('(min-width:861px)');
let route=chatRoutes.includes(storedEngine)?storedEngine:'dsh',lastChat=route==='local'?'dsh':route,scrollRAF=0,followScroll=true;
let railPreference=revisionPref('rail')!=='closed',autostart=revisionPref('autostart')!=='off';
let composeMenuOpen=false;
let paintedKey='', painted=new Map();
const usageBySession=new Map(), usageSequence=new Map(), modelBindings=new Map();
const shell=$('shell'), log=$('log'), prompt=$('prompt'), palette=$('palette');
const localFiles={executable:null,modelPath:null,mmprojPath:null};
localizeStatic();
if(window.__TAURI__?.core?.invoke) void native('ui_language',{language:getLanguage()}).catch(()=>{});
hydrateIcons();
initWorkspacePanes(shell);
const ff=initFreefall();
let desk=null;
const catalog=initCatalog({
  current:()=>route,
  getEngine:r=>map[r],
  loadProviders:catalogProviders,
  invalidate(r){
    const x=map[r];x.modelEpoch=(x.modelEpoch??0)+1;x.catalogEpoch=null;x.providers=[];
  },
  loadLocal:openLocal,
  providerSettings:()=>openSettings('providers'),
  notify,
  select:selectCatalogModel
});
const effort=initEffort({
  context:()=>{const x=map[route];return {engine:route,model:x?.selected,blocked:!!(x?.submitting||x?.creating||x?.startup||x?.permissionUpdating||x?.pending.has(x.sessionID)||desk?.busy(route))};},
  onChange:()=>renderState(),openCatalog:()=>catalog.show('models','',{origin:'model'})
});

let activeProject='';
const projectSlots=new Map();
const scopeKey=(r,id)=>JSON.stringify([r,id]);
const projects=initProjects({
  getActive:()=>activeProject,
  onSelect:selectProject,
  onChange:()=>{renderSessions();renderState();if($('history-box').open)renderHistoryResults();}
});
const active=()=>map[route];
const workspaceView=initWorkspace({
  ensureChat:async()=>{if(!active())await switchRoute(lastChat);return !!active();},
  onFileOpen:closeRailOverlay,
  setRailOpen:open=>setRail(open,{persist:true}),
  settings:()=>openSettings(),
  onAssistant:()=>{if(active())prompt.focus({preventScroll:true});},
  newChat:()=>void freshChat(),history:openHistory,copyText
});
const sessionOf=x=>x?.sessions.find(s=>s.id===x.sessionID);
const directApi=x=>x?.mode==='direct-api';
const directChat=(r,s)=>r==='dsh'&&directApi(map.dsh)&&typeof s?.id==='string'&&s.id.startsWith('direct-');
const dshMode=x=>directApi(x)?'chat':sessionOf(x)?.mode??x.nextMode;
const namedMode=(r,x)=>r==='dsh'||r==='opencode'&&activeProject?dshMode(x):null;
const engineLabel=r=>engines[r]?.title??'Relay';
function notify(r,t,bad=false) {
  const x=map[r];if(!x)return;
  x.notice=t; x.bad=bad;
  if(r===route)renderNotice(x);
}
function renderNotice(x) {
  const notice=$('notice');
  notice.classList.toggle('error',x.bad);notice.textContent=x.notice;toggle(notice,!!x.notice);
}
function setStatus(name,status) {
  const x=map[name];if(!x)return;
  const normalized=asStatus(status);
  x.statusEpoch=(x.statusEpoch??0)+1;
  if(x.status!==normalized.status){
    x.modelEpoch=(x.modelEpoch??0)+1;
    if(normalized.status!=='ready'){x.providers=[];x.selected=null;}
  }
  if(directApi(x)&&normalized.mode==='direct-api'&&x.credentialPersistence)normalized.credentialPersistence=true;
  Object.assign(x,normalized, {workspace:normalized.workspace||x.workspace});
  if(directApi(x)){x.nextMode='chat';x.workspaceChoice='';}
  catalog.update();
  if(x.status==='error'&&x.error) notify(name,x.error,true);
  else if(normalized.credentialWarning)notify(name,normalized.credentialWarning,true);
  if(name===route){
    renderState();
    if(x.sessions.length===0)renderSessions();
    if(directApi(x)&&$('chat').classList.contains('home'))renderWelcome();
  }
}
function renderStatus(status,label='',version='') {
  toggle($('engine-status').parentElement,!!label);
  $('signal').className='signal '+status;
  $('engine-status').textContent=label;
  $('engine-version').textContent=version;
}
function engineState(r,x){
  if(r==='local'){
    return ({unknown:t("Проверка модели…","Checking model…"),stopped:t("Модель не загружена","No model loaded"),
      starting:t("Загрузка модели…","Loading model…"),stopping:t("Выгрузка модели…","Unloading model…"),ready:x.label?'GGUF · '+x.label:t("GGUF · модель загружена","GGUF · model loaded"),error:t("Не удалось загрузить модель","Could not load model")})[x.status];
  }
  const title=engineLabel(r);
  return ({unknown:t("Проверка ","Checking ")+title+'…',stopped:title+t(" не запущен"," is not running"),
    starting:t("Запуск ","Starting ")+title+'…',stopping:t("Остановка ","Stopping ")+title+'…',ready:title+t(" готов"," is ready"),error:t("Не удалось запустить ","Could not start ")+title})[x.status];
}
ff.onStatus((status,running)=>{
  if(route!=='freefall')return;
  renderStatus(running?'starting':status?.ready?'ready':status?'error':'unknown',
    running?t("Анализ снимка…","Analyzing screenshot…"):status?.ready?t("Freefall готов","Freefall is ready"):status?t("Freefall недоступен","Freefall unavailable"):t("Проверка Freefall…","Checking Freefall…"));
});

function setRail(open,{persist=false}={}) {
  if(desktop.matches&&persist){
    railPreference=open;
    savePref('relay-r12-rail',open?'open':'closed');
  }
  shell.classList.toggle('rail-open',open);
  $('rail-toggle').setAttribute('aria-expanded',String(open));
  $('wb-activity-files').setAttribute('aria-pressed',String(open&&shell.dataset.workspaceRail==='files'));
  $('wb-activity-conversations').setAttribute('aria-pressed',String(open&&shell.dataset.workspaceRail==='agents'));
  $('rail-toggle').setAttribute('aria-label',open?t("Скрыть панель","Hide sidebar"):t("Показать панель","Show sidebar"));
  $('rail-toggle').title=open?t("Скрыть панель","Hide sidebar"):t("Показать панель","Show sidebar");
  toggle($('rail-shade'),open&&!desktop.matches);
  toggle($('top-settings'),!open);
  $('main').inert=open&&!desktop.matches;
}
function closeRailOverlay(){
  if(!desktop.matches)setRail(false);
}
desktop.addEventListener('change',()=>setRail(desktop.matches&&railPreference));
function setTheme(theme) {
  const preference=['system','light','dark'].includes(theme)?theme:'system';
  const mode=preference==='system'?(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):preference;
  document.documentElement.dataset.theme=mode;
  $('theme').value=preference;
  savePref('relay-theme',preference);
  void native('window_theme',{theme:mode}).catch(()=>{});
  desk?.update();
}
function flipTheme(){setTheme(document.documentElement.dataset.theme==='light'?'dark':'light');}

async function selectProject(id,{focus=true}={}){
  if(!projects.ready()||(id&&!projects.get(id)))return false;
  if(id===activeProject){closeRailOverlay();if(focus)workspaceView.showAssistant();return true;}
  if(Object.values(map).some(x=>x.creating||x.submitting||x.permissionUpdating||x.choosingFolder||x.startup&&x!==map.dsh)){
    notify(active()?route:lastChat,t("Дождись завершения текущего действия.","Wait for the current action to finish."),true);return false;
  }
  if(!active())await switchRoute(lastChat);
  closeComposerMenu();
  for(const [r,x] of Object.entries(map)){
    if(r===route){x.draft=prompt.value;x.scroll=log.scrollTop;}
    projectSlots.set(scopeKey(r,activeProject),{
      sessionID:x.sessionID,draft:x.draft,workspaceChoice:x.workspaceChoice,
      workspaceGrants:x.workspaceGrants,nextMode:x.nextMode,scroll:x.scroll,notice:x.notice,bad:x.bad});
    const slot=projectSlots.get(scopeKey(r,id)), chosen=slot?.sessionID;
    Object.assign(x,slot??{sessionID:null,draft:'',workspaceChoice:'',workspaceGrants:new Set(),nextMode:'chat',scroll:0,notice:'',bad:false});
    if(chosen&&projects.belongs(r,chosen)!==id){x.sessionID=null;x.draft='';}
    const binding=sessionModel(r,x.sessionID);
    if(binding)x.selected=connectedModels(r,x.providers).find(m=>sameModel(m,binding))??null;
  }
  activeProject=id;
  prompt.value=active().draft;resizeInput();followScroll=true;
  renderSessions();renderMessages();closeRailOverlay();
  if(active().scroll>0)log.scrollTop=active().scroll;
  if(focus){workspaceView.showAssistant();prompt.focus({preventScroll:true});}
  if(active().sessionID)void refreshMessages(route,active().sessionID);
  return true;
}
async function openScopedSession(r,id){
  const wanted=projects.belongs(r,id);
  if(wanted!==activeProject&&!(await selectProject(wanted,{focus:false})))return;
  if(route!==r)await switchRoute(r);
  if(wanted!==activeProject)return;
  closeRailOverlay();workspaceView.showAssistant();
  if(wanted&&r==='opencode'&&map[r].sessions.some(s=>s.id===id&&s.mode==='project')&&
     !projects.folderMatches(wanted,map[r].workspace)){
    openMode('project');return;
  }
  await selectSession(r,id);
}
function renderSessions(){
  const x=active()??map[lastChat],parent=$('session-list');
  projects.render();
  if(!projects.ready()){parent.replaceChildren();return;}
  const items=chatRoutes.flatMap(r=>map[r].sessions.map(s=>({r,s})))
    .filter(({r,s})=>projects.belongs(r,s.id)===activeProject)
    .sort((a,b)=>sessionTime(b.s.updatedAt)-sessionTime(a.s.updatedAt)).slice(0,100);
  const hiddenOC=activeProject?projects.hiddenFileChats(activeProject,'opencode',new Set(items.filter(a=>a.r==='opencode').map(a=>a.s.id))):0;
  const els=items.map(({r,s})=>{
    const item=btn('',()=>void openScopedSession(r,s.id),'session-row');
    item.append(icon(s.mode==='project'?'folder':'chat'),node('span','session-name',s.title));
    item.title=[s.title,engineLabel(r),filename(s.workspace)].filter(Boolean).join(' · ');
    if(r===route&&s.id===x.sessionID)item.setAttribute('aria-current','true');
    return directChat(r,s)?sessionWithActions(item,r,s,'rail'):item;
  });
  if(hiddenOC){
    const access=btn(t("Подключить папку OpenCode","Connect OpenCode folder"),()=>void connectProjectFolder(),'navrow project-link');
    access.title=t("Чтобы загрузить чаты OpenCode с файлами, выбери папку проекта","Choose the project folder to load OpenCode chats with files");
    els.push(access);
  }
  if(!els.length){
    const noChats=['unknown','starting'].includes(x.status)?t("Загружаю историю…","Loading history…"):t("Пока нет чатов","No chats yet");
    els.push(node('p','session-empty',noChats));
  }
  parent.replaceChildren(...els);
}
const permissionLabels=Object.freeze({
  'read-only':[t("Только чтение","Read only"),t("Просмотр файлов и папок. Модель не может их менять.","View files and folders without changing them.")],
  ask:[t("С подтверждением","Ask before changes"),t("Relay спрашивает перед изменением файлов или папок.","Relay asks before changing files or folders.")],
  workspace:[t("Запись в папке","Workspace write"),t("Новые файлы, папки и обычные правки без запроса. Перенос, переименование и удаление требуют подтверждения.","Create files and folders and make ordinary edits without asking. Moving, renaming, and deleting still require approval.")]
});
function canSetPermission(r,x,s){
  if(s&&!Object.hasOwn(permissionLabels,s.permissionMode))return false;
  if(r==='dsh'&&directApi(x))return false;
  if(r==='dsh')return s?(s.mode==='project'&&s.workspaceGranted):
    x.nextMode==='project'&&x.workspaceGrants.has(x.workspaceChoice);
  return r==='opencode'&&s?.mode!=='chat'&&!!x.workspaceChoice&&x.workspaceChoice.toLowerCase()===x.workspace.toLowerCase();
}
function renderState(){
  desk?.update();
  const x=active(),isChat=!!x,session=sessionOf(x), current=isChat?namedMode(route,x):null;
  $('trail-title').textContent=session?.title??'';
  toggle($('trail'),!!session?.title);
  const section=route==='opencode'||route==='dsh'?'chat':route;
  for(const item of document.querySelectorAll('[data-route]')){
    if(item.dataset.route===section)item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
  toggle($('chat'),isChat);toggle($('freefall'),!isChat);
  workspaceView.routeAvailable(isChat);
  $('wb-chat-title').textContent=session?.title||t('Ассистент','Agent');
  $('wb-chat-title').title=session?.title||t('Ассистент','Agent');
  $('wb-chat-note').textContent=current==='project'
    ?t('Ассистент использует свой проект и разрешения. Черновики редактора не передаются автоматически.','Agent uses its own selected project and permissions. Editor drafts are not sent automatically.')
    :t('Файлы редактора не передаются модели автоматически.','Editor files are not included in prompts automatically.');
  $('main').dataset.screen=isChat&&$('chat').classList.contains('home')?'home':isChat?'session':'freefall';
  const railRoute=section==='chat'?route:lastChat,railState=map[railRoute];
  const workspace=railRoute==='dsh'
    ? (dshMode(railState)==='project'?(sessionOf(railState)?.workspace||railState.workspaceChoice):'')
    : (railState.workspaceChoice||railState.workspace);
  const savedFolder=projects.get(activeProject)?.workspace;
  const showWorkspace=!(railRoute==='dsh'&&directApi(railState)&&!activeProject);
  toggle($('workspace'),showWorkspace);
  toggle(document.querySelector('.workspace-label'),showWorkspace);
  const shownFolder=activeProject?savedFolder:workspace;
  $('workspace-text').textContent=shownFolder?filename(shownFolder):t("Выбрать папку","Choose folder");
  $('workspace').title=shownFolder||t("Выбрать рабочую папку","Choose a working folder");
  $('new-session').disabled=!projects.ready()||(x??map[lastChat]).creating;
  renderUsage();renderSettings();
  const selectedProvider=x?.providers.find(p=>p.id===x.selected?.providerID);
  $('engine-text').textContent=route==='local'?t("Локальные модели","Local models"):selectedProvider?.name||x?.title||'Freefall';
  $('engine-label').title=isChat?engineLabel(route):'Freefall';
  if(!x){$('running').dataset.active='false';toggle($('running'),false);return;}
  $('model-text').textContent=x.selected?.name||t("Выбрать модель","Select model");
  $('model').dataset.empty=String(!x.selected);
  $('model').title=x.selected ? x.selected.name:t("Выбрать модель (Ctrl+M)","Select model (Ctrl+M)");
  effort.sync();
  toggle($('mode-select'),route==='dsh'&&!directApi(x)||route==='opencode'&&!!activeProject);
  $('mode-select-text').textContent=current==='project'?(activeProject?t("Файлы","Files"):t("Проект","Project")):t("Вопрос","Ask");
  $('mode-select').dataset.project=String(current==='project');
  $('mode-select').title=current==='project'?t("Доступ агента к проекту","Agent project access"):t("Вопрос без доступа к файлам","Ask without file access");
  $('mode-select').setAttribute('aria-label',engineLabel(route)+t(" · режим: "," mode: ")+$('mode-select-text').textContent);
  const currentPending=x.sessionID&&x.pending.get(x.sessionID);
  const isPending=!!currentPending||x.startup;
  const rights=canSetPermission(route,x,session);
  toggle($('permission-mode'),rights);
  $('permission-mode').disabled=!!currentPending||x.submitting===true||x.permissionUpdating===true;
  if(rights){
    const label=permissionLabels[session?.permissionMode??'ask'][0];
    $('permission-mode-text').textContent=label;
    $('permission-mode').setAttribute('aria-label',t("Доступ к рабочей папке: ","Workspace permissions: ")+label);
    $('permission-mode').title=t("Доступ к рабочей папке: ","Workspace permissions: ")+label;
  }
  toggle($('local-setup'),route==='local'&&x.status!=='ready');
  $('local-setup').disabled=x.startup===true;
  toggle($('send'),!currentPending);toggle($('abort'),!!currentPending);
  const activity=currentPending?x.toolTrail.get(x.sessionID):null;
  const waiting=currentPending&&hasPermissionRequest(x);
  const busy=$('running'),showBusy=isPending&&!waiting&&activity?.status!=='running';
  toggle(busy,showBusy);busy.dataset.active=String(showBusy);
  const busyText=x.startup?t("Запускаю ","Starting ")+engineLabel(route):currentPending?.aborting?t("Останавливаю ответ","Stopping response"):
    x.streams.get(x.sessionID)?.size?t("Пишу ответ","Writing response"):t("Готовлю ответ","Preparing response");
  const progressText=currentPending?.aborting?null:currentPending?.inference?.label;
  if($('running-text').textContent!==(progressText??busyText))$('running-text').textContent=progressText??busyText;
  $('send').disabled=!projects.ready()||!prompt.value.trim()||isPending||x.submitting===true||x.creating||x.permissionUpdating||desk?.busy(route)===true;
  $('abort').disabled=!!currentPending?.aborting;
  const opencodeReady=route==='opencode'&&x.status==='ready';
  renderStatus(x.status,route==='dsh'&&!['starting','error'].includes(x.status)?'':opencodeReady&&x.source==='bundled'&&x.fallbackReason?t("OpenCode · резервная версия","OpenCode · bundled fallback"):engineState(route,x),opencodeReady?x.version:'');
  renderNotice(x);
  renderToolState();
  if($('chat-management')?.open)manageButtons();
}
function renderWelcome(){
  const x=active();if(!x)return;
  const local=route==='local';
  $('welcome-title').textContent=local?t("Локальный чат","Local chat"):t("Чем займёмся?","What can I help with?");
  const text=$('welcome-text');
  text.textContent=t("Выбери модель GGUF, чтобы начать чат на этом компьютере.","Choose a GGUF model to start a chat on this computer.");
  const connect=$('welcome-connect');
  toggle(connect,directApi(x)&&x.status==='ready'&&(activeProject||!x.connected));
  connect.textContent=activeProject?t('Перейти в OpenCode','Switch to OpenCode'):t('Подключить DeepSeek','Connect DeepSeek');
  if(directApi(x)){
    text.textContent=activeProject?t('Для работы с проектом выбери OpenCode.','Choose OpenCode for project work.'):!x.connected?t('Подключи API-ключ DeepSeek, чтобы начать.','Connect a DeepSeek API key to start.'):'';
    toggle(text,!!text.textContent);
  }else toggle(text,local&&x.status!=='ready');
}
function renderSettings(){
  const r=active()?route:lastChat,x=map[r];
  $('autostart').setAttribute('aria-checked',String(autostart));
  $('state-engine-text').textContent=x.status==='ready'?t('Остановить','Stop')+' '+x.title:r==='local'?t('Загрузить GGUF','Load GGUF'):t('Запустить','Start')+' '+x.title;
  $('state-engine').disabled=['starting','stopping'].includes(x.status);
}
function openSettings(section){closeRailOverlay();renderSettings();settingsUI.open(typeof section==='string'?section:undefined);}
function openPermissionMode(){
  const r=route,x=active();let session=sessionOf(x);
  if(!x||!canSetPermission(r,x,session)||x.pending.has(session?.id)||x.permissionUpdating)return;
  const dialog=$('permission-mode-box'),box=$('permission-mode-options'),status=$('permission-mode-status');
  const scope=session?.workspace||x.workspaceChoice,current=session?.permissionMode??'ask';
  const intro=node('p','permission-scope',scope||t("Только выбранная рабочая папка.","Only the selected workspace."));
  const privacy=node('p','mode-privacy',t("Содержимое прочитанных файлов может получить выбранная модель.","The selected model can receive the contents of files it reads."));
  const choose=async mode=>{
    if(route!==r||x.sessionID!==(session?.id??null)||x.pending.has(session?.id)||x.submitting||x.permissionUpdating)return;
    if(mode===(session?.permissionMode??'ask')){dialog.close();return;}
    x.permissionUpdating=true;renderState();
    for(const b of box.querySelectorAll('button'))b.disabled=true;
    toggle(status,true);
    try{
      if(!session){
        status.textContent=t("Создаю сессию проекта…","Creating project session…");
        const id=await newSession(r);
        session=id?x.sessions.find(row=>row.id===id):null;
        if(!session)throw Error(t("Не удалось создать сессию проекта.","Could not create project session."));
        if(route!==r||x.sessionID!==id||!dialog.open)return;
        if(!canSetPermission(r,x,session))throw Error(t("Папка проекта ещё не подключена.","The project folder is not connected yet."));
      }
      status.textContent=t("Подтверди изменение доступа в системном окне.","Confirm the permission change in the system dialog.");
      const answer=await call(r,'setPermissionMode',{sessionID:session.id,mode,...projects.params(r,session.id)});
      if(answer?.cancelled===true){
        status.textContent=t("Доступ не изменён.","Permissions unchanged.");return;
      }
      if(answer?.permissionMode!==mode)throw Error(t("Движок не подтвердил новые права.","The engine did not confirm the permission change."));
      ++x.sessionLoads;
      x.sessions=x.sessions.map(row=>row.id===session.id?{...row,permissionMode:mode}:row);
      dialog.close();
    }catch(error){status.textContent=errorText(error);}
    finally{
      x.permissionUpdating=false;renderState();
      if(dialog.open)for(const b of box.querySelectorAll('button'))b.disabled=false;
    }
  };
  const rows=Object.entries(permissionLabels).map(([mode,[name,detail]])=>{
    const row=btn('',()=>void choose(mode),'mode-row');
    row.append(node('strong','',name),node('span','mode-detail',detail));
    if(mode===current){
      row.setAttribute('aria-current','true');
      const check=node('span','mode-check');check.append(icon('check'));row.append(check);
    }
    return row;
  });
  box.replaceChildren(intro,...rows,privacy);
  toggle(status,false);status.textContent='';
  modal(dialog);(rows.find(row=>row.hasAttribute('aria-current'))??rows[0]).focus();
}
function usageLabel(result){
  if(!['opencode','dsh'].includes(result?.source)||result.scope!=='session'||result.state==='unavailable')return '';
  const tokens=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0?new Intl.NumberFormat(getLanguage()).format(n):'';
  const money=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0
    ? (n>0&&n<1e-8?n.toExponential(2):n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:n>=.01?4:8,useGrouping:false})):'';
  const cost=money(result.costUsd),input=tokens(result.inputTokens),output=tokens(result.outputTokens);
  const items=[];
  if(cost)items.push('≈ $'+cost);
  if(input)items.push(input+t(" вход"," input"));
  if(output)items.push(output+t(" выход"," output"));
  return items.length?(result.state==='partial'?t("Часть сессии · ","Partial session · "):t("Сессия · ","Session · "))+items.join(' · '):'';
}
function renderUsage(){
  const id=route==='opencode'||route==='dsh'?map[route].sessionID:null, line=$('usage-line');
  const label=id?usageLabel(usageBySession.get(route+':'+id)):'';
  line.textContent=label;
  line.title=label?t("Токены выбранной сессии и оценка стоимости, если её сообщил движок. Это не счёт.","Session tokens and estimated cost when reported by the engine. This is not a bill."):'';
  toggle(line,!!label);
}
async function refreshUsage(r,id){
  if(!['opencode','dsh'].includes(r)||!id)return;
  const key=r+':'+id, version=(usageSequence.get(key)||0)+1;usageSequence.set(key,version);
  try{
    const result=await call(r,'usage',{sessionID:id,...projects.params(r,id)});
    if(usageSequence.get(key)!==version)return;
    usageBySession.set(key,result);
    if(route===r&&map[r].sessionID===id)renderUsage();
  }catch{}
}

function resizeInput(animate=false){
  const before=animate?prompt.getBoundingClientRect().height:0;
  settleResize(prompt);
  const oldTop=prompt.scrollTop;
  const atTail=prompt.selectionEnd===prompt.value.length &&
    (animate||prompt.scrollHeight-prompt.clientHeight-oldTop<5);
  prompt.style.overflowY='hidden';
  prompt.style.height='0px';
  prompt.style.height=Math.max(30,prompt.scrollHeight)+'px';
  const after=prompt.clientHeight;
  const scrolling=prompt.scrollHeight>after;
  prompt.style.overflowY=scrolling?'auto':'hidden';
  if(scrolling)prompt.scrollTop=atTail?prompt.scrollHeight:oldTop;
  if(animate&&before>0)resizeFrom(prompt,before,{duration:165});
}

async function copyText(value){
  if(typeof value!=='string')throw Error(t("Нечего копировать","Nothing to copy"));
  try{await navigator.clipboard.writeText(value);return;}
  catch{
    const old=document.activeElement,field=node('textarea','clipboard-buffer');
    field.value=value;field.readOnly=true;
    document.body.append(field);field.select();
    let copied;try{copied=document.execCommand('copy');}finally{field.remove();old?.focus?.({preventScroll:true});}
    if(!copied)throw Error(t("Не удалось скопировать. Выдели текст и нажми Ctrl+C.","Could not copy. Select the text and press Ctrl+C."));
  }
}
async function openMessageLink(value){
  const r=route;
  try{
    if(new URL(value).protocol==='https:')await native('open_user_link',{url:value});
    else{await copyText(value);notify(r,t("HTTP-адрес скопирован","HTTP address copied"));}
  }catch(e){notify(r,errorText(e),true);}
}
const svgNS='http://www.w3.org/2000/svg';
const actionPaths=Object.freeze({
  copy:'M5 6V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2M5 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z',
  draft:'M8 5L3 10l5 5M3 10h10a6 6 0 0 1 6 6v2',
  check:'m4 10 4 4 8-8'
});
function actionIcon(name){
  const svg=document.createElementNS(svgNS,'svg'), path=document.createElementNS(svgNS,'path');
  svg.setAttribute('viewBox','0 0 22 22');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',actionPaths[name]);path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');
  path.setAttribute('stroke-width','1.65');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');
  svg.append(path);return svg;
}
function actionButton(kind,label,click){
  const button=btn('',click,'message-action');
  button.title=label;button.setAttribute('aria-label',label);button.append(actionIcon(kind));return button;
}
function renderMessage(m,streamed=false){
  const block=node('article','msg '+m.role+(streamed?' stream':''));
  const human=m.role==='user';
  block.setAttribute('aria-label',human?t("Твоё сообщение","Your message"):m.role==='system'?t("Движок","Engine"):t("Ответ модели","Model response"));
  const body=node('div','msgbody');
  if(m.role==='assistant')body.append(renderMarkdown(m.text,{streaming:streamed,onCopy:copyText,onLink:openMessageLink}));
  else body.textContent=m.text;
  block.append(body);
  if(m.state&&['stopped','error'].includes(m.state))block.append(node('div','generation-note',m.state==='stopped'?t("Ответ остановлен","Response stopped"):t("Ответ неполный","Incomplete response")));
  const tools=node('footer','message-actions');
  if(m.text&&!streamed){
    const copy=actionButton('copy',human?t("Скопировать сообщение","Copy message"):t("Скопировать ответ","Copy response"),async()=>{
      try{
        await copyText(m.text);copy.replaceChildren(actionIcon('check'));
        setTimeout(()=>{if(copy.isConnected)copy.replaceChildren(actionIcon('copy'));},1400);
      }catch(e){notify(route,errorText(e),true);}
    });
    tools.append(copy);
    if(human){
      const reuse=actionButton('draft',t("Вставить в поле ввода","Use as draft"),()=>{
        const x=active();if(!x)return;
        const text=prompt.value.trim()?prompt.value+'\n\n'+m.text:m.text;
        if(text.length>50000){notify(route,t("Черновик длиннее 50 000 символов","Draft exceeds 50,000 characters"),true);return;}
        prompt.value=text;x.draft=text;resizeInput();renderState();prompt.focus({preventScroll:true});
      });
      tools.append(reuse);
    }
  }
  const stamp=sessionTime(m.createdAt);
  if(stamp>0&&!streamed){
    const t=new Date(stamp);
    if(!Number.isNaN(t.valueOf())){
      const time=node('time','message-time',t.toLocaleTimeString(getLanguage(),{hour:'2-digit',minute:'2-digit'}));
      time.dateTime=t.toISOString();tools.append(time);
    }
  }
  if(tools.children.length)block.append(tools);
  return block;
}

function renderMessages(){
  const x=active();if(!x)return;
  const p=$('messages'), sid=x.sessionID;
  const history=x.histories.get(sid)??[];
  const state=x.pending.get(sid);
  const streamed=x.streams.get(sid);
  const all=history.map(m=>({m,streamed:false}));
  if(state && !history.slice(state.historyCount).some(m=>m.role==='user'&&m.text===state.text)) {
    all.push({m:{role:'user',text:state.text,createdAt:state.started},streamed:false});
  }
  if(streamed)for(const m of streamed.values()){
    const existing=m.id?all.findIndex(v=>v.m.id===m.id):-1;
    if(existing>=0){
      if(m.text.length>=all[existing].m.text.length)all[existing]={m,streamed:!!state};
    }else if(!all.slice(state?.historyCount??0).some(v=>v.m.role==='assistant'&&v.m.text===m.text)){
      all.push({m,streamed:!!state});
    }
  }
  const paintKey=route+'|'+(sid??'');
  if(paintedKey!==paintKey){paintedKey=paintKey;painted=new Map();p.replaceChildren();}
  const now=new Map();
  all.forEach(({m,streamed},index)=>{
    const key=m.role+'|'+(m.id||index);
    const previous=painted.get(key);
    const same=previous&&previous.text===m.text&&previous.createdAt===m.createdAt&&previous.state===m.state&&previous.streamed===streamed;
    let element;
    if(same)element=previous.element;
    else if(previous?.streamed&&streamed&&m.role==='assistant'){
      element=previous.element;
      patchStreamBody(element.firstElementChild,renderMarkdown(m.text,{streaming:true,onCopy:copyText,onLink:openMessageLink}));
    }else{
      element=renderMessage(m,streamed);
      if(streamed&&m.text.trim())firstStreamReveal(element.firstElementChild);
    }
    now.set(key,{text:m.text,createdAt:m.createdAt,state:m.state,streamed,element});
    const resident=p.children[index];
    if(resident!==element)p.insertBefore(element,resident??null);
  });
  const retained=new Set([...now.values()].map(x=>x.element));
  for(const child of [...p.children])if(!retained.has(child))child.remove();
  painted=now;
  const empty=!all.length&&!state;
  toggle($('welcome'),empty);
  $('chat').classList.toggle('home',empty);
  if(empty)renderWelcome();
  if(followScroll)log.scrollTop=log.scrollHeight;
  updateJump();
  renderPermissions();
  renderState();
}
function scheduleRender(){
  if(!scrollRAF)scrollRAF=requestAnimationFrame(()=>{scrollRAF=0;renderMessages();});
}
function compactDetail(value,max=3000){
  if(typeof value==='string')return value.slice(0,max);
  if(value&&typeof value==='object')return [value.path,value.resource,value.description,value.preview].filter(v=>typeof v==='string').join('\n').slice(0,max);
  return '';
}
function hasPermissionRequest(x){
  return [...x.permissions.values()].some(entry=>entry.sessionID===x.sessionID);
}
function renderToolState(){
  const x=active(), area=$('tool-state'),s=sessionOf(x);
  const show=(key,on,children,shimmer=false)=>{
    if(area.dataset.view!==key){area.dataset.view=key;area.replaceChildren(...children());}
    area.dataset.active=String(on&&shimmer);
    toggle(area,on);
  };
  if(!x||!s){show('',false,()=>[]);return;}
  if(route==='dsh'&&s.mode==='project'&&!s.workspaceGranted){
    const label=s.workspace?t("Нужно снова разрешить доступ к ","Allow access again to ")+filename(s.workspace):t("Папка проекта ещё не подключена","The project folder is not connected yet");
    show(label,true,()=>[icon('folder'),node('span','',label),btn(t("Подключить папку","Connect folder"),()=>openMode('project'),'inline-button')]);
    return;
  }
  const pending=x.pending.has(s.id),activity=pending?x.toolTrail.get(s.id):null;
  const request=pending&&hasPermissionRequest(x);
  if(!activity&&!request){show('',false,()=>[]);return;}
  const action=request?t("Жду подтверждения","Waiting for approval"):activity.action;
  const detail=request?'':activity.detail;
  const status=request?'waiting':activity.status;
  const inFlight=status==='running'||status==='waiting';
  const note=({done:t("Готово","Done"),blocked:t("Отклонено","Denied"),error:t("Ошибка","Error")})[status];
  show(JSON.stringify([action,detail,status]),true,()=>{
    const glyph=node('span','tool-glyph');
    glyph.append(icon(request?'shield':(/папк|список/i.test(activity.action)?'folder':'file')));
    const label=node('span','tool-label active-label',action);
    return [glyph,label,...(detail?[node('code','',detail)]:[]),...(note?[node('span','dim',note)]:[])];
  },inFlight);
}
let permissionViewKey='', permissionViews=new Map();
function renderPermissions(){
  const x=active();if(!x)return;
  const r=route, area=$('permissions'), viewKey=r+'|'+activeProject+'|'+(x.sessionID??'');
  const before=area.childElementCount?area.getBoundingClientRect().height:0;let changed=false;
  if(viewKey!==permissionViewKey){
    permissionViewKey=viewKey;permissionViews.clear();area.replaceChildren();changed=true;
  }
  const visible=new Set();
  for(const entry of x.permissions.values()){
    const {sessionID,requestID}=entry;
    if(sessionID!==x.sessionID||projects.belongs(r,sessionID)!==activeProject)continue;
    visible.add(requestID);
    let view=permissionViews.get(requestID);
    if(!view){
      const box=node('div','permission'), title=node('strong'), detail=node('pre');
      detail.setAttribute('aria-label',t("Детали операции","Action details"));
      const actions=node('div','permission-options');
      const handle=async(event,decision)=>{
        if(route!==r||x.sessionID!==sessionID||projects.belongs(r,sessionID)!==activeProject)return;
        const pending=x.permissions.get(requestID);
        if(!pending||pending.sessionID!==sessionID||pending.busy)return;
        const button=event.currentTarget, restoreFocus=document.activeElement===button;
        pending.busy=true;renderPermissions();
        try{
          const answer=await call(r,'permission',{sessionID,requestID,decision,...projects.params(r,sessionID)});
          if(answer?.cancelled!==true&&x.permissions.get(requestID)?.sessionID===sessionID)x.permissions.delete(requestID);
        }catch(e){if(route===r&&x.sessionID===sessionID)notify(r,errorText(e),true);}
        finally{
          const still=x.permissions.get(requestID);
          if(still?.sessionID===sessionID)still.busy=false;
          if(route===r&&x.sessionID===sessionID){
            renderPermissions();
            if(restoreFocus&&document.activeElement===document.body){
              const next=button.isConnected?button:area.querySelector('button:not(:disabled)')??prompt;
              next.focus({preventScroll:true});
            }
          }
        }
      };
      const permit=btn(t("Проверить и разрешить","Review and allow"),e=>void handle(e,'once'),'primary-button');
      const deny=btn(t("Отклонить","Deny"),e=>void handle(e,'reject'),'inline-button danger');
      actions.append(permit,deny);box.append(title,detail,actions);
      view={box,title,detail,permit,deny};
      permissionViews.set(requestID,view);area.append(box);changed=true;
    }
    const label=t("Запрос доступа: ","Permission request: ")+(entry.action||t("действие","action"));
    if(view.title.textContent!==label)view.title.textContent=label;
    if(view.detail.textContent!==entry.resource)view.detail.textContent=entry.resource;
    toggle(view.detail,!!entry.resource);view.detail.tabIndex=entry.resource.includes('\n')?0:-1;
    view.permit.disabled=view.deny.disabled=!!entry.busy;
  }
  for(const [requestID,view] of permissionViews)if(!visible.has(requestID)){
    view.box.remove();permissionViews.delete(requestID);changed=true;
  }
  if(changed)resizeFrom(area,before);
  renderToolState();
  const busy=$('running');
  if(hasPermissionRequest(x)){busy.dataset.active='false';toggle(busy,false);}
} 
function updateJump(){
  const any=$('messages').children.length>0;
  toggle($('jump-latest'),any&&!followScroll&&!$('chat').classList.contains('home'));
}

async function refreshSessions(r,quiet=true) {
  const x=map[r], epoch=++x.sessionLoads;
  try{
    const rows=listOf(await call(r,'sessions'),'sessions').map(asSession).filter(Boolean);
    if(epoch!==x.sessionLoads)return;
    const merged=new Map(rows.map(s=>[s.id,s]));
    for(const s of x.sessions)if(x.pending.has(s.id)&&!merged.has(s.id))merged.set(s.id,s);
    x.sessions=[...merged.values()];
    renderSessions();
    if(r===route)renderState();
    if($('history-box').open)renderHistoryResults();
  }catch(e){if(!quiet)notify(r,errorText(e),true);}
}
async function refreshMessages(r,id,quiet=true) {
  const x=map[r];
  const seq=(x.messageLoads.get(id)||0)+1;
  x.messageLoads.set(id,seq);
  try{
    const msgs=listOf(await call(r,'messages',{...(r==='local'?{sessionId:id}:{sessionID:id}),...projects.params(r,id)}),'messages').map(asMessage).filter(Boolean);
    if(x.messageLoads.get(id)!==seq)return;
    x.histories.set(id,msgs);
    if(!x.pending.has(id))x.streams.delete(id);
    if(r===route&&x.sessionID===id)scheduleRender();
  }catch(e){if(!quiet)notify(r,errorText(e),true);}
}
// A draft belongs to an engine/session. Choosing a different provider must not
// quietly send another project's unsent text or its existing conversation.
function draftKey(id){return id??scopeKey('draft',activeProject);}
function changeDraft(r,id,{carry=false,blank=false}={}){
  const x=map[r], previous=x.sessionID;
  if(id===previous&&!blank)return;
  const current=route===r?prompt.value:x.draft;
  if(previous!==id){
    if(current&&!carry)x.drafts.set(draftKey(previous),current);
    else x.drafts.delete(draftKey(previous));
    if(x.drafts.size>100)x.drafts.delete(x.drafts.keys().next().value);
  }
  x.sessionID=id;
  x.draft=blank?'':carry?current:x.drafts.get(draftKey(id))??'';
  if(route===r){prompt.value=x.draft;resizeInput();}
}
async function selectSession(r,id,{carry=false}={}){
  const x=map[r];if(!x||!projects.ready()||projects.belongs(r,id)!==activeProject)return;
  changeDraft(r,id,{carry});
  const bound=sessionModel(r,id);
  if(bound)x.selected=connectedModels(r,x.providers).find(m=>sameModel(m,bound))??null;
  followScroll=true;notify(r,'');
  if(r==='dsh'||r==='opencode'&&activeProject)x.nextMode=sessionOf(x)?.mode??'chat';
  if(r===route){renderSessions();renderMessages();}
  await Promise.all([refreshMessages(r,id,false),refreshUsage(r,id)]);
}
async function newSession(r=route,{carry=false,matches=()=>true}={}){
  if(!map[r]||!projects.ready())return null;
  const x=map[r];if(x.creating)return null;
  const previous=x.sessionID, projectId=activeProject;
  if(r==='dsh'&&directApi(x)&&projectId){notify(r,t('Для работы с проектом выбери OpenCode.','Choose OpenCode for project work.'),true);return null;}
  const stillCurrent=()=>route===r&&activeProject===projectId&&x.sessionID===previous&&matches();
  const wanted=namedMode(r,x);
  const fromSession=sessionOf(x), intended=fromSession?.mode==='project'?fromSession.workspace:x.workspaceChoice;
  const grant=r==='dsh'&&wanted==='project'&&x.workspaceGrants.has(intended)&&(!fromSession||fromSession.workspaceGranted)?intended:'';
  if(projectId&&r==='opencode'&&wanted==='project'&&
      (!projects.folderMatches(projectId,x.workspaceChoice)||!projects.folderMatches(projectId,x.workspace))){
    notify(r,t("Сначала подключи папку этого проекта для OpenCode.","Connect this project's folder for OpenCode first."),true);
    if(route===r)openMode('project');
    return null;
  }
  if(r==='dsh'&&wanted==='project'&&!grant){
    if(route===r)openMode('project');
    return null;
  }
  x.creating=true;renderState();
  try{
    if(!(await ensureReady(r))||!stillCurrent())return null;
    const params=r==='dsh'?{mode:wanted,...(grant?{workspace:grant}:{})}:r==='opencode'&&projectId?{mode:wanted,...(wanted==='project'?{workspace:x.workspaceChoice}:{})}:{};
    if(projectId)params.projectId=projectId;
    const created=await call(r,'newSession',params);
    const record=asSession(created?.session??created);
    if(!record)throw Error(t("Движок не вернул новую сессию","The engine did not return a new session"));
    if(projectId)projects.localBind(r,record.id,projectId,record.mode);
    x.sessions=[record,...x.sessions.filter(s=>s.id!==record.id)];
    if(!stillCurrent()){renderSessions();return null;}
    await selectSession(r,record.id,{carry});
    return record.id;
  }catch(e){notify(r,errorText(e),true);return null;}
  finally{x.creating=false;renderState();}
}

async function stopEngine(r=route){
  if(desk?.busy(r)){notify(r,t("сначала останови быстрый ответ в DeskMate","Stop the active DeskMate response first"),true);return;}
  if(!map[r])return;
  const x=map[r];
  if(x.pending.size){notify(r,t("Сначала останови текущий ответ","Stop the current response first"),true);return;}
  if(x.readyJob)await x.readyJob;
  x.explicitStop=true;
  try{setStatus(r,await call(r,'stop'));x.selected=null;if(r===route)renderState();}
  catch(e){notify(r,errorText(e),true);}
}
async function setup(r=route){
  if(!map[r])return;
  if(r==='local'){openLocal();return;}
  await ensureReady(r);
}
async function ensureReady(r){
  const x=map[r];
  if(x.status==='ready')return true;
  if(x.readyJob)return x.readyJob;
  if(r==='local'){openLocal();return false;}
  x.readyJob=(async()=>{
    x.explicitStop=false;x.startup=true;notify(r,'');setStatus(r,{status:'starting',workspace:x.workspace});
    try{
      const result=await call(r,'start',r==='opencode'&&x.workspaceChoice?{workspace:x.workspaceChoice}:{});
      setStatus(r,result);
      if(x.status!=='ready')throw Error(x.error||t("движок не подтвердил готовность","The engine did not report it was ready"));
      void refreshSessions(r);if(r==='dsh')void primeDshModels();return true;
    } catch(e) {setStatus(r,{status:'error',error:errorText(e),workspace:x.workspace});return false;}
    finally{x.startup=false;x.readyJob=null;if(r===route){renderState();if($('chat').classList.contains('home'))renderWelcome();}}
  })();
  return x.readyJob;
}
function connectedModels(r,providers){
  return providers.filter(p=>p.connected===true||r==='local'&&p.connected!==false)
    .flatMap(p=>p.models.filter(m=>m.providerID===p.id));
}
function sameModel(a,b){
  return !!a&&!!b&&a.id===b.id&&a.providerID===b.providerID;
}
function bindingsFor(r){
  if(!modelBindings.has(r)){
    const bindings=new Map();
    if(r!=='local')try{
      const rows=JSON.parse(revisionPref('session-models-'+r)??'[]');
      for(const row of Array.isArray(rows)?rows.slice(-512):[]){
        if(!Array.isArray(row)||row.length!==3||!row.every(v=>typeof v==='string'&&v.length>0&&v.length<=240))continue;
        const [id,providerID,modelID]=row;
        bindings.set(id,{providerID,id:modelID});
      }
    }catch{}
    modelBindings.set(r,bindings);
  }
  return modelBindings.get(r);
}
function sessionModel(r,id=map[r]?.sessionID){
  return r==='local'||!id?null:bindingsFor(r).get(id)??null;
}
function bindSessionModel(r,id,model){
  if(r==='local'||!id||[id,model.providerID,model.id].some(v=>typeof v!=='string'||!v||v.length>240))return;
  const bindings=bindingsFor(r);
  bindings.delete(id);
  bindings.set(id,{providerID:model.providerID,id:model.id});
  if(bindings.size>512)bindings.delete(bindings.keys().next().value);
  savePref('relay-r12-session-models-'+r,JSON.stringify([...bindings].map(([key,m])=>[key,m.providerID,m.id])));
}
function savedModel(r,models){
  const pref=revisionPref('model-'+r);
  if(!pref)return null;
  if(pref.startsWith('[')){
    try{const [providerID,id]=JSON.parse(pref);return models.find(m=>m.providerID===providerID&&m.id===id)??null;}catch{return null;}
  }
  return models.find(m=>m.providerID+'/'+m.id===pref)??null;
}
async function fetchProviders(r,{force=false}={}){
  const x=map[r], epoch=x.modelEpoch??0;
  if(x.status!=='ready')return [];
  if(x.modelJob?.epoch===epoch)return x.modelJob.promise;
  if(!force&&x.catalogEpoch===epoch)return x.providers;
  const promise=(async()=>{
    try{
      const providers=asProviders(await call(r,'providers'));
      if(x.status!=='ready'||(x.modelEpoch??0)!==epoch)return [];
      x.providers=providers;x.catalogEpoch=epoch;
      const models=connectedModels(r,providers);
      const bound=sessionModel(r);
      x.selected=bound?models.find(m=>sameModel(m,bound))??null:
        models.find(m=>sameModel(m,x.selected))??savedModel(r,models)??(r!=='opencode'?models[0]??null:null);
      if(route===r)renderState();
      catalog.update();
      return providers;
    }catch(e){
      if(x.status==='ready'&&(x.modelEpoch??0)===epoch){
        x.providers=[];x.catalogEpoch=null;x.selected=null;
        if(r===route)renderState();
        catalog.update();
      }
      throw e;
    }
  })();
  x.modelJob={epoch,promise};
  try{return await promise;}finally{if(x.modelJob?.promise===promise)x.modelJob=null;}
}
async function primeDshModels(){
  try{await fetchProviders('dsh');}catch{}
}
async function catalogProviders(r,{explicit=false}={}){
  const x=map[r];
  if(x.status==='unknown')await refreshStatus(r);
  if(x.readyJob)await x.readyJob;
  if(r==='opencode'&&directApi(map.dsh)&&!explicit&&route!=='opencode'&&x.status!=='ready')return;
  if(x.status!=='ready'&&r!=='local'){
    if(explicit||!x.explicitStop&&x.status!=='error'&&(r==='opencode'||autostart)){
      if(!await ensureReady(r))throw Error(x.error||t("Не удалось запустить ","Could not start ")+engineLabel(r)+'.');
    }else if(x.status==='error')throw Error(x.error||t("Не удалось получить модели ","Could not load models for ")+engineLabel(r)+'.');
  }
  // Local model loading is an explicit, separate file-picker gesture.
  if(x.status==='ready')await fetchProviders(r,{force:true});
}
async function selectCatalogModel(r,model){
  const from=active(),target=map[r],cross=r!==route;
  const selected=connectedModels(r,target.providers).find(m=>sameModel(m,model));
  if(!selected||target.status!=='ready')throw Error(t("Модель больше недоступна. Обнови список.","Model no longer available. Refresh the list."));
  if(from?.submitting||from?.creating||from?.permissionUpdating||target.submitting||target.creating||target.permissionUpdating)
    throw Error(t("Дождись завершения текущего действия.","Wait for the current action to finish."));
  const priorModel=sessionModel(r)??target.selected;
  const otherProvider=!cross&&!!target.sessionID&&priorModel?.providerID!==selected.providerID;
  if((cross||otherProvider)&&(from?.pending.size||target.pending.size))
    throw Error(t("Дождись текущего ответа или останови его.","Wait for the current response or stop it."));
  target.selected=selected;
  if(r!=='local')savePref('relay-r12-model-'+r,JSON.stringify([selected.providerID,selected.id]));
  if(cross||otherProvider){
    const priorSession=!!from?.sessionID;
    const carry=cross&&from&&!priorSession&&(route!=='dsh'||dshMode(from)==='chat')&&
      !target.draft&&(r!=='opencode'||!target.workspaceChoice)?prompt.value:'';
    changeDraft(r,null,{blank:true});
    target.scroll=0;followScroll=true;
    if(carry)target.draft=carry;
    if(r==='dsh'||r==='opencode'&&activeProject)target.nextMode='chat';
    if(cross)await switchRoute(r);else {renderSessions();renderMessages();}
    if(priorSession)notify(r,t("Выбрано для нового чата. Предыдущий сохранён в списке.","Selected for a new chat. The previous chat is still in the list."));
  }else {
    if(target.sessionID)bindSessionModel(r,target.sessionID,selected);
    renderState();
  }
  return true;
}
async function refreshStatus(r) {
  const x=map[r], epoch=x.statusEpoch??0, seq=(x.statusSeq??0)+1;
  x.statusSeq=seq;
  const still=()=>x.statusSeq===seq&&(x.statusEpoch??0)===epoch;
  try{
    const raw=await call(r,'status');
    if(still()){
      setStatus(r,raw);
      if(x.status==='ready'||r==='local')void refreshSessions(r);
      if(x.status==='ready'&&!x.selected&&!x.startup&&(r!=='opencode'||revisionPref('model-'+r)))
        void fetchProviders(r).catch(()=>{});
      if(r===route&&$('chat').classList.contains('home'))renderWelcome();
    }
    return true;
  }catch(e){if(still())setStatus(r,{status:'error',error:errorText(e)});return false;}
}
async function connectProjectFolder(){
  const id=activeProject;
  if(!id)return;
  if(route!=='opencode')await switchRoute('opencode');
  if(id===activeProject)await pickProjectOpenCodeWorkspace(id);
}
async function pickProjectOpenCodeWorkspace(projectId){
  const r='opencode',x=map[r],project=projects.get(projectId);
  if(!project||route!==r||activeProject!==projectId)return;
  if(!project.workspace){projects.open(projectId);return;}
  if(x.choosingFolder||x.creating||x.submitting)return;
  const busy=()=>x.pending.size||desk?.busy(r)||x.startup||['starting','stopping'].includes(x.status);
  if(busy()){notify(r,t("Заверши текущий ответ OpenCode, прежде чем менять папку.","Finish the current OpenCode response before changing folders."),true);return;}
  x.choosingFolder=true;
  const still=()=>route===r&&activeProject===projectId;
  try{
    const path=await native('pick_path',{kind:'workspace'});
    if(typeof path!=='string'||!path||!still())return;
    if(!projects.folderMatches(projectId,path)){
      notify(r,t("Выбери папку, указанную в настройках проекта.","Choose the folder specified in project settings."),true);return;
    }
    if(busy()){notify(r,t("Заверши текущий ответ OpenCode, прежде чем менять папку.","Finish the current OpenCode response before changing folders."),true);return;}
    if(x.status==='ready'&&!projects.folderMatches(projectId,x.workspace)){
      await stopEngine(r);if(x.status!=='stopped'||!still())return;
    }
    x.workspaceChoice=path;x.workspaceGrants.add(path);
    if(!sessionOf(x)||sessionOf(x).mode!=='project')changeDraft(r,null);
    x.nextMode='project';
    if(!(await ensureReady(r))||!still())return;
    if(!projects.folderMatches(projectId,x.workspace))throw Error(t("OpenCode не открыл папку этого проекта.","OpenCode did not open this project's folder."));
    await refreshSessions(r);
    notify(r,'');renderSessions();renderMessages();prompt.focus({preventScroll:true});
  }catch(e){if(still())notify(r,errorText(e),true);}
  finally{x.choosingFolder=false;}
}
function openOpenCodeMode(preferred){
  const x=map.opencode, dialog=$('mode-picker'), box=$('mode-options'), scope=activeProject;
  const chat=btn('',()=>{
    dialog.close();
    if(route!=='opencode'||activeProject!==scope)return;
    if(dshMode(x)!=='chat'){changeDraft('opencode',null);x.nextMode='chat';renderSessions();renderMessages();}
    prompt.focus({preventScroll:true});
  },'mode-row');
  chat.append(node('strong','',t("Вопрос","Ask")),node('span','',t("Без инструментов и доступа к рабочей папке.","No tools or access to the working folder.")));
  const files=btn('',()=>{
    dialog.close();
    if(route!=='opencode'||activeProject!==scope)return;
    if(dshMode(x)==='project'&&projects.folderMatches(scope,x.workspaceChoice)&&projects.folderMatches(scope,x.workspace)){
      prompt.focus({preventScroll:true});return;
    }
    void pickProjectOpenCodeWorkspace(scope);
  },'mode-row');
  files.append(node('strong','',t("Файлы","Files")),node('span','',t("Подключить папку проекта через системный диалог.","Connect the project folder using the system dialog.")));
  (dshMode(x)==='project'?files:chat).setAttribute('aria-current','true');
  const folder=projects.get(scope)?.workspace;
  box.replaceChildren(chat,files,node('p','mode-privacy',t("Права задаются для каждого чата. При смене папки OpenCode перезапускается только после явного выбора.","Permissions are per chat. OpenCode restarts for a different folder only after you choose it.")),
    ...(folder?[node('p','mode-path',folder)]:[]));
  modal(dialog);((preferred??dshMode(x))==='project'?files:chat).focus();
}
async function pickWorkspace(){
  const x=map.opencode;
  try{
    if(x.pending.size||desk?.busy('opencode')){notify('opencode',t("Сначала останови текущий ответ","Stop the current response first"),true);return;}
    const before=x.status;
    if(before==='starting'||before==='stopping'){notify('opencode',t("Дождись завершения запуска или остановки","Wait for startup or shutdown to finish"),true);return;}
    const path=await native('pick_path',{kind:'workspace'});
    if(typeof path!=='string'||!path||path===x.workspace)return;
    if(x.pending.size||desk?.busy('opencode')||['starting','stopping'].includes(x.status)){
      notify('opencode',t("Рабочая папка не изменена: движок занят","Folder unchanged: the engine is busy"),true);return;
    }
    if(x.status==='ready'){await stopEngine('opencode');if(x.status!=='stopped')return;}
    changeDraft('opencode',null,{blank:true});x.workspace=x.workspaceChoice=path;x.sessions=[];x.selected=null;notify('opencode','');
    if(route==='opencode'){renderSessions();renderMessages();}
    await ensureReady('opencode');
  }catch(e){notify('opencode',errorText(e),true);}
}
function startDshDraft(mode,workspace=''){
  const x=map.dsh;
  changeDraft('dsh',null);x.nextMode=mode;
  if(workspace){x.workspaceChoice=workspace;x.workspaceGrants.add(workspace);}
  if(route==='dsh'){followScroll=true;notify('dsh','');renderSessions();renderMessages();prompt.focus({preventScroll:true});}
}
async function pickDshWorkspace(bind=false){
  const x=map.dsh, previous=bind?sessionOf(x):null, projectId=activeProject;
  if(projectId&&!projects.get(projectId)?.workspace){projects.open(projectId);return;}
  if(bind&&previous?.mode!=='project')return;
  if(x.choosingFolder||x.creating)return;
  x.choosingFolder=true;
  try{
    const path=await native('pick_path',{kind:'workspace'});
    if(typeof path!=='string'||!path||activeProject!==projectId)return;
    if(projectId&&!projects.folderMatches(projectId,path)){
      notify('dsh',t("Выбери папку, указанную в настройках проекта.","Choose the folder specified in project settings."),true);return;
    }
    if(bind){
      if(route!=='dsh'||x.sessionID!==previous.id)return;
      const answer=await call('dsh','bindWorkspace',{sessionID:previous.id,workspace:path,...projects.params('dsh',previous.id)});
      const value=answer?.session??answer;
      const current=asSession({...previous,...value,workspace:value?.workspace??path});
      if(!current?.workspaceGranted)throw Error(t("Доступ к папке не подтверждён","Folder access was not confirmed"));
      x.sessions=x.sessions.map(s=>s.id===previous.id?current:s);
      x.workspaceChoice=path;x.workspaceGrants.add(path);x.nextMode='project';
      if(route==='dsh'){notify('dsh','');renderSessions();renderState();prompt.focus({preventScroll:true});}
    }else if(route==='dsh'){
      startDshDraft('project',path);
    }
  }catch(e){notify('dsh',errorText(e),true);}
  finally{x.choosingFolder=false;}
}
function openMode(preferred){
  if(route==='opencode'&&activeProject){openOpenCodeMode(preferred);return;}
  if(route!=='dsh'||directApi(map.dsh))return;
  const x=map.dsh, current=sessionOf(x), currentMode=dshMode(x), dialog=$('mode-picker'), container=$('mode-options');
  const chat=btn('',()=>{
    dialog.close();
    if(currentMode!=='chat')startDshDraft('chat');
    else prompt.focus({preventScroll:true});
  },'mode-row');
  chat.append(node('strong','',t("Вопрос","Ask")),node('span','',t("Без доступа к рабочей папке.","No access to the working folder.")));
  const project=btn('',()=>{
    dialog.close();
    if(current?.mode==='project'&&!current.workspaceGranted)void pickDshWorkspace(true);
    else if(current?.mode==='project'||currentMode==='project'&&x.workspaceChoice)prompt.focus({preventScroll:true});
    else void pickDshWorkspace(false);
  },'mode-row');
  project.append(node('strong','',current?.mode==='project'&&!current.workspaceGranted?t("Подключить папку проекта","Connect project folder"):activeProject?t("Файлы","Files"):t("Проект","Project")),
    node('span','',t("Модель работает только с файлами и папками выбранного проекта.","The model can work only within the selected project folder.")));
  if(currentMode==='chat')chat.setAttribute('aria-current','true');
  else project.setAttribute('aria-current','true');
  const privacy=node('p','mode-privacy',t("Прочитанные данные может получить выбранный провайдер. Права на изменения задаются для каждой сессии.","The selected provider can receive file contents. Editing permissions are set per session."));
  container.replaceChildren(chat,project,privacy);
  if(currentMode==='project'){
    const path=current?.workspace||x.workspaceChoice;
    if(path)container.append(node('p','mode-path',path));
    const another=btn(t("Другая папка / новая сессия","Different folder / new session"),()=>{dialog.close();void pickDshWorkspace(false);},'inline-button');
    container.append(another);
  }
  modal(dialog);
  ((preferred??currentMode)==='project'?project:chat).focus();
}

function openLocal(){
  modal($('local-config'));updateLocalPicker();renderLocalSummary();
}
function updateLocalPicker(){
  $('local-exe-name').textContent=filename(localFiles.executable)||t("Выбрать .exe","Choose .exe");
  $('local-gguf-name').textContent=filename(localFiles.modelPath)||t("Выбрать файл","Choose file");
  $('local-exe').title=localFiles.executable||'';
  $('local-gguf').title=localFiles.modelPath||'';
  $('local-mmproj-name').textContent=filename(localFiles.mmprojPath)||t("необязательно","optional");
  $('local-mmproj').title=localFiles.mmprojPath||'';
  toggle($('local-mmproj-clear'),!!localFiles.mmprojPath);
  for(const id of ['local-exe','local-gguf','local-mmproj','local-mmproj-clear'])$(id).disabled=!!map.local.startup;
  $('local-start').disabled=!localFiles.executable||!localFiles.modelPath||map.local.startup;
}
function renderLocalSummary(){toggle($('local-status'),false);}
function showLocalStatus(message){$('local-status').textContent=message;toggle($('local-status'),!!message);}
async function pickLocal(pathKey,kind){
  try{const p=await native('pick_path',{kind});if(typeof p==='string'&&p){localFiles[pathKey]=p;updateLocalPicker();renderLocalSummary();}}
  catch(e){showLocalStatus(errorText(e));}
}
async function startLocal(){
  const x=map.local;if(x.startup||!localFiles.executable||!localFiles.modelPath)return;
  const {executable,modelPath,mmprojPath}=localFiles;
  if(x.pending.size){showLocalStatus(t("Сначала останови текущий ответ","Stop the current response first"));return;}
  x.startup=true;updateLocalPicker();showLocalStatus(t("Загружаю модель в память…","Loading model into memory…"));
  try{
    if(x.status==='ready'){await stopEngine('local');if(x.status!=='stopped')return;}
    setStatus('local',await call('local','start',{executable,modelPath,...(mmprojPath?{mmprojPath}:{})}));
    if(x.status!=='ready')throw Error(x.error||t("llama-server не подтвердил готовность","llama-server did not report it was ready"));
    await fetchProviders('local',{force:true});
    $('local-config').close();
    // The newly loaded model is immediately available in the common picker.
    if(route!=='local')catalog.show('models');
    notify('local','');if(route==='local'){renderState();if($('chat').classList.contains('home'))renderWelcome();}
    void refreshSessions('local');
  }catch(e){showLocalStatus(errorText(e));}
  finally{x.startup=false;updateLocalPicker();if(route==='local')renderState();}
}


let lastPromptID=0;
async function sendPrompt(){
  const r=route,x=active();if(!x||!projects.ready()||x.submitting||x.permissionUpdating||desk?.busy(r))return;
  if(r==='dsh'&&directApi(x)&&activeProject){notify(r,t('Для работы с проектом выбери OpenCode.','Choose OpenCode for project work.'),true);return;}
  const raw=prompt.value, text=raw.trim();
  if(!text)return;
  const selectedSession=x.sessionID, projectId=activeProject;
  if(selectedSession&&projects.belongs(r,selectedSession)!==projectId)return;
  const grantScope=()=>r==='dsh'?JSON.stringify([dshMode(x),
    dshMode(x)==='project'?(sessionOf(x)?.workspace||x.workspaceChoice):''])
    :r==='opencode'?JSON.stringify([activeProject?dshMode(x):'',x.workspaceChoice]):'';
  const scopeBefore=grantScope();
  const canSend=(id=selectedSession)=>route===r&&activeProject===projectId&&x.sessionID===id&&grantScope()===scopeBefore&&prompt.value===raw;
  if(selectedSession&&x.pending.has(selectedSession))return;
  if(r==='dsh'&&sessionOf(x)?.mode==='project'&&!sessionOf(x).workspaceGranted){openMode('project');return;}
  if(projectId&&r==='opencode'&&dshMode(x)==='project'&&!projects.folderMatches(projectId,x.workspace)){
    openMode('project');return;
  }
  if(text.length>50000){notify(r,t("запрос длиннее 50 000 символов","Prompt exceeds 50,000 characters"),true);return;}
  x.submitting=true;$('send').disabled=true;
  let id, job;
  try{
    if(!(await ensureReady(r))||!canSend())return;
    if(!x.selected)await fetchProviders(r);
    if(!canSend())return;
    const model=x.selected,bound=sessionModel(r,selectedSession);
    if(!model||bound&&bound.providerID!==model.providerID){
      catalog.show('models',bound?t("Прежняя модель недоступна. Выбери модель для этого чата.","The previous model is unavailable. Select a model for this chat."):'',{origin:'model'});
      return;
    }
    const effortArgs=effort.payload(r,model);
    id=selectedSession??await newSession(r,{matches:()=>canSend(),carry:true});
    if(!id||!canSend(id)||x.pending.has(id))return;
    bindSessionModel(r,id,model);
    job={token:++lastPromptID,text,historyCount:(x.histories.get(id)??[]).length,started:Date.now(),aborting:false};
    x.pending.set(id,job);
    x.toolTrail.delete(id);
    x.streams.delete(id);
    if(x.draft===raw)x.draft='';
    x.drafts.delete(id);
    if(route===r&&prompt.value===raw){prompt.value='';resizeInput();}
    notify(r,'');
    if(route===r&&x.sessionID===id){followScroll=true;renderMessages();prompt.focus({preventScroll:true});}
    const params=r==='local'?{sessionId:id,text,...effortArgs}:{sessionID:id,text,model:{providerID:model.providerID,modelID:model.id,...effortArgs}};
    if(projectId)params.projectId=projectId;
    const answer=await call(r,'prompt',params);
    if(answer?.error)notify(r,String(answer.error),true);
    if(r==='local')finish(r,id,job);
    else if(answer?.accepted!==true){
      if(answer?.message)finish(r,id,job);
      else if(answer?.accepted===false)throw Error(t("движок не принял запрос","The engine rejected the request"));
    }
  }catch(e){
    if(id&&job)finish(r,id,job);
    if(id&&!x.drafts.has(id))x.drafts.set(id,raw);
    if(activeProject===projectId&&x.sessionID===(id??selectedSession)&&!x.draft){
      x.draft=raw;if(route===r&&!prompt.value){prompt.value=raw;resizeInput();}
    }
    notify(r,errorText(e),true);
  }finally{x.submitting=false;if(route===r)renderState();}
}
function finish(r,id,job){
  const x=map[r];
  if(job&&x.pending.get(id)!==job)return;
  x.pending.delete(id);
  x.toolTrail.delete(id);
  for(const [key,p] of x.permissions)if(p.sessionID===id)x.permissions.delete(key);
  if(r===route&&x.sessionID===id)scheduleRender();
  void refreshMessages(r,id);
  void refreshSessions(r);
  void refreshUsage(r,id);
}
async function abort(){
  const r=route,x=active(),id=x?.sessionID;
  if(!id)return;
  const job=x.pending.get(id);
  if(!job||job.aborting)return;
  job.aborting=true;renderState();
  try{
    const response=await call(r,'abort',{...(r==='local'?{sessionId:id}:{sessionID:id}),...projects.params(r,id)});
    if(response?.stopped!==false&&response?.aborted!==false){finish(r,id,job);notify(r,t("ответ остановлен","Response stopped"));}
  } catch(e){notify(r,errorText(e),true);}
  finally{job.aborting=false;if(route===r)renderState();}
}
function putStream(r,id,event,deltaMode){
  const x=map[r];if(!id||!x.pending.has(id))return;
  const bucket=x.streams.get(id)??new Map();
  x.streams.set(id,bucket);
  const key=String(event.messageID??event.messageId??event.message?.id??'live');
  const current=bucket.get(key)??{id:key,role:'assistant',text:''};
  if(deltaMode){
    const delta=event.delta??event.text;
    if(typeof delta==='string' && current.text.length+delta.length<=450000)current.text+=delta;
    bucket.set(key,current);
  }else{
    const msg=asMessage(event.message??event);
    if(msg?.role==='assistant')bucket.set(key,msg);
  }
  if(r===route&&x.sessionID===id)scheduleRender();
}
function handleEvent(evt){
  desk?.event(evt);
  const {engine:r,type,data}=evt??{};
  if(r==='freefall'){ff.event({type,data});return;}
  const x=map[r];if(!x||!data)return;
  const id=data.sessionID??data.sessionId??data.session?.id;
  if(type==='status')setStatus(r,data);
  if(type==='inference-progress'&&r==='local'&&x.pending.has(id)){
    const progress=inferenceProgress(data.inference);
    if(progress){x.pending.get(id).inference=progress;if(route===r&&x.sessionID===id)renderState();}
  }
  if(type==='text'||type==='delta'||type==='text-delta')putStream(r,id,data,true);
  if(type==='message')putStream(r,id,data,false);
  if((type==='idle'||type==='done')&&typeof id==='string'&&x.pending.has(id))finish(r,id);
  if(type==='error'){
    if(typeof id==='string'&&x.pending.has(id))finish(r,id);
    if(!id||id===x.sessionID)notify(r,errorText(data.message??data.error),true);
  }
  if(type==='permission'&&['opencode','dsh'].includes(r)&&typeof id==='string'&&typeof data.requestID==='string'){
    const limit=r==='dsh'?12288:3200, previous=x.permissions.get(data.requestID);
    x.permissions.set(data.requestID,{sessionID:id,requestID:data.requestID,busy:previous?.sessionID===id&&!!previous.busy,
      action:toolAction(data.action),resource:([compactDetail(data.resource,limit),compactDetail(data.detail,limit)].filter((v,i,a)=>v&&a.indexOf(v)===i).join('\n')).slice(0,limit)});
    if(route===r&&x.sessionID===id)renderPermissions();
  }
  if((type==='tool'||type==='tool-status')&&x.pending.has(id)){
    const state=String(data.status??'');
    if(['running','done','blocked','error'].includes(state)){
      x.toolTrail.set(id,{action:toolAction(data.action??data.name),detail:compactDetail(data.detail??data.resource),status:state});
      if(route===r&&x.sessionID===id)renderToolState();
    }
  }
}
function toolAction(value){
  const action=String(value??'').slice(0,100);
  const labels={read:t("Чтение файла","Reading file"),read_file:t("Чтение файла","Reading file"),list:t("Список файлов","Listing files"),list_files:t("Список файлов","Listing files"),
    write:t("Запись файла","Writing file"),write_file:t("Запись файла","Writing file"),create_file:t("Создание файла","Creating file"),edit:t("Изменение файла","Editing file"),edit_file:t("Изменение файла","Editing file"),
    create_directory:t("Создание папки","Creating folder"),create_folder:t("Создание папки","Creating folder"),move_directory:t("Перемещение папки","Moving folder"),move_folder:t("Перемещение папки","Moving folder"),move_or_rename_folder:t("Перенос или переименование папки","Moving or renaming folder"),rename_directory:t("Переименование папки","Renaming folder"),rename_folder:t("Переименование папки","Renaming folder"),
    delete_directory:t("Удаление папки","Deleting folder"),delete_folder:t("Удаление папки","Deleting folder"),delete_empty_directory:t("Удаление пустой папки","Deleting empty folder"),delete_empty_folder:t("Удаление пустой папки","Deleting empty folder"),delete_file:t("Удаление файла","Deleting file"),
    request_public_forecast:t("Запрос прогноза погоды","Requesting weather forecast")};
  const key=action.toLowerCase().replace(/ +/g,'_');
  return Object.hasOwn(labels,key)?labels[key]:key==='list_directory'?labels.list:/[А-Яа-яЁё]/u.test(action)?action:t("Действие с проектом","Project action");
}

async function switchRoute(requested){
  const next=requested==='chat'?lastChat:requested;
  if(!Object.hasOwn(engines,next))return;
  if(next===route){closeRailOverlay();if(active())workspaceView.showAssistant();return;}
  if(active()){active().draft=prompt.value;active().scroll=log.scrollTop;}
  if(route==='freefall')ff.leave();
  route=next;if(next==='opencode'||next==='dsh'){lastChat=next;savePref('relay-r12-engine',next);}
  closeRailOverlay();closeComposerMenu();followScroll=true;
  renderSessions();
  if(active()){
    prompt.value=active().draft;resizeInput();renderMessages();workspaceView.showAssistant();
    if(active().scroll>0)log.scrollTop=active().scroll;
    if(active().status!=='starting')void refreshStatus(route);
  }else{renderState();await ff.refresh();}
}
async function freshChat(){
  if(!active())await switchRoute('chat');
  const x=active();if(!x||!projects.ready()||x.creating)return;
  changeDraft(route,null,{blank:true});x.scroll=0;
  if(route==='dsh'||route==='opencode'&&activeProject)x.nextMode='chat';
  prompt.value='';followScroll=true;closeRailOverlay();workspaceView.showAssistant();
  notify(route,'');renderSessions();renderMessages();resizeInput();prompt.focus({preventScroll:true});
}
async function workspaceCommand(){
  if(!['opencode','dsh'].includes(route))await switchRoute(lastChat);
  if(route==='dsh'&&directApi(map.dsh)){closeRailOverlay();await switchRoute('opencode');if(activeProject)openMode('project');else await pickWorkspace();return;}
  if(route==='dsh'){closeRailOverlay();openMode('project');return;}
  if(route==='opencode'&&activeProject){closeRailOverlay();openMode('project');return;}
  if(route==='opencode')await pickWorkspace();
}
for(const id of ['mode-picker','permission-mode-box']){
  $(id).addEventListener('keydown',e=>{
    if(!['ArrowDown','ArrowUp'].includes(e.key))return;
    const rows=[...$(id).querySelectorAll('button.mode-row')];
    if(!rows.length)return;
    e.preventDefault();const step=e.key==='ArrowDown'?1:-1;
    rows[(rows.indexOf(document.activeElement)+step+rows.length)%rows.length].focus();
  });
}

const actions=()=>[
  ...workspaceView.paletteActions(),
  ...(route==='freefall'?[]:[
    [t("Новый чат","New chat"),'Ctrl+N',()=>freshChat(),'/new'],
    [t("Выбрать модель","Select model"),'Ctrl+M',()=>catalog.show('models','',{origin:'model'}),'/models'],
    [t("Провайдеры","Providers"),'',()=>openSettings('providers'),'/accounts'],
    ...(route==='local'?[[t("Открыть файл GGUF","Open GGUF file"),'',()=>openLocal(),'/gguf']]:
      [[t("Запустить движок","Start engine"),'',()=>setup(),'/start']]),
    ...(active()?.status==='ready'?[[t("Остановить движок","Stop engine"),'',()=>stopEngine(),'/stop']]:[])
  ]),
  ...(route==='dsh'&&!directApi(map.dsh)?[[t("Режим DeepSeek","DeepSeek mode"),'',()=>openMode(),'/mode']]:[]),
  [t("Открыть рабочую папку","Open working folder"),'',()=>workspaceCommand(),'/folder'],
  [t("Открыть ассистента","Show assistant"),'',()=>switchRoute('chat'),'/chat'],
  ...(route==='freefall'?[]:[[t("Freefall: помощь по экрану","Freefall: visual help"),'',()=>switchRoute('freefall'),'/freefall']]),
  [t("Открыть DeskMate","Open DeskMate"),t("Ctrl+Shift+Пробел","Ctrl+Shift+Space"),openDeskMate,'/desk'],
  [t("Перейти в локальные модели","Go to local models"),'',()=>switchRoute('local'),'/local'],
  [t("Использовать OpenCode","Use OpenCode"),'',()=>switchRoute('opencode'),'/opencode'],
  [t("Использовать DeepSeek","Use DeepSeek"),'',()=>switchRoute('dsh'),'/deepseek'],
  [t("Поиск чатов","Search chats"),'Ctrl+K',()=>openHistory(),'/search'],
  [t("Настройки","Settings"),'Ctrl+,',()=>openSettings(),'/settings'],
  [t("Сменить тему","Toggle theme"),'',()=>flipTheme(),'/theme']
];
let commands=[], commandIndex=0;
function renderPalette(){
  const search=$('palette-search').value.toLocaleLowerCase().trim();
  commands=actions().filter(x=>(x[0]+' '+x[3]).toLocaleLowerCase().includes(search));
  commandIndex=Math.max(0,Math.min(commandIndex,commands.length-1));
  const rows=commands.map((a,i)=>{
    const row=btn(a[0],()=>runCommand(i),'palette-row'+(i===commandIndex?' selected':''));
    row.id='cmd-'+i;
    if(a[1])row.append(node('kbd','',a[1]));
    return row;
  });
  const list=$('palette-list');
  list.replaceChildren(...(rows.length?rows:[node('p','session-empty',t("нет таких команд","No matching commands"))]));
  if(rows.length)$('palette-search').setAttribute('aria-activedescendant','cmd-'+commandIndex);
  else $('palette-search').removeAttribute('aria-activedescendant');
}
function openPalette(){
  closeRailOverlay();closeComposerMenu();$('palette-search').value='';commandIndex=0;renderPalette();modal(palette);$('palette-search').focus();
}
function runCommand(i){
  if(!commands[i])return;
  const run=commands[i][2];palette.close();
  Promise.resolve().then(run).catch(e=>{if(active())notify(route,errorText(e),true);});
}
$('palette-search').addEventListener('input',()=>{commandIndex=0;renderPalette();});
palette.addEventListener('keydown',e=>{
  if(!['ArrowDown','ArrowUp','Enter'].includes(e.key))return;
  if(e.target!==$('palette-search')&&e.key==='Enter')return;
  e.preventDefault();
  if(e.key==='Enter')runCommand(commandIndex);
  else if(commands.length){commandIndex=(commandIndex+(e.key==='ArrowDown'?1:-1)+commands.length)%commands.length;renderPalette();$('cmd-'+commandIndex)?.scrollIntoView({block:'nearest'});}
});
let historyIndex=0,historyButtons=[],historyArchive=false,archiveSeq=0,archiveLoading=false,archiveError='',managedChat=null,managementBusy=false;

function sessionWithActions(row,r,session,origin){
  const wrapper=node('div','session-item '+(origin==='history'?'history-item':''));
  if(session.archived)wrapper.dataset.archived='true';
  const actions=btn('',()=>openChatManagement(r,session,origin),'session-actions icon');
  const label=t('Действия с чатом: ','Chat actions: ')+session.title;
  actions.setAttribute('aria-label',label);actions.title=label;
  actions.append(icon('more'));
  row.addEventListener('contextmenu',ev=>{ev.preventDefault();openChatManagement(r,session,origin);});
  wrapper.append(row,actions);return wrapper;
}
function currentManaged(){
  const m=managedChat;if(!m)return null;
  const x=map[m.r];
  return [...x.sessions,...x.archivedSessions].find(s=>s.id===m.id)??m.session;
}
function manageStatus(text='',bad=false){
  const el=$('chat-management-status');el.textContent=text;el.classList.toggle('error',bad);toggle(el,!!text);
}
function manageButtons(){
  const s=currentManaged(),busy=managementBusy,blocked=!s||map.dsh.pending.size>0||map.dsh.backendBusy||map.dsh.submitting;
  const input=$('chat-management-name');
  $('chat-management-rename').disabled=busy||blocked||!input.value.trim()||input.value.trim()===s?.title;
  $('chat-management-archive').disabled=busy||blocked;
  $('chat-management-text').disabled=busy||blocked;
  $('chat-management-json').disabled=busy||blocked;
  input.disabled=busy||blocked;
  $('chat-management').querySelector('[data-dismiss=chat-management]').disabled=busy;
  if(s)$('chat-management-archive-label').textContent=s.archived?t('Восстановить чат','Restore chat'):t('Архивировать чат','Archive chat');
}
function openChatManagement(r,s,origin){
  if(!directChat(r,s)||managementBusy)return;
  managedChat={r,id:s.id,session:s,origin};
  $('chat-management-title').textContent=t('Управление чатом','Manage chat');
  $('chat-management').querySelector('[data-dismiss=chat-management]').setAttribute('aria-label',t('Закрыть','Close'));
  $('chat-management-label').textContent=t('Название','Title');
  $('chat-management-rename').textContent=t('Сохранить','Save');
  $('chat-management-text-label').textContent=t('Экспорт в TXT','Export TXT');
  $('chat-management-json-label').textContent=t('Экспорт в JSON','Export JSON');
  $('chat-management-name').value=s.title;
  manageStatus(map.dsh.pending.size||map.dsh.backendBusy?t('Дождись завершения ответа.','Wait for the current response to finish.'):'');
  manageButtons();modal($('chat-management'));
  $('chat-management-name').focus({preventScroll:true});
}
async function refreshArchived(){
  if(!directApi(map.dsh)||activeProject)return;
  const seq=++archiveSeq;archiveLoading=true;archiveError='';renderHistoryResults();
  try{
    const rows=listOf(await call('dsh','sessions',{archived:true}),'sessions').map(asSession).filter(s=>s&&s.archived);
    if(seq===archiveSeq)map.dsh.archivedSessions=rows;
  }catch(e){if(seq===archiveSeq)archiveError=errorText(e);}
  finally{if(seq===archiveSeq){archiveLoading=false;renderHistoryResults();}}
}
async function updateManaged(method,args){
  const m=managedChat,s=currentManaged(),x=map.dsh;
  if(!m||!s||managementBusy||x.pending.size||x.backendBusy||x.submitting)return;
  if(method==='archiveSession'&&args.archived&&((x.sessionID===s.id?route==='dsh'?prompt.value:x.draft:x.drafts.get(draftKey(s.id)))||'').trim()){
    manageStatus(t('Отправь или очисти черновик перед архивированием.','Send or clear the draft before archiving.'),true);return;
  }
  managementBusy=true;manageButtons();manageStatus(t('Сохранение…','Saving…'));
  try{
    const result=asSession(await call('dsh',method,{sessionID:s.id,...args}));
    if(!result||result.id!==s.id)throw Error(t('Не удалось подтвердить изменение.','Could not confirm the change.'));
    ++x.sessionLoads;++archiveSeq;archiveLoading=false;
    x.sessions=x.sessions.filter(v=>v.id!==s.id);
    x.archivedSessions=x.archivedSessions.filter(v=>v.id!==s.id);
    (result.archived?x.archivedSessions:x.sessions).unshift(result);managedChat.session=result;
    if(result.archived&&x.sessionID===s.id){
      changeDraft('dsh',null,{blank:true});if(route==='dsh')renderMessages();
    }
    $('chat-management-name').value=result.title;
    renderSessions();renderState();renderHistoryResults();manageStatus(method==='renameSession'?t('Название сохранено.','Title saved.'):result.archived?t('Чат в архиве. Его можно восстановить.','Chat archived. You can restore it.'):t('Чат восстановлен.','Chat restored.'));
  }catch(e){manageStatus(errorText(e),true);}
  finally{managementBusy=false;manageButtons();}
}
async function exportManaged(format){
  const s=currentManaged(),x=map.dsh;if(!s||managementBusy||x.pending.size||x.backendBusy||x.submitting)return;
  managementBusy=true;manageButtons();manageStatus('');
  try{
    const r=await native('export_direct_chat',{sessionId:s.id,format});
    if(r?.saved===true)manageStatus(t('Экспорт сохранён: ','Export saved: ')+String(r.filename??''));
    else if(r?.cancelled!==true)throw Error(t('Не удалось подтвердить экспорт.','Could not confirm the export.'));
  }catch(e){manageStatus(errorText(e),true);}
  finally{managementBusy=false;manageButtons();}
}
$('chat-management-name').addEventListener('input',manageButtons);
$('chat-management-form').addEventListener('submit',ev=>{ev.preventDefault();void updateManaged('renameSession',{title:$('chat-management-name').value.trim()});});
$('chat-management-archive').addEventListener('click',()=>{const s=currentManaged();if(s)void updateManaged('archiveSession',{archived:!s.archived});});
$('chat-management-text').addEventListener('click',()=>void exportManaged('text'));
$('chat-management-json').addEventListener('click',()=>void exportManaged('json'));
$('chat-management').addEventListener('cancel',e=>{if(managementBusy)e.preventDefault();});
$('chat-management').addEventListener('close',()=>{if(managementBusy)return;const m=managedChat;managedChat=null;if(m?.origin==='history'){renderHistoryResults();modal($('history-box'));$('history-search').focus();}});
$('history-active').textContent=t('Чаты','Chats');$('history-archived').textContent=t('Архив','Archived');
$('history-active').addEventListener('click',()=>{historyArchive=false;historyIndex=0;renderHistoryResults();});
$('history-archived').addEventListener('click',()=>{historyArchive=true;historyIndex=0;void refreshArchived();});
function renderHistoryResults(){
  const input=$('history-search'),result=$('history-list'),q=input.value.trim().toLocaleLowerCase();
  const canArchive=directApi(map.dsh)&&!activeProject;
  if(!canArchive)historyArchive=false;
  toggle($('history-filters'),canArchive);
  $('history-active').setAttribute('aria-pressed',String(!historyArchive));
  $('history-archived').setAttribute('aria-pressed',String(historyArchive));
  const matches=(projects.ready()?(historyArchive?map.dsh.archivedSessions.map(session=>({r:'dsh',session})):chatRoutes.flatMap(r=>map[r].sessions.map(session=>({r,session})))):[])
    .filter(({r,session})=>projects.belongs(r,session.id)===activeProject)
    .filter(({r,session})=>!q||[session.title,engines[r].title,filename(session.workspace)].join(' ').toLocaleLowerCase().includes(q))
    .sort((a,b)=>sessionTime(b.session.updatedAt)-sessionTime(a.session.updatedAt)).slice(0,100);
  historyIndex=Math.max(0,Math.min(historyIndex,matches.length-1));
  historyButtons=matches.map(({r,session},i)=>{
    const row=btn('',async()=>{
      if(session.archived&&directChat(r,session)){openChatManagement(r,session,'history');return;}
      $('history-box').close();
      await openScopedSession(r,session.id);
    },'history-row'+(i===historyIndex?' keyboard-active':''));
    row.append(icon(session.mode==='project'?'folder':'chat'),node('span','history-name',session.title),node('small','',engines[r].title));
    return row;
  });
  const content=historyButtons.map((row,i)=>directChat(matches[i].r,matches[i].session)?sessionWithActions(row,matches[i].r,matches[i].session,'history'):row);
  const empty=historyArchive&&(archiveLoading||archiveError)?archiveError||t('Загрузка архива…','Loading archive…'):q?t('Ничего не найдено','No results'):historyArchive?t('Нет архивных чатов','No archived chats'):t('Здесь появятся сохранённые чаты','Saved chats will appear here');
  result.replaceChildren(...(content.length?content:[node('p','session-empty',empty)]));
}
function openHistory(){
  closeRailOverlay();closeComposerMenu();$('history-search').value='';historyIndex=0;historyArchive=false;
  renderHistoryResults();modal($('history-box'));$('history-search').focus();
  for(const r of chatRoutes)if(map[r].status==='ready'||r==='local')void refreshSessions(r);
}
$('history-search').addEventListener('input',()=>{historyIndex=0;renderHistoryResults();});
$('history-box').addEventListener('keydown',e=>{
  if(e.target!==$('history-search')||!historyButtons.length||e.isComposing)return;
  if(e.key==='Enter'){e.preventDefault();historyButtons[historyIndex]?.click();}
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault();historyIndex=(historyIndex+(e.key==='ArrowDown'?1:-1)+historyButtons.length)%historyButtons.length;
    renderHistoryResults();historyButtons[historyIndex]?.scrollIntoView({block:'nearest'});
  }
});
function closeComposerMenu({focus=false}={}){
  if(!composeMenuOpen)return;
  composeMenuOpen=false;toggle($('compose-menu'),false);
  $('compose-more').setAttribute('aria-expanded','false');
  if(focus)$('compose-more').focus({preventScroll:true});
}
// The IDE composer is always at the bottom, including a new conversation.
// Anchor the menu outside the chat's clipping/size-container context.
function positionComposerMenu(){
  if(!composeMenuOpen)return;
  const anchor=$('compose-more'),menu=$('compose-menu');
  if(!anchor.getClientRects().length){closeComposerMenu();return;}
  const r=anchor.getBoundingClientRect(),vp=window.visualViewport;
  const left=vp?.offsetLeft??0,top=vp?.offsetTop??0;
  const right=left+(vp?.width??window.innerWidth),bottom=top+(vp?.height??window.innerHeight);
  const gap=6,pad=8,above=Math.max(0,r.top-top-gap-pad),below=Math.max(0,bottom-r.bottom-gap-pad);
  menu.style.maxWidth=Math.max(1,right-left-2*pad)+'px';
  menu.style.minWidth=Math.min(205,Math.max(1,right-left-2*pad))+'px';
  // Measure the natural height before constraining the scrolling box.
  menu.style.maxHeight='none';
  const need=menu.offsetHeight;
  const upward=above>=need||above>=below;
  menu.style.maxHeight=Math.max(1,upward?above:below)+'px';
  const x=Math.max(left+pad,Math.min(r.left,right-pad-menu.offsetWidth));
  const y=upward?r.top-gap-menu.offsetHeight:r.bottom+gap;
  menu.style.left=x+'px';
  menu.style.top=Math.max(top+pad,Math.min(y,bottom-pad-menu.offsetHeight))+'px';
}
window.addEventListener('resize',positionComposerMenu,{passive:true});
window.visualViewport?.addEventListener('resize',positionComposerMenu,{passive:true});
window.visualViewport?.addEventListener('scroll',positionComposerMenu,{passive:true});
new ResizeObserver(positionComposerMenu).observe($('composer'));
function openComposerMenu(){
  if(composeMenuOpen){closeComposerMenu();return;}
  const settings=[
    ...(route==='local'?[['chip',t("Загрузить локальную модель","Load a local model"),()=>openLocal()]]:
      [['folder',t("Рабочая папка","Working folder"),()=>workspaceCommand()],['sliders',t("Провайдеры","Providers"),()=>openSettings('providers')]]),
    ['command',t("Команды","Commands"),()=>openPalette()]
  ];
  const menu=$('compose-menu');menu.setAttribute('role','menu');
  const items=settings.map(([glyph,label,act])=>{
    const b=btn('',()=>{closeComposerMenu({focus:true});void act();},'navrow');
    b.setAttribute('role','menuitem');b.append(icon(glyph),node('span','',label));return b;
  });
  menu.replaceChildren(...items);toggle(menu,true);composeMenuOpen=true;
  positionComposerMenu();
  $('compose-more').setAttribute('aria-expanded','true');items[0]?.focus({preventScroll:true});
}
$('compose-menu').addEventListener('keydown',e=>{
  if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
  const rows=[...$('compose-menu').querySelectorAll('button')];if(!rows.length)return;e.preventDefault();
  const i=rows.indexOf(document.activeElement);
  rows[e.key==='Home'?0:e.key==='End'?rows.length-1:(i+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length]?.focus();
});
$('compose-menu').addEventListener('focusout',e=>{if(e.relatedTarget&&!$('compose-menu').contains(e.relatedTarget)&&e.relatedTarget!==$('compose-more'))closeComposerMenu();});
document.addEventListener('pointerdown',e=>{if(composeMenuOpen&&!$('compose-menu').contains(e.target)&&!$('compose-more').contains(e.target))closeComposerMenu();},{passive:true});
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing)return;
  const withCtrl=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
  if(withCtrl&&(k==='p'||(k==='k'&&!e.shiftKey))&&!e.altKey){
    e.preventDefault();
    const quick=$('wb-quick-open'),historyBox=$('history-box');
    // Command and file palettes replace one another, never stack over a
    // permission request, settings, discard confirmation, or other modal.
    const allowed=k==='p'?[palette,quick]:[palette,quick,historyBox];
    if([...document.querySelectorAll('dialog[open]')].some(dialog=>!allowed.includes(dialog)))return;
    const closeQuick=()=>{if(typeof workspaceView.closeQuickOpen==='function')workspaceView.closeQuickOpen();else if(quick?.open)quick.close();};
    if(k==='p'){
      if(e.shiftKey||typeof workspaceView.quickOpen!=='function'){
        closeQuick();if(!palette.open)openPalette();else palette.close();
      }else{if(palette.open)palette.close();workspaceView.quickOpen();}
    }else{if(palette.open)palette.close();closeQuick();if(!historyBox.open)openHistory();else historyBox.close();}
    return;
  }
  if(document.querySelector('dialog[open]'))return;
  if(e.key==='Escape'){
    if(composeMenuOpen){closeComposerMenu({focus:true});return;}
    if(!desktop.matches&&shell.classList.contains('rail-open')){setRail(false);$('rail-toggle').focus();return;}
    if(active()?.pending.has(active().sessionID))void abort();
    return;
  }
  if(!withCtrl||e.altKey||e.shiftKey)return;
  if(k==='n'){e.preventDefault();void freshChat();}
  if(k==='m'&&active()){e.preventDefault();catalog.show('models','',{origin:'model'});}
  if(k===','){e.preventDefault();openSettings();return;}
});
for(const button of document.querySelectorAll('[data-route]'))button.addEventListener('click',()=>void switchRoute(button.dataset.route));
for(const button of document.querySelectorAll('[data-dismiss]'))button.addEventListener('click',()=>$(button.dataset.dismiss)?.close());
$('rail-toggle').addEventListener('click',()=>{
  const open=!shell.classList.contains('rail-open');setRail(open,{persist:true});
  if(open)$('rail-close').focus({preventScroll:true});
});
$('rail-close').addEventListener('click',()=>{setRail(false,{persist:true});(desktop.matches?$(shell.dataset.workspaceRail==='agents'?'wb-activity-conversations':'wb-activity-files'):$('rail-toggle')).focus({preventScroll:true});});
$('rail-shade').addEventListener('click',()=>{setRail(false);$('rail-toggle').focus({preventScroll:true});});
$('top-settings').addEventListener('click',openSettings);
$('autostart').addEventListener('click',()=>{
  autostart=!autostart;savePref('relay-r12-autostart',autostart?'on':'off');renderSettings();
});
$('theme').addEventListener('change',()=>setTheme($('theme').value));
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if(readPref('relay-theme')==='system')setTheme('system');});
$('settings').addEventListener('click',openSettings);
$('state-engine').addEventListener('click',async()=>{
  const r=active()?route:lastChat;
  $('settings-box').close();
  if(map[r].status==='ready')await stopEngine(r);
  else await setup(r);
});
$('mode-select').addEventListener('click',()=>openMode());
$('permission-mode').addEventListener('click',openPermissionMode);
$('compose-more').addEventListener('click',openComposerMenu);
$('local-setup').addEventListener('click',openLocal);
$('jump-latest').addEventListener('click',()=>{
  followScroll=true;log.scrollTop=log.scrollHeight;updateJump();prompt.focus({preventScroll:true});
});
const settingsUI=initSettings({
  openProviders:()=>catalog.show('accounts','',{origin:'settings'}),
  canReload:()=>{
    if(workspaceView.busy())return 'busy';
    if(workspaceView.hasDirty())return 'draft';
    if(Object.entries(map).some(([r,x])=>x.pending.size||x.submitting||x.backendBusy||
      x.creating||x.startup||x.choosingFolder||x.permissionUpdating||
      ['starting','stopping'].includes(x.status)||desk?.busy(r)))return 'busy';
    if(prompt.value||Object.values(map).some(x=>x.draft||x.drafts.size)||
      [...projectSlots].some(([key,slot])=>JSON.parse(key)[1]!==activeProject&&slot.draft))return 'draft';
    return '';
  }
});
$('model').addEventListener('click',()=>effort.show());
$('welcome-connect').addEventListener('click',()=>{if(activeProject)void switchRoute('opencode');else catalog.show('accounts','',{origin:'welcome'});});
$('workspace').addEventListener('click',()=>void workspaceCommand());
$('new-session').addEventListener('click',()=>void freshChat());
$('open-palette').title=t('Команды (Ctrl+Shift+P)','Command palette (Ctrl+Shift+P)');
$('open-palette').setAttribute('aria-label',t('Меню команд','Command palette'));
$('open-palette').setAttribute('aria-keyshortcuts','Control+Shift+P');
$('open-palette').addEventListener('click',openPalette);
$('open-history').addEventListener('click',openHistory);
$('abort').addEventListener('click',()=>void abort());
$('local-exe').addEventListener('click',()=>void pickLocal('executable','executable'));
$('local-gguf').addEventListener('click',()=>void pickLocal('modelPath','gguf'));
$('local-mmproj').addEventListener('click',()=>void pickLocal('mmprojPath','gguf'));
$('local-mmproj-clear').addEventListener('click',()=>{
  localFiles.mmprojPath=null;updateLocalPicker();renderLocalSummary();$('local-mmproj').focus();
});
$('local-start').addEventListener('click',()=>void startLocal());
document.querySelector('.skip')?.addEventListener('click',e=>{e.preventDefault();if(active()){workspaceView.showAssistant();prompt.focus();}else $('open-palette').focus();});
$('composer').addEventListener('submit',e=>{e.preventDefault();void sendPrompt();});
prompt.addEventListener('input',()=>{
  if(active())active().draft=prompt.value;
  resizeInput(true);renderState();
});
prompt.addEventListener('keydown',e=>{
  if(e.isComposing)return;
  if(e.key==='/'&&!prompt.value&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();openPalette();}
  if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();void sendPrompt();}
});
log.addEventListener('scroll',()=>{followScroll=(log.scrollHeight-log.scrollTop-log.clientHeight)<44;updateJump();},{passive:true});
new ResizeObserver(()=>{if(followScroll&&!log.hidden)log.scrollTop=log.scrollHeight;}).observe(log);
let editorWidth=-1;
new ResizeObserver(([entry])=>{
  const width=entry.contentRect.width;
  if(width>0&&width!==editorWidth){editorWidth=width;resizeInput();}
}).observe(prompt.parentElement);
window.addEventListener('resize',()=>resizeInput(),{passive:true});
let deskShortcut=readPref('relay-deskmate-shortcut')!=='off', deskShortcutBusy=false;
function deskProjection(){
  const engine=active()?route:lastChat,x=map[engine],m=x?.selected;
  const provider=x?.providers.find(p=>p.id===m?.providerID);
  return {engine,modelID:m?.id,providerID:m?.providerID,model:m?.name,
    provider:provider?.name||engineLabel(engine),theme:document.documentElement.dataset.theme,
    ready:x?.status==='ready',blocked:!!(x?.submitting||x?.creating||x?.pending.size||x?.permissionUpdating||x?.backendBusy)};
}
function deskDraft(target,text,ack){
  if(!text){ack();return;}
  if(!target.value){target.value=text;target.dispatchEvent(new Event('input',{bubbles:true}));ack();return;}
  const dialog=$('desk-handoff'),preview=$('desk-handoff-text'),apply=$('desk-handoff-apply');
  preview.textContent=text;
  apply.onclick=()=>{
    const merged=target.value?target.value+'\n\n'+text:text;
    if(merged.length>(target.maxLength>0?target.maxLength:50000)){
      $('desk-handoff-status').textContent=t("вместе с черновиком задача не помещается. сократи текущий текст.","The task and draft exceed the length limit. Shorten the draft first.");
      return;
    }
    target.value=merged;
    target.dispatchEvent(new Event('input',{bubbles:true}));
    dialog.close();ack();
  };
  $('desk-handoff-status').textContent='';
  dialog.addEventListener('close',()=>{
    apply.onclick=null;preview.textContent='';$('desk-handoff-status').textContent='';
  },{once:true});
  modal(dialog);apply.focus();
}
async function deskHandoff(action,text,history){
  if(action==='model'){if(!active())await switchRoute('chat');await catalog.show('models');return;}
  if(action==='full'){
    if(!history)return;
    if(activeProject&&!(await selectProject('',{focus:false})))return;
    await switchRoute(history.engine);
    await refreshSessions(history.engine,true);
    const state=map[history.engine];
    if(state.sessions.some(s=>s.id===history.id))await selectSession(history.engine,history.id);
    else notify(history.engine,t("чат сейчас недоступен","Chat currently unavailable"),true);
    return;
  }
  if(!['opencode','dsh'].includes(route))await switchRoute(lastChat);
  if(!active())return;
  deskDraft(prompt,text,()=>{
    if(route==='dsh'&&dshMode(active())!=='project')openMode('project');
    else if(route==='opencode'){
      const x=active();
      if(activeProject&&dshMode(x)!=='project'){openMode('project');return;}
      if(sessionOf(x)?.mode==='chat'){changeDraft('opencode',null,{carry:true});renderSessions();renderMessages();}
      if(!x.workspaceChoice)notify(route,t("выбери рабочую папку, чтобы дать модели доступ к проекту.","Choose a working folder to grant the model access to the project."));
      prompt.focus({preventScroll:true});
    }
    else if(route==='dsh'&&sessionOf(active())?.mode==='project'&&!sessionOf(active())?.workspaceGranted)openMode('project');
    else prompt.focus({preventScroll:true});
  });
}
desk=initDeskWorkflow({call,getContext:deskProjection,asSession,asMessage,
  publish:payload=>{renderState();return native('deskmate_publish',{payload:{...payload,language:getLanguage()}});},
  onHistory:r=>refreshSessions(r),onBinding:bindSessionModel,
  handoff:deskHandoff,formatError:errorText});
async function openDeskMate(){
  try{await native('deskmate_open');}
  catch(error){notify(active()?route:lastChat,errorText(error),true);}
}
async function applyDeskShortcut(enabled,persist=true){
  if(deskShortcutBusy)return;
  deskShortcutBusy=true;$('desk-shortcut').disabled=true;
  $('desk-shortcut-status').textContent='';
  try{
    deskShortcut=(await native('deskmate_shortcut',{enabled}))===true;
    if(persist)savePref('relay-deskmate-shortcut',deskShortcut?'on':'off');
  }catch(error){
    deskShortcut=false;
    if(persist)savePref('relay-deskmate-shortcut','off');
    $('desk-shortcut-status').textContent=errorText(error);
  }finally{
    deskShortcutBusy=false;$('desk-shortcut').disabled=false;
    $('desk-shortcut').setAttribute('aria-checked',String(deskShortcut));
  }
}
$('open-deskmate').addEventListener('click',()=>void openDeskMate());
$('desk-shortcut').setAttribute('aria-checked',String(deskShortcut));
$('desk-shortcut').addEventListener('click',()=>void applyDeskShortcut(!deskShortcut));
document.addEventListener('keydown',e=>{
  if(e.key===' '&&e.ctrlKey&&e.shiftKey&&!e.altKey&&!e.repeat&&!e.isComposing&&!deskShortcut){
    e.preventDefault();void openDeskMate();
  }
});


setTheme(readPref('relay-theme')||'system');
setRail(desktop.matches&&railPreference);
renderSessions();renderMessages();resizeInput();
const projectStartup=projects.refresh();
const listen=window.__TAURI__?.event?.listen;
if(typeof listen==='function'){
  try{
    await listen('relay-event',e=>handleEvent(e.payload));
    await listen('deskmate-action',e=>desk.action(e.payload));
  }catch(e){notify(route,errorText(e),true);}
}
if(deskShortcut)void applyDeskShortcut(true,false);
await projectStartup;
if(await refreshStatus(route)){try{await native('ui_ready');}catch{}}
if(autostart&&!map.dsh.explicitStop)
  void ensureReady('dsh').then(ok=>{if(ok)void primeDshModels();});


