import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtemp,mkdir,readFile,writeFile,rm,link,realpath} from 'node:fs/promises'
import {join,relative,sep} from 'node:path'
import {tmpdir} from 'node:os'
import {DeepSeekDirectEngine,DIRECT_ENDPOINT,DIRECT_PROVIDER_ID} from '../modules-r13/deepseek-direct.mjs'

const KEY='fixture-key-for-direct-only-123'
const model=(reasoningEffort='high')=>({providerID:DIRECT_PROVIDER_ID,modelID:'deepseek-v4-pro',reasoningEffort})
const auth={providerID:DIRECT_PROVIDER_ID,methodID:'api-key',inputs:{apiKey:KEY}}
const frame=(value)=>'data: '+JSON.stringify(value)+'\r\n\r\n'
const textChunk=(content,reasoning_content)=>({choices:[{index:0,delta:{content,...(reasoning_content?{reasoning_content}:{})},finish_reason:null}]})
const finish={choices:[{index:0,delta:{},finish_reason:'stop'}]}
const usage={choices:[],usage:{prompt_tokens:123,completion_tokens:45,prompt_cache_hit_tokens:10,completion_tokens_details:{reasoning_tokens:20}}}
const done='data: [DONE]\r\n\r\n'
function sse(text,{splits=[],status=200}={}){
  const b=new TextEncoder().encode(text),chunks=[]
  if(splits.length){
    let pos=0
    for(const n of splits){if(pos>=b.length)break;chunks.push(b.slice(pos,pos+n));pos+=n}
    if(pos<b.length)chunks.push(b.slice(pos))
  }else chunks.push(b)
  return new Response(new ReadableStream({start(c){for(const chunk of chunks)c.enqueue(chunk);c.close()}}),
    {status,headers:{'content-type':'text/event-stream; charset=utf-8'}})
}
const successful=(text='answer')=>sse(frame(textChunk(text))+frame(finish)+frame(usage)+done)
async function scratch(t){
  const parent=await realpath(tmpdir()),dir=await mkdtemp(join(parent,'relay-direct-qa-'))
  t.after(async()=>{const r=relative(parent,dir);if(r.startsWith('relay-direct-qa-')&&!r.includes(sep))await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100})})
  return dir
}
async function waitFor(fn,timeout=2000){
  const end=Date.now()+timeout
  do{const result=fn();if(result)return result;await new Promise(r=>setTimeout(r,5))}while(Date.now()<end)
  throw Error('Timed out waiting for fixture event')
}
function isIdle(events,id,count=1){return events.filter(e=>e.engine==='dsh'&&e.type==='idle'&&e.data.sessionID===id).length>=count}
async function fixture(t,fetchImpl){
  const stateDir=await scratch(t),events=[],calls=[]
  const engine=new DeepSeekDirectEngine({stateDir,emit:e=>events.push(e),fetchImpl:(url,opts)=>{
    calls.push({url,opts});return fetchImpl(url,opts,calls.length)
  }})
  t.after(()=>engine.close())
  return {stateDir,engine,events,calls}
}
async function session(engine){return (await engine.call('newSession',{title:'Synthetic chat'})).id}
async function send(engine,id,text,m=model()){return engine.call('prompt',{sessionID:id,text,model:m})}
const assistant=rows=>rows.at(-1)

