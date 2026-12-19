import {$,native,toggle} from './dom.mjs';
import {hydrateIcons} from './icons.mjs';
import {deskIntent} from './desk-intent.mjs';
import {initDeskScreen} from './desk-screen.mjs';
import {initDeskVoice} from './desk-voice.mjs';
import {renderMarkdown} from './markdown.mjs';

hydrateIcons();
const form=$('desk-form'),input=$('desk-input'),send=$('desk-send'),model=$('desk-model'),stop=$('desk-stop'),notice=$('desk-notice'),
  visualButton=$('desk-window'),choiceBox=$('desk-choice'),back=$('ds-back');
let pending=false,wait=null,data={phase:'idle',mayAsk:false},lastSent='',localError='',manualVisual=false,choice=false;
let acknowledgedPaint=false,voice=null,screen=null,renderedResponse='',renderedStreaming=false;
const busy=()=>['starting','running','stopping'].includes(data.phase);
const rpc=(action,text,context)=>native('deskmate_action',{action,...(text!==undefined?{text}:{}),...(context!==undefined?{context}:{})});
const inScreen=()=>screen?.active()===true;
const recording=()=>voice?.active()===true;
function render(){
  const screenMode=inScreen(),intent=manualVisual?'visual':deskIntent(input.value),active=busy(),disabled=pending||active||recording();
  $('desk-main').dataset.stage=screenMode?'visual':'ask';
  $('desk-subtitle').textContent=screenMode?'Помощь по окну':'Быстрый помощник';
  toggle(form,!screenMode);toggle($('desk-footer'),!screenMode);
  input.disabled=(pending||active)&&!recording();
  model.disabled=disabled;visualButton.disabled=disabled;
  visualButton.setAttribute('aria-pressed',String(manualVisual));
  $('desk-hint').textContent=manualVisual||intent==='visual'?'Дальше выберешь окно. Без разрешения снимка не будет.':'';
  $('desk-model-name').textContent=data.model||'Выбрать модель';
  model.title=[data.currentProvider,data.model].filter(Boolean).join(' · ')||'Выбрать модель';
  const button=intent==='visual'?'Выбрать окно':'Отправить вопрос';
  send.setAttribute('aria-label',button);send.title=button+' (Enter)';
  send.disabled=disabled||!input.value.trim()||intent==='text'&&!data.mayAsk;
  $('desk-choice-text').disabled=!data.mayAsk||disabled;
  $('desk-choice-visual').disabled=disabled;
  toggle(choiceBox,choice&&!screenMode);
  toggle(stop,active);stop.disabled=data.phase==='stopping';
  $('desk-project').disabled=disabled;
  $('pet').dataset.busy=String(active||screen?.busy()===true);
  const messages={starting:'Открываю быстрый чат…',running:'Модель отвечает…',stopping:'Останавливаю…'};
  const message=localError||data.message||messages[data.phase]||'';
  if(notice.textContent!==message)notice.textContent=message;
  notice.dataset.error=String(!!localError||data.phase==='error');
  const response=$('desk-response'),text=data.response||'';
  if(renderedResponse!==text||renderedStreaming!==active){
    renderedResponse=text;renderedStreaming=active;
    response.replaceChildren(renderMarkdown(text,{streaming:active}));
  }
  $('desk-response-label').textContent=data.replyModel||'Ответ';
  toggle($('desk-result'),!!text&&!screenMode);
  $('desk-full').firstChild.nodeValue=data.canOpen?'Открыть этот чат':'Открыть Relay';
  voice?.setEnabled(!pending&&!active&&!screenMode&&!choice);
}
function receive(e){
  if(!e||typeof e!=='object')return;
  const old=data;
  data=e;
  if(data.theme==='light'||data.theme==='dark')document.documentElement.dataset.theme=data.theme;
  if(pending||old.phase!==data.phase){clearTimeout(wait);pending=false;localError='';}
  if(lastSent&&data.submitted&&input.value===lastSent)input.value='';
  if(['done','error','stopped'].includes(data.phase)){
    if(data.phase==='error'&&lastSent&&!input.value)input.value=lastSent;
    lastSent='';
  }
  render();
  if(!acknowledgedPaint){acknowledgedPaint=true;void rpc('painted').catch(()=>{});}
}
async function doAction(action,body,context){
  try{await rpc(action,body,context);}
  catch(err){pending=false;clearTimeout(wait);localError=String(err instanceof Error?err.message:err).slice(0,400);render();}
}
function layout(stage){void native('deskmate_layout',{stage}).catch(()=>{});}
async function enterScreen(){
  if(inScreen()||pending||busy()||recording())return;
  const text=input.value.trim();
  if(!text||text.length>2000){localError='задача для окна должна быть не длиннее 2 000 символов.';render();return;}
  choice=false;manualVisual=false;localError='';
  layout('visual');await screen.open(text);
}
function exitScreen(){
  if(!inScreen())return;
  void screen.close();
  layout('ask');render();input.focus({preventScroll:true});
}
function ask(){
  if(pending||busy()||recording()||!data.mayAsk||!input.value.trim())return;
  const id=data.context;
  if(!Number.isSafeInteger(id)||id<1)return;
  choice=false;manualVisual=false;
  const text=input.value.trim();
  lastSent=input.value;localError='';pending=true;render();
  wait=setTimeout(()=>{pending=false;localError='Relay не ответил. Вопрос не будет повторён автоматически.';render();},8000);
  void doAction('ask',text,id);
}
screen=initDeskScreen({onState:render});
voice=initDeskVoice({input,native,onState:render});
$('desk-close').addEventListener('click',()=>void doAction('close'));
$('desk-full').addEventListener('click',()=>void doAction('full'));
$('desk-project').addEventListener('click',()=>void doAction('agent',input.value.trim()));
model.addEventListener('click',()=>void doAction('model'));
visualButton.addEventListener('click',()=>{
  if(visualButton.disabled)return;
  manualVisual=!manualVisual;choice=false;localError='';render();input.focus({preventScroll:true});
});
stop.addEventListener('click',()=>void doAction('stop'));
back.addEventListener('click',exitScreen);
$('desk-choice-text').addEventListener('click',ask);
$('desk-choice-visual').addEventListener('click',()=>void enterScreen());
input.addEventListener('input',()=>{localError='';choice=false;render();});
form.addEventListener('submit',e=>{
  e.preventDefault();
  if(send.disabled||recording())return;
  const intent=manualVisual?'visual':deskIntent(input.value);
  if(intent==='visual'){void enterScreen();return;}
  if(intent==='choice'){choice=true;render();$('desk-choice-visual').focus({preventScroll:true});return;}
  ask();
});
input.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
    e.preventDefault();if(!send.disabled)form.requestSubmit();
  }
});
document.addEventListener('keydown',e=>{
  if(e.key===' '&&e.ctrlKey&&e.shiftKey&&!e.altKey){e.preventDefault();void doAction('close');return;}
  if(e.key==='Escape'){
    e.preventDefault();
    if(recording()){void voice.cancel();return;}
    if(inScreen()){exitScreen();return;}
    if(choice){choice=false;render();input.focus({preventScroll:true});return;}
    void doAction('close');
  }
});
render();
try{
  await window.__TAURI__.event.listen('deskmate-state',event=>receive(event.payload));
  window.addEventListener('focus',()=>void doAction('ready'));
  await rpc('ready');
  input.focus({preventScroll:true});
}catch(e){localError=String(e instanceof Error?e.message:e).slice(0,300);render();}

