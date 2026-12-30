import test from 'node:test'
import assert from 'node:assert/strict'
import {runVerifiedPersistent} from './core.mjs'

const budget={maxAttempts:3,maxTokens:30,maxTimeMs:1000,maxTokensPerAttempt:10}
const jsonCheck=({candidate})=>{
  try{
    const obj=JSON.parse(candidate)
    if(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===1&&obj.total===12)return {verified:true}
  }catch{}
  return {verified:false,witness:'Expected exactly one field, total, with numeric value 12.'}
}
const run=(generate,verify,overrides={})=>runVerifiedPersistent({task:'Synthetic exercise',generate,verify,budget,...overrides})

test('one accurate JSON candidate stops immediately and terminal checkpoint contains metadata only',async()=>{
  let generated=0,checked=0
  const result=await run(args=>{
    generated++;assert.equal(args.attempt,1);assert.equal(args.maxTokens,10)
    assert.equal('witness' in args,false);assert.equal('previousCandidate' in args,false)
    return {text:'{"total":12}',usedTokens:6}
  },args=>{checked++;return jsonCheck(args)},{task:'Return the sum 5+7 as a JSON object with total.'})
  assert.equal(generated,1);assert.equal(checked,1)
  assert.equal(result.status,'verified');assert.equal(result.candidate,'{"total":12}')
  assert.equal(result.attempts,1);assert.equal(result.usedTokens,6);assert.equal(result.usageExact,true)
  assert.deepEqual(JSON.parse(JSON.stringify(result.checkpoint)),{version:1,profile:'verified-retry',terminal:true,status:'verified',reason:'verified',attempts:1,
    usedTokens:6,reportedTokens:6,usageExact:true,budget})
  assert.equal(JSON.stringify(result.checkpoint).includes('total'),false)
})

test('retry uses only one bounded concrete development witness and next candidate; intermediate text does not escape',async()=>{
  const calls=[]
  const result=await run(args=>{
    calls.push(args)
    return {text:args.attempt===1?'17':'19',usedTokens:2}
  },({candidate})=>candidate==='19'?{verified:true}:{verified:false,witness:'5*4-1 = 19; your candidate does not equal 19.'},
    {task:'Return only the integer value of 5*4-1.'})
  assert.equal(result.status,'verified');assert.equal(result.candidate,'19')
  assert.equal(result.attempts,2);assert.equal(result.usedTokens,4)
  assert.equal(calls.length,2);assert.equal(calls[1].previousCandidate,'17');assert.equal(calls[1].witness,'5*4-1 = 19; your candidate does not equal 19.')
  assert.equal(calls[1].maxTokens,10)
  assert.equal(JSON.stringify(result).includes('your candidate'),false)
  assert.equal(JSON.stringify(result).includes('"17"'),false)
})

test('format task succeeds on retry, repeated candidate and repeated witness end without third call',async()=>{
  const format=({candidate})=>/^[A-Z]{3}-\d{2}$/.test(candidate)?{verified:true}:{verified:false,witness:'Require exactly 3 uppercase ASCII letters, a hyphen, and 2 digits.'}
  const good=await run(({attempt})=>({text:attempt===1?'abc42':'ABC-42',usedTokens:1}),format)
  assert.equal(good.status,'verified');assert.equal(good.candidate,'ABC-42')
  let calls=0,checks=0
  const duplicate=await run(()=>({text:++calls===1?'abc42':' abc42\r\n',usedTokens:1}),args=>{checks++;return format(args)})
  assert.equal(duplicate.reason,'repeated-candidate');assert.equal(calls,2);assert.equal(checks,1)
  assert.equal('candidate' in duplicate,false);assert.equal(JSON.stringify(duplicate).includes('abc42'),false)
  calls=0;checks=0
  const sameWitness=await run(()=>({text:'bad'+(++calls),usedTokens:1}),args=>{checks++;return format(args)})
  assert.equal(sameWitness.reason,'repeated-witness');assert.equal(calls,2);assert.equal(checks,2)
  assert.equal('candidate' in sameWitness,false)
})

test('no, empty, invalid or oversize witness cannot trigger speculative retries',async()=>{
  for(const [checked,reason] of [[{verified:false},'no-witness'],[{verified:false,witness:'   '},'no-witness'],
    [{verified:false,witness:42},'invalid-witness'],[{verified:false,witness:'x'.repeat(2049)},'invalid-witness'],
    [{verified:true,witness:'contradictory'},'invalid-verification'],[{verified:false,reasoning:'secret'},'invalid-verification']]){
    let calls=0
    const result=await run(()=>{calls++;return {text:'wrong',usedTokens:1}},()=>checked)
    assert.equal(result.status,'unresolved');assert.equal(result.reason,reason);assert.equal(calls,1)
    assert.equal('candidate' in result,false)
  }
})