test('offline readiness/catalog, explicit session-only API key, no ambient fallback or provider call',async t=>{
  const {engine,events,calls,stateDir}=await fixture(t,()=>{throw Error('must not fetch')})
  const saved=process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY='ambient-must-not-be-imported'
  try{
    const status=await engine.call('status')
    assert.deepEqual(status,{status:'ready',mode:'direct-api',capabilities:{project:false,customProvider:false,oauth:false,credentialPersistence:false},connected:false,busy:false})
    assert.equal((await engine.call('start')).status,'ready')
    const providers=await engine.call('providers')
    assert.equal(providers.length,1);assert.equal(providers[0].id,DIRECT_PROVIDER_ID);assert.equal(providers[0].connected,false)
    assert.deepEqual(providers[0].models.map(m=>m.id),['deepseek-flash','deepseek-v4-pro'])
    for(const m of providers[0].models){assert.equal(m.providerID,DIRECT_PROVIDER_ID);assert.deepEqual(m.reasoning.efforts.map(x=>x.id),['low','high','max']);assert.equal(m.reasoning.defaultEffort,'high')}
    const methods=await engine.call('authMethods',{providerID:DIRECT_PROVIDER_ID})
    assert.equal(methods[0].type,'api');assert.equal(methods[0].inputs[0].secret,true);assert.equal(methods[0].label,'DeepSeek API key');assert.equal(methods[0].inputs[0].placeholder,'Enter your API key')
    assert.deepEqual(await engine.call('authMethods',{providerID:'deepseek-account'}),[])
    const id=await session(engine)
    await assert.rejects(send(engine,id,'hello'),/session-only/)
    await assert.rejects(engine.call('authorize',{providerID:'deepseek-account',methodID:'browser',inputs:{apiKey:KEY}}),/Only the Direct/)
    const result=await engine.call('authorize',auth)
    assert.equal(result.connected,true);assert.match(result.instructions,/not been validated/)
    assert.equal((await engine.call('providers'))[0].connected,true)
    assert.equal(JSON.stringify(events).includes(KEY),false)
    assert.equal(JSON.stringify(result).includes(KEY),false)
    assert.equal((await readFile(join(stateDir,'direct-chat-v1.json'),'utf8')).includes(KEY),false)
    assert.equal(calls.length,0)
    await engine.call('signOut',{providerID:DIRECT_PROVIDER_ID})
    assert.equal((await engine.call('status')).connected,false)
    assert.equal(calls.length,0)
  }finally{if(saved===undefined)delete process.env.DEEPSEEK_API_KEY;else process.env.DEEPSEEK_API_KEY=saved}
})

test('fixed endpoint and exact native effort: reject arbitrary routes, model, tools, project and Persistent before any HTTP',async t=>{
  const {engine,calls,events}=await fixture(t,()=>successful())
  await engine.call('authorize',auth)
  const id=await session(engine)
  for(const params of [
    {sessionID:id,text:'hello',model:model('persistent')},
    {sessionID:id,text:'hello',model:model('ultra')},
    {sessionID:id,text:'hello',model:{...model(),variant:'max'}},
    {sessionID:id,text:'hello',model:{...model(),modelID:'invented-model'}},
    {sessionID:id,text:'hello',model:{...model(),providerID:'deepseek-official'}},
    {sessionID:id,text:'hello',model:model(),inferenceProfile:'persistent'},
    {sessionID:id,text:'hello',model:model(),baseURL:'https://example.invalid'},
    {sessionID:id,text:'hello',model:model(),tools:[{type:'function'}]},
    {sessionID:id,text:'hello',model:model(),projectSystem:'private project context'},
    {sessionID:id,text:'hello',model:model(),expectedProjectWorkspace:'C:\\fixture'},
    {sessionID:id,text:'hello',model:model(),workspace:'C:\\fixture'},
    {sessionID:id,text:'hello',model:model(),max_tokens:1000000},
    {sessionID:id,text:'hello',model:model(),headers:{authorization:'Bearer other'}},
    {sessionID:id,text:'contains '+KEY,model:model()},
    {sessionID:'session-0f38eabe-2a7b-4ee2-b842-ff0d59a80631',text:'hello',model:model()},
  ])await assert.rejects(engine.call('prompt',params))
  await assert.rejects(engine.call('newSession',{mode:'project',workspace:'C:\\fixture'}),/text-only chat/)
  await assert.rejects(engine.call('newSession',{mode:'project'}),/plain chat/)
  for(const method of ['saveProvider','bindWorkspace','permission','setPermissionMode','completeAuth'])
    await assert.rejects(engine.call(method,{}),/not available/)
  assert.equal((await engine.call('permissionContext',{sessionID:id})).canChange,false);assert.equal(calls.length,0)
  assert.deepEqual(await engine.call('messages',{sessionID:id}),[])
  for(const [i,effort,budget] of [[0,'low',4096],[1,'high',8192],[2,'max',16384]]){
    assert.deepEqual(await send(engine,id,'hello '+effort,model(effort)),{accepted:true})
    await waitFor(()=>isIdle(events,id,i+1))
    const {url,opts}=calls[i],body=JSON.parse(opts.body)
    assert.equal(url,DIRECT_ENDPOINT);assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error')
    assert.equal(opts.headers.Authorization,'Bearer '+KEY)
    assert.equal(body.model,'deepseek-v4-pro');assert.equal(body.reasoning_effort,effort);assert.equal(body.max_tokens,budget)
    assert.deepEqual(body.thinking,{type:'enabled'});assert.equal(body.stream,true)
    assert.deepEqual(Object.keys(body).sort(),['max_tokens','messages','model','reasoning_effort','stream','thinking'])
  }
  assert.equal(calls.length,3)
})

