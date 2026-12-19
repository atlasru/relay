import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {constants} from 'node:fs'
import {access,mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,relative,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import test from 'node:test'
import {LocalEngine} from '../modules-r12/local.mjs'
import {startLocalModel} from '../modules-r12/local-runtime.mjs'

const exec = promisify(execFile)
const fixtureSource = fileURLToPath(new URL('./local-fixture.cs', import.meta.url))
const csc = join(process.env.windir ?? 'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe')
const windowsFixture = process.platform === 'win32' && await access(csc,constants.X_OK).then(() => true,() => false)

async function scratch(t) {
  const tmp = await realpath(tmpdir())
  const created = await mkdtemp(join(tmp,'relay-local-qa-'))
  t.after(async () => {
    const root = await realpath(created).catch(() => undefined)
    if (root && relative(tmp,root).startsWith('relay-local-qa-') && !relative(tmp,root).includes(sep)) {
      await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100})
    }
  })
  return created
}
const gguf = Buffer.from('GGUF\u0003\u0000\u0000\u0000','latin1')

test('isolated history reports corruption without rewriting anything',async t => {
  const dir = await scratch(t)
  const file = join(dir,'history.json')
  await writeFile(file,'not JSON')
  const engine = new LocalEngine({stateDir:dir})
  await assert.rejects(engine.call('sessions'),/повреждена/u)
  assert.equal(await readFile(file,'utf8'),'not JSON')
  assert.deepEqual(await engine.call('providers'),{providers:[]})
  await engine.close()
  await assert.rejects(engine.call('status'),/завершён/u)
})

test('duplicate IDs and relative/UNC inputs are rejected',async t => {
  const dir = await scratch(t)
  assert.throws(() => new LocalEngine({stateDir:'relative'}),/отдельную/u)
  const engine = new LocalEngine({stateDir:dir})
  await assert.rejects(engine.call('messages',{sessionId:'a',sessionID:'b'}),/разные/u)
  const response = await engine.call('start',{executable:'\\\\server\\fake\\llama-server.exe',modelPath:'relative.gguf'})
  assert.equal(response.phase,'error')
  assert.match(response.error,/локальный файл/u)
  await engine.close()
})