test('attempt cap, explicit and default per-attempt cap, remaining budget and reported overage enforced',async()=>{
  const caps=[]
  const exhausted=await run(({attempt,maxTokens})=>{caps.push(maxTokens);return {text:'candidate '+attempt,usedTokens:Math.min(7,maxTokens)}},
    ({candidate})=>({verified:false,witness:'Mismatch '+candidate}),{budget:{maxAttempts:3,maxTokens:9,maxTimeMs:1000,maxTokensPerAttempt:7}})
  assert.deepEqual(caps,[7,2]);assert.equal(exhausted.usedTokens,9);assert.equal(exhausted.reason,'token-budget')
  caps.length=0
  const limited=await run(({attempt,maxTokens})=>{caps.push(maxTokens);return {text:'different '+attempt,usedTokens:1}},
    ({candidate})=>({verified:false,witness:'Mismatch '+candidate}),{budget:{maxAttempts:2,maxTokens:19,maxTimeMs:1000}})
  assert.deepEqual(caps,[9,9]);assert.equal(limited.reason,'attempt-limit');assert.equal(limited.attempts,2)
  let checks=0
  const over=await run(()=>({text:'not accepted',usedTokens:11}),()=>{checks++;return {verified:true}})
  assert.equal(over.reason,'token-budget-violation');assert.equal(over.usedTokens,11);assert.equal(over.reportedTokens,11);assert.equal(checks,0)
  assert.equal(over.usageExact,true);assert.equal('candidate' in over,false)
})

test('generation, verifier and malformed response failures are terminal; unknown generation usage reserves allowance',async()=>{
  const secret='exception details must stay private'
  for(const [generate,reason,used,exact] of [
    [()=>{throw Error(secret)},'generation-failed',10,false],
    [()=>({text:'wrong'}),'invalid-generation',10,false],
    [()=>({text:'wrong',usedTokens:0}),'invalid-generation',10,false],
    [()=>({text:'x'.repeat(16385),usedTokens:3}),'invalid-generation',3,true],
    [()=>({text:'ok',usedTokens:2,tool_calls:[] }),'invalid-generation',2,true],
    [()=>({text:'ok',usedTokens:2,reasoning_content:secret}),'invalid-generation',2,true],
  ]){
    let checks=0
    const result=await run(generate,()=>{checks++;return {verified:true}})
    assert.equal(result.reason,reason);assert.equal(result.usedTokens,used);assert.equal(result.usageExact,exact)
    assert.equal(result.attempts,1);assert.equal(checks,0);assert.equal(JSON.stringify(result).includes(secret),false)
  }
  const badVerify=await run(()=>({text:'answer',usedTokens:3}),()=>{throw Error(secret)})
  assert.equal(badVerify.reason,'verification-failed');assert.equal(badVerify.usedTokens,3);assert.equal(badVerify.usageExact,true)
  assert.equal(JSON.stringify(badVerify).includes(secret),false)
})

test('pre-aborted, in-flight generation cancellation, and late callback completion never start next attempt',async()=>{
  const early=new AbortController();early.abort()
  let generated=0,checked=0
  const pre=await run(()=>{generated++},()=>{checked++},{signal:early.signal})
  assert.equal(pre.reason,'cancelled');assert.equal(pre.attempts,0);assert.equal(pre.usedTokens,0)
  const controller=new AbortController(),pending=Promise.withResolvers(),started=Promise.withResolvers()
  const inFlight=run(args=>{generated++;started.resolve(args);return pending.promise},()=>{checked++;return {verified:true}},{signal:controller.signal})
  const args=await started.promise;controller.abort();assert.equal(args.signal.aborted,true)
  const result=await inFlight
  assert.equal(result.reason,'cancelled');assert.equal(result.usedTokens,10);assert.equal(result.usageExact,false)
  pending.resolve({text:'late',usedTokens:1});await new Promise(r=>setImmediate(r))
  assert.equal(generated,1);assert.equal(checked,0)
  assert.equal(JSON.stringify(result).includes('late'),false)
})

test('deadline during generation or verification is terminal and no asynchronous callback result reopens it',async()=>{
  let generated=0,checked=0,signal
  const pending=Promise.withResolvers(),short={...budget,maxTimeMs:30}
  const result=await run(args=>{generated++;signal=args.signal;return pending.promise},()=>{checked++},{budget:short})
  assert.equal(result.reason,'timeout');assert.equal(result.attempts,1);assert.equal(result.usedTokens,10);assert.equal(result.usageExact,false)
  assert.equal(signal.aborted,true);pending.resolve({text:'late',usedTokens:1});await new Promise(r=>setImmediate(r))
  assert.equal(generated,1);assert.equal(checked,0)
  const pendingVerification=Promise.withResolvers()
  const verification=await run(()=>({text:'first',usedTokens:2}),args=>{checked++;signal=args.signal;return pendingVerification.promise},{budget:short})
  assert.equal(verification.reason,'timeout');assert.equal(verification.usedTokens,2);assert.equal(verification.usageExact,true)
  assert.equal(signal.aborted,true);pendingVerification.resolve({verified:false,witness:'late witness'});await new Promise(r=>setImmediate(r))
  assert.equal(checked,1);assert.equal(verification.attempts,1)
})

test('bad budgets, oversized task and hypothetical resume/tools fields are rejected before callbacks',async()=>{
  let calls=0
  const generate=()=>{calls++},verify=()=>{calls++}
  for(const overrides of [{budget:{}},{budget:{...budget,maxAttempts:9}},{budget:{...budget,maxTokens:0}},
    {budget:{...budget,maxTimeMs:0}},{budget:{...budget,maxTokensPerAttempt:31}},{budget:{...budget,unknown:true}},
    {task:'x'.repeat(32769)},{task:'\0secret'},{signal:{}},{checkpoint:{terminal:true}},{tools:[]}])
    await assert.rejects(run(generate,verify,overrides),/Invalid verified inference/)
  assert.equal(calls,0)
})