test('split UTF8/CRLF, reasoning discarded, usage accounting, key redacted across frames, local history reopens without key',async t=>{
  const {engine,events,calls,stateDir}=await fixture(t,()=>{
    return sse(': heartbeat\r\n\r\n'+frame(textChunk('Hello 🌊 '+KEY.slice(0,12),'private internal reasoning'))+
      frame(textChunk(KEY.slice(12)+' World'))+frame(finish)+frame(usage)+done,{splits:Array(1100).fill(1)})
  })
  await engine.call('authorize',auth)
  const id=await session(engine)
  const permission=await engine.call('permissionContext',{sessionID:id})
  assert.equal(permission.permissionMode,'read-only')
  assert.deepEqual(await send(engine,id,'test'),{accepted:true})
  await waitFor(()=>isIdle(events,id))
  const rows=await engine.call('messages',{sessionID:id})
  assert.equal(rows[0].text,'test');assert.equal(assistant(rows).text,'Hello 🌊 [redacted] World')
  assert.equal(assistant(rows).state,'complete')
  const deltas=events.filter(e=>e.type==='text').map(e=>e.data.delta).join('')
  assert.equal(deltas,assistant(rows).text);assert.equal(JSON.stringify(events).includes(KEY),false)
  const report=await engine.call('usage',{sessionID:id})
  assert.deepEqual(report,{source:'dsh',scope:'session',state:'reported',inputTokens:123,outputTokens:45,reasoningTokens:20,cacheReadTokens:10})
  const saved=await readFile(join(stateDir,'direct-chat-v1.json'),'utf8')
  assert.equal(saved.includes(KEY),false);assert.equal(saved.includes('private internal reasoning'),false)
  assert.equal(JSON.stringify(rows).includes('private internal reasoning'),false)
  const second=await send(engine,id,'second',{providerID:DIRECT_PROVIDER_ID,modelID:'deepseek-flash'})
  assert.equal(second.accepted,true);await waitFor(()=>isIdle(events,id,2))
  const body=JSON.parse(calls[1].opts.body)
  assert.deepEqual(body.messages,[{role:'user',content:'test'},{role:'assistant',content:'Hello 🌊 [redacted] World'},{role:'user',content:'second'}])
  assert.equal(body.model,'deepseek-flash');assert.equal(body.reasoning_effort,'high')
  await engine.close()
  const restored=new DeepSeekDirectEngine({stateDir,fetchImpl:()=>{throw Error('must not fetch')}})
  t.after(()=>restored.close())
  assert.equal((await restored.call('status')).connected,false)
  assert.equal((await restored.call('sessions'))[0].id,id)
  assert.equal((await restored.call('messages',{sessionID:id})).length,4)
  assert.equal((await restored.call('usage',{sessionID:id})).inputTokens,246)
})

test('HTTP rejection, malformed/truncated/length/tool-call responses preserve input and never leak provider errors or retry',async t=>{
  const responses=[
    ()=>new Response(KEY,{status:401,headers:{'content-type':'application/json'}}),
    ()=>sse('data: '+KEY+'\r\n\r\n'),
    ()=>sse(frame(textChunk('partial'))),
    ()=>sse(frame(textChunk('limit'))+frame({choices:[{index:0,delta:{},finish_reason:'length'}]})+done),
    ()=>sse(frame({choices:[{index:0,delta:{tool_calls:[{function:{name:'untrusted'}}]},finish_reason:null}]})+frame(finish)+done),
    ()=>sse(frame({choices:[{index:0,delta:{reasoning_content:'not visible'},finish_reason:null}]})+frame(finish)+done),
    ()=>{throw Error(KEY)},
    ()=>successful('final successful')
  ]
  const {engine,calls,events,stateDir}=await fixture(t,(_u,_o,n)=>responses[n-1]())
  await engine.call('authorize',auth)
  const id=await session(engine)
  for(let i=0;i<responses.length;i++){
    assert.equal((await send(engine,id,'prompt '+i)).accepted,true)
    await waitFor(()=>isIdle(events,id,i+1))
    const messages=await engine.call('messages',{sessionID:id})
    assert.equal(messages.at(-2).text,'prompt '+i)
    assert.equal(assistant(messages).state,i===responses.length-1?'complete':'error')
    assert.equal(calls.length,i+1)
    // Failed turns are retained locally but aren't automatically resubmitted.
    assert.deepEqual(JSON.parse(calls[i].opts.body).messages,[{role:'user',content:'prompt '+i}])
  }
  assert.equal(JSON.stringify(events).includes(KEY),false)
  assert.equal((await readFile(join(stateDir,'direct-chat-v1.json'),'utf8')).includes(KEY),false)
  assert.equal(events.filter(e=>e.type==='error').length,7)
  assert.match(events.find(e=>e.type==='error').data.message,/rejected the API key/)
  assert.equal((await engine.call('usage',{sessionID:id})).state,'partial')
})

