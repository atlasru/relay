// DeskMate dictation. No browser microphone or network APIs, no auto-send.
const MAX_MS=20000;
const ns='http://www.w3.org/2000/svg';
const reasonText=(e,fallback)=>{
  const message=e instanceof Error?e.message:typeof e==='string'?e:'';
  return message.trim().slice(0,220)||fallback;
};
function glyph(name){
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','18');svg.setAttribute('height','18');
  svg.setAttribute('aria-hidden','true');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width','1.75');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
  const path=document.createElementNS(ns,'path');path.setAttribute('d',name==='stop'?'M8 8h8v8H8z':name==='close'?'m7 7 10 10M17 7 7 17':'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0V5Zm-3 6a6 6 0 0 0 12 0m-6 6v4m-3 0h6');svg.append(path);return svg;
}
export function insertTranscript(draft, utterance, caret, limit){
  if(typeof utterance!=='string'||!utterance.trim())return {draft,caret,inserted:false};
  const at=Math.max(0,Math.min(draft.length,Number.isSafeInteger(caret)?caret:draft.length));
  const before=draft.slice(0,at),after=draft.slice(at);
  const clean=utterance.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]+/gu,' ').trim();
  if(!clean)return {draft,caret,inserted:false};
  const gap=before&&!/\s$/u.test(before)?' ':'';
  const tail=after&&!/^\s|^[,.;:!?)]/u.test(after)?' ':'';
  let room=limit>0?limit-draft.length-gap.length-tail.length:2500,line='';
  for(const c of clean){if(room<c.length)break;line+=c;room-=c.length;}
  const text=line.trimEnd();if(!text)return {draft,caret,inserted:false};
  return {draft:before+gap+text+tail+after,caret:at+gap.length+text.length,inserted:true};
}
export function initDeskVoice({input,native,onState}){
  const mic=document.getElementById('desk-mic'),box=document.getElementById('desk-voice');
  if(!mic||!box)return {active:()=>false,setEnabled:()=>{},cancel:async()=>{}};
  const label=document.createElement('span'),clock=document.createElement('span'),dismiss=document.createElement('button');
  label.setAttribute('role','status');clock.className='desk-voice-clock';clock.setAttribute('aria-hidden','true');
  dismiss.type='button';dismiss.className='desk-voice-cancel';dismiss.setAttribute('aria-label','Отменить диктовку');dismiss.title='Отменить диктовку';dismiss.append(glyph('close'));
  box.classList.add('desk-voice-status');box.replaceChildren(label,clock,dismiss);
  mic.type='button';mic.classList.add('desk-mic');
  let phase='idle',enabled=true,available=null,unavailable='',message='',id=null,epoch=0;
  let started=0,tick=0,stopTimer=0,icon='',checking=null;
  const active=()=>phase!=='idle';
  function draw(){
    mic.hidden=false;mic.disabled=!enabled||phase==='working';
    mic.dataset.phase=phase;mic.dataset.available=String(available===true);
    mic.setAttribute('aria-pressed',String(phase==='recording'||phase==='arming'));
    const title=phase==='recording'?'Остановить запись':phase==='arming'?'Отменить запуск микрофона':phase==='working'?'Распознаю речь':available===false?'Микрофон недоступен. Нажми, чтобы проверить.':'Голосовой ввод · локально';
    if(mic.title!==title){mic.title=title;mic.setAttribute('aria-label',title);}
    const next=phase==='recording'||phase==='arming'?'stop':'mic';
    if(icon!==next){icon=next;mic.replaceChildren(glyph(icon));}
    const status=phase==='arming'?'Открываю микрофон…':phase==='recording'?'Запись · локально':phase==='working'?'Распознаю речь на устройстве…':message;
    if(label.textContent!==status)label.textContent=status;
    box.dataset.phase=phase;box.hidden=!status;
    dismiss.hidden=phase==='idle';clock.hidden=phase!=='recording';
  }
  function clearTimers(){clearInterval(tick);clearTimeout(stopTimer);tick=stopTimer=0;}
  function set(next,notice=''){phase=next;message=notice;draw();onState?.();}
  function probe(){
    if(checking)return checking;
    checking=Promise.resolve(native('deskmate_voice_status',{})).then(v=>{
      available=v?.available===true;unavailable=reasonText(v?.reason,'Локальное распознавание недоступно.');return available;
    },()=>{available=false;unavailable='Локальное распознавание недоступно.';return false;}).finally(()=>{checking=null;draw();});
    return checking;
  }
  async function cancel(){
    if(!active()) return;
    const old=id; ++epoch;id=null;clearTimers();set('idle');
    try{await native('deskmate_voice_cancel',{id:old});}catch{}
  }
  async function finish(){
    if(phase!=='recording'||!Number.isSafeInteger(id))return;
    const n=epoch,current=id;
    clearTimers();set('working');
    try{
      const reply=await native('deskmate_voice_finish',{id:current});
      if(n!==epoch||phase!=='working'||!enabled)return;
      const at=input.selectionEnd??input.value.length;
      const insert=insertTranscript(input.value,reply,at,input.maxLength);
      if(!insert.inserted){set('idle','Не удалось добавить текст. Попробуй ещё раз.');return;}
      set('idle');input.value=insert.draft;
      input.focus({preventScroll:true});input.setSelectionRange(insert.caret,insert.caret);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }catch(error){if(n===epoch)set('idle',reasonText(error,'Распознавание не завершилось.'));}
    finally{if(n===epoch)id=null;}
  }
  async function start(){
    if(!enabled||active())return;
    const n=++epoch;
    set('arming');
    try{
      if(available!==true&&!(await probe())){
        if(n===epoch)set('idle',unavailable);
        return;
      }
      if(n!==epoch||!enabled)return;
      const response=await native('deskmate_voice_start',{language:'auto'});
      if(n!==epoch||!enabled){if(Number.isSafeInteger(response?.id))void Promise.resolve(native('deskmate_voice_cancel',{id:response.id})).catch(()=>{});return;}
      if(!Number.isSafeInteger(response?.id)||response.id<1)throw Error('Микрофон не запустился.');
      id=response.id;started=performance.now();clock.textContent='0:00';set('recording');
      tick=setInterval(()=>{clock.textContent='0:'+String(Math.min(20,Math.floor((performance.now()-started)/1000))).padStart(2,'0');},250);
      const limit=Number.isFinite(response.recordLimitMs)?Math.max(1000,Math.min(MAX_MS,response.recordLimitMs)):MAX_MS;
      stopTimer=setTimeout(()=>void finish(),limit);
    }catch(error){if(n===epoch)set('idle',reasonText(error,'Не удалось открыть микрофон.'));}
  }
  mic.addEventListener('click',e=>{
    if(!e.isTrusted)return;
    if(phase==='recording')void finish();else if(phase==='arming')void cancel();else if(!active())void start();
  });
  dismiss.addEventListener('click',e=>{if(e.isTrusted)void cancel();});
  window.addEventListener('blur',()=>{if(active())void cancel();});
  window.addEventListener('pagehide',()=>{if(active())void cancel();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&active())void cancel();});
  // Metadata-only, fingerprinting no audio. Start is reachable only from the
  // explicitly activated mic button above. The probe can be retried by a click.
  draw();void probe();
  return {active,setEnabled(value){enabled=value===true;if(!enabled&&active())void cancel();else draw();},cancel};
}
