import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { after, before, test } from 'node:test'
import { DshProjectTools, inspectProjectWorkspace } from '../modules-r13/dsh-project-files.mjs'
import { projectToolNames, projectToolSchemas } from '../modules-r13/dsh-project-plugin.mjs'

const windows={skip:process.platform!=='win32' || process.arch!=='x64'}
let baseDir, fixture, root, binding
const absent = path => assert.rejects(lstat(path),{code:'ENOENT'})
before(async()=> {
  if (windows.skip) return
  baseDir = await realpath(join(import.meta.dirname,'..','..'))
  fixture = await realpath(await mkdtemp(join(baseDir,'directory-broker-')))
  root = join(fixture,'Project')
  await mkdir(root)
  binding=await inspectProjectWorkspace(root,{baseDir,stateDir:join(fixture,'state')})
})
after(async()=> {
  if (!fixture) return
  assert.equal(await realpath(fixture),fixture)
  const rel=relative(baseDir,fixture)
  assert.ok(rel===basename(fixture) && /^directory-broker-[a-zA-Z0-9]{6}$/u.test(rel))
  await rm(fixture,{recursive:true,force:true})
})

function harness(mode) {
  const events=new EventEmitter()
  const outgoing=[]
  const workspaces=[]
  const sessionID='project-test-'+randomUUID()
  const tool=new DshProjectTools((type,data)=> {
    outgoing.push({type,data}); events.emit(type,data)
  },async query=> {
    workspaces.push(query)
    return 'fixture weather response'
  })
  const results=new EventEmitter()
  const child={connected:true,send(message,done) {
    assert.equal(message.type,'relay-r6-project-result')
    results.emit(message.requestID,message.result)
    done?.()
  }}
  tool.start(sessionID,binding,child,mode)
  return {
    outgoing,workspaces,end:()=>tool.end(sessionID),
    wait:()=>once(events,'permission',{signal:AbortSignal.timeout(20_000)}).then(([v])=>v),
    decide:(event,decision,approved,sid=sessionID)=>tool.decide({sessionID:sid,requestID:event.requestID,decision,nativeApproved:approved}),
    call:(name,args)=> {
      const requestID=randomUUID()
      const result=once(results,requestID,{signal:AbortSignal.timeout(25_000)}).then(([v])=>v)
      tool.message(child,{type:'relay-r6-project-call',requestID,sessionID,tool:name,args})
      return result
    },
    foreignCall:(caller,toolName,args)=>tool.message(caller,{type:'relay-r6-project-call',requestID:randomUUID(),
      sessionID,tool:toolName,args}),
  }
}