test('cancel active fetch, reject overlap, suppress late stream, signout/close clear key and preserve stopped session',async t=>{
  let resolveFetch
  const {engine,calls,events,stateDir}=await fixture(t,(_url,_opts,n)=>n===1?new Promise(r=>{resolveFetch=r}):successful('next'))
  await engine.call('authorize',auth)
  const id=await session(engine)
  assert.equal((await send(engine,id,'cancel this')).accepted,true)
  await waitFor(()=>calls.length===1)
  await assert.rejects(send(engine,id,'overlap'),/already answering/)
  await assert.rejects(engine.call('authorize',auth),/Stop the active/)
  assert.deepEqual(await engine.call('abort',{sessionID:'direct-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'}),{aborted:false})
  assert.deepEqual(await engine.call('abort',{sessionID:id}),{aborted:true})
  await waitFor(()=>isIdle(events,id))
  assert.equal(calls[0].opts.signal.aborted,true)
  resolveFetch(successful('late output'))
  await new Promise(r=>setTimeout(r,10))
  let rows=await engine.call('messages',{sessionID:id})
  assert.equal(rows[0].text,'cancel this');assert.equal(assistant(rows).state,'stopped')
  assert.equal(assistant(rows).text,'');assert.equal(events.some(e=>e.type==='text'),false)
  assert.equal((await send(engine,id,'next prompt')).accepted,true);await waitFor(()=>isIdle(events,id,2))
  rows=await engine.call('messages',{sessionID:id})
  assert.equal(assistant(rows).text,'next')
  assert.deepEqual(JSON.parse(calls[1].opts.body).messages,[{role:'user',content:'next prompt'}])
  await engine.call('stop')
  assert.equal((await engine.call('status')).status,'stopped');assert.equal((await engine.call('providers'))[0].connected,false)
  assert.equal((await engine.call('start')).status,'ready')
  await assert.rejects(send(engine,id,'need key'),/session-only/)
  assert.equal((await readFile(join(stateDir,'direct-chat-v1.json'),'utf8')).includes(KEY),false)
  assert.equal(calls.length,2)
})

test('abort before accepted cannot trigger a model call; signout during stream suppresses subsequent output',async t=>{
  let streamController
  const {engine,calls,events}=await fixture(t,()=>{
    return new Response(new ReadableStream({start(c){
      streamController=c;c.enqueue(new TextEncoder().encode(frame(textChunk('initial '))))
    }}),{headers:{'content-type':'text/event-stream'}})
  })
  await engine.call('authorize',auth)
  const id=await session(engine)
  const pending=send(engine,id,'cancel before acceptance')
  assert.deepEqual(await engine.call('abort',{sessionID:id}),{aborted:true})
  assert.equal((await pending).accepted,true)
  await waitFor(()=>isIdle(events,id));assert.equal(calls.length,0)
  assert.equal(assistant(await engine.call('messages',{sessionID:id})).state,'stopped')
  await send(engine,id,'sign out while streaming')
  await waitFor(()=>events.some(e=>e.type==='text'))
  const signingOut=engine.call('signOut',{providerID:DIRECT_PROVIDER_ID})
  assert.equal((await signingOut).connected,false)
  await waitFor(()=>isIdle(events,id,2))
  try{streamController.enqueue(new TextEncoder().encode(frame(textChunk('late'))+frame(finish)+done));streamController.close()}catch{}
  const rows=await engine.call('messages',{sessionID:id})
  assert.equal(assistant(rows).state,'stopped');assert.equal(assistant(rows).text,'initial ')
  assert.equal(JSON.stringify(events).includes('late'),false)
  assert.equal(calls.length,1)
  await assert.rejects(send(engine,id,'needs key'),/session-only/)
})

