import {spawn} from 'node:child_process'
import {mkdtemp, mkdir, rm} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import assert from 'node:assert/strict'
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const base=path.dirname(root)
const scratch=await mkdtemp(path.join(root,'tests','native-bridge-smoke-'))
const temp=path.join(scratch,'temp');await mkdir(temp)
const env={}
for(const key of ['SystemRoot','SystemDrive','ComSpec','WINDIR','USERNAME','PATHEXT','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS'])if(process.env[key])env[key]=process.env[key]
Object.assign(env,{PATH:[path.dirname(process.execPath),path.join(process.env.SystemRoot,'System32'),process.env.SystemRoot,'C:\\Program Files\\Git\\cmd'].join(';'),USERPROFILE:scratch,HOME:scratch,APPDATA:path.join(scratch,'roaming'),LOCALAPPDATA:path.join(scratch,'local'),TEMP:temp,TMP:temp,DSH_TELEMETRY_DISABLED:'1',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0'})
const child=spawn(process.execPath,['--experimental-transform-types','--disable-warning=ExperimentalWarning',path.join(root,'bridge-r11.mjs'),base,scratch],{env,stdio:['pipe','pipe','ignore'],windowsHide:true,cwd:root})
const requests=new Map()
let id=0
let badFrame=0
const rl=createInterface({input:child.stdout})
rl.on('line',line=>{try{const m=JSON.parse(line);if(requests.has(m.id)){const f=requests.get(m.id);requests.delete(m.id);f(m)}}catch{badFrame++}})
async function call(engine,method,params={}){
 const i=++id
 const result=await new Promise((resolve,reject)=>{
  const t=setTimeout(()=>{requests.delete(i);reject(Error('timeout '+engine+'.'+method))},180000)
  requests.set(i,m=>{clearTimeout(t);resolve(m)})
  child.stdin.write(JSON.stringify({id:i,engine,method,params})+'\n')
 })
 assert.equal(result.ok,true,engine+'.'+method+': '+result.error)
 return result.result
}
const summary={}
const engines=process.argv.includes('--no-opencode')?['local','freefall','dsh']:['local','freefall','dsh','opencode']
try{
 for(const name of engines){
   const v=await call(name,'status');assert.ok(v&&typeof v==='object');summary[name]={status:true,ready:v.ready??v.connected??null}
 }
 if(engines.includes('opencode')){
 const started=await call('opencode','start')
 summary.opencode.start=!!started
 const providers=await call('opencode','providers')
 assert.ok(providers)
 summary.opencode.providers=true
 const session=await call('opencode','newSession',{title:'Relay native bridge test'})
 assert.ok(session.id??session.sessionID)
 summary.opencode.newSession=true; const usage=await call("opencode","usage",{sessionID:session.id??session.sessionID}); assert.equal(usage.scope,"session"); assert.equal(usage.state,"unavailable"); summary.opencode.blankSessionUsage=usage.state;
 await call('opencode','stop');summary.opencode.stop=true
 }
 const dsh=await call('dsh','start')
 summary.dsh.start=!!dsh
 await call('dsh','providers');summary.dsh.providers=true
 const ds=await call('dsh','newSession',{title:'Relay native bridge test'})
 assert.ok(ds.id??ds.sessionID)
 summary.dsh.newSession=true; assert.equal(ds.mode,"chat"); const du=await call("dsh","usage",{sessionID:ds.id??ds.sessionID}); assert.equal(du.scope,"session");summary.dsh.blankSessionUsage=du.state;
 await call('dsh','stop');summary.dsh.stop=true
 assert.equal(badFrame,0)
 console.log(JSON.stringify(summary))
}finally{
 child.stdin.end()
 const ended=new Promise(resolve=>child.once('exit',resolve))
 await Promise.race([ended,new Promise(r=>setTimeout(r,7000))])
 if(child.exitCode===null){child.kill();throw Error('Bridge did not close normally')}
 rl.close()
 if(!scratch.startsWith(path.join(root,'tests','native-bridge-smoke-')))throw Error('unsafe cleanup path')
 await rm(scratch,{recursive:true,force:true})
}



