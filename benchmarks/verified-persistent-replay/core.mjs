/** Experimental verifier-first, text-only retry controller. No provider, tools, disk or resume.
 * Both callbacks must be trusted code passed by the caller. A verifier is a deterministic,
 * task-specific acceptance test, not a second model or arbitrary generated program. A failed
 * check may supply a concrete counterexample as data; only verified answer text is returned.
 * Token accounting is output-only, not a billing estimate. The generator must honor maxTokens
 * and AbortSignal. Unknown usage reserves the requested allowance; cancellation cannot guarantee
 * that a non-cooperative external adapter stopped its work. Synchronous callbacks must be short.
 */
import {performance} from 'node:perf_hooks'

const MAX_TASK=32*1024,MAX_CANDIDATE=16*1024,MAX_WITNESS=2048
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const only=(v,keys)=>object(v)&&Object.keys(v).every(k=>keys.includes(k))
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max
const text=(v,max)=>typeof v==='string'&&v.isWellFormed()&&!!v.trim()&&!v.includes('\0')&&Buffer.byteLength(v)<=max
const identity=v=>v.replace(/\r\n/g,'\n').trim()

function parseBudget(budget){
  if(!only(budget,['maxAttempts','maxTokens','maxTimeMs','maxTokensPerAttempt'])||
    !integer(budget.maxAttempts,1,8)||!integer(budget.maxTokens,1,65_536)||!integer(budget.maxTimeMs,1,600_000)||
    budget.maxTokensPerAttempt!==undefined&&!integer(budget.maxTokensPerAttempt,1,budget.maxTokens))
    throw Error('Invalid verified inference budget.')
  const {maxAttempts,maxTokens,maxTimeMs}=budget
  // Default leaves room for retries. An explicit per-attempt limit may allocate differently.
  return {maxAttempts,maxTokens,maxTimeMs,maxTokensPerAttempt:budget.maxTokensPerAttempt??Math.max(1,Math.floor(maxTokens/maxAttempts))}
}

function boundedCall(fn,args,signal){
  if(signal.aborted)return Promise.reject(Error('cancelled'))
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(Error('cancelled'))
    signal.addEventListener('abort',stop,{once:true})
    // Re-check inside the microtask: cancellation before activation calls neither callback.
    Promise.resolve().then(()=>{if(signal.aborted)throw Error('cancelled');return fn(args)})
      .then(value=>{signal.removeEventListener('abort',stop);resolve(value)},()=>{signal.removeEventListener('abort',stop);reject(Error('callback failed'))})
    if(signal.aborted)stop()
  })
}

/** generate({task,attempt,maxTokens,previousCandidate?,witness?,signal}) -> {text,usedTokens}
 * verify({task,candidate,signal}) -> {verified:true} | {verified:false,witness?:string}
 * Returns a terminal serializable checkpoint (metadata only, never prompts/witnesses/intermediate
 * text). There is deliberately no resume entry point. Invalid inputs throw before any generation.
 */
export async function runVerifiedPersistent(options){
  if(!only(options,['task','generate','verify','budget','signal'])||!text(options.task,MAX_TASK)||
    typeof options.generate!=='function'||typeof options.verify!=='function'||
    options.signal!==undefined&&!(options.signal instanceof AbortSignal))throw Error('Invalid verified inference request.')
  const {task,generate,verify,signal:userSignal}=options,budget=parseBudget(options.budget)
  const start=performance.now(),deadline=new AbortController(),timer=setTimeout(()=>deadline.abort(),budget.maxTimeMs)
  const signal=userSignal?AbortSignal.any([userSignal,deadline.signal]):deadline.signal
  let attempts=0,usedTokens=0,reportedTokens=0,usageExact=true,previousCandidate,witness
  const candidates=new Set(),witnesses=new Set()
  const stopReason=()=>{
    if(userSignal?.aborted)return 'cancelled'
    if(deadline.signal.aborted||performance.now()-start>=budget.maxTimeMs){deadline.abort();return 'timeout'}
  }
  const finish=(reason,candidate)=>{
    const status=reason==='verified'?'verified':'unresolved'
    const checkpoint={version:1,profile:'verified-retry',terminal:true,status,reason,attempts,usedTokens,reportedTokens,usageExact,budget:{...budget}}
    return {status,reason,attempts,usedTokens,reportedTokens,usageExact,...(status==='verified'?{candidate}:{}),checkpoint}
  }
  const reserve=maxTokens=>{usedTokens+=maxTokens;usageExact=false}
  try{
    while(attempts<budget.maxAttempts){
      const stopped=stopReason();if(stopped)return finish(stopped)
      const remaining=budget.maxTokens-usedTokens
      if(remaining<=0)return finish('token-budget')
      const maxTokens=Math.min(remaining,budget.maxTokensPerAttempt)
      const args={task,attempt:++attempts,maxTokens,...(attempts>1?{previousCandidate,witness}:{}),signal}
      let generated
      try{generated=await boundedCall(generate,args,signal)}catch{reserve(maxTokens);return finish(stopReason()??'generation-failed')}
      // Account for all reported output, including a generator that violated its requested cap.
      if(!object(generated)||!integer(generated.usedTokens,1,2_000_000_000)){
        reserve(maxTokens);return finish(stopReason()??'invalid-generation')
      }
      reportedTokens+=generated.usedTokens;usedTokens+=generated.usedTokens
      const afterGeneration=stopReason();if(afterGeneration)return finish(afterGeneration)
      if(generated.usedTokens>maxTokens)return finish('token-budget-violation')
      if(!only(generated,['text','usedTokens'])||!text(generated.text,MAX_CANDIDATE))return finish('invalid-generation')
      const candidate=generated.text,signature=identity(candidate)
      if(candidates.has(signature))return finish('repeated-candidate')
      candidates.add(signature)
      let checked
      try{checked=await boundedCall(verify,{task,candidate,signal},signal)}catch{return finish(stopReason()??'verification-failed')}
      const afterVerification=stopReason();if(afterVerification)return finish(afterVerification)
      if(!only(checked,['verified','witness'])||typeof checked.verified!=='boolean'||checked.verified&&checked.witness!==undefined)
        return finish('invalid-verification')
      if(checked.verified)return finish('verified',candidate)
      if(checked.witness===undefined||typeof checked.witness==='string'&&!checked.witness.trim())return finish('no-witness')
      if(!text(checked.witness,MAX_WITNESS))return finish('invalid-witness')
      const witnessSignature=identity(checked.witness)
      if(witnesses.has(witnessSignature))return finish('repeated-witness')
      witnesses.add(witnessSignature)
      if(usedTokens>=budget.maxTokens)return finish('token-budget')
      previousCandidate=candidate;witness=checked.witness
    }
    return finish('attempt-limit')
  }finally{clearTimeout(timer)}
}
