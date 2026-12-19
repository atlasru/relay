import { DshEngine } from '../modules/dsh.mjs'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import assert from 'node:assert/strict'
const root=dirname(import.meta.dirname)
const stateDir=await mkdtemp(join(root,'tests','dsh-smoke-profile-'))
let resolveIdle, requests=0
const events=[]
const fixture=createServer(async (req,res)=>{
  if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return}
  if(req.headers.authorization!=='Bearer relay-test-only'){res.writeHead(401).end();return}
  let source=''
  for await (const chunk of req) { source+=chunk;if(source.length>2e6){res.writeHead(413).end();return} }
  const input=JSON.parse(source)
  if((input.tools?.length??0)>0 || input.model!=='local-fixture' || !input.messages?.some(msg=>msg.role==='user'&&JSON.stringify(msg.content).includes('reply exactly'))) {
    res.writeHead(422).end();return
  }
  requests++
  res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
  const chunk=(delta,finish_reason=null)=>'data: '+JSON.stringify({id:'s',object:'chat.completion.chunk',created:1,model:'local-fixture',choices:[{index:0,delta,finish_reason}]})+'\n\n'
  res.write(chunk({role:'assistant',content:'Relay '}))
  setTimeout(()=>res.end(chunk({content:'loopback'})+chunk({},'stop')+'data: [DONE]\n\n'),300)
})
await new Promise(r=>fixture.listen(0,'127.0.0.1',r))
const engine=new DshEngine({baseDir:dirname(root),stateDir,emit(event){
  if(event.type==='status') console.log('status',event.data.status)
  events.push(event)
  if (event.type==='idle') resolveIdle?.()
}})
const show=(method,value)=>console.log(method,JSON.stringify(value))
try {
  let now=performance.now()
  const ready=await engine.call('start')
  show('start',{status:ready.status,version:ready.version,ms:Math.round(performance.now()-now)})
  assert.equal(ready.status,'ready')
  assert.deepEqual(await engine.call('sessions'),[])
  const methods=await engine.call('authMethods',{providerID:'deepseek-account'})
  assert.equal(methods[0].id,'browser')
  const created=await engine.call('newSession',{title:'Relay DSH test'})
  show('created',created)
  const listed=await engine.call('sessions')
  show('listed',listed)
  assert.ok(listed.some(item=>item.id===created.id && item.title==='Relay DSH test'))
  assert.deepEqual(await engine.call('messages',{sessionID:created.id}),[])
  const saved=await engine.call('saveProvider',{name:'Relay loopback test',baseURL:'http://127.0.0.1:'+fixture.address().port+'/v1',
    modelID:'local-fixture',apiKey:'relay-test-only'})
  assert.ok((await engine.call('providers')).some(p=>p.id===saved.id && p.models.some(m=>m.id==='local-fixture')))
  let timer
  const idle=new Promise((resolve,reject)=>{resolveIdle=resolve;timer=setTimeout(()=>reject(new Error('no idle event')),30000)})
  idle.catch(()=>{})
  try {
    assert.equal((await engine.call('prompt',{sessionID:created.id,text:'reply exactly with the requested test phrase',
      model:{providerID:saved.id,modelID:'local-fixture'}})).accepted,true)
    await idle
  } finally { clearTimeout(timer) }
  const verdict={delta:events.filter(e=>e.type==='text').map(e=>e.data.delta).join(''),
    errors:events.filter(e=>e.type==='error').map(e=>e.data.message),requests}
  show('stream',verdict)
  assert.deepEqual(verdict,{delta:'Relay loopback',errors:[],requests:1})
  const history=await engine.call('messages',{sessionID:created.id})
  assert.deepEqual(history.map(x=>[x.role,x.text]),[['user','reply exactly with the requested test phrase'],['assistant','Relay loopback']])
  show('verified',{prompt:true, streaming:true,history:true, keyForwardedOnlyToFixture:true,toolDeclarationCount:0})
} catch(e) { console.error('smoke failed:',e.message);process.exitCode=1 }
finally {
  try { await engine.close(); console.log('owned engine stopped') }
  finally { fixture.closeAllConnections();fixture.close() }
}
