/** Explicit offline benchmark, not run by node --test. No provider keys or network model calls. */
import {LocalEngine} from '../modules-r13/local.mjs'
import {mkdtemp,writeFile,rm,realpath} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,relative,sep} from 'node:path'
import {performance} from 'node:perf_hooks'
import {createHash} from 'node:crypto'

// Fixed before running the model. One paired trial each, with alternating order.
const tasks=[
 ['arithmetic','Compute 17 × 24 minus 39. Give an integer.','369'],
 ['discount','Nine items cost 300 cents each. A discount of 20 percent applies to the whole purchase. How many cents are due?','2160'],
 ['speed','A cyclist travels 21 km in 35 minutes and 12 km in 25 minutes. What is the average speed over both segments in km/h? Give an integer.','33'],
 ['pattern','The pattern doubles the preceding number and adds one. Given 3, 7, 15, 31, what is the next integer?','63'],
 ['python-sum','What is the integer result of Python sum(x*x for x in range(1,7) if x%2==0)?','56'],
 ['python-alias','In Python, a=[1,2,3]; b=a; a=a+[4]; b.append(5). What is sum(a)+sum(b) as an integer?','21'],
 ['inventory','A box has 18 pens. Remove 7, add 11, then give away half the current contents. How many remain?','11'],
 ['logic','Every zib is a mip. No mip is a lop. Can a zib be a lop? Answer YES or NO.','NO'],
 ['clock','What is 23:47 plus 98 minutes on a 24-hour clock? Give HH:MM.','01:25'],
 ['python-string','What does Python "relay"[::-1] return? Give the string without quotes.','yaler'],
 ['probability','A bag has 3 red and 2 blue balls. Pick two without replacement. Give the probability that both are red as a reduced fraction.','3/10'],
 ['distinct','How many distinct integers appear in [2,3,2,5,7,3,11,7,5,2]?','5'],
]
const [exeArg,modelArg,outArg]=process.argv.slice(2)
if(!exeArg||!modelArg||!outArg)throw Error('Usage: node tests-r13/benchmark-persistent.mjs /path/to/llama-server /path/to/model.gguf /path/to/new-results.json')
const exe=await realpath(exeArg),model=await realpath(modelArg),output=resolve(outArg)
const tmp=await realpath(tmpdir()),dir=await mkdtemp(join(tmp,'relay-benchmark-'))
const engine=new LocalEngine({stateDir:dir}); const rows=[]
const norm=v=>v.trim().toLowerCase().replace(/^\*\*|\*\*$/g,'')
const score=(text,expected)=>{const match=[...text.matchAll(/^\s*(?:\*\*)?FINAL:\s*(.*?)\s*$/gim)].at(-1);return {format:Boolean(match),correct:Boolean(match)&&norm(match[1])===norm(expected),parsed:match?.[1]??null}}
try{
 const status=await engine.call('start',{executable:exe,modelPath:model,contextSize:4096,threads:4,gpuLayers:0})
 if(!status.ready)throw Error('Local model startup failed: '+status.error)
 for(let i=0;i<tasks.length;i++){
  const [id,question,expected]=tasks[i]
  for(const mode of (i%2===0?['standard','persistent']:['persistent','standard'])){
   const sessionId=(await engine.call('newSession',{title:`${id}-${mode}`})).session.id
   const start=performance.now()
   const result=await engine.call('prompt',{sessionId,text:question+'\nEnd your answer with a line exactly in the form FINAL: <answer>.',inferenceProfile:mode})
   const elapsedMs=Math.round(performance.now()-start),scored=score(result.message.content,expected)
   const row={id,mode,expected,elapsedMs,state:result.message.state,...scored,correct:result.message.state==='complete'&&scored.correct,answer:result.message.content, ...(result.message.inference?{inference:result.message.inference}:{}),...(result.error?{error:result.error}:{})}
   rows.push(row);console.log(JSON.stringify({id,mode,correct:row.correct,state:row.state,elapsedMs,parsed:row.parsed}))
  }
 }
 const totals=Object.fromEntries(['standard','persistent'].map(mode=>{const r=rows.filter(x=>x.mode===mode);return [mode,{correct:r.filter(x=>x.correct).length,total:r.length,format:r.filter(x=>x.format).length,elapsedMs:r.reduce((sum,x)=>sum+x.elapsedMs,0),errors:r.filter(x=>x.state!=='complete').length}]}))
 const payload={schema:1,model:status.label,contextSize:4096,threads:4,gpuLayers:0,method:'fixed 12 paired cases, one sample per mode; strict last FINAL line, alternating order; default sampler; no claim of generalization',taskSetSha256:createHash('sha256').update(JSON.stringify(tasks)).digest('hex'),totals,rows}
 await writeFile(output,JSON.stringify(payload,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(totals))
}finally{
 await engine.close()
 if(relative(tmp,dir).startsWith('relay-benchmark-')&&!relative(tmp,dir).includes(sep))await rm(dir,{recursive:true,force:true})
}
