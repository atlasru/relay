import { $,node,btn,toggle,appendText,modal,native,call } from './dom.mjs';
import { engines,listOf,asStatus,asSession,asMessage,asProviders,sessionTime,filename,textChunks,errorText } from './model.mjs';
import { initCatalog } from './catalog.mjs';
import { initFreefall } from './freefall.mjs';

const chatRoutes=['opencode','dsh','local'];
const map=Object.fromEntries(chatRoutes.map(k=>[k,{
  title:engines[k].title,status:'unknown',sessions:[],selected:null,providers:[],sessionID:null,
  histories:new Map(),streams:new Map(),pending:new Map(),permissions:new Map(),messageLoads:new Map(),
  draft:'',workspace:'',workspaceChoice:'',version:'',error:'',readyJob:null,startup:false,creating:false,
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
  $('engine-status').textContent=label||({unknown:'проверяю движок',stopped:'движок не запущен',starting:'движок запускается',stopping:'движок останавливается',ready:'локально · готов',error:'ошибка запуска'}[status]??'');
  $('engine-version').textContent=version;
}
ff.onStatus((status,running)=>{
  if(route!=='freefall')return;
  renderStatus(running?'starting':status?.ready?'ready':status?'stopped':'unknown',
    running?'Freefall выполняется':status?.ready?'Freefall готов':status?'Freefall не настроен':'проверяю Freefall');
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
  if(!items.length){parent.replaceChildren(node('div','session-empty','пока нет сессий'));return;}
  const els=items.map(s=>{
    const item=btn('',async()=>{if(route!==r)await switchRoute(r);await selectSession(r,s.id);},'session-row');
    item.append(node('span','session-dot','▪'),node('span','session-name',s.title));
    item.title=s.title;
    if(s.id===x.sessionID)item.setAttribute('aria-current','true');
    return item;
  });
  parent.replaceChildren(...els);
}
function renderState(){
  const x=active(), isChat=!!x;
  $('trail-engine').textContent=engines[route].title;
  $('trail-title').textContent=x?.sessions.find(s=>s.id===x.sessionID)?.title||(isChat?'рабочая область':'предпросмотр экрана');
  const section=route==='opencode'||route==='dsh'?'chat':route;
  for(const item of document.querySelectorAll('[data-route]')){
    if(item.dataset.route===section)item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
  toggle($('chat'),isChat);toggle($('freefall'),!isChat);
  $('main').dataset.screen=isChat&&$('chat').classList.contains('home')?'home':isChat?'session':'freefall';
  const workspace=map.opencode.workspace;
  $('workspace-text').textContent=workspace?filename(workspace):'открыть папку';
  $('workspace').title=workspace||'Выбрать рабочую папку для OpenCode';
  $('new-session').disabled=(x??map[lastChat]).creating;
  renderUsage();
  renderSettings();
  if(!x)return;
  $('engine-select').textContent=route==='local'?'llama.cpp':x.title;
  $('engine-select').title=route==='local'?'Выбрать локальную модель':'Выбрать движок чата';
  $('engine-select').setAttribute('aria-label',$('engine-select').title);
  $('model-text').textContent=x.selected?.name||'выбрать модель';
  $('model').dataset.empty=String(!x.selected);
  $('model').title=x.selected ? x.selected.providerID+'/'+x.selected.id:'Выбрать модель (Ctrl+M)';
  const currentPending=x.sessionID&&x.pending.get(x.sessionID);
  const isPending=!!currentPending || x.startup;
  toggle($('send'),!isPending);toggle($('abort'),!!currentPending);
  toggle($('running'),isPending);
  $('running-text').textContent=x.startup?'запускается':'в работе';
  $('send').disabled=!prompt.value.trim()||isPending||x.submitting===true;
  $('abort').disabled=!!currentPending?.aborting;
  renderStatus(x.status,x.status==='ready'&&route==='local'&&x.label?'локально · '+x.label:'',x.version);
  renderNotice(x);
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
  $('motion-text').textContent=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'минимум / система':'включены / система';
  $('state-engine-text').textContent=x.status==='ready'?'остановить '+x.title:r==='local'?'загрузить GGUF':'запустить '+x.title;
  $('state-engine').disabled=['starting','stopping'].includes(x.status);
}
function openSettings(){renderSettings();modal($('settings-box'));}
function usageLabel(result){
  if(result?.source!=='opencode'||result.scope!=='session'||result.state==='unavailable')return '';
  const tokens=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0?new Intl.NumberFormat('ru-RU').format(n):'';
  const money=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0?(n>0&&n<1e-8?n.toExponential(2):n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:n>=.01?4:8,useGrouping:false})):'';
  const cost=money(result.costUsd),input=tokens(result.inputTokens),output=tokens(result.outputTokens);
  const items=[];
  if(cost)items.push('≈ $'+cost);
  if(input)items.push('вход '+input);
  if(output)items.push('выход '+output);
  return items.length?'сессия'+(result.state==='partial'?' / частично':'')+' · '+items.join(' · '):'';
}
function renderUsage(){
  const id=route==='opencode'?map.opencode.sessionID:null;
  const line=$('usage-line');
  line.textContent=(id?usageLabel(usageBySession.get(id)):'')||'расходы API · нет данных';
  line.title=id?'Только выбранная сессия OpenCode. Оценка провайдера — не счёт.':'Общие расходы аккаунта недоступны.';
}
async function refreshUsage(r,id){
  if(r!=='opencode'||!id)return;
  const version=(usageSequence.get(id)||0)+1;usageSequence.set(id,version);
  try{
    const result=await call(r,'usage',{sessionID:id});
    if(usageSequence.get(id)!==version)return;
    usageBySession.set(id,result);
    if(route===r&&map[r].sessionID===id)renderUsage();
  }catch{}
}
function resizeInput(){
  prompt.style.height='auto';
  const h=Math.min(Math.max(42,prompt.scrollHeight),182);
  prompt.style.height=h+'px';
  prompt.style.overflowY=prompt.scrollHeight>h?'auto':'hidden';
}

function renderMessage(m, streamed=false){
  const block=node('article','msg '+m.role+(streamed?' stream':''));
  const head=node('header','msghead');
  const label=node('span');
  label.append(node('span','msg-prefix',m.role==='user'?'›':'▪'),document.createTextNode(m.role==='user'?'ты':m.role==='system'?'движок':'ответ'));
  head.append(label);
  if(m.createdAt){
    const stamp=sessionTime(m.createdAt);
    if(stamp>0){const t=new Date(stamp);if(!Number.isNaN(t.valueOf()))head.append(node('time','',t.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})));}
  }
  const body=node('div','msgbody');
  if(m.role==='user')body.textContent=m.text;
  else for(const chunk of textChunks(m.text)){
    if(chunk.kind==='text')appendText(body,chunk.text);
    else{
      const code=node('div','codeblock'), line=node('div','codehead');
      const copy=btn('копировать',async()=>{
        try{await navigator.clipboard.writeText(chunk.text);copy.textContent='скопировано';}
        catch{copy.textContent='выдели код для копирования';}
      },'link-button');
      line.append(node('span','',chunk.lang||'code'),copy);
      const pre=node('pre','',chunk.text);code.append(line,pre);body.append(code);
    }
  }
  block.append(head,body);
  if(m.state&&['stopped','error'].includes(m.state))block.append(node('div','generation-note',m.state==='stopped'?'ответ остановлен':'ответ неполный'));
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
  renderPermissions();
  renderState();
}
function scheduleRender(){
  if(!scrollRAF)scrollRAF=requestAnimationFrame(()=>{scrollRAF=0;renderMessages();});
}
function renderPermissions(){
  const x=active();if(!x)return;
  const mine=[...x.permissions.values()].filter(p=>p.sessionID===x.sessionID);
  $('permissions').replaceChildren(...mine.map(p=>{
    const box=node('div','permission');
    box.append(node('strong','','Разрешить действие: '+(p.action||'доступ')));
    if(p.resource) box.append(node('pre','',p.resource));
    const actions=node('div','permission-options');
    const handle=async(decision)=>{
      if(p.busy)return;p.busy=true;renderPermissions();
      try{
        await call('opencode','permission',{sessionID:p.sessionID,requestID:p.requestID,decision});
        x.permissions.delete(p.requestID);
      }catch(e){notify('opencode',errorText(e),true);}
      finally{p.busy=false;if(route==='opencode')renderPermissions();}
    };
    const permit=btn('разрешить один раз',()=>void handle('once'));
    const deny=btn('отклонить',()=>void handle('reject'),'inline-button danger');
    permit.disabled=deny.disabled=!!p.busy;
    actions.append(permit,deny);box.append(actions);return box;
  }));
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
  if(r===route){renderSessions();renderMessages();}
  await Promise.all([refreshMessages(r,id,false),refreshUsage(r,id)]);
}
async function newSession(r=route){
  if(!map[r])return null;
  const x=map[r];if(x.creating)return null;
  x.creating=true;renderState();
  try{
    if(!(await ensureReady(r)))return null;
    const record=asSession(await call(r,'newSession',{}));
    if(!record)throw Error('движок не вернул новую сессию');
    const now=x.sessions.filter(s=>s.id!==record.id);now.unshift(record);x.sessions=now;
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
    if(x.pending.size){notify('opencode','сначала останови текущий ответ',true);return;}
    const path=await native('pick_path',{kind:'workspace'});
    if(typeof path!=='string'||!path||path===x.workspace)return;
    const before=x.status;
    if(before==='starting'||before==='stopping'){notify('opencode','дождись окончания запуска или остановки',true);return;}
    const switchReady=before==='ready';
    if(switchReady){await stopEngine('opencode');if(x.status!=='stopped')return;}
    x.workspace=x.workspaceChoice=path;x.sessions=[];x.sessionID=null;x.selected=null;notify('opencode','папка выбрана');
    if(route==='opencode'){renderSessions();renderMessages();}
    await ensureReady('opencode');
  }catch(e){notify('opencode',errorText(e),true);}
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
    x.streams.delete(id);
    if(x.draft===raw)x.draft='';
    if(route===r&&prompt.value===raw){prompt.value='';resizeInput();}
    notify(r,'');
    if(route===r&&x.sessionID===id){followScroll=true;renderMessages();}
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
  if(type==='permission'&&r==='opencode'&&typeof id==='string'&&typeof data.requestID==='string'){
    x.permissions.set(data.requestID,{sessionID:id,requestID:data.requestID,action:String(data.action??''),resource:String(data.resource??'')});
    if(route===r)renderPermissions();
  }
}
async function switchRoute(requested){
  const next=requested==='chat'?lastChat:requested;
  if(!(next in engines))return;
  if(next===route){setRail(false);return;}
  if(active()){active().draft=prompt.value;active().scroll=log.scrollTop;}
  if(route==='freefall'&&$('ff-stop').hidden===false)void ff.stop().catch(()=>{});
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
  if(route!=='opencode')await switchRoute('opencode');
  await pickWorkspace();
}
function openEngine(){
  if(route==='local'){openLocal();return;}
  const picks=['opencode','dsh'].map(r=>{
    const row=btn(engines[r].title,()=>{
      $('engine-picker').close();void switchRoute(r);
    },'pick-row');
    row.append(node('small','',r==='dsh'?'чат DeepSeek':'работа с проектом'));
    if(r===route)row.setAttribute('aria-current','true');
    return row;
  });
  $('engine-options').replaceChildren(...picks);
  modal($('engine-picker'));
  (picks.find(x=>x.hasAttribute('aria-current'))??picks[0]).focus();
}
$('engine-picker').addEventListener('keydown',e=>{
  if(!['ArrowDown','ArrowUp'].includes(e.key))return;
  const rows=[...$('engine-options').querySelectorAll('button')];
  if(!rows.length)return;
  e.preventDefault();const step=e.key==='ArrowDown'?1:-1;
  rows[(rows.indexOf(document.activeElement)+step+rows.length)%rows.length].focus();
});

const actions=()=>[
  ...(route==='freefall'?[]:[
    ['Новая сессия','ctrl+n',()=>newSession(),'/new'],
    ['Выбрать модель','ctrl+m',()=>catalog.show('models',route),'/models'],
    ...(route==='local'?[['Открыть файл GGUF','',()=>openLocal(),'/gguf']]:
      [['Движок чата','',()=>openEngine(),'/engine'],['Аккаунты','',()=>catalog.show('accounts',route),'/accounts'],['Запустить движок','',()=>setup(),'/start']]),
    ...(active()?.status==='ready'?[['Остановить движок','',()=>stopEngine(),'/stop']]:[])
  ]),
  ['Открыть рабочую папку','',()=>workspaceCommand(),'/folder'],
  ['Перейти в чат','ctrl+1',()=>switchRoute('chat'),'/chat'],
  ['Перейти в Freefall','ctrl+2',()=>switchRoute('freefall'),'/freefall'],
  ['Перейти в локальные модели','ctrl+3',()=>switchRoute('local'),'/local'],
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
  const num=Number(k);
  if(num>=1&&num<=3){e.preventDefault();void switchRoute(['chat','freefall','local'][num-1]);}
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
log.addEventListener('scroll',()=>{followScroll=(log.scrollHeight-log.scrollTop-log.clientHeight)<44;},{passive:true});
try{setTheme(localStorage.getItem('relay-theme')||'dark');}catch{setTheme('dark');}
renderSessions();renderMessages();resizeInput();
const listen=window.__TAURI__?.event?.listen;
if(typeof listen==='function'){try{await listen('relay-event',e=>handleEvent(e.payload));}catch(e){notify(route,errorText(e),true);}}
if(await refreshStatus(route)){try{await native('ui_ready');}catch{}}


