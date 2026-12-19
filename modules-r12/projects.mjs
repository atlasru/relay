import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {lstat,open,realpath,rename,unlink} from 'node:fs/promises'

const MAX_BYTES=3*1024*1024,MAX_PROJECTS=64,MAX_BINDINGS=4096
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ENGINES=new Set(['dsh','opencode','local'])
const BIDI=/[\u202a-\u202e\u2066-\u2069]/
const CONTROL=/[\u0000-\u0008\u000b-\u001f\u007f]/
const FIELDS=new Set(['name','workspace','instructions','context'])
const RECORD=new Set(['id',...FIELDS])
const BINDING=new Set(['projectId','engine','sessionId','workspaceMode'])
const isRecord=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const shape=(v,keys)=>isRecord(v)&&Object.keys(v).every(k=>keys.has(k))
const projKey=(engine,id)=>engine+':'+id
const samePath=(a,b)=>a.toLowerCase()===b.toLowerCase()

function idOf(v){
  if(typeof v!=='string'||!UUID.test(v))throw Error('Invalid project identifier.')
  return v
}
function sessionOf(v){
  if(typeof v!=='string'||!v.length||v.length>256||/\s/.test(v)||CONTROL.test(v)||BIDI.test(v))throw Error('Invalid project session identifier.')
  return v
}
function text(v,limit,label,single=false){
  if(typeof v!=='string'||v.length>limit||CONTROL.test(v.replace(/\r\n/g,'\n'))||BIDI.test(v)||single&&/[\n\r\t]/.test(v))throw Error('Invalid '+label+'.')
  const result=v.replace(/\r\n/g,'\n').trim()
  if(single&&!result)throw Error('Enter a project name.')
  return result
}
function workspace(v){
  if(v==='')return ''
  const clean=text(v,3000,'project folder')
  if(clean!==v||/[\r\n\t]/.test(clean)||!path.isAbsolute(clean))throw Error('Choose a project folder with the native folder picker.')
  return clean
}
function project(v){
  if(!shape(v,RECORD))throw Error('Invalid project record.')
  return {id:idOf(v.id),name:text(v.name,100,'project name',true),workspace:workspace(v.workspace),
    instructions:text(v.instructions,12000,'project instructions'),context:text(v.context,16000,'project context')}
}
function binding(v){
  if(!shape(v,BINDING)||!ENGINES.has(v.engine)||!['chat','project'].includes(v.workspaceMode)||v.engine==='local'&&v.workspaceMode!=='chat')
    throw Error('Invalid project session binding.')
  return {projectId:idOf(v.projectId),engine:v.engine,sessionId:sessionOf(v.sessionId),workspaceMode:v.workspaceMode}
}
function verifyDocument(v){
  if(!shape(v,new Set(['version','projects','bindings']))||v.version!==1||!Array.isArray(v.projects)||!Array.isArray(v.bindings)||
     v.projects.length>MAX_PROJECTS||v.bindings.length>MAX_BINDINGS)throw Error('Invalid project data.')
  const projects=v.projects.map(project),bindings=v.bindings.map(binding)
  const lookup=new Map(projects.map(p=>[p.id,p]))
  if(lookup.size!==projects.length||new Set(bindings.map(b=>projKey(b.engine,b.sessionId))).size!==bindings.length)throw Error('Duplicate project data.')
  for(const b of bindings){
    const p=lookup.get(b.projectId)
    if(!p||b.workspaceMode==='project'&&!p.workspace)throw Error('Invalid project session reference.')
  }
  return {version:1,projects,bindings}
}

