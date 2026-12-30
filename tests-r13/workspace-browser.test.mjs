/** Synthetic fixture only. Exercises native guard via the user-only workspace broker. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import { link, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { WorkspaceBrowser } from '../modules-r13/workspace-browser.mjs'
const windows={skip:process.platform!=='win32'||process.arch!=='x64'}
let base, fixture, root, outside, browser, scope
const call=(method,params)=>browser.call(method,params)
const open=(kind,selected)=>call('open',{kind,selected})
const browse=(path='.')=>call('list',{token:scope.token,path})
const read=path=>call('read',{token:scope.token,path})
const save=(destination,text)=>call('saveAs',{token:scope.token,destination,text})
before(async()=>{
  if(windows.skip)return
  const checkout=await realpath(join(import.meta.dirname,'..'))
  base=await realpath(dirname(checkout))
  fixture=await realpath(await mkdtemp(join(base,'workspace-browser-')))
  root=join(fixture,'Project');outside=join(fixture,'Outside')
  await mkdir(root);await mkdir(outside)
  await mkdir(join(root,'sub'));await mkdir(join(root,'secrets'))
  await writeFile(join(root,'hello.ts'),'export const answer = 42;\r\n')
  await writeFile(join(root,'sub','note.md'),'Кириллица')
  await writeFile(join(root,'secrets','not-visible.txt'),'fixture not private data')
  await writeFile(join(root,'.env'),'fixture only')
  await writeFile(join(root,'api-keys.json'),'fixture only')
  await writeFile(join(root,'image.png'),Buffer.from([1,2,3]))
  await writeFile(join(root,'bad.txt'),Buffer.from([0xc3,0x28]))
  await writeFile(join(root,'oversize.txt'),Buffer.alloc(131073,65))
  await writeFile(join(outside,'outside.txt'),'outside unchanged')
  browser=new WorkspaceBrowser({baseDir:checkout,stateDir:join(fixture,'state')})
})
after(async()=>{
  if(!fixture)return
  assert.equal(await realpath(fixture),fixture)
  const rel=relative(base,fixture)
  assert.ok(rel===basename(fixture)&&/^workspace-browser-[a-zA-Z0-9]{6}$/u.test(rel))
  // Remove only the two known synthetic links, never follow them recursively.
  for(const name of ['junction','hard.txt']) await unlink(join(root,name)).catch(e=>{if(e.code!=='ENOENT')throw e})
  await rm(fixture,{recursive:true,force:true})
})
test('folder selection returns an opaque grant and lazy filtered directory list; UTF-8 read keeps CRLF',windows,async()=>{
  scope=await open('folder',root)
  assert.equal(scope.mode,'folder');assert.equal(scope.root,root);assert.equal(scope.file,undefined)
  await assert.rejects(read('hello.ts'),/browse|listed/i)
  const listing=await browse()
  const names=listing.entries.map(e=>e.name)
  for(const name of ['hello.ts','sub'])assert.ok(names.includes(name),name)
  for(const name of ['secrets','.env','api-keys.json','image.png'])assert.ok(!names.includes(name),name)
  const got=await read('hello.ts');assert.equal(got.text,'export const answer = 42;\r\n')
  assert.match(got.stamp,/^[a-f0-9]{8}(?::[a-f0-9]{16}){2}:[A-Za-z0-9+/]{43}=$/i)
  assert.equal((await browse('sub')).entries[0].name,'note.md')
  assert.equal((await read('sub/note.md')).text,'Кириллица')
  for(const name of ['../Outside/outside.txt','secrets/not-visible.txt','.env','api-keys.json','image.png','bad.txt','oversize.txt'])
    await assert.rejects(read(name),undefined,name)
})
test('invalid roots, copied/old tokens and arbitrary request extras fail closed',windows,async()=>{
  await assert.rejects(open('folder',root+'\\..'))
  await assert.rejects(call('open',{kind:'folder',selected:root,rootId:'forged'}))
  await assert.rejects(call('read',{token:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',path:'hello.ts'}))
  await assert.rejects(call('list',{token:scope.token,path:'.',root:outside}))
  const expired=scope.token;scope=await open('folder',root)
  await assert.rejects(call('list',{token:expired,path:'.'}),/no longer granted/)
  await assert.rejects(call('edit',{token:scope.token,path:'hello.ts',text:'mutated'}),/Unsupported/)
})
test('explicit individual file token has no sibling read or listing permission',windows,async()=>{
  scope=await open('file',join(root,'hello.ts'))
  assert.equal(scope.mode,'file');assert.equal(scope.file.path,'hello.ts')
  assert.equal(scope.file.text,'export const answer = 42;\r\n')
  await assert.rejects(browse(),/folder/)
  await assert.rejects(read('sub/note.md'),/selected file/)
  assert.equal((await read('hello.ts')).text,scope.file.text)
  await assert.rejects(open('file',join(root,'.env')))
  await assert.rejects(open('file',join(root,'bad.txt')))
})
test('Save As creates only a new local text file and preserves original; refuses overwrite, outside, invalid name and oversize',windows,async()=>{
  const copied=await save(join(root,'copy.ts'),'copy only\r\n')
  assert.equal(copied.path,'copy.ts');assert.equal(await readFile(join(root,'copy.ts'),'utf8'),'copy only\r\n')
  await assert.rejects(save(join(root,'copy.ts'),'must not replace'))
  await assert.rejects(save(join(root,'hello.ts'),'must not replace original'))
  await assert.rejects(save(join(outside,'escape.txt'),'must not escape'))
  await assert.rejects(save(join(root,'secret.txt'),'must not be created'))
  await assert.rejects(save(join(root,'data.bin'),'must not be created'))
  await assert.rejects(save(join(root,'large.md'),'x'.repeat(131073)))
  await assert.rejects(lstat(join(outside,'escape.txt')),{code:'ENOENT'})
  assert.equal(await readFile(join(root,'hello.ts'),'utf8'),'export const answer = 42;\r\n')
  assert.equal(await readFile(join(root,'copy.ts'),'utf8'),'copy only\r\n')
  scope=await open('folder',root)
  await assert.rejects(save(join(root,'sub','nested-copy.md'),'copy'),/listed|browse/i)
  await browse()
  const nested=await save(join(root,'sub','nested-copy.md'),'copy')
  assert.equal(nested.path,'sub/nested-copy.md')
  assert.equal(await readFile(join(root,'sub','nested-copy.md'),'utf8'),'copy')
})
test('generic bridge RPC cannot forge a native picker selection without the ephemeral capability',windows,async()=>{
  const checkout=await realpath(join(import.meta.dirname,'..'))
  const nativeGrant='b'.repeat(64)
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>['SYSTEMROOT','WINDIR','SYSTEMDRIVE','TEMP','TMP'].includes(k.toUpperCase())))
  env.RELAY_WORKSPACE_NATIVE_GRANT=nativeGrant
  const child=spawn(process.execPath,[join(checkout,'bridge-r13.mjs'),checkout,join(fixture,'bridge-state'),'--direct-api'],{
    env,stdio:['pipe','pipe','pipe'],windowsHide:true
  })
  child.stderr.resume()
  const lines=createInterface({input:child.stdout})
  let id=0
  async function rpc(method,params){
    const requestId=++id
    const response=once(lines,'line',{signal:AbortSignal.timeout(9000)})
    child.stdin.write(JSON.stringify({id:requestId,engine:'workspace',method,params})+'\n')
    const [line]=await response
    const r=JSON.parse(line);assert.equal(r.id,requestId)
    return r
  }
  try {
    for(const grant of [undefined,'a'.repeat(64),'invalid']){
      const r=await rpc('open',{kind:'folder',selected:root,...(grant===undefined?{}:{nativeGrant:grant})})
      assert.equal(r.ok,false);assert.match(r.error,/native picker/i)
    }
    const accepted=await rpc('open',{nativeGrant,kind:'folder',selected:root})
    assert.equal(accepted.ok,true)
    const token=accepted.result.token
    const refused=await rpc('list',{token,path:'.'})
    assert.equal(refused.ok,false)
    const listed=await rpc('list',{nativeGrant,token,path:'.'})
    assert.equal(listed.ok,true);assert.ok(listed.result.entries.some(e=>e.name==='hello.ts'))
    assert.equal((await rpc('close',{nativeGrant,token})).ok,true)
  } finally {
    const exited=once(child,'exit')
    child.stdin.end()
    const timer=setTimeout(()=>{if(child.exitCode===null)child.kill()},6000)
    try {const [code]=await exited;assert.equal(code,0)}finally{clearTimeout(timer);lines.close()}
  }
})

test('links and replaced root do not permit escape or write',windows,async t=>{
  scope=await open('folder',root)
  let junction=false,hardlink=false
  try {await symlink(outside,join(root,'junction'),'junction');junction=true}catch(e){if(!['EACCES','EPERM','ENOTSUP'].includes(e?.code))throw e}
  try {await link(join(outside,'outside.txt'),join(root,'hard.txt'));hardlink=true}catch(e){if(!['EACCES','EPERM','ENOTSUP'].includes(e?.code))throw e}
  await browse()
  if(junction){await assert.rejects(browse('junction'));await assert.rejects(read('junction/outside.txt'));await assert.rejects(save(join(root,'junction','escape.txt'),'escape'));await unlink(join(root,'junction'))}
  if(hardlink){await assert.rejects(read('hard.txt'));await assert.rejects(open('file',join(root,'hard.txt')));await unlink(join(root,'hard.txt'))}
  assert.equal(await readFile(join(outside,'outside.txt'),'utf8'),'outside unchanged')
  const displaced=join(fixture,'OldProject')
  await rename(root,displaced);await mkdir(root)
  await writeFile(join(root,'hello.ts'),'replacement')
  await assert.rejects(browse(),/changed|grant/i)
  await assert.rejects(call('describe',{token:scope.token}),/changed|grant/i)
  await assert.rejects(save(join(root,'new.ts'),'no write'),/changed|grant/i)
  await assert.rejects(lstat(join(root,'new.ts')),{code:'ENOENT'})
  scope=await open('folder',root)
  await browse();assert.equal((await read('hello.ts')).text,'replacement')
  assert.equal(await readFile(join(displaced,'hello.ts'),'utf8'),'export const answer = 42;\r\n')
  await call('close',{token:scope.token});await assert.rejects(browse(),/no longer granted/)
})
