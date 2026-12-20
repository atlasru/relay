import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initDeskWorkflow,clipBubble} from '../ui-r13/desk-workflow.mjs';
import {deskIntent} from '../ui-r13/desk-intent.mjs';
import {asSession,asMessage,errorText} from '../ui-r13/model.mjs';

const later=()=>new Promise(r=>setTimeout(r,0));
function fixture({engine='opencode',script={}}={}){
  const context={engine,model:'Fixture model',modelID:'fixture-model',providerID:'fixture',provider:'Fixture',ready:true,theme:'dark'};
  const calls=[],views=[],histories=[],handoffs=[],bindings=[];
  const desk=initDeskWorkflow({
    call:async(r,m,p)=>{
      calls.push([r,m,p]);
      if(script[m])return script[m](p);
      if(m==='newSession')return {id:'desk-session',mode:'chat'};
      if(m==='prompt')return {accepted:true};
      if(m==='abort')return {aborted:true};
      if(m==='messages')return [{id:'x',role:'assistant',text:'short reply'}];
      throw Error(m);
    },getContext:()=>context,asSession,asMessage,formatError:errorText,
    publish:v=>views.push(v),onHistory:r=>histories.push(r),onBinding:(...a)=>bindings.push(a),handoff:(a,t,h)=>handoffs.push([a,t,h])
  });
  const fire=(action,props={})=>desk.action({action,...props});
  const state=()=>views.at(-1);
  const ask=(text='hello')=>fire('ask',{text,context:state().context});
  const event=(type,data)=>desk.event({engine,type,data:{...(engine==='local'?{sessionId:'desk-session'}:{sessionID:'desk-session'}),...data}});
  fire('ready');
  return {desk,context,calls,histories,handoffs,bindings,event,state,fire,ask};
}
test('DeskMate uses selected model/dedicated OC chat, ignores unrelated events, and hands off exact saved session',async()=>{
  const f=fixture();
  assert(f.state().mayAsk);
  f.ask();
  await later();
  assert.deepEqual(f.calls,[
    ['opencode','newSession',{mode:'chat'}],
    ['opencode','prompt',{sessionID:'desk-session',model:{providerID:'fixture',modelID:'fixture-model'},text:'hello',noProjectTools:true}]
  ]);
  f.event('text',{sessionID:'other',delta:'foreign'});
  assert.equal(f.state().response,'');
  f.event('text',{delta:'Short'});
  assert.equal(f.state().response,'Short');
  f.fire('full');
  assert.deepEqual(f.handoffs.at(-1),['full','',null]);
  f.event('idle');
  await later();
  assert.match(f.state().response,/short reply/);assert.equal(f.state().phase,'done');
  f.fire('full');assert.deepEqual(f.handoffs.at(-1),['full','',{engine:'opencode',id:'desk-session'}]);
  assert.deepEqual(f.histories,['opencode']);
  assert.deepEqual(f.bindings,[['opencode','desk-session',{providerID:'fixture',id:'fixture-model'}]]);
});
test('Same quick UI routes DSH and local correctly, and document/image intent only hands off',async()=>{
  for(const engine of ['dsh','local']){
    const f=fixture({engine,script:engine==='local'?{prompt:async()=>({message:{id:'x',role:'assistant',text:'short reply'}})}:{}});
    f.fire('agent',{text:'project draft'});f.fire('freefall',{text:'window task'});f.fire('model');
    assert.deepEqual(f.handoffs,[['agent','project draft',null],['model','',null]]); // screen help is handled inside DeskMate now
    assert.equal(f.calls.length,0);
    f.ask();await later();
    if(engine==='dsh'){
      assert.equal(f.calls[0][2].mode,'chat');
      f.event('idle');await later();
    }else{
      assert.deepEqual(f.calls[1][2],{sessionId:'desk-session',text:'hello'});
    }
    assert.equal(f.state().phase,'done');
  }
});
test('stale model choices, active job and model change during new-session call cannot send',async()=>{
  const f=fixture({script:{newSession:async()=>{await later();return {id:'desk-session',mode:'chat'};}}});
  const old=f.state().context;
  f.context.modelID='other';f.context.model='Other';f.desk.update();
  f.fire('ask',{context:old,text:'stale'});
  assert.equal(f.calls.length,0);
  f.context.blocked=true;f.desk.update();f.ask();assert.equal(f.calls.length,0);
  f.context.blocked=false;f.desk.update();
  f.ask();
  f.context.modelID='changed again';f.desk.update();
  await later();await later();
  assert.equal(f.calls.length,1);assert.equal(f.state().phase,'error');
});
test('Stop during newSession never sends a prompt; close ignores stale response',async()=>{
  let release;
  const f=fixture({script:{newSession:()=>new Promise(r=>{release=r;})}});
  f.ask();
  f.fire('closed');
  release({id:'desk-session',mode:'chat'});
  await later();
  f.fire('ready');
  assert.equal(f.state().phase,'stopped');
  assert.equal(f.calls.length,1);
  f.event('text',{delta:'stale'});
  assert.equal(f.state().response,'');
});
test('Stop awaiting remote acceptance interrupts exact session again, never resends',async()=>{
  let accept, first=true;
  const f=fixture({script:{
    prompt:()=>new Promise(r=>{accept=r;}),
    abort:()=>{const now=!first;first=false;return {aborted:now};}
  }});
  f.ask();await later();f.fire('stop');await later();
  assert.equal(f.state().phase,'stopping');
  accept({accepted:true});await later();
  assert.equal(f.state().phase,'stopped');
  assert.equal(f.calls.filter(c=>c[1]==='prompt').length,1);
  assert.deepEqual(f.calls.filter(c=>c[1]==='abort').map(c=>c[2]),[{sessionID:'desk-session'},{sessionID:'desk-session'}]);
});
test('bubble clipping is bounded and preserves Unicode pairs',()=>{
  assert.equal(clipBubble('🪨🪨🪨',2),'🪨…');
  assert.equal(clipBubble('short',7),'short');
});


test('local intent distinguishes explicit visual requests, ambiguous buttons, and ordinary questions',()=>{
  for(const t of ['Посмотри в этом окне, где настройки шрифта?','глянь на моём экране, что не так','Where is this menu in the current window?', 'Прочитай этот скриншот'])assert.equal(deskIntent(t),'visual',t);
  for(const t of ['Где кнопка оформления?', 'Куда здесь нажать?', 'Where is the button?'])assert.equal(deskIntent(t),'choice',t);
  for(const t of ['Как настроить шрифт в редакторе?', 'Не смотри на экран, просто объясни!', 'Напиши строку «сделай скриншот»', 'Чем окно отличается от вкладки?', 'How do I capture a screenshot with Windows?'])assert.equal(deskIntent(t),'text',t);
});