export class Projects{
  #file
  #read
  #queue=Promise.resolve()
  constructor(stateRoot){this.#file=path.join(stateRoot,'projects-v1.json')}
  async #load(){
    let info
    try{info=await lstat(this.#file)}catch(e){
      if(e?.code==='ENOENT')return {version:1,projects:[],bindings:[]}
      throw Error('Could not read local project data.')
    }
    try{
      if(!info.isFile()||info.isSymbolicLink()||info.size>MAX_BYTES||
         !samePath(this.#file,await realpath(this.#file)))throw Error('Unexpected project file.')
      const handle=await open(this.#file,'r')
      try{
        const stat=await handle.stat()
        if(!stat.isFile()||stat.size>MAX_BYTES||stat.ino!==info.ino||stat.dev!==info.dev)throw Error('Project file changed.')
        // Bounded read, even if an external editor appends concurrently.
        const buffer=Buffer.alloc(stat.size+1)
        let offset=0
        while(offset<buffer.length){
          const {bytesRead}=await handle.read(buffer,offset,buffer.length-offset,offset)
          if(!bytesRead)break
          offset+=bytesRead
        }
        if(offset!==stat.size)throw Error('Project file changed.')
        return verifyDocument(JSON.parse(buffer.subarray(0,offset).toString('utf8')))
      }finally{await handle.close()}
    }catch{throw Error('Local project data is invalid. No project messages were sent; restore a valid projects file.')}
  }
  #state(){return this.#read??=this.#load()}
  async #save(next){
    const payload=JSON.stringify(next)+'\n'
    if(Buffer.byteLength(payload)>MAX_BYTES)throw Error('Too much local project data.')
    const temp=this.#file+'.'+randomUUID()+'.tmp'
    let created=false
    try{
      const handle=await open(temp,'wx',0o600);created=true
      try{await handle.writeFile(payload,'utf8');await handle.sync()}
      finally{await handle.close()}
      await rename(temp,this.#file)
      this.#read=Promise.resolve(next)
    }catch{
      throw Error('Could not save local project data. No changes were committed.')
    }finally{if(created)await unlink(temp).catch(()=>{})}
  }
  #change(fn){
    const pending=this.#queue.then(async()=>{
      const next=structuredClone(await this.#state())
      const result=fn(next)
      await this.#save(next)
      return result
    })
    this.#queue=pending.catch(()=>{})
    return pending
  }
  async call(method,p){
    if(method==='list'){
      if(!shape(p,new Set()))throw Error('Invalid project catalog request.')
      const {projects,bindings}=await this.#state()
      return {projects,bindings}
    }
    if(method==='create'){
      if(!shape(p,FIELDS))throw Error('Invalid project fields.')
      return this.#change(s=>{
        if(s.projects.length>=MAX_PROJECTS)throw Error('Too many projects.')
        const next=project({workspace:'',instructions:'',context:'',...p,id:randomUUID()})
        s.projects.push(next)
        return next
      })
    }
    if(method==='update'){
      if(!shape(p,RECORD))throw Error('Invalid project fields.')
      const id=idOf(p.id)
      return this.#change(s=>{
        const i=s.projects.findIndex(v=>v.id===id)
        if(i<0)throw Error('Project not found.')
        const next=project({...s.projects[i],...p,id})
        if(!samePath(next.workspace,s.projects[i].workspace)&&s.bindings.some(v=>v.projectId===id))
          throw Error('Create a new project for a different folder; this project already has chats.')
        s.projects[i]=next
        return next
      })
    }
    throw Error('Unsupported project operation.')
  }
  async get(id){
    const p=(await this.#state()).projects.find(v=>v.id===idOf(id))
    if(!p)throw Error('Project not found.')
    return p
  }
  async bound(engine,sessionId){
    const state=await this.#state()
    const row=state.bindings.find(v=>v.engine===engine&&v.sessionId===sessionId)
    return row?{project:state.projects.find(v=>v.id===row.projectId),workspaceMode:row.workspaceMode}:null
  }
  async authorize(engine,sessionId,projectId){
    const scope=await this.bound(engine,sessionOf(sessionId))
    if(projectId===undefined&&!scope)return null
    if(!scope||scope.project.id!==projectId)throw Error('This chat is not in the active project.')
    return scope
  }
  async bind(projectId,engine,sessionId,workspaceMode,expectedWorkspace){
    const row=binding({projectId,engine,sessionId,workspaceMode})
    return this.#change(state=>{
      if(state.bindings.length>=MAX_BINDINGS)throw Error('Too many project chats.')
      const p=state.projects.find(v=>v.id===projectId)
      if(!p||workspaceMode==='project'&&(!p.workspace||!expectedWorkspace||!samePath(p.workspace,expectedWorkspace)))
        throw Error('Project folder changed while opening a chat.')
      if(state.bindings.some(v=>v.engine===engine&&v.sessionId===sessionId))throw Error('Chat already bound to a project.')
      state.bindings.push(row)
      return row
    })
  }
}