test('invalid/corrupt, hard-linked history and interrupted persisted state fail safe without silent rewrite',async t=>{
  const root=await scratch(t),corrupt=join(root,'corrupt')
  await mkdir(corrupt)
  const file=join(corrupt,'direct-chat-v1.json')
  await writeFile(file,'not JSON')
  const e=new DeepSeekDirectEngine({stateDir:corrupt,fetchImpl:()=>{throw Error('must not fetch')}})
  t.after(()=>e.close())
  await assert.rejects(e.call('sessions'),/invalid/)
  await assert.rejects(e.call('newSession'),/invalid/)
  assert.equal(await readFile(file,'utf8'),'not JSON')
  const hard=join(root,'hard');await mkdir(hard)
  const unrelated=join(root,'unrelated.json')
  await writeFile(unrelated,'{"version":1,"sessions":[]}\n')
  await link(unrelated,join(hard,'direct-chat-v1.json'))
  const h=new DeepSeekDirectEngine({stateDir:hard,fetchImpl:()=>{throw Error('must not fetch')}})
  t.after(()=>h.close())
  await assert.rejects(h.call('sessions'),/invalid/)
  assert.equal(await readFile(unrelated,'utf8'),'{"version":1,"sessions":[]}\n')
  const interrupted=join(root,'interrupted');await mkdir(interrupted)
  const id='direct-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
  const snapshot={version:1,sessions:[{id,title:'Saved',updatedAt:1,messages:[
    {id:'direct-message-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee1',role:'user',text:'original',createdAt:1,state:'complete'},
    {id:'direct-message-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee2',role:'assistant',text:'partial',createdAt:2,state:'streaming'}]}]}
  const serialized=JSON.stringify(snapshot),interruptedPath=join(interrupted,'direct-chat-v1.json')
  await writeFile(interruptedPath,serialized)
  const i=new DeepSeekDirectEngine({stateDir:interrupted,fetchImpl:()=>{throw Error('must not fetch')}})
  t.after(()=>i.close())
  const rows=await i.call('messages',{sessionID:id})
  assert.equal(rows[0].text,'original');assert.equal(rows[1].state,'stopped')
  assert.equal(await readFile(interruptedPath,'utf8'),serialized)
})



test('stream size bounds and simultaneous stop/signout cannot leak credentials or launch another request',async t=>{
  const tooLarge='x'.repeat(270*1024)
  const {engine,calls,events}=await fixture(t,()=>sse(frame(textChunk(tooLarge))+frame(finish)+done))
  await engine.call('authorize',auth)
  const id=await session(engine)
  await send(engine,id,'oversize fixture')
  await waitFor(()=>isIdle(events,id))
  assert.equal(assistant(await engine.call('messages',{sessionID:id})).state,'error')
  assert.match(events.find(e=>e.type==='error').data.message,/exceeded Relay limits/)
  const signOut=engine.call('signOut',{providerID:DIRECT_PROVIDER_ID})
  const stop=engine.call('stop')
  await assert.rejects(engine.call('authorize',auth),/Stop the active/)
  await assert.rejects(engine.call('start'),/still stopping/)
  assert.equal((await stop).status,'stopped')
  await signOut
  assert.equal((await engine.call('status')).status,'stopped')
  assert.equal((await engine.call('status')).connected,false)
  assert.equal(calls.length,1)
  await engine.call('start')
  await engine.call('authorize',auth)
  assert.equal((await engine.call('status')).connected,true)
})

test('unnamed conversations acquire readable local titles without extra requests',async t=>{
  const {engine,events,calls}=await fixture(t,()=>successful('ok'))
  await engine.call('authorize',auth)
  const {id}=await engine.call('newSession',{})
  const title='First line second line '+('🧩'.repeat(100))
  await send(engine,id,'First line\nsecond line '+('🧩'.repeat(100)))
  await waitFor(()=>isIdle(events,id))
  const row=(await engine.call('sessions')).find(s=>s.id===id)
  assert.equal(row.title,Array.from(title).slice(0,69).join('')+'...')
  assert(row.title.isWellFormed());assert(row.title.length<=160)
  await send(engine,id,'Follow-up')
  await waitFor(()=>isIdle(events,id,2))
  assert.equal((await engine.call('sessions')).find(s=>s.id===id).title,row.title)
  assert.equal(calls.length,2)
})

