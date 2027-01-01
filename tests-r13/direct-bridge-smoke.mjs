/** Exercise the real bridge with no DSH Host or OpenCode installed, offline. */
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,mkdir,readFile,rm,stat,realpath} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const tempRoot=await realpath(tmpdir())
const scratch=await mkdtemp(join(tempRoot,'relay-direct-bridge-'))
const base=join(scratch,'empty-base'), data=join(scratch,'data')
await mkdir(base);await mkdir(data)
let child, reader, id=0
let pending=new Map(),events=[]
const boot=()=>{
  child=spawn(process.execPath,[join(repo,'bridge-r13.mjs'),base,data],{stdio:['pipe','pipe','pipe'],windowsHide:true})
  reader=createInterface({input:child.stdout})
  reader.on('line',line=>{const r=JSON.parse(line);if(r.event){events.push(r.event);return;}const callback=pending.get(r.id);if(callback){pending.delete(r.id);callback(r)}})
  child.stderr.resume()
}
async function call(method,params={},ok=true,engine='dsh'){
 const request=++id
 const result=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending.delete(request);reject(Error('Bridge call timed out: '+method))},5000)
  pending.set(request,r=>{clearTimeout(timer);resolve(r)})
  child.stdin.write(JSON.stringify({id:request,engine,method,params})+'\n')
 })
 assert.equal(result.ok,ok,method+': '+result.error)
 return ok?result.result:result.error
}
async function close(){
 if(!child)return
 const c=child;const exit=once(c,'exit');c.stdin.end()
 const timeout=setTimeout(()=>{if(c.exitCode===null)c.kill()},7000)
 try{const [code]=await exit;assert.equal(code,0)}finally{clearTimeout(timeout);reader.close();child=null}
}
try{
 boot()
 assert.deepEqual(await call('status'),{status:'ready',mode:'direct-api',capabilities:{project:false,customProvider:false,oauth:false,credentialPersistence:false},connected:false,busy:false})
 const providers=await call('providers');assert.equal(providers.length,1);assert.equal(providers[0].connected,false)
 const session=await call('newSession',{title:'Offline bridge fixture'})
 assert.equal(session.mode,'chat');assert.match(session.id,/^direct-/)
 await call('newSession',{mode:'project',workspace:'C:\\fixture'},false)
 await call('newSession',{projectId:'test',mode:'chat'},false)
 await call('authorize',{providerID:'deepseek-direct',methodID:'api-key',inputs:{apiKey:'synthetic-fixture-key'}})
 assert.equal((await call('providers'))[0].connected,true)
 assert.equal((await call('usage',{sessionID:session.id})).state,'unavailable')
 assert.deepEqual(await call('messages',{sessionID:session.id}),[])
 const renamed=await call('renameSession',{sessionID:session.id,title:'Offline archived chat'})
 assert.equal(renamed.title,'Offline archived chat')
 assert.equal((await call('archiveSession',{sessionID:session.id,archived:true})).archived,true)
 assert.equal((await call('sessions')).length,0)
 const archived=await call('sessions',{archived:true});assert.equal(archived[0].id,session.id)
 const exported=await call('exportSession',{sessionID:session.id,format:'json'})
 assert.equal(JSON.parse(exported.content).session.archived,true)
 assert(!exported.content.includes('synthetic-fixture-key'))
 assert.equal((await call('archiveSession',{sessionID:session.id,archived:false})).archived,false)
 assert.equal((await call('sessions'))[0].title,'Offline archived chat')
 await close()
 const history=await readFile(join(data,'deepseek-direct','direct-chat-v1.json'),'utf8')
 assert(!history.includes('synthetic-fixture-key')); assert(history.includes(session.id))
 await assert.rejects(stat(join(data,'dsh')),e=>e.code==='ENOENT')
 boot()
 assert.equal((await call('status')).connected,false)
 assert.equal((await call('sessions'))[0].id,session.id)
 assert.equal((await call('providers'))[0].connected,false)
 await close()
 console.log('PASS direct bridge: clean offline start, auth in-memory, project rejection, history management and restart, no legacy runtime/profile')
}finally{
 if(child){try{await close()}catch{}}
 // This exact temporary directory was created above; no application or user profile is modified.
 if(!scratch.startsWith(join(tempRoot,'relay-direct-bridge-')))throw Error('Unsafe test cleanup')
 await rm(scratch,{recursive:true,force:true})
}
