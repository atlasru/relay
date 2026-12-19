import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const runHere=process.platform==='win32' && process.arch==='x64'
const exe=fileURLToPath(new URL('../modules-r6/dsh-file-guard.exe',import.meta.url))
let container,workspace,outside,rootId
function request(op,path,extra={}) {
  const out=spawnSync(exe,[],{input:JSON.stringify({op,root:workspace,rootId,path,...extra}),encoding:'utf8',timeout:9000,windowsHide:true})
  if (out.error) throw out.error
  return JSON.parse(out.stdout.replace(/^\uFEFF/u,''))
}
function allowed(...args) {
  const value=request(...args)
  assert.equal(value.ok,true,JSON.stringify(value))
  return value.result
}
function blocked(...args) {
  const value=request(...args)
  assert.equal(value.ok,false,JSON.stringify(value))
}
before(async()=>{
  if (!runHere) return
  container=await realpath(await mkdtemp(join(import.meta.dirname,'dsh-guard-fixture-')))
  workspace=join(container,'project')
  outside=join(container,'external')
  await mkdir(workspace);await mkdir(outside)
  await writeFile(join(outside,'utf8.md'),'outside control file')
  rootId=allowed('root').rootId
})
after(async()=>{
  if (!container) return
  const rel=relative(import.meta.dirname,container)
  assert.ok(rel===basename(container) && /^dsh-guard-fixture-[a-zA-Z0-9]{6}$/u.test(rel))
  await rm(container,{recursive:true,force:true})
})
const options={skip:!runHere}
test('real UTF-8 nested file create, list, read, and conditional edit',options,async()=>{
  await mkdir(join(workspace,'notes'))
  const path='notes/проверка.md'
  const original='# проверка\nстрока\n'
  const revised='# проверка\nсделано\n'
  assert.equal(allowed('available',path).available,true)
  assert.equal(allowed('create',path,{text:original}).created,true)
  assert.ok(allowed('list','notes').entries.some(item=>item.name==='проверка.md'))
  const value=allowed('read',path)
  assert.equal(value.text,original)
  assert.equal(allowed('edit',path,{expected:value.stamp,text:revised}).edited,true)
  assert.equal(await readFile(join(workspace,'notes','проверка.md'),'utf8'),revised)
})
test('no replacing on create and no orphan temp after refused publication',options,async()=>{
  const path='keep.md'
  await writeFile(join(workspace,path),'keep')
  blocked('available',path)
  blocked('create',path,{text:'should not replace'})
  assert.equal(await readFile(join(workspace,path),'utf8'),'keep')
  assert.ok(!(await readdir(workspace)).some(p=>p.startsWith('.relay-new-')))
})
test('rejects unsupported names, sensitive paths, ADS and non-UTF8 input',options,async()=>{
  const invalid=['../external/utf8.md','.git/config','node_modules/p.js','token.json','credentials.md',
    'dir/../x.md','keep.md:a','CON.md','LPT\u00b9.md','keep.md.','binary.png','test\u202etest.md','x~1.md']
  for(const path of invalid) blocked('create',path,{text:'denied'})
  await writeFile(join(workspace,'bad.txt'),Buffer.from([0xC0,0xC0]))
  blocked('read','bad.txt')
  blocked('create','nul-byte.txt',{text:'hello\u0000world'})
  await assert.rejects(lstat(join(workspace,'nul-byte.txt')),{code:'ENOENT'})
})
test('refuses a junction without accessing its contents',options,async t=>{
  try { await symlink(outside,join(workspace,'linked'),'junction') }
  catch(error) {
    if (['EACCES','EPERM','ENOTSUP'].includes(error?.code)) { t.skip('executor cannot create a test junction: '+error.code); return }
    throw error
  }
  blocked('read','linked/utf8.md')
  blocked('create','linked/new.md',{text:'no'})
  await assert.rejects(lstat(join(outside,'new.md')),{code:'ENOENT'})
})
test('refuses a hard link without accessing its contents',options,async t=>{
  try { await link(join(outside,'utf8.md'),join(workspace,'linked-file.md')) }
  catch(error) {
    if (['EACCES','EPERM','ENOTSUP'].includes(error?.code)) { t.skip('executor cannot create a test hardlink: '+error.code); return }
    throw error
  }
  blocked('read','linked-file.md')
  assert.equal(await readFile(join(outside,'utf8.md'),'utf8'),'outside control file')
})
test('root identity and updated preimage prevent stale commit',options,async()=>{
  await writeFile(join(workspace,'stale.txt'),'original')
  const {stamp}=allowed('read','stale.txt')
  await writeFile(join(workspace,'stale.txt'),'edited elsewhere')
  blocked('edit','stale.txt',{text:'not approved version',expected:stamp})
  assert.equal(await readFile(join(workspace,'stale.txt'),'utf8'),'edited elsewhere')
  const other=join(container,'temporary-other-root')
  await mkdir(other)
  blocked('create','a.md',{text:'wrong root',root:other})
  await assert.rejects(lstat(join(other,'a.md')),{code:'ENOENT'})
})
test('denies system and personal roots',options,()=>{
  const drive=workspace.slice(0,3)
  blocked('root',undefined,{root:drive})
  blocked('root',undefined,{root:drive+'Users'})
  blocked('root',undefined,{root:process.env.USERPROFILE})
})