const legacyId='direct-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const historyMessage=(n,role,text,state)=>({id:'direct-message-aaaaaaaa-bbbb-cccc-dddd-'+n.toString(16).padStart(12,'0'),role,text,createdAt:n,state})

test('legacy history remains intact across offline rename, archive, restart and restore; export is read-only',async t=>{
  const {engine,stateDir,calls}=await fixture(t,()=>{throw Error('must not fetch')})
  const path=join(stateDir,'direct-chat-v1.json')
  const rows=[historyMessage(1,'user','Hello\nworld','complete'),{...historyMessage(2,'assistant','partial answer','error'),usage:{inputTokens:12}},
    historyMessage(3,'user','Next','complete'),historyMessage(4,'assistant','stopped answer','stopped')]
  const snapshot={version:1,sessions:[{id:legacyId,title:'Legacy title',updatedAt:1,messages:rows,model:{modelID:'deepseek-v4-pro',reasoningEffort:'high'}}]}
  const before=JSON.stringify(snapshot)
  await writeFile(path,before)
  assert.equal((await engine.call('sessions'))[0].archived,false)
  assert.deepEqual(await engine.call('sessions',{archived:true}),[])
  const original=await engine.call('exportSession',{sessionID:legacyId,format:'json'})
  assert.equal(original.filename,legacyId+'.json');assert.equal(original.mimeType,'application/json')
  assert.deepEqual(JSON.parse(original.content).messages,rows)
  assert.equal(await readFile(path,'utf8'),before)
  const renamed=await engine.call('renameSession',{sessionID:legacyId,title:'Renamed chat'})
  assert.equal(renamed.title,'Renamed chat');assert.equal(renamed.archived,false)
  const archived=await engine.call('archiveSession',{sessionID:legacyId,archived:true})
  assert.equal(archived.archived,true);assert.deepEqual(await engine.call('sessions'),[])
  assert.deepEqual(await engine.call('sessions',{archived:true}),[archived])
  assert.deepEqual(await engine.call('messages',{sessionID:legacyId}),rows)
  const persisted=await readFile(path,'utf8')
  assert.equal(JSON.parse(persisted).sessions.length,1)
  assert.deepEqual(JSON.parse(persisted).sessions[0].messages,rows)
  const plain=await engine.call('exportSession',{sessionID:legacyId,format:'text'})
  assert.equal(plain.filename,legacyId+'.txt');assert.equal(plain.mimeType,'text/plain')
  assert.match(plain.content,/Renamed chat\n/);assert.match(plain.content,/Archived: yes/)
  assert.match(plain.content,/\[assistant \| error \| 2\]\npartial answer/)
  assert.match(plain.content,/\[assistant \| stopped \| 4\]\nstopped answer/)
  assert.equal(await readFile(path,'utf8'),persisted)
  await engine.close()
  const reopened=new DeepSeekDirectEngine({stateDir,fetchImpl:()=>{throw Error('must not fetch')}})
  t.after(()=>reopened.close())
  assert.deepEqual(await reopened.call('sessions',{archived:true}),[archived])
  await reopened.call('authorize',auth)
  await assert.rejects(send(reopened,legacyId,'not until restored'),/Unarchive/)
  const restored=await reopened.call('archiveSession',{sessionId:legacyId,archived:false})
  assert.equal(restored.archived,false);assert.equal(restored.title,'Renamed chat')
  assert.deepEqual(await reopened.call('sessions'),[restored]);assert.deepEqual(await reopened.call('sessions',{archived:true}),[])
  assert.deepEqual(await reopened.call('messages',{sessionID:legacyId}),rows)
  assert.equal(calls.length,0)
})

