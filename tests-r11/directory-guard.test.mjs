import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const runHere = process.platform === 'win32' && process.arch === 'x64'
const exe = fileURLToPath(new URL('../modules-r11/dsh-file-guard.exe',import.meta.url))
let base, fixture, root, outside, rootId
const options = {skip:!runHere}
const request = (op,path,extra={}) => {
  const out = spawnSync(exe,[],{input:JSON.stringify({op,root,rootId,path,...extra}),encoding:'utf8',timeout:9000,windowsHide:true})
  if (out.error) throw out.error
  assert.equal(out.status,0,out.stderr)
  return JSON.parse(out.stdout.replace(/^\uFEFF/u,''))
}
function allowed(...args) {
  const result = request(...args)
  assert.equal(result.ok,true,JSON.stringify(result))
  return result.result
}
function refused(...args) {
  const result = request(...args)
  assert.equal(result.ok,false,JSON.stringify(result))
  return result.error
}
const make = path => allowed('directoryCreate',path,allowed('directoryCreatePlan',path))
const move = (path,destination) => allowed('directoryMove',path,{destination,...allowed('directoryMovePlan',path,{destination})})
const drop = path => allowed('directoryDelete',path,allowed('directoryDeletePlan',path))
const create = (path,text) => allowed('create',path,{text,...allowed('available',path)})
const absent = p => assert.rejects(lstat(p),{code:'ENOENT'})

before(async()=> {
  if (!runHere) return
  base = await realpath(import.meta.dirname)
  fixture = await realpath(await mkdtemp(join(base,'directory-guard-')))
  root = join(fixture,'Project')
  outside = join(fixture,'Outside')
  await mkdir(root); await mkdir(outside)
  await writeFile(join(outside,'original.txt'),'outside unchanged')
  rootId = allowed('root').rootId
})
after(async()=> {
  if (!fixture) return
  assert.equal(await realpath(fixture),fixture)
  const rel=relative(base,fixture)
  assert.ok(rel===basename(fixture) && /^directory-guard-[a-zA-Z0-9]{6}$/u.test(rel))
  await rm(fixture,{recursive:true,force:true})
})

