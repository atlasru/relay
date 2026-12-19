import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DshEngine, customDshEndpoint, dshMessages, officialDshAuthorizationUrl } from '../modules/dsh.mjs'
import { dirname, join } from 'node:path'

test('DSH issuer and authorization path are exact', () => {
  const url = 'https://platform.deepseek.com/dsh/authorize?authorize_id=fixture'
  assert.equal(officialDshAuthorizationUrl(url), url)
  for (const other of [
    'https://platform.deepseek.com.evil.invalid/dsh/authorize',
    'https://other.invalid/dsh/authorize',
    'https://platform.deepseek.com:444/dsh/authorize',
    'https://platform.deepseek.com/dsh/authorized',
    'http://platform.deepseek.com/dsh/authorize',
    'https://name:secret@platform.deepseek.com/dsh/authorize',
    'https://platform.deepseek.com/dsh/authorize#payload',
    'http://127.0.0.1:32137/dsh/authorize',
    'file:///dsh/authorize',
  ]) assert.throws(() => officialDshAuthorizationUrl(other), /unrecognized/)
})

test('DSH custom provider endpoint rejects credentials, URLs with secret queries and nonloopback cleartext', () => {
  assert.equal(customDshEndpoint('https://models.invalid/v1/'), 'https://models.invalid/v1')
  assert.equal(customDshEndpoint('http://127.0.0.1:36789/v1'), 'http://127.0.0.1:36789/v1')
  for (const other of [
    'http://api.models.invalid/v1','http://localhost:36789/v1','http://127.0.0.1/v1',
    'https://u:secret@models.invalid/v1','https://models.invalid/v1?secret=secret','https://models.invalid/v1#x',
  ]) assert.throws(() => customDshEndpoint(other), /HTTPS/)
})

test('history emits only human text and committed assistant text, in durable order', () => {
  const event = (type,seq,data) => ({type:'event',event:{type,seq,data,time:seq*100}})
  assert.deepEqual(dshMessages([
    event('assistant/message',4,{message:{content:[{type:'thinking',text:'not-visible'},{type:'text',text:'answer'}]}}),
    event('user/message',2,{source:{kind:'user'},content:[{type:'text',text:'user question'}]}),
    event('user/message',3,{source:{kind:'filesystem'},content:[{type:'text',text:'not-a-user'}]}),
    event('assistant/attempt',5,{message:{content:[{type:'text',text:'not-committed'}]}}),
    event('tool/result',6,{content:[{type:'text',text:'not-a-message'}]}),
  ]), [
    {id:'2',role:'user',text:'user question',createdAt:200},
    {id:'4',role:'assistant',text:'answer',createdAt:400},
  ])
})

test('unknown dispatcher methods do not start a child; status and close are passive', async () => {
  const root=dirname(import.meta.dirname)
  const statuses=[]
  const engine=new DshEngine({baseDir:root,stateDir:join(root,'does-not-exist'),emit:e=>statuses.push(e.data.status)})
  assert.deepEqual(await engine.call('status'),{status:'stopped'})
  await assert.rejects(engine.call('arbitraryRpc',{namespace:'credentials',method:'get'}),/Unknown/)
  assert.equal(statuses.length,0)
  await engine.close()
  assert.deepEqual(await engine.call('status'),{status:'stopped'})
})
