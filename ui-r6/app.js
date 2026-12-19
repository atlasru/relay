import { $,node,btn,toggle,modal,native,call } from './dom.mjs';
import { engines,listOf,asStatus,asSession,asMessage,asProviders,sessionTime,filename,errorText } from './model.mjs';
import { initCatalog } from './catalog.mjs';
import { initFreefall } from './freefall.mjs';
import { renderMarkdown } from './markdown.mjs';

const chatRoutes=['opencode','dsh','local'];
const map=Object.fromEntries(chatRoutes.map(k=>[k,{
  title:engines[k].title,status:'unknown',sessions:[],selected:null,providers:[],sessionID:null,
  histories:new Map(),streams:new Map(),pending:new Map(),permissions:new Map(),messageLoads:new Map(),
  draft:'',workspace:'',workspaceChoice:'',workspaceGrants:new Set(),nextMode:'chat',toolTrail:new Map(),version:'',error:'',readyJob:null,startup:false,creating:false,
  sessionLoads:0,scroll:0,notice:'',bad:false
}]));
let route='opencode', lastChat=route, scrollRAF=0, followScroll=true, logoPlayed=false;
let paintedKey='', painted=new Map();
const usageBySession=new Map(), usageSequence=new Map();
const shell=$('shell'), log=$('log'), prompt=$('prompt'), palette=$('palette');
const localFiles={executable:null,modelPath:null};
const ff=initFreefall();
const catalog=initCatalog({
  current:()=>route,
  getEngine:r=>map[r],
  ensureReady,
  notify:msg=>notify(route,msg),
  select:(r,model)=>{map[r].selected=model;if(route===r)renderState();}
});

const active=()=>map[route];
const sessionOf=x=>x?.sessions.find(s=>s.id===x.sessionID);
const dshMode=x=>sessionOf(x)?.mode??x.nextMode;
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
  Object.assign(x,normalized, {workspace:normalized.workspace||x.workspace});
  if(x.status==='error'&&x.error) notify(name,x.error,true);
  if(name===route)renderState();
}
function renderStatus(status,label='',version='') {
  $('signal').className='signal '+status;
  $('engine-status').textContent=label;
  $('engine-version').textContent=version;
}
function engineState(r,x){
  if(r==='local'){
    return ({unknown:'Проверка модели…',stopped:'Модель не загружена',
      starting:'Загрузка модели…',stopping:'Выгрузка модели…',ready:x.label?'GGUF · '+x.label:'GGUF · модель загружена',error:'Не удалось загрузить модель'})[x.status];
  }
  const title=engineLabel(r);
  return ({unknown:'Проверка '+title+'…',stopped:title+' не запущен',
    starting:'Запуск '+title+'…',stopping:'Остановка '+title+'…',ready:title+' готов',error:'Не удалось запустить '+title})[x.status];
}
ff.onStatus((status,running)=>{
  if(route!=='freefall')return;
  renderStatus(running?'starting':status?.ready?'ready':status?'error':'unknown',
    running?'Анализ снимка…':status?.ready?'Freefall готов':status?'Freefall недоступен':'Проверка Freefall…');
});

function setRail(open) {
  shell.classList.toggle('rail-open',open);
  $('rail-toggle').setAttribute('aria-expanded',String(open));
  $('rail-toggle').setAttribute('aria-label',open?'Скрыть навигацию':'Показать навигацию');
}

function setTheme(theme) {
  const mode=theme==='light'?'light':'dark';
  document.documentElement.dataset.theme=mode;
  $('theme-text').textContent=mode==='light'?'тёмная тема':'светлая тема';
  try{localStorage.setItem('relay-theme',mode);}catch{}
}
function flipTheme(){setTheme(document.documentElement.dataset.theme==='light'?'dark':'light');}

