import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtemp,writeFile,readFile,chmod,rm,realpath,access} from 'node:fs/promises'
import {constants} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,relative,sep} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {LocalEngine} from '../modules-r13/local.mjs'
import {persistentPlan,initialInference,runPersistent,validInference} from '../modules-r13/persistent.mjs'
const base=[{role:'system',content:'Preserve requirements.'},{role:'user',content:'What is 2+3? Answer with the number.'}]
const stages=['candidate-a','candidate-b','review','final']
const stageOf=messages=>messages.at(-1).content.match(/\[Relay inference stage: ([a-z-]+)\]/)?.[1]
const values={'candidate-a':'4','candidate-b':'5','review':'Candidate A is wrong: the sum is 5.','final':'5'}
async function* fixture({messages,onFinish}){yield values[stageOf(messages)]??'standard';onFinish('stop')}

test('fixed four sequential calls, two independent candidates, final-only stream',async()=>{
  const plan=persistentPlan(base,4096),calls=[],progress=[],deltas=[]
  const result=await runPersistent({plan,signal:new AbortController().signal,onProgress:async s=>progress.push(s),onDelta:d=>deltas.push(d),
    execute(args){calls.push(args);return fixture(args)}})
  assert.deepEqual(calls.map(x=>stageOf(x.messages)),stages)
  assert.ok(calls.slice(0,2).every(x=>!x.messages.at(-1).content.includes('Reference data')))
  assert.match(calls[2].messages.at(-1).content,/"text":"4".*"text":"5"/)
  assert.match(calls[3].messages.at(-1).content,/Candidate A is wrong/)
  assert.ok(calls.every(x=>x.messages[0].content===base[0].content&&x.messages.at(-1).content.includes(base[1].content)))
  assert.deepEqual(deltas,['5']); assert.equal(result.completed,4);assert.equal(result.started,4)
  assert.equal(result.requestedOutputTokens,calls.reduce((sum,c)=>sum+c.maxTokens,0));assert.equal(result.outputTokenLimit,result.requestedOutputTokens)
  assert.equal(progress.length,8);assert.ok(progress.every(s=>validInference(s)))
  assert.equal(JSON.stringify(progress).includes('Candidate A'),false)
})
test('strict context preflight never drops original user or system; bounded history and metadata',()=>{
  assert.throws(()=>persistentPlan(base,1024),/4096/)
  assert.throws(()=>persistentPlan([{role:'system',content:'x'.repeat(10000)},base[1]],4096),/do not fit/)
  const plan=persistentPlan([base[0],{role:'user',content:'x'.repeat(5000)},{role:'assistant',content:'y'.repeat(5000)},base[1]],4096)
  assert.deepEqual(plan.base,base);assert.equal(plan.contextTruncated,true)
  assert.equal(validInference({...initialInference(plan),started:9}),undefined)
  assert.equal(validInference({...initialInference(plan),outputTokenLimit:999999}),undefined)
})
test('provider failure, cancellation, and truncated final never continue or claim success',async()=>{
  const plan=persistentPlan(base,4096)
  let calls=0
  await assert.rejects(runPersistent({plan,signal:new AbortController().signal,execute:async function*({onFinish}){calls++;yield 'bad';onFinish('tool_calls')}}),/valid text answer/)
  assert.equal(calls,1)
  const c=new AbortController();calls=0
  await assert.rejects(runPersistent({plan,signal:c.signal,onProgress:async s=>{if(s.completed===1)c.abort()},execute(args){calls++;return fixture(args)}}),/abort/i)
  assert.equal(calls,1)
  await assert.rejects(runPersistent({plan,signal:new AbortController().signal,execute:async function*({messages,onFinish}){yield 'partial';onFinish(stageOf(messages)==='final'?'length':'stop')}}),/incomplete/)
})
test('clip generated evidence including Unicode and JSON escapes; never leak intermediate text',async()=>{
  const plan=persistentPlan(base,4096),final=[];let calls=0
  const r=await runPersistent({plan,signal:new AbortController().signal,onDelta:d=>final.push(d),execute:async function*({messages,onFinish}){
    calls++;assert.ok(Buffer.byteLength(JSON.stringify(messages))<=plan.maxInputBytes)
    yield stageOf(messages)==='final'?'answer':'💡\\\n'.repeat(5000);onFinish('stop')
  }})
  assert.equal(calls,4);assert.equal(r.evidenceClipped,true);assert.deepEqual(final,['answer'])
})

