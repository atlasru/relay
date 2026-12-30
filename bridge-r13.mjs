import { mkdir, lstat, realpath } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'
import { timingSafeEqual } from 'node:crypto'
import { Projects, projectCall } from './modules-r13/projects.mjs'
import { WorkspaceBrowser } from './modules-r13/workspace-browser.mjs'
const sendRaw = process.stdout.write.bind(process.stdout)
process.stdout.write = (...args) => process.stderr.write(...args)
const [baseArg, dataArg, runtimeArg] = process.argv.slice(2)
// The legacy adapter remains opt-in for developers with an exact pinned Host.
const legacyDsh=runtimeArg==='--legacy-dsh'
if (!baseArg || !dataArg || !path.isAbsolute(baseArg) || !path.isAbsolute(dataArg)) process.exit(1)
const baseDir = await realpath(baseArg)
const sourceDir = path.dirname(new URL(import.meta.url).pathname)
const stateRoot = path.resolve(dataArg)
await mkdir(stateRoot, {recursive:true, mode:0o700})
const actualRoot = await realpath(stateRoot)
if ((await lstat(stateRoot)).isSymbolicLink() || actualRoot.toLowerCase() !== stateRoot.toLowerCase()) process.exit(2)
const projects = new Projects(actualRoot)
const workspace = new WorkspaceBrowser({baseDir,stateDir:actualRoot})
const nativeWorkspaceGrant=process.env.RELAY_WORKSPACE_NATIVE_GRANT??''
delete process.env.RELAY_WORKSPACE_NATIVE_GRANT
async function workspaceRequest(method,params){
  const {nativeGrant,...request}=params
  if(!/^[a-f0-9]{64}$/.test(nativeWorkspaceGrant)||typeof nativeGrant!=='string'||!/^[a-f0-9]{64}$/.test(nativeGrant)||
     !timingSafeEqual(Buffer.from(nativeGrant,'hex'),Buffer.from(nativeWorkspaceGrant,'hex')))
    throw Error('Workspace file access requires the native picker.')
  return workspace.call(method,request)
}
const engines = new Map()
const active = new Set()
const controls = new Set()
let closing = false
const engineNames = Object.freeze({opencode:'OpenCodeEngine', dsh:'DshEngine', local:'LocalEngine', freefall:'FreefallEngine'})
const MAX_LINE = 1024*1024
const MAX_REPLY = 8*1024*1024
function write(value) {
  let line
  try {line=JSON.stringify(value)} catch {return false}
  if(Buffer.byteLength(line)>MAX_REPLY-2) return false
  sendRaw(line+'\n')
  return true
}
function redact(text) {
  return String(text??'Engine request failed.')
    .replace(/\b(Bearer|Basic)\s+[^\s,;]+/gi,'$1 [redacted]')
    .replace(/((?:["']?(?:access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|authorization[_-]?code|client[_-]?secret)["']?)\s*[:=]\s*["']?)[^\s,;}"']+/gi,'$1[redacted]')
    .replace(/([?&](?:code|state|token|key|secret|access_token|refresh_token)=)[^&\s"']+/gi,'$1[redacted]')
    .replace(/\b((?:api[_-]?key|token|password|credential|secret|authorization|cookie)\s*[:=]\s*)["']?[^\s,;"']+/gi,'$1[redacted]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9_]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g,'[redacted]')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,'').slice(0,1000)
}
async function engine(name){
  if (!Object.hasOwn(engineNames,name)) throw Error('Unsupported engine.')
  if(!engines.has(name)){
    const loading=(async()=>{
      const direct=name==='dsh'&&!legacyDsh
      const stateDir=path.join(actualRoot,direct?'deepseek-direct':name)
      await mkdir(stateDir,{recursive:true,mode:0o700})
      if((await lstat(stateDir)).isSymbolicLink()||(await realpath(stateDir)).toLowerCase()!==stateDir.toLowerCase()) throw Error('Invalid engine state directory.')
      const module=await import(new URL('./modules-r13/'+(direct?'deepseek-direct':name)+'.mjs',import.meta.url))
      const ctor=module[direct?'DeepSeekDirectEngine':engineNames[name]]
      if(typeof ctor!=='function') throw Error('Engine module unavailable.')
      return new ctor({stateDir,baseDir,
        // Do not start a new model or runtime when opening DeskMate's vision list.
        ...(name==='freefall'?{localEngine:()=>closing?undefined:engines.get('local')}:{}),
        emit(event){
        if(!closing && event?.engine===name && typeof event.type==='string') write({event})
      }})
    })()
    engines.set(name,loading)
    loading.catch(()=>{if(engines.get(name)===loading)engines.delete(name)})
  }
  return engines.get(name)
}
const rl=createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false})
rl.on('line',line=>{
  if(closing || Buffer.byteLength(line)>MAX_LINE)return
  let req
  try{req=JSON.parse(line)}catch{return}
  if(!Number.isSafeInteger(req?.id)||req.id<1||(!Object.hasOwn(engineNames,req.engine)&&req.engine!=='projects'&&req.engine!=='workspace')||typeof req.method!=='string'||!req.params||typeof req.params!=='object'||Array.isArray(req.params)||active.has(req.id))return
  const control = /^(?:abort|stop|replyPermission|permission|replyQuestion|cancelAuth|cancelPrepare)$/.test(req.method) ? req.engine+':'+req.method : null
  if(control ? controls.has(control)||controls.size>=16 : active.size-controls.size>=16){write({id:req.id,ok:false,error:'Too many active engine calls.'});return}
  active.add(req.id)
  if(control) controls.add(control)
  Promise.resolve().then(async()=>{
    if(req.engine==='dsh'&&!legacyDsh&&req.params.projectId!==undefined)throw Error('DeepSeek API is chat-only. Use an OpenCode project chat for project context and files.')
    const result=req.engine==='workspace'?await workspaceRequest(req.method,req.params):await projectCall(projects,req.engine,req.method,req.params,async params=>{
      const e=await engine(req.engine)
      return e.call(req.method,params)
    })
    if(!write({id:req.id,ok:true,result:result??null}))write({id:req.id,ok:false,error:'Engine response exceeds size limit.'})
  }).catch(err=>write({id:req.id,ok:false,error:redact(err?.message||err)}))
    .finally(()=>{active.delete(req.id);if(control)controls.delete(control)})
})
async function close(){
  if(closing)return
  closing=true;rl.close()
  await Promise.race([Promise.allSettled([...engines.values()].map(async e=>(await e)?.close?.())),new Promise(r=>setTimeout(r,4500))])
  process.exit(0)
}
rl.on('close',()=>void close())
process.on('SIGINT',()=>void close())
process.on('SIGTERM',()=>void close())