test('create nested folders, publish a file, rename a nonempty directory, and move it across parents',options,async()=> {
  assert.equal(make('project-notes').created,true)
  assert.equal(make('project-notes/draft').created,true)
  assert.equal(create('project-notes/draft/outline.md','a test note').created,true)
  assert.equal(move('project-notes/draft','project-notes/outline').moved,true)
  assert.equal(make('project-archive').created,true)
  assert.equal(move('project-notes/outline','project-archive/outline').moved,true)
  await absent(join(root,'project-notes','outline'))
  assert.equal(await readFile(join(root,'project-archive','outline','outline.md'),'utf8'),'a test note')
  assert.deepEqual(allowed('list','project-archive/outline').entries,[{name:'outline.md',directory:false}])
})
test('handle-relative Unicode paths and a case-only rename preserve contents',options,async()=> {
  const before = '\u0417\u0430\u043c\u0435\u0442\u043a\u0438'
  const after = '\u0437\u0430\u043c\u0435\u0442\u043a\u0438'
  make(before); create(before+'/check.txt','ok')
  assert.equal(move(before,after).moved,true)
  assert.ok((await readdir(root)).includes(after))
  assert.equal(await readFile(join(root,after,'check.txt'),'utf8'),'ok')
})
test('create and move are no-overwrite, including destinations created after approval',options,async()=> {
  const pending = allowed('directoryCreatePlan','conflict-target')
  await writeFile(join(root,'conflict-target'),'do not replace file')
  refused('directoryCreate','conflict-target',pending)
  assert.equal(await readFile(join(root,'conflict-target'),'utf8'),'do not replace file')
  make('conflict-source'); create('conflict-source/do-not-lose.md','source stays')
  const plan=allowed('directoryMovePlan','conflict-source',{destination:'conflict-present'})
  make('conflict-present')
  create('conflict-present/do-not-lose.md','destination stays')
  refused('directoryMove','conflict-source',{...plan,destination:'conflict-present'})
  assert.equal(await readFile(join(root,'conflict-source','do-not-lose.md'),'utf8'),'source stays')
  assert.equal(await readFile(join(root,'conflict-present','do-not-lose.md'),'utf8'),'destination stays')
})
test('parent and object replacements invalidate prepared changes',options,async()=> {
  make('parent-change'); make('move-parent'); make('move-source')
  const folder=allowed('directoryCreatePlan','parent-change/new')
  const file=allowed('available','parent-change/new.md')
  const moving=allowed('directoryMovePlan','move-source',{destination:'move-parent/moved'})
  await rename(join(root,'parent-change'),join(root,'parent-preserved'))
  await rename(join(root,'move-parent'),join(root,'move-parent-preserved'))
  make('parent-change'); make('move-parent')
  refused('directoryCreate','parent-change/new',folder)
  refused('create','parent-change/new.md',{...file,text:'must not appear'})
  refused('directoryMove','move-source',{...moving,destination:'move-parent/moved'})
  await absent(join(root,'parent-change','new'))
  await absent(join(root,'parent-change','new.md'))
  await absent(join(root,'move-parent','moved'))
  const deleting=allowed('directoryDeletePlan','move-source')
  await rename(join(root,'move-source'),join(root,'move-source-preserved'))
  make('move-source')
  refused('directoryDelete','move-source',deleting)
  assert.ok((await lstat(join(root,'move-source'))).isDirectory())
  assert.ok((await lstat(join(root,'move-source-preserved'))).isDirectory())
})
test('directory delete is empty-only and detects hidden entries and late additions',options,async()=> {
  make('remove-empty')
  const preview=allowed('directoryDeletePlan','remove-empty')
  await writeFile(join(root,'remove-empty','.keep'),'keep')
  assert.deepEqual(allowed('list','remove-empty').entries,[])
  assert.match(refused('directoryDeletePlan','remove-empty'),/not empty/u)
  refused('directoryDelete','remove-empty',preview)
  assert.equal(await readFile(join(root,'remove-empty','.keep'),'utf8'),'keep')
  make('remove-clean')
  assert.equal(drop('remove-clean').deleted,true)
  await absent(join(root,'remove-clean'))
})
test('file deletion uses the approved version, refuses binaries, and permits deliberate cleanup',options,async()=> {
  make('remove-known-files'); create('remove-known-files/file.txt','version one')
  const file='remove-known-files/file.txt'
  const original=allowed('read',file).stamp
  await writeFile(join(root,file),'version two')
  assert.match(refused('delete',file,{expected:original}),/changed/u)
  assert.equal(await readFile(join(root,file),'utf8'),'version two')
  await writeFile(join(root,'binary.txt'),Buffer.from([0xc0,0x00,0x01]))
  refused('read','binary.txt')
  refused('delete','binary.txt',{expected:original})
  assert.equal(allowed('delete',file,{expected:allowed('read',file).stamp}).deleted,true)
  await absent(join(root,file))
  assert.equal(drop('remove-known-files').deleted,true)
})
test('rejects root, sensitive/invalid names, descendant and traversal paths',options,async()=> {
  const unavailable=['.','..','../Outside/new','C:/Users/example','a\\b','appdata','a/.keep','.git',
    'file:stream','CON','COM\u00b9','a~1','unicode\u202ename','notes.',' notes','no-parent/child']
  for (const path of unavailable) refused('directoryCreatePlan',path)
  refused('directoryDeletePlan','.')
  make('self-source'); make('self-source/child')
  refused('directoryMovePlan','self-source',{destination:'self-source/child/destination'})
  refused('directoryMovePlan','self-source',{destination:'../Outside/new'})
  refused('directoryMovePlan','self-source',{destination:'self-source'})
  await absent(join(outside,'new'))
  assert.equal(await readFile(join(outside,'original.txt'),'utf8'),'outside unchanged')
})
test('refuses junction sources and destination parents',options,async t=> {
  try { await symlink(outside,join(root,'outside-junction'),'junction') }
  catch(error) {
    if (['EACCES','EPERM','ENOTSUP'].includes(error?.code)) {t.skip('fixture junction unavailable: '+error.code);return}
    throw error
  }
  make('junction-test-source')
  refused('directoryDeletePlan','outside-junction')
  refused('directoryMovePlan','outside-junction',{destination:'moved-junction'})
  refused('directoryCreatePlan','outside-junction/a')
  refused('directoryMovePlan','junction-test-source',{destination:'outside-junction/here'})
  assert.deepEqual(await readdir(outside),['original.txt'])
})
test('refuses exact deletion of a hard-linked file',options,async t=> {
  try { await link(join(outside,'original.txt'),join(root,'outside-link.txt')) }
  catch(error) {
    if (['EACCES','EPERM','ENOTSUP'].includes(error?.code)) {t.skip('fixture hard link unavailable: '+error.code);return}
    throw error
  }
  refused('read','outside-link.txt')
  refused('delete','outside-link.txt',{expected:'not available'})
  assert.equal(await readFile(join(outside,'original.txt'),'utf8'),'outside unchanged')
})
