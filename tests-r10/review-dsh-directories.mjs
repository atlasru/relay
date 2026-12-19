// Independent R10 test using the pinned DSH process and a loopback-only fake model.
// Run from r4-native:
// ..\tools\node-v24.24.0-win-x64\node.exe --experimental-transform-types tests-r10\review-dsh-directories.mjs
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { lstat, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { DshEngine } from '../modules-r10/dsh.mjs'

const baseDir=dirname(dirname(import.meta.dirname))
const fixtureParent=await realpath(dirname(baseDir))
const scratch=await realpath(await mkdtemp(join(fixtureParent,'relay-r10-review-')))
const state=join(scratch,'state')
const workspace=join(scratch,'workspace')
const outside=join(scratch,'outside')
await mkdir(workspace);await mkdir(outside)
await writeFile(join(outside,'original.txt'),'fixture sentinel')
await mkdir(join(workspace,'collision'))
const existingCollision=join(workspace,'collision','existing.txt')
await writeFile(existingCollision,'independent fixture')
const operations={
  CREATE:['relay_create_directory',{path:'source'}],
  REJECT:['relay_create_directory',{path:'refused'}],
  CHILD:['relay_create_directory',{path:'source/nested'}],
  FILE:['relay_create_file',{path:'source/nested/note.md',text:'# Scoped fixture\n'}],
  MOVE:['relay_move_directory',{path:'source',destination:'renamed'}],
  COLLISION:['relay_move_directory',{path:'source',destination:'collision'}],
  ROOT:['relay_delete_directory',{path:'.'}],
  NONEMPTY:['relay_delete_directory',{path:'renamed'}],
  DELFILE:['relay_delete_file',{path:'renamed/nested/note.md'}],
  DELCHILD:['relay_delete_directory',{path:'renamed/nested'}],
  DELDIR:['relay_delete_directory',{path:'renamed'}],
  OUTSIDE:['relay_create_directory',{path:'../outside/not-created'}],
  READONLY:['relay_create_directory',{path:'read-only-check'}],
  AUTOCREATE:['relay_create_directory',{path:'automatic'}],
  AUTODELETE:['relay_delete_directory',{path:'automatic'}],
  // Unknown tools prove ordinary non-project chats still get zero tools.
}
const requests=[], errors=[], events=[]
const fixture=createServer(async(req,res)=>{
  try {
    assert.equal(req.method,'POST')
    assert.equal(req.url,'/v1/chat/completions')
    assert.equal(req.headers.authorization,'Bearer loopback-review')
    let raw=''
    for await(const part of req){raw+=part;assert(raw.length<=1_000_000)}
    const input=JSON.parse(raw)
    assert.equal(input.model,'r10-review-model')
    const userAt=input.messages.findLastIndex(m=>m.role==='user'&&/R8CHECK_[A-Z]+/u.test(JSON.stringify(m.content)))
    const op=JSON.stringify(input.messages[userAt]?.content).match(/R8CHECK_([A-Z]+)/u)?.[1]
    assert.ok(op)
    const tools=(input.tools??[]).map(t=>t.function?.name)
    if(op==='CHAT') assert.deepEqual(tools,[])
    else {
      for(const name of new Set(Object.values(operations).map(([name])=>name))) assert.ok(tools.includes(name),name)
      assert.ok(tools.every(name=>name.startsWith('relay_')))
    }
    const result=input.messages.slice(userAt+1).findLast(m=>m.role==='tool')?.content
    requests.push({op,result,tools})
    const [name,args]=operations[op]??[]
    const frame=(delta,finish_reason=null)=>'data: '+JSON.stringify({
      id:'relay-r10-review',object:'chat.completion.chunk',created:1,model:'r10-review-model',
      choices:[{index:0,delta,finish_reason}],
    })+'\n\n'
    let data=frame({role:'assistant'})
    if(name && result===undefined)
      data+=frame({tool_calls:[{index:0,id:'call_'+op.toLowerCase(),type:'function',function:{name,arguments:JSON.stringify(args)}}]})+frame({},'tool_calls')
    else data+=frame({content:'fixture understood '+op.toLowerCase()})+frame({},'stop')
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
    res.end(data+'data: [DONE]\n\n')
  } catch(e) {errors.push(String(e));if(!res.headersSent)res.writeHead(422);res.end()}
})
fixture.listen(0,'127.0.0.1')
await once(fixture,'listening')
const createEngine=()=>new DshEngine({baseDir,stateDir:state,emit:e=>events.push(e)})
let relay=createEngine()
let model
async function watch(type,id,start) {
  const deadline=Date.now()+25_000
  while(Date.now()<deadline) {
    if(errors.length) throw Error(errors.join('\n'))
    const observed=events.slice(start).find(e=>e.type===type&&e.data.sessionID===id)
    if(observed) return observed.data
    const engineError=events.slice(start).find(e=>e.type==='error'&&e.data.sessionID===id)
    if(engineError) throw Error(String(engineError.data?.message??'DSH engine error'))
    await sleep(20)
  }
  throw Error('Timed out waiting for '+type+' with recent events '+JSON.stringify(events.slice(-8)))
}
async function prompt(id,op) {
  await sleep(100)
  const start=events.length
  assert.equal((await relay.call('prompt',{sessionID:id,text:'R8CHECK_'+op,model})).accepted,true)
  return {start,id,op}
}
async function idle(ticket) {await watch('idle',ticket.id,ticket.start);console.log('DSH fixture turn settled:',ticket.op)}
async function action(id,op,assertPreview,decision='once') {
  const ticket=await prompt(id,op)
  const permission=await watch('permission',id,ticket.start)
  await assertPreview(permission)
  const params={sessionID:id,requestID:permission.requestID,decision}
  if(decision==='once') assert.equal((await relay.call('permission',params)).accepted,false)
  assert.equal((await relay.call('permission',{...params,nativeApproved:decision==='once'})).accepted,true)
  await idle(ticket)
  assert.equal((await relay.call('permission',{...params,nativeApproved:true})).accepted,false)
}
const expectMissing=p=>assert.rejects(lstat(p),{code:'ENOENT'})
const resultFor=op=>requests.findLast(r=>r.op===op)?.result
async function refusesWithoutApproval(id,op){
  const t=await prompt(id,op)
  await idle(t)
  assert.ok(resultFor(op),op+' returned tool refusal')
  assert.ok(!events.slice(t.start).some(e=>e.type==='permission'),op+' must not ask about forbidden target')
}
try {
  assert.equal((await relay.call('status')).status,'stopped')
  assert.equal((await relay.call('start')).status,'ready')
  const saved=await relay.call('saveProvider',{name:'R10 review loopback',baseURL:'http://127.0.0.1:'+fixture.address().port+'/v1',
    apiKey:'loopback-review',modelID:'r10-review-model'})
  model={providerID:saved.id,modelID:'r10-review-model'}
  const chat=await relay.call('newSession',{title:'chat fixture'})
  await idle(await prompt(chat.id,'CHAT'))
  assert.match((await relay.call('messages',{sessionID:chat.id})).at(-1).text,/fixture understood chat/u)
  const project=await relay.call('newSession',{mode:'project',workspace,title:'project fixture'})
  const id=project.id
  assert.equal(project.workspace,workspace)
  await action(id,'REJECT',async p=>{
    assert.ok(p.detail.includes(join(workspace,'refused')))
  },'reject')
  await expectMissing(join(workspace,'refused'))
  await action(id,'CREATE',async p=>{
    assert.ok(p.detail.includes(join(workspace,'source')))
    await expectMissing(join(workspace,'source'))
    assert.equal((await relay.call('permission',{sessionID:chat.id,requestID:p.requestID,decision:'once',nativeApproved:true})).accepted,false)
  })
  assert.equal((await lstat(join(workspace,'source'))).isDirectory(),true)
  await action(id,'CHILD',async p=>{
    assert.ok(p.detail.includes(join(workspace,'source','nested')))
    await expectMissing(join(workspace,'source','nested'))
  })
  await action(id,'FILE',async p=>{
    assert.ok(p.detail.includes(join(workspace,'source','nested','note.md')))
    assert.match(p.detail,/# Scoped fixture/u)
    await expectMissing(join(workspace,'source','nested','note.md'))
  })
  await refusesWithoutApproval(id,'COLLISION')
  assert.equal(await readFile(existingCollision,'utf8'),'independent fixture')
  await action(id,'MOVE',async p=>{
    assert.ok(p.detail.includes(join(workspace,'source')))
    assert.ok(p.detail.includes(join(workspace,'renamed')))
    await expectMissing(join(workspace,'renamed'))
  })
  await expectMissing(join(workspace,'source'))
  assert.equal(await readFile(join(workspace,'renamed','nested','note.md'),'utf8'),'# Scoped fixture\n')
  await refusesWithoutApproval(id,'ROOT')
  await refusesWithoutApproval(id,'NONEMPTY')
  await refusesWithoutApproval(id,'OUTSIDE')
  await expectMissing(join(outside,'not-created'))
  await action(id,'DELFILE',async p=>{
    assert.ok(p.detail.includes(join(workspace,'renamed','nested','note.md')))
    assert.equal(await readFile(join(workspace,'renamed','nested','note.md'),'utf8'),'# Scoped fixture\n')
  })
  await expectMissing(join(workspace,'renamed','nested','note.md'))
  await action(id,'DELCHILD',async p=>{assert.ok(p.detail.includes(join(workspace,'renamed','nested')))})
  await expectMissing(join(workspace,'renamed','nested'))
  await action(id,'DELDIR',async p=>{assert.ok(p.detail.includes(join(workspace,'renamed')))})
  await expectMissing(join(workspace,'renamed'))
  assert.equal(await readFile(existingCollision,'utf8'),'independent fixture')
  assert.equal(await readFile(join(outside,'original.txt'),'utf8'),'fixture sentinel')

  const context=()=>relay.call('permissionContext',{sessionID:id})
  const change=(mode,patch={})=>relay.call('setPermissionMode',{sessionID:id,mode,expectedWorkspace:workspace,nativeApproved:true,...patch})
  assert.equal((await context()).permissionMode,'ask')
  assert.equal((await relay.call('permissionContext',{sessionID:chat.id})).canChange,false)
  await assert.rejects(change('workspace',{nativeApproved:false}))
  await assert.rejects(change('workspace',{expectedWorkspace:outside}))
  assert.equal((await change('read-only')).permissionMode,'read-only')
  await refusesWithoutApproval(id,'READONLY')
  await expectMissing(join(workspace,'read-only-check'))
  assert.equal((await change('workspace')).permissionMode,'workspace')
  const auto=await prompt(id,'AUTOCREATE')
  await idle(auto)
  assert.ok(!events.slice(auto.start).some(e=>e.type==='permission'),'scoped non-destructive creation should not reopen native consent')
  assert.ok((await lstat(join(workspace,'automatic'))).isDirectory())
  await action(id,'AUTODELETE',async p=>{
    assert.ok(p.detail.includes(join(workspace,'automatic')))
    assert.ok((await lstat(join(workspace,'automatic'))).isDirectory())
  },'reject')
  assert.ok((await lstat(join(workspace,'automatic'))).isDirectory())
  await relay.close()
  relay=createEngine()
  assert.equal((await relay.call('start')).status,'ready')
  const reset=await context()
  assert.equal(reset.permissionMode,'ask')
  assert.equal(reset.canChange,false)
  assert.equal((await relay.call('bindWorkspace',{sessionID:id,workspace})).workspaceGranted,true)
  assert.equal((await context()).permissionMode,'ask')
  await action(id,'AUTODELETE',async p=>{assert.ok(p.detail.includes(join(workspace,'automatic')))})
  await expectMissing(join(workspace,'automatic'))
  assert.deepEqual(errors,[])
  assert.deepEqual(events.filter(e=>e.type==='error'),[])
  console.log('PASS actual DSH: untooled chat; native-shaped consent wait/binding/reject/replay; nested create/file/directory rename/no overwrite; empty-only directory deletion and separately confirmed file deletion; invalid/outside/root refusal; verified all three modes and restart-to-ask')
} catch(e) {
  console.error('Recent synthetic fixture events',JSON.stringify(events.slice(-15)))
  console.error('Recent synthetic fixture requests',JSON.stringify(requests.slice(-6)))
  throw e
} finally {
  await relay.close()
  fixture.closeAllConnections()
  fixture.close()
  const scope=await realpath(scratch)
  const entry=relative(fixtureParent,scope)
  if(scope!==scratch||entry!==basename(scratch)||!/^relay-r10-review-[a-zA-Z0-9]{6}$/u.test(entry))throw Error('Unsafe test cleanup target')
  await rm(scope,{recursive:true,force:true})
}