test('split UTF8, auth, abort, real loopback, and local history with native fixture',{
  timeout:30000,skip:!windowsFixture && 'Windows .NET Framework C# fixture compiler unavailable',
},async t => {
  const tmp = await scratch(t)
  const data = join(tmp,'state')
  await mkdir(data)
  const executable = join(tmp,'llama-server.exe')
  await exec(csc,['/nologo','/target:exe',`/out:${executable}`,fixtureSource],{windowsHide:true,timeout:18000})
  for (const name of ['test','alternative','wrong','no-auth','exit','delayed']) await writeFile(join(tmp,`${name}.gguf`),gguf)
  await writeFile(join(tmp,'bad.gguf'),'NOT A MODEL')
  const modelPath = join(tmp,'test.gguf')
  const options = {executable,modelPath}
  await t.test('reject invalid model, unauthenticated service, transient wrong alias, explicit exit',async () => {
    await assert.rejects(startLocalModel({...options,modelPath:join(tmp,'bad.gguf')}),/заголовка GGUF/u)
    await assert.rejects(startLocalModel({...options,modelPath:join(tmp,'no-auth.gguf'),bootTimeoutMs:1600}),/не требует ключ/u)
    await assert.rejects(startLocalModel({...options,modelPath:join(tmp,'wrong.gguf'),bootTimeoutMs:700}),/отведённое время/u)
    await assert.rejects(startLocalModel({...options,modelPath:join(tmp,'exit.gguf')}),/код 23/u)
    if (process.platform === 'win32') await assert.rejects(startLocalModel({...options,modelPath:modelPath+':other.gguf'}),/локальный файл/u)
  })
  const events = []
  let releaseFirstDelta
  const engine = new LocalEngine({stateDir:data,emit:event => {
    events.push(event)
    if (event.type === 'text-delta') releaseFirstDelta?.(event)
  }})
  t.after(() => engine.close())
  let sessionId
  await t.test('start, list models, stream actual response, retain context and omit private thinking',async () => {
    process.env.RELAY_TEST_MUST_NOT_LEAK='fixture-sentinel'
    const starting = engine.call('start',options)
    try { assert.equal((await starting).ready,true) } finally { delete process.env.RELAY_TEST_MUST_NOT_LEAK }
    const available = await engine.call('providers')
    assert.equal(available.providers[0].models[0].name,'test')
    assert.equal(JSON.stringify(available).includes('127.0.0.1'),false)
    sessionId = (await engine.call('newSession')).session.id
    const first = await engine.call('prompt',{sessionId,text:'fixture-history'})
    assert.equal(first.message.state,'complete')
    assert.equal(first.message.content,'привет!')
    assert.equal((await engine.call('prompt',{sessionID:sessionId,text:'fixture-context'})).message.content,'context copied')
    assert.equal(events.some(event=>event.type==='text-delta' && event.data.delta==='привет!'),true)
    assert.equal(JSON.stringify(events).includes('private reasoning'),false)
  })
  await t.test('abort only matching session and continue, no retry/send overlap',async () => {
    const firstDelta = new Promise(resolve => { releaseFirstDelta = resolve })
    const prompt = engine.call('prompt',{sessionId,text:'fixture-abort'})
    await firstDelta
    releaseFirstDelta = undefined
    await assert.rejects(engine.call('prompt',{sessionId,text:'не должно уйти'}),/уже отвечает/u)
    assert.deepEqual(await engine.call('abort',{sessionId:'other'}),{stopped:false})
    assert.deepEqual(await engine.call('abort',{sessionId}),{stopped:true})
    const aborted = await prompt
    assert.equal(aborted.message.state,'stopped')
    assert.equal(aborted.message.content,'Part')
    assert.equal((await engine.call('prompt',{sessionId,text:'next message'})).message.content,'привет!')
  })
  await t.test('handle JSON, malformed/truncated SSE, and redirects without valid completion',async () => {
    assert.equal((await engine.call('prompt',{sessionId,text:'fixture-json'})).message.content,'JSON reply')
    for (const mode of ['fixture-malformed','fixture-truncated','fixture-redirect']) {
      const {message,error} = await engine.call('prompt',{sessionId,text:mode})
      assert.equal(message.state,'error')
      assert.ok(error)
      assert.ok(!error.includes('example.invalid'))
    }
  })
  await t.test('owned stop, restore private transcripts, and reject sending history to another GGUF',async () => {
    assert.equal((await engine.call('stop')).phase,'stopped')
    assert.deepEqual(await engine.call('providers'),{providers:[]})
    const reopened = new LocalEngine({stateDir:data})
    try {
      const {messages} = await reopened.call('messages',{sessionId})
      assert.equal(messages[0].content,'fixture-history')
      assert.equal(messages[1].content,'привет!')
      assert.ok(messages.some(message => message.state==='stopped'))
      assert.equal((await reopened.call('start',{...options,modelPath:join(tmp,'alternative.gguf')})).ready,true)
      await assert.rejects(reopened.call('prompt',{sessionId,text:'wrong model'}),/другой GGUF/u)
    } finally { await reopened.close() }
  })
  await t.test('actual local system role isolated by session, latest settings after restart',async () => {
    assert.equal((await engine.call('start',options)).ready,true)
    const a=(await engine.call('newSession',{title:'Alpha'})).session.id
    const b=(await engine.call('newSession',{title:'Bravo'})).session.id
    const plain=(await engine.call('newSession',{title:'Plain'})).session.id
    const turn=async (target,id,suffix,extra={})=>assert.equal(
      (await target.call('prompt',{sessionId:id,text:'fixture-project-'+suffix,...extra})).message.content,'project-context-ok')
    await turn(engine,a,'alpha',{projectSystem:'localProjectAlpha',projectContext:'localNotesAlpha'})
    await turn(engine,b,'bravo',{projectSystem:'localProjectBravo',projectContext:'localNotesBravo'})
    await turn(engine,plain,'private')
    await assert.rejects(engine.call('prompt',{sessionId:a,text:'not sent',projectSystem:'x'.repeat(12000),projectContext:'y'.repeat(16000)}),/exceed the local model context/)
    assert.doesNotMatch(await readFile(join(data,'history.json'),'utf8'),/localProject|localNotes|not sent/)
    await engine.call('stop')
    const reopened=new LocalEngine({stateDir:data})
    try {
      assert.equal((await reopened.call('start',options)).ready,true)
      await turn(reopened,a,'updated',{projectSystem:'localProjectUpdated',projectContext:'localNotesUpdated'})
      assert.doesNotMatch(await readFile(join(data,'history.json'),'utf8'),/localProject|localNotes/)
    } finally { await reopened.close() }
  })
  await t.test('cancel a delayed startup and start another model cleanly',async () => {
    const launch = engine.call('start',{...options,modelPath:join(tmp,'delayed.gguf')})
    assert.equal((await engine.call('status')).phase,'starting')
    assert.equal((await engine.call('stop')).phase,'stopped')
    await launch
    assert.equal((await engine.call('start',options)).ready,true)
    assert.equal((await engine.call('stop')).phase,'stopped')
  })
})
