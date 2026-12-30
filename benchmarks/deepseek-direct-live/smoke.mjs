import assert from 'node:assert/strict'
import {readFile,mkdtemp,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'
import {DeepSeekDirectEngine,DIRECT_ENDPOINT,DIRECT_PROVIDER_ID} from '../../modules-r13/deepseek-direct.mjs'
const plan=[['low',4096,'Synthetic Relay acceptance. Reply with exactly RELAY_LOW_4827 and nothing else.','RELAY_LOW_4827'],
 ['high',8192,'Repeat only the exact code requested in the previous user message. No explanation.','RELAY_LOW_4827'],
 ['max',16384,'Synthetic Relay acceptance. Reply with exactly RELAY_MAX_9153 and nothing else.','RELAY_MAX_9153']]
const args=process.argv.slice(2)
if(!args.includes('--live')){
 console.log(JSON.stringify({dryRun:true,model:'deepseek-flash',efforts:plan.map(x=>x[0]),caps:plan.map(x=>x[1]),maximumUsd:0.05,noRetry:true}))
 process.exit(0)
}
if(args.length!==3||args[0]!=='--live'||args[1]!=='--budget-usd'||Number(args[2])!==0.05)throw Error('Explicit --live --budget-usd 0.05 is required')
const key=process.env.DEEPSEEK_API_KEY
assert.equal(typeof key,'string')
assert.match(key,/^sk-[A-Za-z0-9_-]{20,128}$/)
const tempRoot=await realpath(tmpdir())
const stateDir=await mkdtemp(join(tempRoot,'relay-api-smoke-'))
const limit=50_000_000 // integer nanodollars; peak price, no discount assumed
let requests=0,reserved=0,actualPeak=0,actualOffpeak=0,current=0
const calls=[]
const events=[]
const fetchImpl=async(url,opts)=>{
 assert.equal(url,DIRECT_ENDPOINT); assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error')
 const payload=JSON.parse(opts.body)
 const [effort,cap,prompt]=plan[current]
 assert.equal(payload.model,'deepseek-flash')
 assert.equal(payload.reasoning_effort,effort)
 assert.equal(payload.max_tokens,cap)
 assert.equal(payload.stream,true)
 assert.equal(payload.thinking.type,'enabled')
 assert.equal(payload.messages.at(-1).content,prompt)
 assert.equal(payload.messages.at(-1).role,'user')
 assert.deepEqual(Object.keys(payload).sort(),['max_tokens','messages','model','reasoning_effort','stream','thinking'])
 assert.equal(payload.messages.length,2*current+1)
 assert.equal(requests,current)
 // Conservative peak ceiling uses UTF-8 request bytes plus a message-overhead allowance.
 const base=(Buffer.byteLength(opts.body,'utf8')+512)*300 + cap*1200
 if(reserved+base>limit)throw Error('QA cost reservation refused')
 reserved+=base;requests++
 const start=performance.now()
 const signal=AbortSignal.any([opts.signal,AbortSignal.timeout(90000)])
 const result=await fetch(url,{...opts,signal})
 calls.push({effort,http:result.status,headersMs:Math.round(performance.now()-start),ceilingNanoUsd:base})
 return result
}
function engine(){return new DeepSeekDirectEngine({stateDir,emit:e=>events.push(e),fetchImpl})}
let e=engine()
let sessionId
async function waitIdle(id,offset){
 const deadline=Date.now()+100000
 while(Date.now()<deadline){
  if(events.slice(offset).some(x=>x.type==='idle'&&x.data.sessionID===id))return
  await new Promise(r=>setTimeout(r,25))
 }
 await e.call('abort',{sessionID:id})
 throw Error('QA idle timeout; no retry')
}
try{
 console.log(JSON.stringify({preflight:{model:'deepseek-flash',efforts:plan.map(x=>x[0]),maxOutputTokens:plan.map(x=>x[1]),peakCeilingUsd:0.05,source:'e16b8343b4766d6d2725f0cd2a6f131d11a8fe00',noRetry:true}}))
 assert.equal((await e.call('status')).connected,false)
 await e.call('authorize',{providerID:DIRECT_PROVIDER_ID,methodID:'api-key',inputs:{apiKey:key}})
 sessionId=(await e.call('newSession',{})).id
 for(current=0;current<plan.length;current++){
  if(current===2){
   await e.close();e=engine()
   assert.equal((await e.call('status')).connected,false)
   const reopened=await e.call('messages',{sessionID:sessionId})
   assert.equal(reopened.length,4)
   assert.equal(reopened[1].text.trim(),plan[0][3])
   assert.equal(reopened[3].text.trim(),plan[1][3])
   assert.equal((await e.call('sessions'))[0].id,sessionId)
   await e.call('authorize',{providerID:DIRECT_PROVIDER_ID,methodID:'api-key',inputs:{apiKey:key}})
  }
  const [effort,cap,prompt,expected]=plan[current]
  const offset=events.length,begin=performance.now()
  assert.deepEqual(await e.call('prompt',{sessionID:sessionId,text:prompt,model:{providerID:DIRECT_PROVIDER_ID,modelID:'deepseek-flash',reasoningEffort:effort}}),{accepted:true})
  await waitIdle(sessionId,offset)
  const messages=await e.call('messages',{sessionID:sessionId})
  const reply=messages.at(-1),delta=events.slice(offset).filter(x=>x.type==='text'&&x.data.sessionID===sessionId)
  const usage=reply.usage??{}
  const match=reply.text.trim()===expected
  const streamMatch=delta.map(x=>x.data.delta).join('')===reply.text
  const usageValid=Number.isSafeInteger(usage.inputTokens)&&Number.isSafeInteger(usage.outputTokens)&&usage.outputTokens<=cap
  const hit=Math.min(usage.inputTokens??0,usage.cacheReadTokens??0)
  const cost=usageValid?((usage.inputTokens-hit)*300+hit*6+usage.outputTokens*1200):null
  if(cost!==null){actualPeak+=cost;actualOffpeak+=cost/2}
  const out={effort,state:reply.state,matched:match,streamMatched:streamMatch,streamChunks:delta.length,totalMs:Math.round(performance.now()-begin),usage:usageValid?usage:null,peakEquivalentUsd:cost===null?null:cost/1e9,http:calls.at(-1)?.http??null,errorEvent:events.slice(offset).some(x=>x.type==='error')}
  console.log(JSON.stringify({result:out}))
  assert.equal(requests,current+1)
  assert.equal(reply.state,'complete')
  assert.equal(match,true)
  assert.equal(streamMatch,true)
  assert.equal(usageValid,true)
  assert.equal(messages.length,(current+1)*2)
 }
 const history=await readFile(join(stateDir,'direct-chat-v1.json'),'utf8')
 assert(!history.includes(key))
 assert(!JSON.stringify(events).includes(key))
 const total=await e.call('usage',{sessionID:sessionId})
 assert.equal(total.state,'reported')
 console.log(JSON.stringify({summary:{requests,reservedPeakUsd:reserved/1e9,estimatedPeakUsageUsd:actualPeak/1e9,estimatedOffpeakUsageUsd:actualOffpeak/1e9,historyReopen:true,credentialAbsentFromHistoryAndEvents:true,sessionUsage:total}}))
}finally{await e.close();if(stateDir.startsWith(join(tempRoot,'relay-api-smoke-')))await rm(stateDir,{recursive:true,force:true})}
