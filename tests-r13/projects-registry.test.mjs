import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {Projects,projectCall} from '../modules-r13/projects.mjs'

async function fixture(t){
  const root=await mkdtemp(path.join(os.tmpdir(),'relay-projects-r12-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const store=new Projects(root)
  const project=(name,workspace='')=>store.call('create',{name,workspace,instructions:name+' system',context:name+' context'})
  const call=(engine,method,p,invoke=async args=>args)=>projectCall(store,engine,method,p,invoke)
  return {root,store,project,call}
}
const chat=id=>async p=>{
  assert.equal(p.mode,'chat')
  assert.equal(p.workspace,undefined)
  return {id,mode:'chat',title:'Fixture'}
}
const bound=(a,id)=>({projectId:a.id,sessionID:id})

test('same-folder projects have distinct policy namespaces and atomic persisted bindings',async t=>{
  const {root,store,project,call}=await fixture(t)
  const folder=path.join(root,'folder')
  const [a,b]=await Promise.all([project('Alpha',folder),project('Beta',folder)])
  assert.notEqual(a.id,b.id)
  await Promise.all([call('dsh','newSession',{projectId:a.id},chat('same')),call('opencode','newSession',{projectId:b.id},chat('same'))])
  const disk=new Projects(root)
  assert.deepEqual(await disk.call('list',{}),await store.call('list',{}))
  assert.equal((await projectCall(disk,'dsh','prompt',bound(a,'same'),async p=>p)).projectSystem,'Alpha system')
  assert.equal((await projectCall(disk,'opencode','prompt',bound(b,'same'),async p=>p)).projectSystem,'Beta system')
  assert.equal(JSON.parse(await readFile(path.join(root,'projects-v1.json'),'utf8')).version,1)
})

test('wrong, missing, or forged project scope never reaches adapter, ordinary chat stays plain',async t=>{
  const {project,call}=await fixture(t)
  const a=await project('Alpha'),b=await project('Beta')
  await call('dsh','newSession',{projectId:a.id},chat('bound'))
  let invoked=0
  const spy=async p=>{invoked++;return p}
  for(const method of ['prompt','abort','messages','usage','bindWorkspace','permission','permissionContext','setPermissionMode','replyQuestion']){
    await assert.rejects(call('dsh',method,{sessionID:'bound'},spy),/active project/)
    await assert.rejects(call('dsh',method,bound(b,'bound'),spy),/active project/)
  }
  await assert.rejects(call('dsh','prompt',bound(a,'unknown'),spy),/active project/)
  for(const field of ['projectSystem','projectContext','expectedProjectWorkspace']){
    await assert.rejects(call('dsh','prompt',{sessionID:'legacy',[field]:'untrusted'},spy),/read from/)
  }
  assert.equal(invoked,0)
  assert.deepEqual(await call('dsh','prompt',{sessionID:'legacy',text:'Question'},spy),{sessionID:'legacy',text:'Question'})
  assert.deepEqual(await call('dsh','prompt',{...bound(a,'bound'),text:'Question'},spy),{
    sessionID:'bound',text:'Question',projectSystem:'Alpha system',projectContext:'Alpha context'
  })
})

test('updates affect only subsequent turns, including clearing instructions',async t=>{
  const {project,call,store}=await fixture(t)
  const a=await project('Alpha')
  const result=await call('local','newSession',{projectId:a.id},async p=>{
    assert.deepEqual(p,{})
    return {session:{id:'local-1'}}
  })
  assert.equal(result.session.projectId,a.id)
  const args={sessionId:'local-1',projectId:a.id,text:'Question'}
  const before=await call('local','prompt',args)
  await store.call('update',{id:a.id,instructions:'',context:'Revised'})
  assert.equal(before.projectContext,'Alpha context')
  assert.deepEqual(await call('local','prompt',args),{sessionId:'local-1',text:'Question',projectSystem:'',projectContext:'Revised'})
})

test('workspace tool-mode preflight, exact native pick parity, folder immutable',async t=>{
  const {root,project,call,store}=await fixture(t)
  const folder=path.join(root,'folder'),other=path.join(root,'other')
  const a=await project('Alpha',folder)
  let calls=0
  const reply=async p=>{
    calls++
    assert.equal(p.expectedProjectWorkspace,folder)
    return {id:'exact',mode:'project',workspace:p.workspace}
  }
  await assert.rejects(call('dsh','newSession',{projectId:a.id,mode:'project',workspace:other},reply),/exact project folder/)
  await assert.rejects(call('dsh','newSession',{projectId:a.id,mode:'chat',workspace:folder},reply),/text-only/)
  assert.equal(calls,0)
  await assert.rejects(call('dsh','newSession',{projectId:a.id,mode:'project',workspace:folder},async()=>({
    id:'wrong-dir',mode:'project',workspace:other
  })),/requested/)
  assert.deepEqual((await store.call('list',{})).bindings,[])
  const result=await call('dsh','newSession',{projectId:a.id,mode:'project',workspace:folder},reply)
  assert.equal(result.projectId,a.id)
  await assert.rejects(call('dsh','bindWorkspace',{...bound(a,'exact'),workspace:other}),/different project/)
  await assert.rejects(call('dsh','setPermissionMode',{...bound(a,'exact'),expectedWorkspace:other}),/folder/)
  const scoped=await call('dsh','permissionContext',bound(a,'exact'),async()=>({workspace:other,canChange:true}))
  assert.equal(scoped.canChange,false)
  assert.equal((await call('dsh','prompt',bound(a,'exact'))).expectedProjectWorkspace,folder)
  await assert.rejects(store.call('update',{id:a.id,workspace:other}),/already has chats/)
})

test('concurrent folder change cannot bind a session to a different file scope',async t=>{
  const {root,project,call,store}=await fixture(t)
  const original=path.join(root,'original'),next=path.join(root,'next')
  const a=await project('Alpha',original)
  await assert.rejects(call('dsh','newSession',{projectId:a.id,mode:'project',workspace:original},async ()=>{
    await store.call('update',{id:a.id,workspace:next})
    return {id:'engine-created',mode:'project',workspace:original}
  }),/changed while opening/)
  assert.deepEqual((await store.call('list',{})).bindings,[])
})

test('malformed datastore fails closed and invalid mutations never touch disk',async t=>{
  const {root,store,project}=await fixture(t)
  const a=await project('Alpha')
  const file=path.join(root,'projects-v1.json'), before=await readFile(file)
  await assert.rejects(store.call('update',{id:a.id,instructions:'x'.repeat(12001)}),/instructions/)
  await assert.rejects(store.call('create',{name:'X',workspace:'relative'}),/native folder/)
  await assert.rejects(store.call('create',{name:'X\u202e'}),/name/)
  assert.deepEqual(await readFile(file),before)
  await writeFile(file,'corrupt')
  const reopened=new Projects(root)
  await assert.rejects(reopened.call('list',{}),/invalid/)
  await assert.rejects(projectCall(reopened,'dsh','prompt',{sessionID:'otherwise-old'},()=>{throw Error('reached engine')}),/invalid/)
})
