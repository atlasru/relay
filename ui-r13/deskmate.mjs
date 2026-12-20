import {localizeDesk} from './desk-copy.mjs';
import {getLanguage,setLanguage,t} from './i18n.mjs';
import {$,native,toggle} from './dom.mjs';
import {hydrateIcons} from './icons.mjs';
import {deskIntent} from './desk-intent.mjs';
import {initDeskScreen} from './desk-screen.mjs';
import {initDeskVoice} from './desk-voice.mjs';
import {renderMarkdown} from './markdown.mjs';

localizeDesk();
hydrateIcons();
const shell=$('desk-main'), form=$('desk-form'), input=$('desk-input'), send=$('desk-send'),
  model=$('desk-model'), stop=$('desk-stop'), notice=$('desk-notice'), pet=$('pet'),
  menuBox=$('desk-menu'), visualButton=$('desk-window'), choiceBox=$('desk-choice'), result=$('desk-result'), back=$('ds-back');
let pending=false,wait=null,data={phase:'idle',mayAsk:false},lastSent='',localError='',manualVisual=false,choice=false,menu=false;
let acknowledgedPaint=false,voice=null,screen=null,renderedResponse='',renderedStreaming=false,dismissedReply=false;
let desiredStage='quick',sentLayout='',layoutFrame=0,layoutRevision=0;
const busy=()=>['starting','running','stopping'].includes(data.phase);
const rpc=(action,text,context)=>native('deskmate_action',{action,...(text!==undefined?{text}:{}),...(context!==undefined?{context}:{})});
const inScreen=()=>screen?.active()===true;
const recording=()=>voice?.active()===true;
const intent=()=>manualVisual?'visual':deskIntent(input.value);
function configureSurface(){
  cancelAnimationFrame(layoutFrame);
  layoutFrame=requestAnimationFrame(()=>{
    // The native picker clamps dimensions again. Only send a bounded presentation
    // request; never make size a side channel for transcription or target identity.
    const content=Math.ceil(shell.getBoundingClientRect().height);
    const stage=desiredStage==='visual'?'visual':desiredStage==='ask'||content>112?'ask':'quick';
    const height=stage==='ask'?Math.max(112,Math.min(332,Math.ceil(content/4)*4)):undefined;
    const next=stage+(height??'');
    shell.dataset.stage=stage;
    if(sentLayout===next)return;
    sentLayout=next;
    const revision=++layoutRevision;
    void native('deskmate_layout',{stage,...(height!==undefined?{height}:{})}).then(result=>{
      if(revision!==layoutRevision||sentLayout!==next)return;
      if(result?.material==='panel-glass'||result?.material==='solid')
        document.documentElement.dataset.material=result.material;
    }).catch(()=>{if(revision===layoutRevision&&sentLayout===next)sentLayout='';});
  });
}
function render(){
  const screenMode=inScreen(),route=intent(),active=busy(),disabled=pending||active||recording();
  toggle(form,!screenMode);toggle($('desk-shelf'),!screenMode);
  input.disabled=(pending||active)&&!recording();
  model.disabled=disabled;visualButton.disabled=disabled;
  visualButton.setAttribute('aria-pressed',String(manualVisual));
  toggle($('desk-screen-active'),manualVisual&&!screenMode);
  $('desk-screen-active').disabled=disabled;
  $('desk-model-name').textContent=data.model||t('Выбрать модель',"Choose a model");
  model.title=[data.currentProvider,data.model].filter(Boolean).join(' · ')||t('Выбрать модель',"Choose a model");
  const needsModel=route==='text'&&!data.mayAsk&&!data.model;
  const button=route==='visual'?t('Выбрать окно',"Choose a window"):needsModel?t('Выбрать модель',"Choose a model"):t('Отправить вопрос',"Send question");
  send.setAttribute('aria-label',button);send.title=button+' (Enter)';
  send.disabled=disabled||!input.value.trim()||route==='text'&&!data.mayAsk&&!needsModel;
  $('desk-choice-text').disabled=disabled;
  $('desk-choice-visual').disabled=disabled;
  toggle(choiceBox,choice&&!screenMode&&!menu);
  toggle(stop,active);stop.disabled=data.phase==='stopping';
  toggle(send,!active);
  $('desk-project').disabled=disabled;
  pet.dataset.busy=String(active||screen?.busy()===true);
  pet.setAttribute('aria-expanded',String(menu&&!screenMode));
  toggle(menuBox,menu&&!screenMode);
  const messages={starting:t('Открываю чат…',"Opening chat\u2026"),running:t('Модель отвечает…',"Generating response\u2026"),stopping:t('Останавливаю…',"Stopping\u2026")};
  const modeHint=manualVisual?t('Помощь по окну',"Window help"):route==='visual'&&input.value.trim()?t('Дальше выберешь окно',"Choose a window next"):'';
  const message=localError||(dismissedReply&&!active?'':data.message)||messages[data.phase]||modeHint;
  if(notice.textContent!==message)notice.textContent=message;
  toggle(notice,!!message&&!screenMode);
  notice.dataset.error=String(!!localError||data.phase==='error');
  const response=$('desk-response'),text=data.response||'';
  if(renderedResponse!==text||renderedStreaming!==active){
    renderedResponse=text;renderedStreaming=active;
    response.replaceChildren(renderMarkdown(text,{streaming:active}));
  }
  $('desk-response-label').textContent=data.replyModel||t('Ответ',"Reply");
  const showReply=!!text&&!screenMode&&!dismissedReply&&!menu&&!choice;
  toggle(result,showReply);
  toggle($('desk-open-chat'),data.canOpen);
  $('desk-full-label').textContent=data.canOpen?t('Открыть этот чат',"Open this chat"):t('Открыть Relay',"Open Relay");
  voice?.setEnabled(!pending&&!active&&!screenMode&&!choice);
  desiredStage=screenMode?'visual':menu||choice||showReply||active||recording()||!!message?'ask':'quick';
  if(screenMode)shell.dataset.stage='visual';
  configureSurface();
}
function receive(e){
  if(!e||typeof e!=='object')return;
  const old=data;
  data=e;
  if((e.language==='en'||e.language==='ru')&&e.language!==getLanguage()){setLanguage(e.language);localizeDesk();}
  if(data.theme==='light'||data.theme==='dark')document.documentElement.dataset.theme=data.theme;
  if(pending||old.phase!==data.phase){clearTimeout(wait);pending=false;localError='';}
  if(lastSent&&data.submitted&&input.value===lastSent)input.value='';
  if(['done','error','stopped'].includes(data.phase)){
    if(data.phase==='error'&&lastSent&&!input.value)input.value=lastSent;
    lastSent='';
  }
  render();
  if(!acknowledgedPaint){
    acknowledgedPaint=true;
    const loaded=document.fonts?.load('450 15px "Relay Sans"',input.placeholder).catch(()=>{});
    // Don't expose a frame of the fallback face at hotkey summon. A missing
    // local font or an occluded WebView must never prevent showing the popup.
    void Promise.race([loaded,new Promise(ok=>setTimeout(ok,140))]).then(notifyPainted);
  }
}
async function doAction(action,body,context){
  try{await rpc(action,body,context);}
  catch(err){pending=false;clearTimeout(wait);localError=String(err instanceof Error?err.message:err).slice(0,400);render();}
}
function dismissMenu(focus=false){
  menu=false;render();
  if(focus)input.focus({preventScroll:true});
}
function showMenu(){
  if(inScreen()||recording())return;
  menu=!menu;choice=false;render();
  if(menu)menuBox.querySelector('button:not([disabled])')?.focus({preventScroll:true});
  else input.focus({preventScroll:true});
}
async function enterScreen(){
  if(inScreen()||pending||busy()||recording())return;
  const text=input.value.trim();
  if(!text||text.length>2000){
    localError=t('Для окна напиши задачу до 2 000 символов.',"Window help is limited to 2,000 characters.");
    render();return;
  }
  choice=false;menu=false;manualVisual=false;localError='';
  await screen.open(text);
}
function exitScreen(){
  if(!inScreen())return;
  void screen.close();
  input.focus({preventScroll:true});
}
function ask(){
  if(pending||busy()||recording()||!input.value.trim())return;
  if(!data.mayAsk){dismissMenu();void doAction('model');return;}
  const id=data.context;
  if(!Number.isSafeInteger(id)||id<1)return;
  choice=false;menu=false;manualVisual=false;dismissedReply=false;
  const text=input.value.trim();
  lastSent=input.value;localError='';pending=true;render();
  wait=setTimeout(()=>{pending=false;localError=t('Relay не ответил. Вопрос не будет повторён автоматически.',"Relay timed out. Your request will not be retried automatically.");render();},8000);
  void doAction('ask',text,id);
}
function notifyPainted(){
  let sent=false;
  const ack=()=>{if(!sent){sent=true;void rpc('painted').catch(()=>{});}};
  requestAnimationFrame(()=>requestAnimationFrame(ack));
  // An occluded WebView can pause animation frames; don't strand the popup.
  setTimeout(ack,55);
}
function reopen(){
  if(recording())void voice.cancel();
  if(inScreen())void screen.close();
  menu=false;choice=false;manualVisual=false;dismissedReply=true;localError='';
  sentLayout='';
  render();input.focus({preventScroll:true});notifyPainted();
}
screen=initDeskScreen({onState:render});
voice=initDeskVoice({input,native,onState:render});
pet.addEventListener('click',showMenu);
pet.addEventListener('dblclick',()=>{dismissMenu();void doAction('full');});
$('desk-close').addEventListener('click',()=>void doAction('close'));
$('desk-full').addEventListener('click',()=>{dismissMenu();void doAction('full');});
$('desk-open-chat').addEventListener('click',()=>void doAction('full'));
$('desk-result-close').addEventListener('click',()=>{dismissedReply=true;render();input.focus({preventScroll:true});});
$('desk-project').addEventListener('click',()=>{dismissMenu();void doAction('agent',input.value.trim());});
model.addEventListener('click',()=>{dismissMenu();void doAction('model');});
visualButton.addEventListener('click',()=>{
  if(visualButton.disabled)return;
  if(input.value.trim()&&!manualVisual){void enterScreen();return;}
  manualVisual=!manualVisual;choice=false;localError='';dismissMenu(true);
});
$('desk-screen-active').addEventListener('click',()=>{manualVisual=false;render();input.focus({preventScroll:true});});
stop.addEventListener('click',()=>void doAction('stop'));
back.addEventListener('click',exitScreen);
$('desk-choice-text').addEventListener('click',ask);
$('desk-choice-visual').addEventListener('click',()=>void enterScreen());
input.addEventListener('input',()=>{localError='';choice=false;render();});
form.addEventListener('submit',e=>{
  e.preventDefault();
  if(send.disabled||recording())return;
  const route=intent();
  if(route==='visual'){void enterScreen();return;}
  if(route==='choice'){choice=true;render();$('desk-choice-visual').focus({preventScroll:true});return;}
  ask();
});
input.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
    e.preventDefault();if(!send.disabled)form.requestSubmit();
  }
});
menuBox.addEventListener('keydown',e=>{
  if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;
  const candidates=Array.from(menuBox.querySelectorAll('button:not([disabled])'));
  if(!candidates.length)return;
  e.preventDefault();
  const at=candidates.indexOf(document.activeElement);
  candidates[(at+(e.key==='ArrowDown'?1:-1)+candidates.length)%candidates.length]?.focus();
});
document.addEventListener('pointerdown',e=>{if(menu&&!menuBox.contains(e.target)&&!pet.contains(e.target))dismissMenu();});
document.addEventListener('keydown',e=>{
  if(e.key===' '&&e.ctrlKey&&e.shiftKey&&!e.altKey){e.preventDefault();void doAction('close');return;}
  if(e.key==='Escape'){
    e.preventDefault();
    if(recording()){void voice.cancel();return;}
    if(inScreen()){exitScreen();return;}
    if(menu){dismissMenu(true);return;}
    if(choice){choice=false;render();input.focus({preventScroll:true});return;}
    void doAction('close');
  }
});
new ResizeObserver(configureSurface).observe(shell);
render();
try{
  await window.__TAURI__.event.listen('deskmate-state',event=>receive(event.payload));
  await window.__TAURI__.event.listen('deskmate-surface',event=>{if(event.payload?.stage==='quick')reopen();});
  window.addEventListener('storage',e=>{if(e.key==='relay.language'){localizeDesk();render();}});
  window.addEventListener('focus',()=>void doAction('ready'));
  await rpc('ready');
  input.focus({preventScroll:true});
}catch(e){localError=String(e instanceof Error?e.message:e).slice(0,300);render();}