// Testable policy dispatch used by the real stdio bridge.
const SCOPED=new Set(['prompt','messages','usage','abort','bindWorkspace','permission','permissionContext','setPermissionMode','replyQuestion'])
const TRUSTED=['projectSystem','projectContext','expectedProjectWorkspace']
export async function projectCall(projects,engine,method,raw,engineCall){
  if(engine==='projects')return projects.call(method,raw)
  if(TRUSTED.some(k=>Object.hasOwn(raw,k)))throw Error('Project instructions are read from the local project.')
  const {projectId,...p}=raw
  if(!ENGINES.has(engine))return engineCall(p)
  if(method==='newSession'&&projectId!==undefined){
    const project=await projects.get(projectId)
    const mode=engine==='local'?'chat':p.mode??'chat'
    if(!['chat','project'].includes(mode))throw Error('Invalid project session mode.')
    if(engine!=='local')p.mode=mode
    if(mode==='project'){
      if(!project.workspace||typeof p.workspace!=='string'||!samePath(project.workspace,p.workspace)||p.directory!==undefined)
        throw Error('Pick the exact project folder before enabling file access.')
      p.expectedProjectWorkspace=project.workspace
    }else if(p.workspace!==undefined||p.directory!==undefined){
      throw Error('A text-only project chat cannot authorize a folder.')
    }
    const result=await engineCall(p),row=engine==='local'?result?.session:result
    if(!row||mode==='project'&&(row.mode!=='project'||typeof row.workspace!=='string'||!samePath(row.workspace,project.workspace))||
       mode==='chat'&&engine!=='local'&&row.mode!=='chat')throw Error('Engine did not create the requested project chat.')
    // A folder edit concurrent with engine creation must not bind to a different directory.
    await projects.bind(projectId,engine,row.id,mode,project.workspace)
    const record={...row,projectId}
    return engine==='local'?{...result,session:record}:record
  }
  if(SCOPED.has(method)){
    const sessionId=engine==='local'?p.sessionId:p.sessionID
    const scope=await projects.authorize(engine,sessionId,projectId)
    if(scope){
      const {project,workspaceMode}=scope
      const inFolder=value=>workspaceMode==='project'&&typeof value==='string'&&samePath(project.workspace,value)
      if(method==='setPermissionMode'&&!inFolder(p.expectedWorkspace))throw Error('Pick the exact project folder before changing file access.')
      if(method==='permissionContext'){
        const result=await engineCall(p)
        return inFolder(result?.workspace)?result:{...result,canChange:false}
      }
      if(method==='bindWorkspace'||method==='prompt'&&p.workspace!==undefined){
        if(workspaceMode!=='project'||typeof p.workspace!=='string'||!samePath(project.workspace,p.workspace))
          throw Error('This chat cannot authorize a different project folder.')
      }
      if(method==='prompt'){
        p.projectSystem=project.instructions
        p.projectContext=project.context
        if(workspaceMode==='project')p.expectedProjectWorkspace=project.workspace
      }
    }
  }else if(projectId!==undefined)throw Error('Unexpected project scope.')
  return engineCall(p)
}