test('one project schema registry exposes the four added tools for DSH and OpenCode',()=> {
  for (const [name,args] of Object.entries({
    relay_create_directory:['path'],relay_move_directory:['path','destination'],
    relay_delete_directory:['path'],relay_delete_file:['path'],
  })) {
    assert.ok(projectToolNames.includes(name))
    const schema=projectToolSchemas.find(item=>item.name===name)
    assert.deepEqual(schema?.inputSchema.required,args)
    assert.equal(schema.inputSchema.additionalProperties,false)
  }
})
test('read-only blocks every mutation, but permits list and read',windows,async()=> {
  await writeFile(join(root,'read-only.txt'),'original')
  const h=harness('read-only')
  try {
    assert.match(await h.call('relay_list_files',{path:'.'}),/read-only.txt/u)
    assert.match(await h.call('relay_read_file',{path:'read-only.txt'}),/original/u)
    for (const [action,args] of [
      ['create_directory',{path:'not-allowed'}],['move_directory',{path:'a',destination:'b'}],
      ['delete_directory',{path:'a'}],['delete_file',{path:'read-only.txt'}],
      ['create_file',{path:'not-allowed.md',text:'not approved'}],['edit_file',{path:'read-only.txt',oldText:'original',newText:'altered'}],
    ]) assert.match(await h.call('relay_'+action,args),/read-only/u)
    assert.equal(h.outgoing.filter(x=>x.type==='permission').length,0)
    await absent(join(root,'not-allowed'))
    await absent(join(root,'not-allowed.md'))
    assert.equal(await readFile(join(root,'read-only.txt'),'utf8'),'original')
  } finally { h.end() }
})
test('ask mode previews exact paths and rejects wrong-session, non-native, denied and replayed confirmations',windows,async()=> {
  await mkdir(join(root,'ask-from'))
  await mkdir(join(root,'ask-target'))
  const h=harness('ask')
  try {
    const pending= h.wait()
    const result=h.call('relay_move_directory',{path:'ask-from',destination:'ask-renamed'})
    const event=await pending
    assert.equal(event.action,'Move or rename folder')
    assert.ok(event.detail.includes('From: '+join(root,'ask-from')))
    assert.ok(event.detail.includes('To: '+join(root,'ask-renamed')))
    assert.equal(h.decide(event,'once',true,'different-session').accepted,false)
    assert.equal(h.decide(event,'once',false).accepted,false)
    await absent(join(root,'ask-renamed'))
    assert.equal(h.decide(event,'reject',false).accepted,true)
    assert.match(await result,/No change was made/u)
    assert.equal(h.decide(event,'once',true).accepted,false)

    const pending2=h.wait()
    const result2=h.call('relay_move_directory',{path:'ask-from',destination:'ask-renamed'})
    assert.equal(h.decide(await pending2,'once',true).accepted,true)
    assert.match(await result2,/Moved folder/u)
    assert.ok((await lstat(join(root,'ask-renamed'))).isDirectory())
  } finally {h.end()}
})
test('workspace mode skips confirmation for safe writes, but moves and all deletions still require exact confirmation',windows,async()=> {
  const h=harness('workspace')
  try {
    assert.match(await h.call('relay_create_directory',{path:'work-source'}),/Created folder/u)
    assert.match(await h.call('relay_create_file',{path:'work-source/example.md',text:'fixture'}),/Created /u)
    assert.match(await h.call('relay_edit_file',{path:'work-source/example.md',oldText:'fixture',newText:'revised'}),/Edited /u)
    assert.equal(h.outgoing.filter(x=>x.type==='permission').length,0)
    const movedPending=h.wait()
    const movedResult=h.call('relay_move_directory',{path:'work-source',destination:'work-target'})
    assert.equal(h.decide(await movedPending,'once',true).accepted,true)
    assert.match(await movedResult,/Moved folder/u)
    assert.match(await h.call('relay_delete_directory',{path:'work-target'}),/not empty/u)
    const filePending=h.wait()
    const fileResult=h.call('relay_delete_file',{path:'work-target/example.md'})
    const fileEvent=await filePending
    assert.match(fileEvent.detail,/Permanently delete/u)
    assert.ok(fileEvent.detail.includes(join(root,'work-target','example.md')))
    assert.match(fileEvent.detail,/SHA-256 [a-f0-9]{64}/u)
    assert.equal(await readFile(join(root,'work-target','example.md'),'utf8'),'revised')
    assert.equal(h.decide(fileEvent,'once',true).accepted,true)
    assert.match(await fileResult,/Deleted file/u)

    const folderPending=h.wait()
    const folderResult=h.call('relay_delete_directory',{path:'work-target'})
    const folderEvent=await folderPending
    assert.match(folderEvent.detail,/empty folder/u)
    assert.equal(h.decide(folderEvent,'once',true).accepted,true)
    assert.match(await folderResult,/Deleted empty folder/u)
    await absent(join(root,'work-target'))
  } finally {h.end()}
})
test('deliberately removing a fragment always asks even in workspace mode',windows,async()=> {
  const h=harness('workspace')
  const file=join(root,'edit-with-deletion.txt')
  await writeFile(file,'before remove-me after')
  try {
    const pending=h.wait()
    const reply=h.call('relay_edit_file',{path:'edit-with-deletion.txt',oldText:'remove-me ',newText:''})
    const event=await pending
    assert.match(event.detail,/"remove-me "/u)
    assert.equal(h.decide(event,'reject',false).accepted,true)
    assert.match(await reply,/No change was made/u)
    assert.equal(await readFile(file,'utf8'),'before remove-me after')
  } finally {h.end()}
})
test('Stop cancels prior approval, other child cannot act, weather opts in separately',windows,async()=> {
  const h=harness('ask')
  const wrongResults=new EventEmitter()
  const another={connected:true,send(message,done) {wrongResults.emit('result',message.result);done?.()}}
  try {
    const wrong=once(wrongResults,'result',{signal:AbortSignal.timeout(3000)})
    h.foreignCall(another,'relay_create_directory',{path:'not-selected'})
    assert.match((await wrong)[0],/not granted/u)
    const weatherReply=h.wait()
    const weather=h.call('relay_weather_get',{operation:'find_city',city:'Warsaw'})
    const weatherEvent=await weatherReply
    assert.ok(weatherEvent.detail.includes('https://geocoding-api.open-meteo.com/'))
    assert.equal(h.decide(weatherEvent,'reject',false).accepted,true)
    assert.match(await weather,/did not approve/u)
    assert.equal(h.workspaces.length,0)
    const pending=h.wait()
    const result=h.call('relay_create_directory',{path:'stop-no-write'})
    const event=await pending
    h.end()
    assert.equal(h.decide(event,'once',true).accepted,false)
    assert.match(await result,/No change was made|cancelled/u)
    await absent(join(root,'stop-no-write'))
    await absent(join(root,'not-selected'))
  } finally {h.end()}
})
test('cannot pick the current application checkout or stage-owned runtime folders',windows,async()=> {
  // The headless source checkout may have any name, and need not contain old revisions.
  const desktop=await realpath(join(import.meta.dirname,'..'))
  const stateDir=join(fixture,'state')
  for(const name of ['modules-r13','src-tauri-r13','ui-r13','tests-r13','licenses',''])
    await assert.rejects(inspectProjectWorkspace(join(desktop,name),{baseDir,stateDir}),/specific project/u)
  // Exercise actual existing stage-owned directories; never create them beside a real user checkout.
  for(const name of ['source','tools','RelayData','state']) {
    const owned=join(fixture,name)
    await mkdir(owned,{recursive:true})
    await assert.rejects(inspectProjectWorkspace(owned,{baseDir:fixture,stateDir}),/specific project/u)
  }
  await assert.rejects(inspectProjectWorkspace(join(fixture,'not-created'),{baseDir:fixture,stateDir}),/exact project/u)
})