function renderSessions(){
  const r=active()?route:lastChat,x=map[r],parent=$('session-list');
  if(!x)return;
  const items=x.sessions.slice().sort((a,b)=>sessionTime(b.updatedAt)-sessionTime(a.updatedAt)).slice(0,100);
  if(!items.length){parent.replaceChildren(node('div','session-empty','Пока нет сессий'));return;}
  const els=items.map(s=>{
    const item=btn('',async()=>{if(route!==r)await switchRoute(r);await selectSession(r,s.id);},'session-row');
    const mark=node('span','session-dot',r==='dsh'&&s.mode==='project'?'⌑':'·');
    mark.setAttribute('aria-hidden','true');
    item.append(mark,node('span','session-name',s.title));
    item.title=s.workspace ? s.title+' / '+filename(s.workspace):s.title;
    if(s.id===x.sessionID)item.setAttribute('aria-current','true');
    return item;
  });
  parent.replaceChildren(...els);
}
function renderState(){
  const x=active(), isChat=!!x, session=sessionOf(x), current=route==='dsh'?dshMode(x):null;
  $('trail-engine').textContent=route==='freefall'?'Подсказки по окну'
    : route==='local'?'llama.cpp'
    : route==='dsh'?'DeepSeek · '+(current==='project'?'Проект':'Чат'):'OpenCode · Проект';
  $('trail-title').textContent=route==='freefall'?'Freefall':session?.title||'Новая сессия';
  const section=route==='opencode'||route==='dsh'?'chat':route;
  for(const item of document.querySelectorAll('[data-route]')){
    if(item.dataset.route===section)item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
  toggle($('chat'),isChat);toggle($('freefall'),!isChat);
  $('main').dataset.screen=isChat&&$('chat').classList.contains('home')?'home':isChat?'session':'freefall';
  const railRoute=route==='opencode'||route==='dsh'?route:lastChat, railState=map[railRoute];
  const workspace=railRoute==='dsh'
    ? (dshMode(railState)==='project'?(sessionOf(railState)?.workspace||railState.workspaceChoice):'')
    : (railState.workspaceChoice || railState.workspace);
  $('workspace-text').textContent=workspace?filename(workspace):'Открыть папку';
  $('workspace').title=workspace||'Выбрать рабочую папку';
  $('new-session').disabled=(x??map[lastChat]).creating;
  renderUsage();
  renderSettings();
  if(!x)return;
  $('engine-select').textContent=route==='local'?'llama.cpp':x.title;
  $('engine-select').title=route==='local'?'Выбрать локальную модель':'Выбрать движок чата';
  $('engine-select').setAttribute('aria-label',$('engine-select').title);
  $('model-text').textContent=x.selected?.name||'Выбрать модель';
  $('model').dataset.empty=String(!x.selected);
  $('model').title=x.selected ? x.selected.providerID+'/'+x.selected.id:'Выбрать модель (Ctrl+M)';
  toggle($('mode-select'),route==='dsh');toggle($('mode-divider'),route==='dsh');
  $('mode-select').textContent=current==='project'?'Проект':'Чат';
  $('mode-select').title=current==='project'?'Режим «Проект» · доступ к выбранной папке':'Режим «Чат» · без доступа к файлам';
  $('mode-select').setAttribute('aria-label',$('mode-select').title);
  const currentPending=x.sessionID&&x.pending.get(x.sessionID);
  const isPending=!!currentPending||x.startup;
  toggle($('send'),!isPending);toggle($('abort'),!!currentPending);toggle($('running'),isPending);
  $('running-text').textContent=x.startup?'Запуск…':currentPending?.aborting?'Остановка…':'В работе';
  $('send').disabled=!prompt.value.trim()||isPending||x.submitting===true||x.creating;
  $('abort').disabled=!!currentPending?.aborting;
  renderStatus(x.status,engineState(route,x));
  renderNotice(x);
  renderToolState();
}

function renderWelcome(){
  const x=active();if(!x)return;
  const local=route==='local';
  toggle($('relay-mark'),!local);
  toggle($('local-welcome'),local);
  $('welcome-text').textContent=x.status==='ready'
    ? 'Модель загружена. Запросы остаются на этом компьютере.'
    : 'Выбери llama-server и файл GGUF. Для чата сеть не нужна.';
  if(!local&&!logoPlayed){
    logoPlayed=true;$('welcome').classList.add('logo-enter');
  }
}
function renderSettings(){
  const r=active()?route:lastChat,x=map[r];
  $('motion-text').textContent=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'Минимум (система)':'Включены (система)';
  $('state-engine-text').textContent=x.status==='ready'?'Остановить '+x.title:r==='local'?'Загрузить GGUF':'Запустить '+x.title;
  $('state-engine').disabled=['starting','stopping'].includes(x.status);
}
function openSettings(){renderSettings();modal($('settings-box'));}
function usageLabel(result){
  if(!['opencode','dsh'].includes(result?.source)||result.scope!=='session'||result.state==='unavailable')return '';
  const tokens=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0?new Intl.NumberFormat('ru-RU').format(n):'';
  const money=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0
    ? (n>0&&n<1e-8?n.toExponential(2):n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:n>=.01?4:8,useGrouping:false})):'';
  const cost=money(result.costUsd),input=tokens(result.inputTokens),output=tokens(result.outputTokens);
  const items=[];
  if(cost)items.push('≈ $'+cost);
  if(input)items.push(input+' вход');
  if(output)items.push(output+' выход');
  return items.length?(result.state==='partial'?'Часть сессии · ':'Сессия · ')+items.join(' · '):'';
}
function renderUsage(){
  const id=route==='opencode'||route==='dsh'?map[route].sessionID:null, line=$('usage-line');
  const label=id?usageLabel(usageBySession.get(route+':'+id)):'';
  line.textContent=label;
  line.title=label?'Токены выбранной сессии и оценка стоимости, если её сообщил движок. Это не счёт.':'';
  toggle(line,!!label);
}
async function refreshUsage(r,id){
  if(!['opencode','dsh'].includes(r)||!id)return;
  const key=r+':'+id, version=(usageSequence.get(key)||0)+1;usageSequence.set(key,version);
  try{
    const result=await call(r,'usage',{sessionID:id});
    if(usageSequence.get(key)!==version)return;
    usageBySession.set(key,result);
    if(route===r&&map[r].sessionID===id)renderUsage();
  }catch{}
}

