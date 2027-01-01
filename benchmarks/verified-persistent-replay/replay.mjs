/** Offline replay of saved high/adaptive outputs. No provider, no network. */
import assert from 'node:assert/strict'
import {runVerifiedPersistent} from './core.mjs'
let raw=''
for await (const chunk of process.stdin)raw+=chunk
const tasks=JSON.parse(raw)
assert.equal(tasks.length,24)
const totals={}
for(const row of tasks){
  let index=0
  const result=await runVerifiedPersistent({
    task:'Recorded synthetic SQL task: '+row.task,
    budget:{maxAttempts:2,maxTokens:row.cap*2,maxTokensPerAttempt:row.cap,maxTimeMs:5000},
    generate:({attempt,maxTokens,witness})=>{
      assert.equal(attempt,index+1)
      if(index===1)assert.equal(witness,row.candidates[0].witness)
      const candidate=row.candidates[index++]
      assert(candidate,'Unexpected additional regeneration')
      assert(candidate.usedTokens<=maxTokens)
      return {text:candidate.text,usedTokens:candidate.usedTokens}
    },
    verify:({candidate})=>{
      // Only precomputed development checks enter the trusted verifier.
      const current=row.candidates[index-1]
      assert.equal(candidate,current.text)
      return current.devVerified?{verified:true}:{verified:false,witness:current.witness}
    }
  })
  assert.equal(index,row.candidates.length)
  assert.equal(result.usageExact,true)
  const t=totals[row.model]??={tasks:0,verified:0,hiddenTaskPasses:0,hiddenChecks:0,calls:0,outputTokens:0,unresolved:0,reasons:{}}
  t.tasks++;t.calls+=index;t.outputTokens+=result.usedTokens
  t.reasons[result.reason]=(t.reasons[result.reason]??0)+1
  if(result.status==='verified'){
    t.verified++
    const chosen=row.candidates[index-1]
    assert.equal(result.candidate,chosen.text)
    t.hiddenTaskPasses+=chosen.hiddenPassed===5?1:0
    t.hiddenChecks+=chosen.hiddenPassed
  }else{
    t.unresolved++
    assert(!Object.hasOwn(result,'candidate'))
  }
}
assert.deepEqual(Object.fromEntries(Object.entries(totals).map(([m,t])=>[m,[t.verified,t.hiddenTaskPasses,t.calls]])),
 {'deepseek-flash':[12,12,12],'deepseek-v4-pro':[7,7,19]})
console.log(JSON.stringify({offline:true,newRequests:0,totals},null,2))
