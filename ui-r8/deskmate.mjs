import {$,native,toggle} from './dom.mjs';
import { hydrateIcons } from './icons.mjs';
hydrateIcons();
const form=$('desk-form'),input=$('desk-input'),send=$('desk-send'),model=$('desk-model'),stop=$('desk-stop'),notice=$('desk-notice');
const modes=Array.from(document.querySelectorAll('[data-mode]'));
const words={
  ask:['Напиши быстрый вопрос','Отдельный чат, без доступа к файлам.','Отправить вопрос'],
  agent:['Напиши задачу для проекта','Откроется редактор задачи. Папку и права выбираешь в Relay.','В проект'],
  freefall:['Что нужно найти в окне?','Сначала выберешь окно и проверишь снимок.','Открыть Freefall'],
};
let mode='ask', pending=false, wait=null, data={phase:'idle',mayAsk:false}, lastSent='', localError='';
const busy=()=>['starting','running','stopping'].includes(data.phase);
let acknowledgedPaint=false;
const rpc=(action,text,context)=>native('deskmate_action',{action,...(text!==undefined?{text}:{}),...(context!==undefined?{context}:{})});
function render(){
  const [placeholder,hint,button]=words[mode];
  input.placeholder=placeholder;
  input.maxLength=mode==='freefall'?2000:6000;
  input.disabled=pending||busy();
  model.disabled=pending||busy();
  for(const tab of modes){tab.setAttribute('aria-pressed',String(tab.dataset.mode===mode));tab.disabled=pending||busy();}
  $('desk-hint').textContent=hint;
  model.hidden=mode!=='ask';
  $('desk-model-name').textContent=data.model||'Выбрать модель';
  model.title=[data.currentProvider,data.model].filter(Boolean).join(' · ')||'Выбрать модель';
  const label=$('desk-send-label');
  toggle(label,mode!=='ask');
  label.textContent=mode==='ask'?'':button;
  toggle(send.querySelector('[data-icon]'),mode==='ask');
  send.setAttribute('aria-label',button);
  send.title=button;
  send.disabled=pending||busy()||mode==='ask'&&(!data.mayAsk||!input.value.trim());
  toggle(stop,busy());stop.disabled=data.phase==='stopping';
  $('pet').dataset.busy=String(busy());
  const messages={starting:'Открываю быстрый чат…',running:'Модель отвечает…',stopping:'Останавливаю…'};
  const message=localError||data.message||messages[data.phase]||'';
  if(notice.textContent!==message)notice.textContent=message;
  notice.dataset.error=String(!!localError||data.phase==='error');
  const response=$('desk-response'),result=$('desk-result');
  if(response.textContent!==(data.response||''))response.textContent=data.response||'';
  $('desk-response-label').textContent=data.replyModel||'Ответ';
  toggle(result,!!data.response);
  $('desk-full').firstChild.nodeValue=data.canOpen?'Открыть этот чат':'Открыть Relay';
}
function receive(e) {
  if(!e||typeof e!=='object')return;
  const old=data;
  data=e;
  if(data.theme==='light'||data.theme==='dark')document.documentElement.dataset.theme=data.theme;
  if(pending||old.phase!==data.phase){
    clearTimeout(wait);pending=false;localError='';
  }
  if(lastSent&&data.submitted&&input.value===lastSent){input.value='';}
  if(['done','error','stopped'].includes(data.phase)){
    if(data.phase==='error'&&lastSent&&!input.value)input.value=lastSent;
    lastSent='';
  }
  render();
  if(!acknowledgedPaint){
    acknowledgedPaint=true;
    void rpc('painted').catch(()=>{});
  }
}
async function doAction(action,body,context) {
  try {await rpc(action,body,context);}
  catch(err){pending=false;clearTimeout(wait);localError=String(err instanceof Error?err.message:err).slice(0,400);render();}
}
function chooseMode(value){
  if(!Object.hasOwn(words,value)||pending||busy())return;
  mode=value;localError='';render();input.focus({preventScroll:true});
}
for(const button of modes)button.addEventListener('click',()=>chooseMode(button.dataset.mode));
$('desk-close').addEventListener('click',()=>void doAction('close'));
$('desk-full').addEventListener('click',()=>void doAction('full'));
model.addEventListener('click',()=>void doAction('model'));
stop.addEventListener('click',()=>void doAction('stop'));
input.addEventListener('input',()=>{localError='';render();});
form.addEventListener('submit',e=>{
  e.preventDefault();
  if(send.disabled)return;
  const text=input.value.trim();
  if(mode!=='ask'){void doAction(mode,text);return;}
  const id=data.context;
  if(!Number.isSafeInteger(id)||id<1)return;
  lastSent=input.value;localError='';pending=true;render();
  wait=setTimeout(()=>{pending=false;localError='Relay не ответил. Вопрос не будет повторён автоматически.';render();},8000);
  void doAction('ask',text,id);
});
input.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
    e.preventDefault();if(!send.disabled)form.requestSubmit();
  }
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'||e.key===' '&&e.ctrlKey&&e.shiftKey&&!e.altKey){
    e.preventDefault();void doAction('close');
  }
});
render();
try {
  await window.__TAURI__.event.listen('deskmate-state',event=>receive(event.payload));
  window.addEventListener('focus',()=>void doAction('ready'));
  await rpc('ready');
  input.focus({preventScroll:true});
}catch(e){localError=String(e instanceof Error?e.message:e).slice(0,300);render();}

