/** Native-picker-owned workspace explorer. Local text IO only; not a model tool. */
import { randomUUID } from 'node:crypto'
import { win32 } from 'node:path'
import { inspectProjectWorkspace, listWorkspaceDirectory, readWorkspaceFile, createWorkspaceFile, verifyWorkspaceRoot } from './dsh-project-files.mjs'

const tokenFormat=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u
const selectionFormat=/^[A-Z]:\\/iu
function request(value,fields) {
  if(value===null||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==fields.length||
     fields.some(k=>!Object.hasOwn(value,k))) throw Error('Invalid workspace request.')
}
function selectedPath(value) {
  if(typeof value!=='string'||!value.isWellFormed()||!selectionFormat.test(value)||value.length>240||
     value.includes('/')||value.slice(2).includes(':')||value.includes('\0')||win32.normalize(value)!==value)
    throw Error('Choose an exact local path with the native picker.')
  return value
}
function relativeDestination(root,destination) {
  const local=selectedPath(destination),prefix=root+'\\'
  // Match the native selection against the pinned root exactly, except drive-letter case.
  // Never reinterpret a different case-sensitive directory as the selected workspace.
  if(local.length<=prefix.length||local.slice(0,2).toLowerCase()!==prefix.slice(0,2).toLowerCase()||
     local.slice(2,prefix.length)!==prefix.slice(2)) throw Error('Save As must stay inside the selected workspace.')
  return local.slice(prefix.length).replaceAll('\\','/')
}
function indexListing(result) {
  if(!Array.isArray(result?.entries)||result.entries.length>160||typeof result.truncated!=='boolean')throw Error('Invalid directory listing.')
  const map=new Map()
  for(const entry of result.entries){
    if(typeof entry?.name!=='string'||!entry.name.length||entry.name.includes('/')||typeof entry.directory!=='boolean'||map.has(entry.name))
      throw Error('Invalid directory entry.')
    map.set(entry.name,entry.directory)
  }
  return map
}
export class WorkspaceBrowser {
  #config
  #scope
  #busy=false
  constructor({baseDir,stateDir}) {this.#config={baseDir,stateDir}}
  #current(token) {
    if(typeof token!=='string'||!tokenFormat.test(token)||!this.#scope||this.#scope.token!==token)
      throw Error('Workspace access is no longer granted. Open it again.')
    return this.#scope
  }
  async #open(p,signal) {
    request(p,['kind','selected'])
    if(!['folder','file'].includes(p.kind)) throw Error('Invalid workspace picker.')
    const selected=selectedPath(p.selected)
    const binding=await inspectProjectWorkspace(p.kind==='folder'?selected:win32.dirname(selected),this.#config)
    const root=binding.workspace
    const scope={token:randomUUID(),binding,mode:p.kind,file:p.kind==='file'?win32.basename(selected):null,listed:new Map()}
    let file
    if(scope.file!==null) {
      const result=await readWorkspaceFile(binding,scope.file,signal)
      file={path:scope.file,name:scope.file,...result}
    }
    signal.throwIfAborted()
    this.#scope=scope
    return {token:scope.token,root,label:win32.basename(root),mode:scope.mode,...(file?{file}:{})}
  }
  async #checkListed(scope,path,directory,signal) {
    // A renderer must not guess at a hidden/system child. Every component must
    // have been exposed by the guarded directory list. Refresh each of those
    // ancestor entry lists before the next explicit action; no file scan.
    if(path==='.'&&directory)return
    if(typeof path!=='string'||!path.length||path.length>220)throw Error('Browse the workspace folder first.')
    const parts=path.split('/')
    if(parts.length>20)throw Error('Browse the workspace folder first.')
    let parent='.'
    for(let i=0;i<parts.length;i++){
      const expected=i<parts.length-1||directory
      if(scope.listed.get(parent)?.get(parts[i])!==expected)throw Error('The path is not a listed workspace entry. Browse the folder first.')
      const current=indexListing(await listWorkspaceDirectory(scope.binding,parent,signal))
      scope.listed.set(parent,current)
      if(current.get(parts[i])!==expected)throw Error('The listed workspace entry changed. Browse again.')
      parent=parent==='.'?parts[i]:parent+'/'+parts[i]
    }
  }
  async call(method,p) {
    if(this.#busy)throw Error('Another workspace file operation is active.')
    this.#busy=true
    const signal=AbortSignal.timeout(20_000)
    try {
      if(method==='open')return await this.#open(p,signal)
      if(method==='describe'){
        request(p,['token'])
        const scope=this.#current(p.token)
        await verifyWorkspaceRoot(scope.binding,signal)
        return {root:scope.binding.workspace,mode:scope.mode}
      }
      if(method==='close'){
        request(p,['token']);this.#current(p.token);this.#scope=undefined
        return {closed:true}
      }
      if(method==='list'){
        request(p,['token','path'])
        const scope=this.#current(p.token)
        if(scope.mode!=='folder')throw Error('Open a workspace folder to browse its files.')
        await this.#checkListed(scope,p.path,true,signal)
        const result=await listWorkspaceDirectory(scope.binding,p.path,signal)
        scope.listed.set(p.path,indexListing(result))
        return result
      }
      if(method==='read'){
        request(p,['token','path'])
        const scope=this.#current(p.token)
        if(scope.mode==='file'){
          if(p.path!==scope.file)throw Error('Only the selected file is open.')
        }else await this.#checkListed(scope,p.path,false,signal)
        const result=await readWorkspaceFile(scope.binding,p.path,signal)
        return {path:p.path,name:p.path.split('/').at(-1),...result}
      }
      if(method==='saveAs'){
        request(p,['token','destination','text'])
        const scope=this.#current(p.token)
        const path=relativeDestination(scope.binding.workspace,p.destination)
        const parent=path.split('/').slice(0,-1).join('/')
        if(parent) {
          if(scope.mode!=='folder')throw Error('Save this copy beside the selected file.')
          await this.#checkListed(scope,parent,true,signal)
        }
        // The guard performs an exclusive create, with the verified root and parent IDs.
        // No overwrite, in-place edit, delete, implicit model context, or network access.
        const result=await createWorkspaceFile(scope.binding,path,p.text,signal)
        return {path,name:path.split('/').at(-1),bytes:result.bytes}
      }
      throw Error('Unsupported workspace operation.')
    } finally {this.#busy=false}
  }
}