test('history methods strictly validate IDs, titles, options and archives; manual default title survives first prompt',async t=>{
  const {engine,stateDir,calls,events}=await fixture(t,()=>successful('ok'))
  const {id}=await engine.call('newSession')
  await engine.call('authorize',auth)
  const path=join(stateDir,'direct-chat-v1.json'),saved=await readFile(path,'utf8')
  const malformed=[
    ['renameSession',{sessionID:id}],['renameSession',{sessionID:id,title:''}],['renameSession',{sessionID:id,title:'bad\nname'}],
    ['renameSession',{sessionID:id,title:'x'.repeat(161)}],['renameSession',{sessionID:id,title:KEY}],
    ['renameSession',{sessionID:id+'\n',title:'bad'}],['renameSession',{sessionID:'../file',title:'bad'}],
    ['archiveSession',{sessionID:id}],['archiveSession',{sessionID:id,archived:'true'}],
    ['archiveSession',{sessionID:id,archived:true,sessionId:legacyId}],['archiveSession',{sessionID:legacyId,archived:true}],
    ['sessions',{archived:null}],['sessions',{archived:1}],['sessions',{all:true}],
    ['exportSession',{sessionID:id,format:'html'}],['exportSession',{sessionID:id,format:'text',path:'anywhere'}],
    ['exportSession',{sessionID:legacyId,format:'json'}],['deleteSession',{sessionID:id}],
  ]
  for(const [method,params] of malformed)await assert.rejects(engine.call(method,params))
  assert.equal(await readFile(path,'utf8'),saved);assert.equal(calls.length,0)
  await engine.call('renameSession',{sessionID:id,title:'New session'})
  await send(engine,id,'Do not auto-rename me')
  await waitFor(()=>isIdle(events,id))
  assert.equal((await engine.call('sessions'))[0].title,'New session')
  assert.equal(calls.length,1)
})

test('active chat cannot be changed or exported, stop enables export and other chat stays independently editable',async t=>{
  const {engine,events,calls}=await fixture(t,()=>new Response(new ReadableStream({start(c){
    c.enqueue(new TextEncoder().encode(frame(textChunk('partial'))))
  }}),{headers:{'content-type':'text/event-stream'}}))
  await engine.call('authorize',auth)
  const id=await session(engine),other=await session(engine)
  await send(engine,id,'stay active')
  await waitFor(()=>events.some(e=>e.type==='text'&&e.data.sessionID===id))
  await assert.rejects(engine.call('renameSession',{sessionID:id,title:'bad'}),/Stop the active/)
  await assert.rejects(engine.call('archiveSession',{sessionID:id,archived:true}),/Stop the active/)
  await assert.rejects(engine.call('exportSession',{sessionID:id,format:'json'}),/Stop the active/)
  await engine.call('renameSession',{sessionID:other,title:'Independent'})
  await engine.call('archiveSession',{sessionID:other,archived:true})
  assert.equal((await engine.call('sessions',{archived:true}))[0].id,other)
  await engine.call('abort',{sessionID:id})
  await waitFor(()=>isIdle(events,id))
  const snapshot=JSON.parse((await engine.call('exportSession',{sessionID:id,format:'json'})).content)
  assert.equal(snapshot.messages[1].state,'stopped');assert.equal(snapshot.messages[1].text,'partial')
  assert.equal((await engine.call('archiveSession',{sessionID:id,archived:true})).archived,true)
  assert.equal(calls.length,1)
})

test('export redacts current exact key without rewriting history, removes text control escapes and rejects oversize snapshot',async t=>{
  const {engine,stateDir,calls}=await fixture(t,()=>{throw Error('must not fetch')})
  const path=join(stateDir,'direct-chat-v1.json')
  const largeId='direct-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee1'
  const large=Array.from({length:18},(_,i)=>[historyMessage(i*2+10,'user','x'.repeat(64_000),'complete'),historyMessage(i*2+11,'assistant','','error')]).flat()
  const before=JSON.stringify({version:1,sessions:[
    {id:legacyId,title:'Title '+KEY,updatedAt:1,messages:[historyMessage(1,'user','line '+KEY+'\n\u001b[33mcolored','complete'),historyMessage(2,'assistant','partial','error')]},
    {id:largeId,title:'Large',updatedAt:2,messages:large}]})
  await writeFile(path,before)
  await engine.call('authorize',auth)
  const out=await engine.call('exportSession',{sessionID:legacyId,format:'json'})
  assert.equal(JSON.stringify(out).includes(KEY),false)
  const doc=JSON.parse(out.content)
  assert.equal(doc.session.title,'Title [redacted]');assert.equal(doc.messages[0].text,'line [redacted]\n\u001b[33mcolored')
  const txt=await engine.call('exportSession',{sessionID:legacyId,format:'text'})
  assert.equal(txt.content.includes(KEY),false);assert.equal(txt.content.includes('\u001b'),false)
  await assert.rejects(engine.call('exportSession',{sessionID:largeId,format:'json'}),/1 MiB/)
  await assert.rejects(engine.call('exportSession',{sessionID:largeId,format:'text'}),/1 MiB/)
  assert.equal(await readFile(path,'utf8'),before);assert.equal(calls.length,0)
})
