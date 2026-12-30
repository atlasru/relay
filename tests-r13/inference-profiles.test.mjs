import assert from 'node:assert/strict'
import test from 'node:test'
import {dshReasoning,dshSelection,verifyDshSelection,selectDshModel,openCodeVariants,openCodeSelection,inferenceProfile} from '../modules-r13/inference-profiles.mjs'
const dsh={groups:[{id:'p',models:[{id:'m',reasoning:{efforts:[{id:'high',name:'High'},{id:'max',name:'Max',body:{secret:'hidden'}},{id:'max',name:'duplicate'},{id:'\ninvalid'}],defaultEffort:'high'}},{id:'plain'}]}]}
test('DSH only exposes exact provider-declared efforts, no config fields',()=>{
  assert.deepEqual(dshReasoning(dsh.groups[0].models[0]),{efforts:[{id:'high',name:'High'},{id:'max',name:'Max'}],defaultEffort:'high'})
  assert.deepEqual(dshSelection(dsh,'p','m','max'),{provider:'p',model:'m',reasoningEffort:'max'})
  assert.deepEqual(dshSelection(undefined,'p','m'),{provider:'p',model:'m'})
  for(const [provider,model,effort] of [['p','m','persistent'],['p','plain','max'],['wrong','m','max'],['p','m',null]])assert.throws(()=>dshSelection(dsh,provider,model,effort))
  assert.doesNotThrow(()=>verifyDshSelection({selected:{provider:'p',model:'m',reasoningEffort:'max'}},dshSelection(dsh,'p','m','max')))
  assert.throws(()=>verifyDshSelection({selected:{provider:'p',model:'m',reasoningEffort:'high'}},dshSelection(dsh,'p','m','max')),/not confirm/)
})
test('OpenCode passes exact catalog variants without headers/body/credentials',()=>{
  const metadata=openCodeVariants({variants:[{id:'xhigh',body:{secret:'hidden'}},{id:'persistent',headers:{Authorization:'hidden'}},{id:'xhigh'},{id:''}],experimental:{defaultVariant:'xhigh'}})
  assert.deepEqual(metadata,{variants:[{id:'xhigh'},{id:'persistent'}],defaultVariant:'xhigh'})
  assert.deepEqual(openCodeSelection('p','m','persistent',metadata),{providerID:'p',id:'m',variant:'persistent'})
  assert.deepEqual(openCodeSelection('p','m',undefined,undefined),{providerID:'p',id:'m'})
  assert.throws(()=>openCodeSelection('p','m','max',metadata),/not advertise/)
  assert.throws(()=>openCodeSelection('p','m','persistent',undefined),/not advertise/)
})
test('multi-pass is opt-in and hosted engines never silently substitute it',()=>{
  assert.equal(inferenceProfile(undefined,'local'),'standard')
  assert.equal(inferenceProfile('persistent','local'),'persistent')
  for(const engine of ['dsh','opencode','freefall'])assert.throws(()=>inferenceProfile('persistent',engine),/not available/)
  assert.throws(()=>inferenceProfile('unlimited','local'))
})

test('DSH selection transaction uses exact pinned RPC payload and stops on rejection',async()=>{
  const calls=[]
  const rpc=async(method,args)=>{calls.push({method,args});return method==='models/catalog'?dsh:{selected:{provider:'p',model:'m',reasoningEffort:'max'}}}
  await selectDshModel(rpc,'s','p','m','max')
  assert.deepEqual(calls,[{method:'models/catalog',args:undefined},{method:'session/selectModel',args:{request:{sessionId:'s',provider:'p',model:'m',reasoningEffort:'max'}}}])
  calls.length=0;await assert.rejects(selectDshModel(rpc,'s','p','m','persistent'),/does not advertise/);assert.equal(calls.length,1)
  calls.length=0;await selectDshModel(rpc,'s','p','m');assert.deepEqual(calls,[{method:'session/selectModel',args:{request:{sessionId:'s',provider:'p',model:'m'}}}])
  await assert.rejects(selectDshModel(async(method)=>method==='models/catalog'?dsh:{selected:{provider:'p',model:'m'}},'s','p','m','max'),/not confirm/)
})
