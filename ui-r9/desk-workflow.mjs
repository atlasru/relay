// DeskMate 3.1.1 quick response/handoff adapted for Relay, MIT; see DeskMate-LICENSE.txt.
// Model input, events and permissions stay on the main app's existing engine bridge.
const channels=new Set(['dsh','opencode','local']);
const MAX_REPLY=18000, MAX_BUBBLE=520;
export function clipBubble(text,max=MAX_BUBBLE) {
  const chars=Array.from(String(text||''));
  return chars.length>max ? chars.slice(0,max-1).join('').trimEnd()+'…' : chars.join('');
}
const string=(x,n=18000)=>typeof x==='string'?x.slice(0,n):'';
function modelIdentity(x) {return x?.engine&&x.modelID&&x.providerID?[x.engine,x.providerID,x.modelID].join('\u0000'):'';}
export function initDeskWorkflow({call,getContext,asSession,asMessage,publish,onHistory,onBinding=()=>{},handoff,formatError,timeoutMs=900_000}) {
  let visible=false, revision=0, signature='', last='', job=null, previous=null, stalledMessage='';
  function context() {
    const c=getContext(), identity=modelIdentity(c);
    const next=JSON.stringify([identity,c?.ready===true,c?.blocked===true]);
    if(next!==signature){signature=next;revision++;}
    return {...c,identity,revision};
  }
  function tell() {
    if(!visible)return;
    const c=context(), j=job??previous;
    const state={theme:c.theme==='light'?'light':'dark',context:revision,
      mayAsk:!!c.identity&&c.ready===true&&!c.blocked&&channels.has(c.engine)&&!job,
      model:clipBubble(c.model||'',120),currentProvider:clipBubble(c.provider||'',68),
      phase:j?.phase??'idle',message:stalledMessage||j?.message||'',
      response:clipBubble(j?.response??''),canOpen:!!j?.id&&!job,
      replyModel:clipBubble(j?.model??'',120),submitted:!!j?.sent};
    const key=JSON.stringify(state);
    if(key===last)return;
    last=key;void Promise.resolve(publish(state)).catch(()=>{if(last===key)last='';});
  }
  function complete(j,phase,message='') {
    if(job!==j||j.closing)return;
    j.closing=true;clearTimeout(j.timer);j.phase=phase;j.message=message;
    j.events.clear();previous=j;job=null;tell();
    if(j.id)void Promise.resolve(onHistory(j.engine)).catch(()=>{});
  }
  function args(j) {return j.engine==='local'?{sessionId:j.id}:{sessionID:j.id};}
  function chooseText(j) {j.response=Array.from(j.events.values()).filter(Boolean).join('\n\n').slice(0,MAX_REPLY);tell();}
  async function collect(j) {
    if(job!==j||j.cancelled||j.closing||j.collecting)return;
    j.collecting=true;
    try {
      const data=await call(j.engine,'messages',args(j));
      if(job!==j||j.cancelled)return;
      const items=(Array.isArray(data)?data:Array.isArray(data?.messages)?data.messages:[]).map(asMessage).filter(x=>x?.role==='assistant');
      const text=items.map(m=>string(m.text)).filter(Boolean).join('\n\n').slice(0,MAX_REPLY);
      if(text)j.response=text;
      complete(j,j.response.trim()?'done':'error',j.response.trim()?'':'модель не вернула текст.');
    } catch(error) {
      if(job!==j||j.cancelled)return;
      complete(j,j.response.trim()?'done':'error',j.response.trim()?'':formatError(error));
    }
  }
  async function ask(text,id) {
    const c=context();
    if(job||!visible)return;
    if(c.revision!==id||c.ready!==true||!c.identity||c.blocked||!channels.has(c.engine)){
      stalledMessage=c.blocked?'в Relay уже идёт ответ.':'выбор модели изменился. проверь модель и отправь вопрос ещё раз.';
      previous=null;tell();return;
    }
    stalledMessage='';previous=null;
    const j={engine:c.engine,model:c.model,providerID:c.providerID,modelID:c.modelID,phase:'starting',
      response:'',events:new Map(),cancelled:false,closing:false,sent:false,collecting:false,timer:null};
    job=j;tell();
    try{
      // DeskMate asks in a fresh session. No existing conversation, workspace or files
      // are passed. OC denies all project tools for this exact turn even when its
      // currently selected directory would otherwise expose Relay's file broker.
      const p=j.engine==='local'?{}:{mode:'chat'};
      const session=asSession(await call(j.engine,'newSession',p));
      if(job!==j||j.cancelled) {
        if(session?.id)void Promise.resolve(onHistory(j.engine)).catch(()=>{});
        return;
      }
      if(!session||j.engine!=='local'&&session.mode!=='chat')throw Error('Не удалось создать отдельный быстрый чат.');
      j.id=session.id;
      if(context().identity!==c.identity)throw Error('Модель изменилась. Отправь вопрос ещё раз.');
      if(j.engine!=='local')onBinding(j.engine,j.id,{providerID:j.providerID,id:j.modelID});
      j.phase='running';j.sent=true;tell();
      j.timer=setTimeout(()=>{if(job===j)void stop('Нет ответа. Запрос остановлен.');},timeoutMs);
      const opts=j.engine==='local'?{...args(j),text}:{...args(j),text,model:{
        providerID:j.providerID,modelID:j.modelID
      },...(j.engine==='opencode'?{noProjectTools:true}:{})};
      j.submission=Promise.resolve(call(j.engine,'prompt',opts));
      const result=await j.submission;
      if(job!==j||j.cancelled)return;
      if(result?.error)throw Error(result.error);
      if(j.engine==='local'||result?.accepted!==true&&result?.message)await collect(j);
      else if(result?.accepted!==true)throw Error('Модель не приняла вопрос.');
    }catch(error){if(job===j&&!j.cancelled)complete(j,'error',formatError(error));}
  }
  async function stop(message='Ответ остановлен.') {
    const j=job;if(!j||j.cancelled)return;
    j.cancelled=true;j.phase='stopping';j.message='Останавливаю ответ';tell();
    try {
      if(j.id&&j.sent){
        let result=await call(j.engine,'abort',args(j));
        // During remote prompt handshakes Stop can win before the provider
        // queues the request. If the same prompt is nevertheless accepted,
        // interrupt that same session again, never replay or cancel a different chat.
        if(j.engine!=='local'&&j.submission){
          const hint=await j.submission.catch(()=>null);
          if(hint?.accepted===true&&job===j)result=await call(j.engine,'abort',args(j));
          else if(!hint)result={stopped:true};
        }
        if(result?.stopped===false||result?.aborted===false)throw Error('Движок не подтвердил остановку.');
      }
      complete(j,'stopped',message);
    } catch(error) {complete(j,'error',formatError(error));}
  }
  function event(ev) {
    const j=job,d=ev?.data;
    if(!j||j.engine!==ev?.engine||!d||j.cancelled||j.closing)return;
    if(ev.type==='status'&&['error','stopped'].includes(d.status)){
      complete(j,'error','Движок остановился.');return;
    }
    if(!j.id||j.id!==(d.sessionID??d.sessionId??d.session?.id))return;
    if(ev.type==='error'){complete(j,'error',formatError(d.message??d.error));return;}
    if(ev.type==='idle'||ev.type==='done'){void collect(j);return;}
    const key=String(d.messageID??d.messageId??d.message?.id??'answer').slice(0,250);
    if(j.events.size>=50&&!j.events.has(key))return;
    if(['text','delta','text-delta'].includes(ev.type)) {
      const delta=string(d.delta??d.text);
      if(delta){j.events.set(key,((j.events.get(key)||'')+delta).slice(0,MAX_REPLY));chooseText(j);}
    }else if(ev.type==='message') {
      const msg=asMessage(d.message??d);
      if(msg?.role==='assistant'&&msg.text){j.events.set(String(msg.id||key),string(msg.text));chooseText(j);}
    }
  }
  function action(p) {
    switch(p?.action){
      case 'ready':visible=true;last='';tell();return;
      case 'closed':visible=false;last='';void stop();return;
      case 'stop':void stop();return;
      case 'ask':void ask(p.text,p.context);return;
      case 'full':{
        const j=job??previous;
        void Promise.resolve(handoff('full','',j?.id&&!job?{engine:j.engine,id:j.id}:null)).catch(()=>{});
        return;
      }
      case 'model':case 'agent':
        if(p.action==='agent'&&typeof p.text!=='string')return;
        void Promise.resolve(handoff(p.action,p.text??'',null)).catch(()=>{});
    }
  }
  return {action,event,update:tell,busy:engine=>job?.engine===engine};
}

