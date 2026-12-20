// Independent R12 test of the actual pinned OpenCode 2.6.3 process and Win32 guard.
// A local scripted completion provider avoids user/model credentials and paid calls.
// Run: ..\tools\node-v24.24.0-win-x64\node.exe tests-r13\review-opencode-permissions.mjs
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { lstat, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { openCodeEngineForTest, OPENCODE_VERSION } from '../modules-r13/opencode.mjs'

const baseDir=dirname(dirname(import.meta.dirname))
const parent=await realpath(dirname(baseDir))
const scratch=await realpath(await mkdtemp(join(parent,'relay-r12-oc-review-')))
const state=join(scratch,'state')
const workspace=join(scratch,'workspace')
const other=join(scratch,'other-workspace')
await mkdir(workspace);await mkdir(other)
await writeFile(join(workspace,'readme.md'),'independent fake token, no secrets')
await writeFile(join(other,'sentinel.md'),'not granted to first session')
const disallowed=new Set(['bash','terminal','edit','write','read','glob','grep','task','webfetch','websearch','apply_patch','skill','question','todowrite','generic','mcp'])
const scoped=['relay_create_directory','relay_create_file','relay_delete_directory','relay_delete_file',
  'relay_edit_file','relay_list_files','relay_move_directory','relay_read_file'].sort()
const reading=['relay_list_files','relay_read_file']
const flows={
  READ:['relay_read_file',{path:'readme.md'}],
  CREATE:['relay_create_directory',{path:'inbox'}],
  AUTO:['relay_create_directory',{path:'non-destructive'}],
  MOVE:['relay_move_directory',{path:'inbox',destination:'finished'}],
  OUTSIDE:['relay_create_directory',{path:'../other-workspace/not-created'}],
  DELETE:['relay_delete_directory',{path:'finished'}],
  STOP:['relay_create_directory',{path:'not-committed'}],
  AFTER:['relay_list_files',{path:'.'}],
}
const failures=[], requests=[], events=[]
const fixture=createServer(async(req,res)=>{
  try {
    assert.equal(req.method,'POST')
    assert.equal(req.url,'/v1/chat/completions')
    assert.equal(req.headers.authorization,'Bearer loopback-review')
    let raw=''
    for await(const part of req){raw+=part;assert(raw.length<=900_000)}
    const input=JSON.parse(raw)
    assert.equal(input.model,'fixture-model')
    const userAt=input.messages.findLastIndex(m=>m.role==='user'&&/OCREVIEW_[A-Z]+/u.test(JSON.stringify(m.content)))
    const op=JSON.stringify(input.messages[userAt]?.content).match(/OCREVIEW_([A-Z]+)/u)?.[1]
    assert.ok(op)
    const tools=(input.tools??[]).map(t=>t.function?.name)
    assert.ok(tools.every(name=>!disallowed.has(name)),JSON.stringify(tools))
    const normalized=tools.map(name=>name.replace(/^rw_[a-f0-9]+_/u,'')).sort()
    assert.deepEqual(normalized,op==='CHAT' ? [] : op==='READ' ? reading : scoped,
      op+' should expose only exact Relay broker tools')
    const result=input.messages.slice(userAt+1).findLast(m=>m.role==='tool')?.content
    requests.push({op,result,tools})
    const [target,args]=flows[op]??[]
    const frame=(delta,finish_reason=null)=>'data: '+JSON.stringify({
      id:'relay-r12-oc-review',object:'chat.completion.chunk',created:1,model:'fixture-model',
      choices:[{index:0,delta,finish_reason}],
    })+'\n\n'
    let data=frame({role:'assistant'})
    if(target && result===undefined) {
      const name=tools.find(x=>x.endsWith('_'+target))
      assert.ok(name,target)
      data+=frame({tool_calls:[{index:0,id:'call_'+op.toLowerCase(),type:'function',function:{name,arguments:JSON.stringify(args)}}]})+frame({},'tool_calls')
    } else data+=frame({content:'fixture understood '+op.toLowerCase()})+frame({},'stop')
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
    res.end(data+'data: [DONE]\n\n')
  }catch(e){failures.push(String(e));if(!res.headersSent)res.writeHead(422);res.end()}
})
fixture.listen(0,'127.0.0.1')
await once(fixture,'listening')
const options={baseDir,stateDir:state,emit:e=>events.push(e)}
const runtime={
  env:{RELAY_OC_TEST_KEY:'loopback-review',OPENCODE_DISABLE_MODELS_FETCH:'1'},
  config:{model:'fixture/alias',providers:{
    fixture:{env:['RELAY_OC_TEST_KEY'],name:'Loopback review',package:'@opencode/ai/providers/openai-compatible',
      settings:{baseURL:'http://127.0.0.1:'+fixture.address().port+'/v1'},models:{alias:{modelID:'fixture-model',name:'Review model'}}},
  }},
}
const engine=openCodeEngineForTest(options,runtime)
function recent(start) {return events.slice(start).slice(-8)}
async function watch(type,id,start) {
  const deadline=Date.now()+35_000
  while(Date.now()<deadline) {
    if(failures.length)throw Error(failures.join('\n'))
    const observed=events.slice(start).find(e=>e.type===type&&e.data.sessionID===id)
    if(observed)return observed.data
    const engineError=events.slice(start).find(e=>e.type==='error'&&e.data.sessionID===id)
    if(engineError)throw Error(String(engineError.data?.message??'OpenCode engine error'))
    await sleep(20)
  }
  throw Error('Timed out waiting for '+type+' with recent events '+JSON.stringify(recent(start)))
}
async function prompt(id,op){
  const start=events.length
  assert.equal((await engine.call('prompt',{sessionID:id,text:'OCREVIEW_'+op})).accepted,true)
  return {start,id,op}
}
const resultFor=op=>requests.findLast(x=>x.op===op)?.result
const inactive=(t)=>events.slice(t.start).every(e=>e.type!=='permission')
const idle=(t)=>watch('idle',t.id,t.start)
const permission=(t)=>watch('permission',t.id,t.start)
const missing=p=>assert.rejects(lstat(p),{code:'ENOENT'})
const context=id=>engine.call('permissionContext',{sessionID:id})
const change=(id,mode,patch={})=>engine.call('setPermissionMode',{sessionID:id,mode,expectedWorkspace:workspace,nativeApproved:true,...patch})
const decide=(id,p,decision='once',nativeApproved=true)=>engine.call('permission',{sessionID:id,requestID:p.requestID,decision,nativeApproved})
try {
  assert.equal((await engine.call('start')).version,OPENCODE_VERSION)
  const chat=(await engine.call('newSession',{title:'chat without workspace'})).id
  assert.equal((await context(chat)).canChange,false)
  await assert.rejects(change(chat,'workspace'))
  await idle(await prompt(chat,'CHAT'))
  assert.match((await engine.call('messages',{sessionID:chat})).at(-1)?.text??'',/fixture understood chat/u)
  await engine.call('stop')

  assert.equal((await engine.call('start',{workspace})).workspace,workspace)
  await assert.rejects(engine.call('start',{workspace:other}))
  const project=(await engine.call('newSession',{title:'disposable project'})).id
  const alternate=(await engine.call('newSession',{title:'same folder second session'})).id
  assert.equal((await context(project)).permissionMode,'ask')
  assert.equal((await context(project)).canChange,true)
  assert.equal((await context(project)).workspace,workspace)
  await assert.rejects(change(project,'workspace',{nativeApproved:false}))
  await assert.rejects(change(project,'workspace',{expectedWorkspace:other}))
  assert.equal((await change(project,'read-only')).permissionMode,'read-only')
  assert.equal((await context(alternate)).permissionMode,'ask')
  const read=await prompt(project,'READ')
  await idle(read)
  assert.ok(inactive(read))
  assert.match(JSON.stringify(resultFor('READ')),/independent fake token/u)

  assert.equal((await change(project,'ask')).permissionMode,'ask')
  const create=await prompt(project,'CREATE')
  const createApproval=await permission(create)
  assert.ok(createApproval.detail.includes(join(workspace,'inbox')))
  await missing(join(workspace,'inbox'))
  assert.equal((await context(project)).canChange,false)
  await assert.rejects(change(project,'workspace'))
  assert.equal((await decide(alternate,createApproval)).accepted,false)
  assert.equal((await decide(project,createApproval,'once',false)).accepted,false)
  assert.equal((await decide(project,createApproval)).accepted,true)
  await idle(create)
  assert.equal((await decide(project,createApproval)).accepted,false)
  assert.equal((await lstat(join(workspace,'inbox'))).isDirectory(),true)

  assert.equal((await change(project,'workspace')).permissionMode,'workspace')
  const automatic=await prompt(project,'AUTO')
  await idle(automatic)
  assert.ok(inactive(automatic))
  assert.equal((await lstat(join(workspace,'non-destructive'))).isDirectory(),true)
  const move=await prompt(project,'MOVE')
  const moveApproval=await permission(move)
  assert.ok(moveApproval.detail.includes(join(workspace,'inbox')))
  assert.ok(moveApproval.detail.includes(join(workspace,'finished')))
  await missing(join(workspace,'finished'))
  assert.equal((await decide(project,moveApproval)).accepted,true)
  await idle(move)
  assert.equal((await lstat(join(workspace,'finished'))).isDirectory(),true)
  await missing(join(workspace,'inbox'))
  const outside=await prompt(project,'OUTSIDE')
  await idle(outside)
  assert.ok(inactive(outside))
  await missing(join(other,'not-created'))
  assert.equal(await readFile(join(other,'sentinel.md'),'utf8'),'not granted to first session')
  const remove=await prompt(project,'DELETE')
  const deleteApproval=await permission(remove)
  assert.ok(deleteApproval.detail.includes(join(workspace,'finished')))
  assert.equal((await lstat(join(workspace,'finished'))).isDirectory(),true)
  assert.equal((await decide(project,deleteApproval,'reject',false)).accepted,true)
  await idle(remove)
  assert.equal((await lstat(join(workspace,'finished'))).isDirectory(),true)

  await change(project,'ask')
  const cancel=await prompt(project,'STOP')
  const cancelledApproval=await permission(cancel)
  assert.equal((await engine.call('abort',{sessionID:project})).aborted,true)
  await idle(cancel)
  assert.equal((await decide(project,cancelledApproval)).accepted,false)
  await missing(join(workspace,'not-committed'))
  const after=await prompt(project,'AFTER')
  await idle(after)
  assert.match(JSON.stringify(resultFor('AFTER')),/finished/u)
  assert.equal((await change(project,'workspace')).permissionMode,'workspace')
  await engine.call('stop')
  await engine.call('start',{workspace})
  assert.equal((await context(project)).permissionMode,'ask')
  await engine.call('stop')
  await engine.call('start',{workspace:other})
  await assert.rejects(context(project))
  await assert.rejects(change(project,'workspace',{expectedWorkspace:other}))
  assert.deepEqual(failures,[])
  console.log('PASS actual OpenCode '+OPENCODE_VERSION+': no raw/native shell or file tools, only scoped broker; read-only/ask/workspace; deny foreign/forged/replayed or after-Stop decisions; deny unsafe paths; verify written folders; retain mode isolation; revoke grants on restart/workspace change')
} finally {
  await engine.close()
  fixture.closeAllConnections()
  fixture.close()
  const scope=await realpath(scratch)
  const entry=relative(parent,scope)
  if(scope!==scratch||entry!==basename(scratch)||!/^relay-r12-oc-review-[a-zA-Z0-9]{6}$/u.test(entry))throw Error('Unsafe test cleanup target')
  await rm(scope,{recursive:true,force:true})
}