function resizeInput(){
  prompt.style.height='auto';
  const h=Math.min(Math.max(42,prompt.scrollHeight),182);
  prompt.style.height=h+'px';
  prompt.style.overflowY=prompt.scrollHeight>h?'auto':'hidden';
}

async function copyText(value){
  if(typeof value!=='string')throw Error('Нечего копировать');
  try{await navigator.clipboard.writeText(value);return;}
  catch{
    const old=document.activeElement,field=node('textarea','clipboard-buffer');
    field.value=value;field.readOnly=true;
    document.body.append(field);field.select();
    let copied;try{copied=document.execCommand('copy');}finally{field.remove();old?.focus?.({preventScroll:true});}
    if(!copied)throw Error('Не удалось скопировать. Выдели текст и нажми Ctrl+C.');
  }
}
async function openMessageLink(value){
  const r=route;
  try{
    if(new URL(value).protocol==='https:')await native('open_user_link',{url:value});
    else{await copyText(value);notify(r,'HTTP-адрес скопирован');}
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
  block.setAttribute('aria-label',human?'Твоё сообщение':m.role==='system'?'Движок':'Ответ модели');
  const body=node('div','msgbody');
  if(m.role==='assistant')body.append(renderMarkdown(m.text,{streaming:streamed,onCopy:copyText,onLink:openMessageLink}));
  else body.textContent=m.text;
  block.append(body);
  if(m.state&&['stopped','error'].includes(m.state))block.append(node('div','generation-note',m.state==='stopped'?'Ответ остановлен':'Ответ неполный'));
  const tools=node('footer','message-actions');
  if(m.text&&!streamed){
    const copy=actionButton('copy',human?'Скопировать сообщение':'Скопировать ответ',async()=>{
      try{
        await copyText(m.text);copy.replaceChildren(actionIcon('check'));
        setTimeout(()=>{if(copy.isConnected)copy.replaceChildren(actionIcon('copy'));},1400);
      }catch(e){notify(route,errorText(e),true);}
    });
    tools.append(copy);
    if(human){
      const reuse=actionButton('draft','Вставить в поле ввода',()=>{
        const x=active();if(!x)return;
        const text=prompt.value.trim()?prompt.value+'\n\n'+m.text:m.text;
        if(text.length>50000){notify(route,'Черновик длиннее 50 000 символов',true);return;}
        prompt.value=text;x.draft=text;resizeInput();renderState();prompt.focus({preventScroll:true});
      });
      tools.append(reuse);
    }
  }
  const stamp=sessionTime(m.createdAt);
  if(stamp>0&&!streamed){
    const t=new Date(stamp);
    if(!Number.isNaN(t.valueOf())){
      const time=node('time','message-time',t.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}));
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
      if(m.text.length>=all[existing].m.text.length)all[existing]={m,streamed:true};
    }else if(!all.slice(state?.historyCount??0).some(v=>v.m.role==='assistant'&&v.m.text===m.text)){
      all.push({m,streamed:true});
    }
  }
  const paintKey=route+'|'+(sid??'');
  if(paintedKey!==paintKey){paintedKey=paintKey;painted=new Map();p.replaceChildren();}
  const now=new Map();
  all.forEach(({m,streamed},index)=>{
    const key=m.role+'|'+(m.id||index);
    const previous=painted.get(key);
    const same=previous&&previous.text===m.text&&previous.createdAt===m.createdAt&&previous.state===m.state&&previous.streamed===streamed;
    const element=same?previous.element:renderMessage(m,streamed);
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
function renderToolState(){
  const x=active(), area=$('tool-state'), s=sessionOf(x);
  if(!x||!s){toggle(area,false);area.replaceChildren();return;}
  if(route==='dsh'&&s.mode==='project'&&!s.workspaceGranted){
    const label=node('span','',s.workspace?'Нужно снова разрешить доступ к '+filename(s.workspace):'Папка проекта ещё не подключена');
    const action=btn('Подключить папку',()=>openMode('project'),'inline-button');
    area.replaceChildren(label,action);toggle(area,true);
    return;
  }
  const activity=x.pending.has(s.id)?x.toolTrail.get(s.id):null;
  if(!activity){area.replaceChildren();toggle(area,false);return;}
  const label=node('span','',activity.action);
  const detail=node('code','',activity.detail);
  const state=node('span','dim',({running:'в работе',done:'готово',blocked:'отклонено',error:'ошибка'})[activity.status]??'');
  area.replaceChildren(label,...(activity.detail?[detail]:[]),state);toggle(area,true);
}
let permissionViewKey='', permissionViews=new Map();
function renderPermissions(){
  const x=active();if(!x)return;
  const r=route, area=$('permissions'), viewKey=r+'|'+(x.sessionID??'');
  if(viewKey!==permissionViewKey){
    permissionViewKey=viewKey;permissionViews.clear();area.replaceChildren();
  }
  const visible=new Set();
  for(const entry of x.permissions.values()){
    const {sessionID,requestID}=entry;
    if(sessionID!==x.sessionID)continue;
    visible.add(requestID);
    let view=permissionViews.get(requestID);
    if(!view){
      const box=node('div','permission'), title=node('strong'), detail=node('pre');
      detail.setAttribute('aria-label','Детали операции');
      const actions=node('div','permission-options');
      const handle=async(event,decision)=>{
        if(route!==r||x.sessionID!==sessionID)return;
        const pending=x.permissions.get(requestID);
        if(!pending||pending.sessionID!==sessionID||pending.busy)return;
        const button=event.currentTarget, restoreFocus=document.activeElement===button;
        pending.busy=true;renderPermissions();
        try{
          const answer=await call(r,'permission',{sessionID,requestID,decision});
          if(answer?.cancelled!==true&&x.permissions.get(requestID)?.sessionID===sessionID)x.permissions.delete(requestID);
        }catch(e){notify(r,errorText(e),true);}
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
      const permit=btn(r==='dsh'?'Проверить и разрешить':'Разрешить один раз',e=>void handle(e,'once'),'primary-button');
      const deny=btn('Отклонить',e=>void handle(e,'reject'),'inline-button danger');
      actions.append(permit,deny);box.append(title,detail,actions);
      view={box,title,detail,permit,deny};
      permissionViews.set(requestID,view);area.append(box);
    }
    const label='Запрос доступа: '+(entry.action||'действие');
    if(view.title.textContent!==label)view.title.textContent=label;
    if(view.detail.textContent!==entry.resource)view.detail.textContent=entry.resource;
    toggle(view.detail,!!entry.resource);view.detail.tabIndex=entry.resource.includes('\n')?0:-1;
    view.permit.disabled=view.deny.disabled=!!entry.busy;
  }
  for(const [requestID,view] of permissionViews)if(!visible.has(requestID)){
    view.box.remove();permissionViews.delete(requestID);
  }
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
    if(r===route){renderSessions();renderState();}
  }catch(e){if(!quiet)notify(r,errorText(e),true);}
}
async function refreshMessages(r,id,quiet=true) {
  const x=map[r];
  const seq=(x.messageLoads.get(id)||0)+1;
  x.messageLoads.set(id,seq);
  try{
    const msgs=listOf(await call(r,'messages',r==='local'?{sessionId:id}:{sessionID:id}),'messages').map(asMessage).filter(Boolean);
    if(x.messageLoads.get(id)!==seq)return;
    x.histories.set(id,msgs);
    if(!x.pending.has(id))x.streams.delete(id);
    if(r===route&&x.sessionID===id)scheduleRender();
  }catch(e){if(!quiet)notify(r,errorText(e),true);}
}
async function selectSession(r,id){
  const x=map[r];if(!x)return;
  x.sessionID=id;followScroll=true;notify(r,'');
  if(r==='dsh')x.nextMode=sessionOf(x)?.mode??'chat';
  if(r===route){renderSessions();renderMessages();}
  await Promise.all([refreshMessages(r,id,false),refreshUsage(r,id)]);
}
async function newSession(r=route){
  if(!map[r])return null;
  const x=map[r];if(x.creating)return null;
  const wanted=r==='dsh'?dshMode(x):null;
  const fromSession=sessionOf(x), intended=fromSession?.mode==='project'?fromSession.workspace:x.workspaceChoice;
  const grant=r==='dsh'&&wanted==='project'&&x.workspaceGrants.has(intended)&&(!fromSession||fromSession.workspaceGranted)?intended:'';
  if(r==='dsh'&&wanted==='project'&&!grant){
    if(route===r)openMode('project');
    return null;
  }
  x.creating=true;renderState();
  try{
    if(!(await ensureReady(r)))return null;
    const params=r==='dsh'?{mode:wanted,...(grant?{workspace:grant}:{})}:{};
    const record=asSession(await call(r,'newSession',params));
    if(!record)throw Error('Движок не вернул новую сессию');
    x.sessions=[record,...x.sessions.filter(s=>s.id!==record.id)];
    await selectSession(r,record.id);
    return record.id;
  }catch(e){notify(r,errorText(e),true);return null;}
  finally{x.creating=false;renderState();}
}

async function stopEngine(r=route){
  if(!map[r])return;
  const x=map[r];
  if(x.pending.size){notify(r,'сначала останови текущий ответ',true);return;}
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
    x.startup=true;notify(r,'');setStatus(r,{status:'starting',workspace:x.workspace});
    try{
      const result=await call(r,'start',r==='opencode'&&x.workspaceChoice?{workspace:x.workspaceChoice}:{});
      setStatus(r,result);
      if(x.status!=='ready')throw Error(x.error||'движок не подтвердил готовность');
      void refreshSessions(r);return true;
    } catch(e) {setStatus(r,{status:'error',error:errorText(e),workspace:x.workspace});return false;}
    finally{x.startup=false;x.readyJob=null;if(r===route)renderState();}
  })();
  return x.readyJob;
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
    }
    return true;
  }catch(e){if(still())setStatus(r,{status:'error',error:errorText(e)});return false;}
}
async function pickWorkspace(){
  const x=map.opencode;
  try{
    if(x.pending.size){notify('opencode','Сначала останови текущий ответ',true);return;}
    const before=x.status;
    if(before==='starting'||before==='stopping'){notify('opencode','Дождись завершения запуска или остановки',true);return;}
    const path=await native('pick_path',{kind:'workspace'});
    if(typeof path!=='string'||!path||path===x.workspace)return;
    if(x.pending.size||['starting','stopping'].includes(x.status)){
      notify('opencode','Рабочая папка не изменена: движок занят',true);return;
    }
    if(x.status==='ready'){await stopEngine('opencode');if(x.status!=='stopped')return;}
    x.workspace=x.workspaceChoice=path;x.sessions=[];x.sessionID=null;x.selected=null;notify('opencode','');
    if(route==='opencode'){renderSessions();renderMessages();}
    await ensureReady('opencode');
  }catch(e){notify('opencode',errorText(e),true);}
}
function startDshDraft(mode,workspace=''){
  const x=map.dsh;
  x.nextMode=mode;x.sessionID=null;
  if(workspace){x.workspaceChoice=workspace;x.workspaceGrants.add(workspace);}
  if(route==='dsh'){followScroll=true;notify('dsh','');renderSessions();renderMessages();prompt.focus({preventScroll:true});}
}
async function pickDshWorkspace(bind=false){
  const x=map.dsh, previous=bind?sessionOf(x):null;
  if(bind&&previous?.mode!=='project')return;
  if(x.choosingFolder||x.creating)return;
  x.choosingFolder=true;
  try{
    const path=await native('pick_path',{kind:'workspace'});
    if(typeof path!=='string'||!path)return;
    if(bind){
      if(route!=='dsh'||x.sessionID!==previous.id)return;
      const answer=await call('dsh','bindWorkspace',{sessionID:previous.id,workspace:path});
      const value=answer?.session??answer;
      const current=asSession({...previous,...value,workspace:value?.workspace??path});
      if(!current?.workspaceGranted)throw Error('Доступ к папке не подтверждён');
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
  if(route!=='dsh')return;
  const x=map.dsh, current=sessionOf(x), currentMode=dshMode(x), dialog=$('mode-picker'), container=$('mode-options');
  const chat=btn('',()=>{
    dialog.close();
    if(currentMode!=='chat')startDshDraft('chat');
    else prompt.focus({preventScroll:true});
  },'mode-row');
  chat.append(node('strong','','Чат'),node('span','','У модели нет доступа к файлам.'));
  const project=btn('',()=>{
    dialog.close();
    if(current?.mode==='project'&&!current.workspaceGranted)void pickDshWorkspace(true);
    else if(current?.mode==='project'||currentMode==='project'&&x.workspaceChoice)prompt.focus({preventScroll:true});
    else void pickDshWorkspace(false);
  },'mode-row');
  project.append(node('strong','',current?.mode==='project'&&!current.workspaceGranted?'Подключить папку проекта':'Проект'),
    node('span','','Модель может читать файлы в выбранной папке и предлагать изменения.'));
  if(currentMode==='chat')chat.setAttribute('aria-current','true');
  else project.setAttribute('aria-current','true');
  const privacy=node('p','mode-privacy','Прочитанный текст может уйти выбранному провайдеру. Запись файла и запрос прогноза подтверждаются отдельно.');
  container.replaceChildren(chat,project,privacy);
  if(currentMode==='project'){
    const path=current?.workspace||x.workspaceChoice;
    if(path)container.append(node('p','mode-path',path));
    const another=btn('Другая папка / новая сессия',()=>{dialog.close();void pickDshWorkspace(false);},'inline-button');
    container.append(another);
  }
  modal(dialog);
  ((preferred??currentMode)==='project'?project:chat).focus();
}

function openLocal(){
  modal($('local-config'));updateLocalPicker();renderLocalSummary();
}
function updateLocalPicker(){
  $('local-exe-name').textContent=filename(localFiles.executable)||'выбрать .exe';
  $('local-gguf-name').textContent=filename(localFiles.modelPath)||'выбрать файл';
  $('local-exe').title=localFiles.executable||'';
  $('local-gguf').title=localFiles.modelPath||'';
  $('local-start').disabled=!localFiles.executable||!localFiles.modelPath||map.local.startup;
}
function renderLocalSummary(){const ready=!!localFiles.executable&&!!localFiles.modelPath;$('local-status').textContent=ready?'llama-server и модель выбраны':'требуются сервер и файл модели';}
async function pickLocal(pathKey,kind){
  try{const p=await native('pick_path',{kind});if(typeof p==='string'&&p){localFiles[pathKey]=p;updateLocalPicker();renderLocalSummary();}}
  catch(e){$('local-status').textContent=errorText(e);}
}
async function startLocal(){
  const x=map.local;if(x.startup||!localFiles.executable||!localFiles.modelPath)return;
  if(x.pending.size){$('local-status').textContent='сначала останови текущий ответ';return;}
  x.startup=true;updateLocalPicker();$('local-status').textContent='загружаю модель в память…';
  try{
    if(x.status==='ready'){await stopEngine('local');if(x.status!=='stopped')return;}
    setStatus('local',await call('local','start',{...localFiles}));
    if(x.status!=='ready')throw Error(x.error||'llama-server не подтвердил готовность');
    const providers=asProviders(await call('local','providers'));
    x.providers=providers;x.selected=providers[0]?.models[0]??null;
    $('local-config').close();
    notify('local','модель загружена');if(route==='local')renderState();
    void refreshSessions('local');
  }catch(e){$('local-status').textContent=errorText(e);}
  finally{x.startup=false;updateLocalPicker();if(route==='local')renderState();}
}


let lastPromptID=0;
async function sendPrompt(){
  const r=route,x=active();if(!x||x.submitting)return;
  const raw=prompt.value, text=raw.trim();
  if(!text)return;
  const selectedSession=x.sessionID;
  if(selectedSession&&x.pending.has(selectedSession))return;
  if(r==='dsh'&&sessionOf(x)?.mode==='project'&&!sessionOf(x).workspaceGranted){openMode('project');return;}
  if(text.length>50000){notify(r,'запрос длиннее 50 000 символов',true);return;}
  x.submitting=true;$('send').disabled=true;
  let id, job;
  try{
    if(!(await ensureReady(r)))return;
    if(!x.selected&&r==='local'){
      x.providers=asProviders(await call(r,'providers'));
      x.selected=x.providers[0]?.models[0]??null;
    }
    const model=x.selected;
    if(!model){if(route===r)await catalog.show('models',r);return;}
    id=selectedSession??await newSession(r);
    if(!id||x.pending.has(id))return;
    job={token:++lastPromptID,text,historyCount:(x.histories.get(id)??[]).length,started:Date.now(),aborting:false};
    x.pending.set(id,job);
    x.toolTrail.delete(id);
    x.streams.delete(id);
    if(x.draft===raw)x.draft='';
    if(route===r&&prompt.value===raw){prompt.value='';resizeInput();}
    notify(r,'');
    if(route===r&&x.sessionID===id){followScroll=true;renderMessages();prompt.focus({preventScroll:true});}
    const params=r==='local'?{sessionId:id,text}:{sessionID:id,text,model:{providerID:model.providerID,modelID:model.id}};
    const answer=await call(r,'prompt',params);
    if(answer?.error)notify(r,String(answer.error),true);
    if(r==='local')finish(r,id,job);
    else if(answer?.accepted!==true){
      if(answer?.message)finish(r,id,job);
      else if(answer?.accepted===false)throw Error('движок не принял запрос');
    }
  }catch(e){
    if(id&&job)finish(r,id,job);
    if(!x.draft){x.draft=raw;if(route===r&&!prompt.value){prompt.value=raw;resizeInput();}}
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
    const response=await call(r,'abort',r==='local'?{sessionId:id}:{sessionID:id});
    if(response?.stopped!==false&&response?.aborted!==false){finish(r,id,job);notify(r,'ответ остановлен');}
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
  const {engine:r,type,data}=evt??{};
  if(r==='freefall'){ff.event({type,data});return;}
  const x=map[r];if(!x||!data)return;
  const id=data.sessionID??data.sessionId??data.session?.id;
  if(type==='status')setStatus(r,data);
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
  const labels={read:'Чтение файла',read_file:'Чтение файла',list:'Список файлов',list_files:'Список файлов',
    write:'Запись файла',write_file:'Запись файла',create_file:'Создание файла',edit:'Изменение файла',edit_file:'Изменение файла',
    request_public_forecast:'Запрос прогноза погоды'};
  const key=action.toLowerCase().replace(/ +/g,'_');
  return Object.hasOwn(labels,key)?labels[key]:key==='list_directory'?labels.list:action||'Действие с проектом';
}

async function switchRoute(requested){
  const next=requested==='chat'?lastChat:requested;
  if(!Object.hasOwn(engines,next))return;
  if(next===route){setRail(false);return;}
  if(active()){active().draft=prompt.value;active().scroll=log.scrollTop;}
  if(route==='freefall')ff.leave();
  route=next;if(next==='opencode'||next==='dsh')lastChat=next;
  setRail(false);followScroll=true;
  renderSessions();
  if(active()){
    prompt.value=active().draft;resizeInput();renderMessages();
    if(active().scroll>0)log.scrollTop=active().scroll;
    if(active().status!=='starting')void refreshStatus(route);
  }else{renderState();await ff.refresh();}
}
async function workspaceCommand(){
  if(!['opencode','dsh'].includes(route))await switchRoute(lastChat);
  if(route==='dsh'){openMode('project');return;}
  if(route==='opencode')await pickWorkspace();
}
function openEngine(){
  if(route==='local'){openLocal();return;}
  const picks=['opencode','dsh'].map(r=>{
    const row=btn('',()=>{
      $('engine-picker').close();void switchRoute(r);
    },'mode-row');
    row.append(node('strong','',engines[r].title),node('span','',engines[r].description));
    if(r===route)row.setAttribute('aria-current','true');
    return row;
  });
  $('engine-options').replaceChildren(...picks);
  modal($('engine-picker'));
  (picks.find(x=>x.hasAttribute('aria-current'))??picks[0]).focus();
}
for(const id of ['engine-picker','mode-picker']){
  $(id).addEventListener('keydown',e=>{
    if(!['ArrowDown','ArrowUp'].includes(e.key))return;
    const rows=[...$(id).querySelectorAll('button.mode-row')];
    if(!rows.length)return;
    e.preventDefault();const step=e.key==='ArrowDown'?1:-1;
    rows[(rows.indexOf(document.activeElement)+step+rows.length)%rows.length].focus();
  });
}

const actions=()=>[
  ...(route==='freefall'?[]:[
    ['Новая сессия','ctrl+n',()=>newSession(),'/new'],
    ['Выбрать модель','ctrl+m',()=>catalog.show('models',route),'/models'],
    ...(route==='local'?[['Открыть файл GGUF','',()=>openLocal(),'/gguf']]:
      [['Движок чата','',()=>openEngine(),'/engine'],['Аккаунты','',()=>catalog.show('accounts',route),'/accounts'],['Запустить движок','',()=>setup(),'/start']]),
    ...(active()?.status==='ready'?[['Остановить движок','',()=>stopEngine(),'/stop']]:[])
  ]),
  ...(route==='dsh'?[['Режим DeepSeek','',()=>openMode(),'/mode']]:[]),
  ['Открыть рабочую папку','',()=>workspaceCommand(),'/folder'],
  ['Перейти в чат','',()=>switchRoute('chat'),'/chat'],
  ['Перейти в Freefall','',()=>switchRoute('freefall'),'/freefall'],
  ['Перейти в локальные модели','',()=>switchRoute('local'),'/local'],
  ['Использовать OpenCode','',()=>switchRoute('opencode'),'/opencode'],
  ['Использовать DeepSeek','',()=>switchRoute('dsh'),'/deepseek'],
  ['Настройки','ctrl+,',()=>openSettings(),'/settings'],
  ['Сменить тему','',()=>flipTheme(),'/theme']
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
  list.replaceChildren(...(rows.length?rows:[node('p','session-empty','нет таких команд')]));
  if(rows.length)$('palette-search').setAttribute('aria-activedescendant','cmd-'+commandIndex);
  else $('palette-search').removeAttribute('aria-activedescendant');
}
function openPalette(){
  $('palette-search').value='';commandIndex=0;renderPalette();modal(palette);$('palette-search').focus();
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
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing)return;
  const withCtrl=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
  if(withCtrl&&(k==='p'||k==='k')&&!e.altKey){
    e.preventDefault();if(!palette.open)openPalette();else palette.close();return;
  }
  if(document.querySelector('dialog[open]'))return;
  if(e.key==='Escape'){
    if(shell.classList.contains('rail-open')){setRail(false);$('rail-toggle').focus();return;}
    if(active()?.pending.has(active().sessionID))void abort();
    return;
  }
  if(!withCtrl||e.altKey||e.shiftKey)return;
  if(k==='n'&&active()){e.preventDefault();void newSession();}
  if(k==='m'&&active()){e.preventDefault();void catalog.show('models',route);}
  if(k===','){e.preventDefault();openSettings();return;}
});
for(const button of document.querySelectorAll('[data-route]'))button.addEventListener('click',()=>void switchRoute(button.dataset.route));
for(const button of document.querySelectorAll('[data-dismiss]'))button.addEventListener('click',()=>$(button.dataset.dismiss)?.close());
$('rail-toggle').addEventListener('click',()=>setRail(!shell.classList.contains('rail-open')));
$('rail-close').addEventListener('click',()=>{setRail(false);$('rail-toggle').focus();});
$('theme').addEventListener('click',flipTheme);
$('settings').addEventListener('click',openSettings);
$('state-engine').addEventListener('click',async()=>{
  const r=active()?route:lastChat;
  $('settings-box').close();
  if(map[r].status==='ready')await stopEngine(r);
  else await setup(r);
});
$('engine-select').addEventListener('click',openEngine);
$('mode-select').addEventListener('click',()=>openMode());
$('jump-latest').addEventListener('click',()=>{
  followScroll=true;log.scrollTop=log.scrollHeight;updateJump();prompt.focus({preventScroll:true});
});
$('relay-mark').addEventListener('animationend',e=>{if(e.animationName==='relay-glyph'&&e.target.classList.contains('g5'))$('welcome').classList.remove('logo-enter');});
$('accounts').addEventListener('click',()=>void catalog.show('accounts',route==='opencode'||route==='dsh'?route:lastChat));
$('model').addEventListener('click',()=>void catalog.show('models',route));
$('workspace').addEventListener('click',()=>void workspaceCommand());
$('new-session').addEventListener('click',async()=>{if(!active())await switchRoute('chat');await newSession();});
$('open-palette').addEventListener('click',openPalette);
$('commands-inline').addEventListener('click',openPalette);
$('abort').addEventListener('click',()=>void abort());
$('local-exe').addEventListener('click',()=>void pickLocal('executable','executable'));
$('local-gguf').addEventListener('click',()=>void pickLocal('modelPath','gguf'));
$('local-start').addEventListener('click',()=>void startLocal());
document.querySelector('.skip')?.addEventListener('click',e=>{e.preventDefault();if(active())prompt.focus();else $('open-palette').focus();});
$('composer').addEventListener('submit',e=>{e.preventDefault();void sendPrompt();});
prompt.addEventListener('input',()=>{
  if(active())active().draft=prompt.value;
  resizeInput();renderState();
});
prompt.addEventListener('keydown',e=>{
  if(e.isComposing)return;
  if(e.key==='/'&&!prompt.value&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();openPalette();}
  if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();void sendPrompt();}
});
log.addEventListener('scroll',()=>{followScroll=(log.scrollHeight-log.scrollTop-log.clientHeight)<44;updateJump();},{passive:true});
try{setTheme(localStorage.getItem('relay-theme')||'dark');}catch{setTheme('dark');}
renderSessions();renderMessages();resizeInput();
const listen=window.__TAURI__?.event?.listen;
if(typeof listen==='function'){try{await listen('relay-event',e=>handleEvent(e.payload));}catch(e){notify(route,errorText(e),true);}}
if(await refreshStatus(route)){try{await native('ui_ready');}catch{}}