// Synthetic owned llama-server exercises the genuine LocalEngine HTTP and history entry point.
// On Windows compile the checked-in C# contract fixture; on POSIX use a Node script.
// This proves orchestration/transport, not reasoning quality of a real model.
const csc=join(process.env.windir??'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe')
const windowsFixture=process.platform==='win32'&&await access(csc,constants.X_OK).then(()=>true,()=>false)
test('real loopback LocalEngine: standard unchanged, persistent four calls, progress and stored final', {timeout:40000,skip:process.platform==='win32'&&!windowsFixture&&'Windows C# fixture compiler unavailable'}, async t=>{
  const parent=await realpath(tmpdir()),dir=await mkdtemp(join(parent,'relay-persistent-qa-'))
  t.after(async()=>{if(relative(parent,dir).startsWith('relay-persistent-qa-')&&!relative(parent,dir).includes(sep))await rm(dir,{recursive:true,force:true})})
  const exe=join(dir,process.platform==='win32'?'llama-server.exe':'llama-server'),model=join(dir,'persistent-fixture.gguf'),state=join(dir,'state'),log=join(dir,'requests.jsonl')
  await writeFile(model,Buffer.from('GGUF'))
  if(process.platform==='win32'){
    execFileSync(csc,['/nologo','/target:exe','/out:'+exe,fileURLToPath(new URL('./local-fixture.cs',import.meta.url))],{windowsHide:true,timeout:18000})
  }else{
    await writeFile(exe,`#!/usr/bin/env node
const http=require('node:http'), fs=require('node:fs'),path=require('node:path');
const arg=name=>process.argv[process.argv.indexOf(name)+1];const key=process.env.LLAMA_API_KEY;
http.createServer(async(req,res)=>{
 if(req.headers.authorization!=='Bearer '+key){res.writeHead(401);return res.end()}
 if(req.url==='/v1/models'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({data:[{id:arg('--alias')}]}))}
 if(req.url!=='/v1/chat/completions'){res.writeHead(404);return res.end()}
 let raw='';for await(const c of req)raw+=c;const input=JSON.parse(raw);const stage=input.messages.at(-1).content.match(/\\[Relay inference stage: ([a-z-]+)\\]/)?.[1]??'standard';
 fs.appendFileSync(path.join(process.cwd(),'requests.jsonl'),JSON.stringify({stage,max_tokens:input.max_tokens,toolFields:Object.hasOwn(input,'tools')})+'\\n');
 const text={standard:'ordinary','candidate-a':'wrong','candidate-b':'correct',review:'use correct',final:'final answer'}[stage];
 res.writeHead(200,{'content-type':'text/event-stream'});res.write('data: '+JSON.stringify({choices:[{delta:{reasoning_content:'private fixture',content:text},finish_reason:null}]})+'\\n\\n');
 res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\\n\\ndata: [DONE]\\n\\n');
}).listen(Number(arg('--port')),'127.0.0.1');
`);await chmod(exe,0o700)
  }
  let cancelNow=false
  const events=[],engine=new LocalEngine({stateDir:state,emit:e=>{events.push(e);if(cancelNow&&e.type==='inference-progress'&&e.data.inference.completed===1){cancelNow=false;void engine.call('abort',{sessionId:e.data.sessionId})}}});t.after(()=>engine.close())
  assert.equal((await engine.call('start',{executable:exe,modelPath:model,contextSize:4096})).ready,true)
  const id=(await engine.call('newSession')).session.id
  assert.equal((await engine.call('prompt',{sessionId:id,text:'ordinary question'})).message.content,'ordinary')
  const result=await engine.call('prompt',{sessionId:id,text:'verify answer',inferenceProfile:'persistent'})
  assert.equal(result.message.content,'final answer');assert.equal(result.message.state,'complete');assert.equal(result.message.inference.completed,4)
  const requests=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse)
  assert.deepEqual(requests.map(x=>x.stage),['standard',...stages]);assert.ok(requests.every(x=>!x.toolFields))
  assert.equal(events.filter(x=>x.type==='inference-progress').length,8)
  const raw=await readFile(join(state,'history.json'),'utf8');assert.doesNotMatch(raw,/private fixture|use correct|"content":"wrong"/)
  assert.equal((await engine.call('messages',{sessionId:id})).messages.at(-1).inference.completed,4)
  cancelNow=true
  const cancelled=await engine.call('prompt',{sessionId:id,text:'cancel between stages',inferenceProfile:'persistent'})
  assert.equal(cancelled.message.state,'stopped');assert.equal(cancelled.message.content,'');assert.equal(cancelled.message.inference.completed,1)
  const after=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse)
  assert.deepEqual(after.map(x=>x.stage),['standard',...stages,'candidate-a'])
  await engine.close();const reopened=new LocalEngine({stateDir:state});t.after(()=>reopened.close())
  assert.equal((await reopened.call('messages',{sessionId:id})).messages.at(-1).inference.completed,1)
  // Exercise the real stdio bridge, including project policy before the inference call.
  const child=spawn(process.execPath,[fileURLToPath(new URL('../bridge-r13.mjs',import.meta.url)),dir,join(dir,'bridge-state')],{stdio:['pipe','pipe','pipe']})
  child.stderr.resume();const lines=createInterface({input:child.stdout}),pending=new Map(),bridgeEvents=[];let serial=0
  lines.on('line',line=>{const x=JSON.parse(line);if(x.event)bridgeEvents.push(x.event);else pending.get(x.id)?.(x)})
  const exited=once(child,'exit')
  const invoke=(engine,method,params={})=>new Promise((resolve,reject)=>{
    const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('Bridge fixture timed out'))},10000)
    pending.set(id,x=>{clearTimeout(timer);pending.delete(id);resolve(x)});child.stdin.write(JSON.stringify({id,engine,method,params})+'\n')
  })
  const ok=r=>{assert.equal(r.ok,true,r.error);return r.result}
  try{
    assert.equal(ok(await invoke('local','start',{executable:exe,modelPath:model,contextSize:4096})).ready,true)
    const project=ok(await invoke('projects','create',{name:'Fixture',instructions:'Use original requirements.',context:'Synthetic notes.'}))
    const sid=ok(await invoke('local','newSession',{projectId:project.id})).session.id
    assert.equal((await invoke('local','prompt',{sessionId:sid,text:'wrong scope',inferenceProfile:'persistent'})).ok,false)
    const r=ok(await invoke('local','prompt',{sessionId:sid,projectId:project.id,text:'bridge test',inferenceProfile:'persistent'}))
    assert.equal(r.message.content,'final answer');assert.equal(r.message.inference.completed,4)
    assert.equal(bridgeEvents.filter(e=>e.engine==='local'&&e.type==='inference-progress').length,8)
    assert.ok(bridgeEvents.filter(e=>e.type==='text-delta').every(e=>e.data.delta==='final answer'))
  }finally{
    child.stdin.end();const timer=setTimeout(()=>child.kill(),5500);await exited;clearTimeout(timer);lines.close()
  }
})
