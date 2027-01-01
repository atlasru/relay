/** Direct, text-only official DeepSeek Chat Completions adapter. No DSH Host required.
 * https://api-docs.deepseek.com/api/create-chat-completion/
 * https://api-docs.deepseek.com/guides/thinking_mode/
 * Credentials are explicitly supplied for this process only. No account/cookie import.
 */
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'

export const DIRECT_PROVIDER_ID = 'deepseek-direct'
export const DIRECT_ENDPOINT = 'https://api.deepseek.com/chat/completions'
const MODEL_ROWS = Object.freeze([
  Object.freeze({id:'deepseek-flash',name:'DeepSeek Flash'}),
  Object.freeze({id:'deepseek-v4-pro',name:'DeepSeek V4 Pro'}),
])
const EFFORTS = Object.freeze({low:4096,high:8192,max:16384})
const DEFAULT_EFFORT = 'high'
const MAX_PROMPT_CHARS = 64_000
const MAX_INPUT_BYTES = 192*1024
const MAX_HISTORY_BYTES = 8*1024*1024
const MAX_REPLY_BYTES = 128*1024
const MAX_WIRE_BYTES = 8*1024*1024
const MAX_FRAME = 256*1024
const MAX_SESSIONS = 128
const MAX_MESSAGES = 256
const MAX_CONTEXT_MESSAGES = 128
const MAX_EXPORT_BYTES = 1024*1024
const DEADLINE = 10*60_000
const FILE = 'direct-chat-v1.json'
const MODE_CAPABILITIES = Object.freeze({project:false,customProvider:false,oauth:false,credentialPersistence:false})
const STATUSES = new Set(['complete','stopped','error','streaming'])
const USAGE_FIELDS = ['inputTokens','outputTokens','reasoningTokens','cacheReadTokens']
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const only = (v, keys) => object(v) && Object.keys(v).every(k=>keys.includes(k))
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
const SESSION_ID = new RegExp('^direct-'+uuid+'$(?![\\s\\S])','u')
const MESSAGE_ID = new RegExp('^direct-message-'+uuid+'$(?![\\s\\S])','u')
const modelID = value => MODEL_ROWS.some(row=>row.id === value)
const validTime = n=>Number.isSafeInteger(n)&&n>=0
const validCount = n=>Number.isSafeInteger(n)&&n>=0&&n<=2_000_000_000
const now = () => Date.now()
const samePath = (a,b) => process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b
const fail = message=>{throw new Error(message)}
const failHistory = ()=>fail('Direct DeepSeek chat history is invalid; it was not overwritten.')
const historyFull = ()=>fail('Direct DeepSeek chat history is full. Export your chats before starting a fresh profile; archiving does not remove data.')
const abortError = ()=>new Error('Direct DeepSeek request cancelled.')
const assertKey = key => {
  if(typeof key!=='string'||key.length<8||key.length>512||!/^[\x21-\x7e]+$/u.test(key))fail('Enter a valid DeepSeek API key.')
}
const validateText = (value, {nonempty=false,maxChars=MAX_PROMPT_CHARS,maxBytes=MAX_INPUT_BYTES}={}) => {
  if(typeof value!=='string'||!value.isWellFormed()||value.includes('\0')||value.length>maxChars||Buffer.byteLength(value)>maxBytes||(nonempty&&!value.trim()))
    fail('Enter a non-empty, valid Direct DeepSeek prompt within the text limit.')
  return value
}
function sessionOf(params) {
  if(params.sessionId!==undefined&&params.sessionID!==undefined&&params.sessionId!==params.sessionID)fail('Conflicting Direct DeepSeek session IDs.')
  const id=params.sessionID??params.sessionId
  if(typeof id!=='string'||!SESSION_ID.test(id))fail('Invalid Direct DeepSeek session ID.')
  return id
}
function requirePlainChat(params, permitted) {
  if(!only(params,permitted))fail('Direct DeepSeek accepts text-only chat requests, not project, tool, endpoint or custom parameters.')
}
function validateTitle(value) {
  if(value===undefined)return 'New session'
  if(typeof value!=='string'||!value.isWellFormed()||!value.trim()||value.length>160||/[\p{Cc}\p{Cf}]/u.test(value))
    fail('Invalid Direct DeepSeek chat title.')
  return value
}
function titleFromPrompt(text) {
  const clean=text.replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/gu,' ').trim();
  const chars=Array.from(clean);
  // Avoid a paid naming request. Keep this local and deterministic.
  return chars.length>72?chars.slice(0,69).join('')+'...':clean||'New session';
}
function viewSession({id,title,updatedAt,model,archived}) {
  return {id,title,updatedAt,archived:archived===true,mode:'chat',workspaceGranted:false,permissionMode:'read-only',providerID:DIRECT_PROVIDER_ID,
    ...(model?{model:{providerID:DIRECT_PROVIDER_ID,modelID:model.modelID,reasoningEffort:model.reasoningEffort}}:{})}
}
function selectModel(model) {
  if(!only(model,['providerID','modelID','reasoningEffort'])||model.providerID!==DIRECT_PROVIDER_ID||!modelID(model.modelID))
    fail('Choose a documented Direct DeepSeek model before sending.')
  const effort=model.reasoningEffort??DEFAULT_EFFORT
  if(typeof effort!=='string'||!Object.hasOwn(EFFORTS,effort))
    fail('Direct DeepSeek supports native low, high and max effort only.')
  return {modelID:model.modelID,reasoningEffort:effort}
}
function storedUsage(v) {
  if(!only(v,USAGE_FIELDS)||!Object.keys(v).length||!Object.values(v).every(validCount))failHistory()
  return Object.fromEntries(USAGE_FIELDS.filter(k=>Object.hasOwn(v,k)).map(k=>[k,v[k]]))
}
function usageFrom(v) {
  if(!object(v))return undefined
  const projected={inputTokens:v.prompt_tokens,outputTokens:v.completion_tokens,
    reasoningTokens:v.completion_tokens_details?.reasoning_tokens,cacheReadTokens:v.prompt_cache_hit_tokens}
  const entries=Object.entries(projected).filter(([,n])=>validCount(n))
  return entries.length?Object.fromEntries(entries):undefined
}
function validateHistory(value) {
  if(!only(value,['version','sessions'])||value.version!==1||!Array.isArray(value.sessions)||value.sessions.length>MAX_SESSIONS)failHistory()
  const ids=new Set()
  return value.sessions.map(s=>{
    if(!only(s,['id','title','updatedAt','messages','model','archived','titleCustomized'])||!SESSION_ID.test(s.id??'')||ids.has(s.id)||!validTime(s.updatedAt)||
      s.archived!==undefined&&typeof s.archived!=='boolean'||s.titleCustomized!==undefined&&typeof s.titleCustomized!=='boolean'||
      !Array.isArray(s.messages)||s.messages.length>MAX_MESSAGES||s.messages.length%2!==0)failHistory()
    try { if(validateTitle(s.title)!==s.title)failHistory() } catch { failHistory() }
    ids.add(s.id)
    let model
    if(s.model!==undefined){
      if(!only(s.model,['modelID','reasoningEffort'])||!Object.hasOwn(EFFORTS,s.model.reasoningEffort)||!modelID(s.model.modelID))failHistory()
      model={modelID:s.model.modelID,reasoningEffort:s.model.reasoningEffort}
    }
    const messageIDs=new Set()
    const messages=s.messages.map((m,i)=>{
      const user=i%2===0
      if(!only(m,['id','role','text','createdAt','state','usage'])||!MESSAGE_ID.test(m.id??'')||messageIDs.has(m.id)||
        m.role!==(user?'user':'assistant')||!STATUSES.has(m.state)||user&&m.state!=='complete'||!validTime(m.createdAt)||
        user&&m.usage!==undefined)failHistory()
      try{validateText(m.text,{nonempty:user||m.state==='complete',maxChars:MAX_REPLY_BYTES,maxBytes:user?MAX_INPUT_BYTES:MAX_REPLY_BYTES})}catch{failHistory()}
      messageIDs.add(m.id)
      return {id:m.id,role:m.role,text:m.text,createdAt:m.createdAt,state:m.state==='streaming'?'stopped':m.state,
        ...(m.usage===undefined?{}:{usage:storedUsage(m.usage)})}
    })
    return {id:s.id,title:s.title,updatedAt:s.updatedAt,messages,...(model?{model}:{}),
      ...(s.archived!==undefined?{archived:s.archived}:{}),...(s.titleCustomized!==undefined?{titleCustomized:s.titleCustomized}:{})}
  })
}

/** Only completed exchanges from this same conversation may be re-sent. No project notes or reasoning. */
function conversation(session,input,key){
  const messages=[]
  for(let i=0;i<session.messages.length;i+=2){
    const user=session.messages[i],assistant=session.messages[i+1]
    if(user?.role==='user'&&assistant?.role==='assistant'&&assistant.state==='complete'&&assistant.text.trim())
      messages.push({role:'user',content:user.text},{role:'assistant',content:assistant.text})
  }
  messages.push({role:'user',content:input})
  if(messages.length>MAX_CONTEXT_MESSAGES||Buffer.byteLength(JSON.stringify(messages))>MAX_INPUT_BYTES)
    fail('This Direct DeepSeek conversation exceeds the input limit. Start a new chat.')
  if(messages.some(m=>m.content.includes(key)))fail('The Direct DeepSeek API key cannot be included in chat text.')
  return messages
}
/** Redact an exact key even when an untrusted upstream splits it across SSE chunks. */
function outputFilter(secret) {
  let pending=''
  const marker='[redacted]'.includes(secret)?'':'[redacted]'
  return (value='',final=false)=>{
    let remaining=pending+value, safe='',i
    pending=''
    while((i=remaining.indexOf(secret))>=0){safe+=remaining.slice(0,i)+marker;remaining=remaining.slice(i+secret.length)}
    if(final)return safe+remaining
    let hold=Math.min(secret.length-1,remaining.length)
    while(hold&&!remaining.endsWith(secret.slice(0,hold)))hold--
    if(hold){pending=remaining.slice(-hold);remaining=remaining.slice(0,-hold)}
    return safe+remaining
  }
}
function abortable(promise,signal){
  if(signal.aborted)return Promise.reject(abortError())
  return new Promise((ok,err)=>{
    const stop=()=>err(abortError())
    signal.addEventListener('abort',stop,{once:true})
    Promise.resolve(promise).then(
      value=>{signal.removeEventListener('abort',stop);ok(value)},
      error=>{signal.removeEventListener('abort',stop);err(error)}
    )
    if(signal.aborted)stop()
  })
}
function stableHttp(status){
  if(status===401||status===403)return 'DeepSeek rejected the API key. Enter a valid key again.'
  if(status===402)return 'DeepSeek reports insufficient API balance.'
  if(status===429)return 'DeepSeek is rate limiting this request. Try again later.'
  if(status===400||status===413||status===422)return 'DeepSeek rejected the request. Check the selected model and shorten the conversation.'
  if(status>=500&&status<=599)return 'DeepSeek is temporarily unavailable.'
  return 'DeepSeek refused the request.'
}
function stableFinish(reason){
  if(reason==='length')return 'DeepSeek reached the output token limit; the answer is incomplete.'
  if(reason==='content_filter')return 'DeepSeek did not finish this response.'
  if(reason==='insufficient_system_resource')return 'DeepSeek stopped because of insufficient inference resources.'
  if(reason==='aborted')return 'DeepSeek stopped this response.'
  return 'DeepSeek returned an unsupported or incomplete response.'
}
const SAFE_FAILURES=new Set([
  'DeepSeek sent an invalid event stream.',
  'DeepSeek response exceeded Relay limits.',
  'DeepSeek sent an unsupported tool call; no tool was executed.',
  'DeepSeek did not finish this response.',
  'DeepSeek returned an unsupported or incomplete response.',
  'DeepSeek returned an empty answer.',
  'DeepSeek API request timed out.',
  ...[401,402,403,429,400,413,422,503,302].map(stableHttp),
  ...['length','content_filter','insufficient_system_resource','aborted','error'].map(stableFinish),
])
/** Strict bounded text SSE decode. Do not retain, emit, or return reasoning_content. */
async function streamReply(response,signal,key,onText,onUsage){
  if(response.status!==200){try{void response.body?.cancel().catch(()=>{})}catch{};fail(stableHttp(response.status))}
  if(!response.body||String(response.headers.get('content-type')??'').split(';',1)[0].trim().toLowerCase()!=='text/event-stream'){
    try{void response.body?.cancel().catch(()=>{})}catch{}
    fail('DeepSeek sent an invalid event stream.')
  }
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true}),redact=outputFilter(key)
  let pending='',parts=[],frameBytes=0,bytes=0,visibleBytes=0,rawOutputBytes=0,finish,done=false,visible=false
  const emit = content=>{
    const safe=redact(content)
    visibleBytes+=Buffer.byteLength(safe)
    if(visibleBytes>MAX_REPLY_BYTES)fail('DeepSeek response exceeded Relay limits.')
    if(safe){visible||=!!safe.trim();onText(safe)}
  }
  const flush=()=>{
    if(!parts.length)return
    const text=parts.join('\n')
    parts=[];frameBytes=0
    if(text.trim()==='[DONE]'){if(!finish)fail('DeepSeek returned an unsupported or incomplete response.');done=true;return}
    if(done)fail('DeepSeek sent an invalid event stream.')
    let data
    try{data=JSON.parse(text)}catch{fail('DeepSeek sent an invalid event stream.')}
    if(!object(data)||data.error||!Array.isArray(data.choices)||data.choices.length>1)fail('DeepSeek sent an invalid event stream.')
    if(data.usage!==undefined){const usage=usageFrom(data.usage);if(usage)onUsage(usage)}
    if(!data.choices.length)return
    const c=data.choices[0]
    if(!object(c)||c.index!==undefined&&c.index!==0||c.delta!==undefined&&!object(c.delta))fail('DeepSeek sent an invalid event stream.')
    const delta=c.delta??{}
    if(c.tool_calls!==undefined||delta.tool_calls!==undefined&&delta.tool_calls!==null||delta.function_call!==undefined&&delta.function_call!==null)
      fail('DeepSeek sent an unsupported tool call; no tool was executed.')
    const content=delta.content
    if(content!==undefined&&content!==null){
      if(typeof content!=='string'||!content.isWellFormed()||content.includes('\0')||finish&&content)
        fail('DeepSeek sent an invalid event stream.')
      if((rawOutputBytes+=Buffer.byteLength(content))>MAX_REPLY_BYTES)fail('DeepSeek response exceeded Relay limits.')
      emit(content)
    }
    if(c.finish_reason!==null&&c.finish_reason!==undefined){
      if(finish||typeof c.finish_reason!=='string'||!c.finish_reason)fail('DeepSeek sent an invalid event stream.')
      finish=c.finish_reason
    }
  }
  const line = raw=>{
    const value=raw.replace(/\r$/u,'')
    if(!value){flush();return}
    if(value.startsWith(':'))return
    if(value.startsWith('data:')){
      const data=value.slice(5).replace(/^ /u,'')
      if((frameBytes+=Buffer.byteLength(data))>MAX_FRAME)fail('DeepSeek response exceeded Relay limits.')
      parts.push(data)
    }
  }
  const consume = (str,final=false)=>{
    pending+=str
    let separator
    while((separator=pending.indexOf('\n'))>=0){
      const raw=pending.slice(0,separator);pending=pending.slice(separator+1)
      line(raw)
      if(done)return
    }
    if(Buffer.byteLength(pending)>MAX_FRAME)fail('DeepSeek response exceeded Relay limits.')
    if(final&&!done){if(pending){line(pending);pending=''};flush()}
  }
  try{
    while(!done){
      signal.throwIfAborted()
      const next=await abortable(reader.read(),signal)
      signal.throwIfAborted()
      if(next.done){consume(decoder.decode(),true);break}
      if(!(next.value instanceof Uint8Array))fail('DeepSeek sent an invalid event stream.')
      if((bytes+=next.value.byteLength)>MAX_WIRE_BYTES)fail('DeepSeek response exceeded Relay limits.')
      consume(decoder.decode(next.value,{stream:true}))
    }
    signal.throwIfAborted()
    if(!done||!finish)fail('DeepSeek returned an unsupported or incomplete response.')
    if(finish!=='stop')fail(stableFinish(finish))
    const end=redact('',true)
    if((visibleBytes+=Buffer.byteLength(end))>MAX_REPLY_BYTES)fail('DeepSeek response exceeded Relay limits.')
    if(end){visible||=!!end.trim();onText(end)}
    if(!visible)fail('DeepSeek returned an empty answer.')
  }catch(e){
    if(signal.aborted)throw abortError()
    if(SAFE_FAILURES.has(e?.message))throw e
    fail('DeepSeek sent an invalid event stream.')
  }finally{
    try{void reader.cancel().catch(()=>{})}catch{}
    try{reader.releaseLock()}catch{}
  }
}

export class DeepSeekDirectEngine {
  #dir; #emit; #fetch; #eventEngine; #history; #serial=Promise.resolve()
  #statusName='ready'; #key; #job; #closed=false; #stopping; #stopTarget
  constructor({stateDir,emit=()=>{},eventEngine='dsh',fetchImpl=globalThis.fetch}){
    if(typeof stateDir!=='string'||!isAbsolute(stateDir)||typeof fetchImpl!=='function')fail('Direct DeepSeek requires an absolute private state path.')
    this.#dir=resolve(stateDir);this.#emit=emit;this.#fetch=fetchImpl;this.#eventEngine=eventEngine
  }
  #event(type,data){try{this.#emit({engine:this.#eventEngine,type,data})}catch{}}
  #status(){return {status:this.#statusName,mode:'direct-api',capabilities:{...MODE_CAPABILITIES},connected:!!this.#key,busy:!!this.#job}}
  #publish(){const status=this.#status();this.#event('status',status);return status}
  async #directory(){
    await mkdir(this.#dir,{recursive:true,mode:0o700})
    const info=await lstat(this.#dir)
    if(!info.isDirectory()||info.isSymbolicLink()||!samePath(await realpath(this.#dir),this.#dir))
      fail('Direct DeepSeek requires a regular private state directory.')
  }
  async #fileInfo(path){
    let info
    try{info=await lstat(path)}catch(e){if(e?.code==='ENOENT')return undefined;throw e}
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>MAX_HISTORY_BYTES||!samePath(await realpath(path),path))
      failHistory()
    return info
  }
  async #load(){
    if(this.#history!==undefined)return
    await this.#directory()
    const path=join(this.#dir,FILE),before=await this.#fileInfo(path)
    if(!before){this.#history=[];return}
    const fh=await open(path,'r')
    try{
      const info=await fh.stat()
      if(!info.isFile()||info.nlink!==1||info.size!==before.size||info.dev!==before.dev||info.ino!==before.ino||info.size>MAX_HISTORY_BYTES)
        failHistory()
      const bytes=Buffer.alloc(info.size+1)
      let total=0
      while(total<bytes.length){
        const {bytesRead}=await fh.read(bytes,total,bytes.length-total,total)
        if(!bytesRead)break
        total+=bytesRead
      }
      const after=await fh.stat()
      if(total!==info.size||after.size!==info.size||after.mtimeMs!==info.mtimeMs)failHistory()
      try{this.#history=validateHistory(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,total))))}catch{failHistory()}
    }finally{await fh.close()}
  }
  #data(history){return Buffer.from(JSON.stringify({version:1,sessions:history})+'\n','utf8')}
  async #save(history){
    const data=this.#data(history)
    if(data.length>MAX_HISTORY_BYTES)historyFull()
    await this.#directory()
    const path=join(this.#dir,FILE),tmp=join(this.#dir,'.direct-chat-'+randomUUID()+'.tmp')
    await this.#fileInfo(path)
    const fh=await open(tmp,'wx',0o600)
    try{
      try{await fh.writeFile(data);await fh.sync()}finally{await fh.close()}
      await this.#directory();await this.#fileInfo(path)
      await rename(tmp,path)
    }finally{await rm(tmp,{force:true}).catch(()=>{})}
    this.#history=history
  }
  #order(fn){
    const result=this.#serial.then(async()=>{await this.#load();return fn()})
    this.#serial=result.catch(()=>{})
    return result
  }
  #find(history,id){
    const s=history.find(x=>x.id===id)
    if(!s)fail('Direct DeepSeek chat was not found.')
    return s
  }
  #replace(history,session){return history.map(x=>x.id===session.id?session:x)}
  #providers(){return [{id:DIRECT_PROVIDER_ID,name:'DeepSeek API (direct)',connected:!!this.#key,credentialPersistence:'session-only',
    models:MODEL_ROWS.map(m=>({...m,providerID:DIRECT_PROVIDER_ID,reasoning:{
      efforts:Object.keys(EFFORTS).map(id=>({id,name:id.charAt(0).toUpperCase()+id.slice(1)})),defaultEffort:DEFAULT_EFFORT}}))}]}
  #authorize(params){
    requirePlainChat(params,['providerID','methodID','inputs','locale'])
    if(params.providerID!==DIRECT_PROVIDER_ID||params.methodID!=='api-key'||!only(params.inputs,['apiKey','key'])||
      params.inputs.apiKey!==undefined&&params.inputs.key!==undefined&&params.inputs.apiKey!==params.inputs.key)
      fail('Only the Direct DeepSeek session API key is supported.')
    if(this.#job||this.#stopping)fail('Stop the active Direct DeepSeek request before changing its key.')
    const key=params.inputs.apiKey??params.inputs.key
    assertKey(key);this.#key=key;this.#statusName='ready';this.#publish()
    return {status:'connected',connected:true,credentialPersistence:'session-only',
      instructions:'Key configured for this Relay process. It has not been validated with DeepSeek yet.'}
  }
  #stop(stopped=true){
    // Concurrent Stop, Sign out and close cannot race against another authorization.
    if(stopped)this.#stopTarget='stopped'
    else if(!this.#stopping)this.#stopTarget='ready'
    if(this.#stopping)return this.#stopping
    this.#key=undefined
    this.#statusName='stopping'
    const job=this.#job
    const stopping=Promise.resolve().then(async()=>{
      if(job)await job.done
      this.#statusName=this.#stopTarget
      return this.#publish()
    })
    this.#stopping=stopping.finally(()=>{this.#stopping=undefined})
    job?.controller.abort()
    this.#publish()
    return this.#stopping
  }
  async #newSession(params){
    requirePlainChat(params,['title','mode'])
    if(params.mode!==undefined&&params.mode!=='chat')fail('Direct DeepSeek supports plain chat only.')
    const title=validateTitle(params.title)
    if(this.#key&&title.includes(this.#key))fail('The Direct DeepSeek API key cannot be included in chat text.')
    if(this.#job)fail('Stop the active Direct DeepSeek request before creating a new chat.')
    return this.#order(async()=>{
      if(this.#job)fail('Stop the active Direct DeepSeek request before creating a new chat.')
      if(this.#history.length>=MAX_SESSIONS)historyFull()
      const session={id:'direct-'+randomUUID(),title,updatedAt:now(),messages:[]}
      await this.#save([...this.#history,session])
      return viewSession(session)
    })
  }
  async #changeSession(method,params){
    const renaming=method==='renameSession'
    requirePlainChat(params,['sessionID','sessionId',renaming?'title':'archived'])
    const id=sessionOf(params)
    if(renaming&&params.title===undefined||!renaming&&typeof params.archived!=='boolean')fail('Invalid Direct DeepSeek chat update.')
    const title=renaming?validateTitle(params.title):undefined
    return this.#order(async()=>{
      if(this.#job?.sessionID===id)fail('Stop the active Direct DeepSeek request before changing this chat.')
      const session=this.#find(this.#history,id)
      if(this.#key&&title?.includes(this.#key))fail('The Direct DeepSeek API key cannot be included in chat text.')
      if(renaming?session.title===title&&session.titleCustomized===true:!!session.archived===params.archived)return viewSession(session)
      const updated={...session,...(renaming?{title,titleCustomized:true}:{archived:params.archived}),updatedAt:now()}
      await this.#save(this.#replace(this.#history,updated))
      return viewSession(updated)
    })
  }
  async #exportSession(params){
    requirePlainChat(params,['sessionID','sessionId','format'])
    const id=sessionOf(params),format=params.format
    if(format!=='text'&&format!=='json')fail('Choose text or JSON for Direct DeepSeek export.')
    return this.#order(()=>{
      if(this.#job?.sessionID===id)fail('Stop the active Direct DeepSeek request before exporting this chat.')
      const session=this.#find(this.#history,id)
      const safe=value=>this.#key?outputFilter(this.#key)(value,true):value
      const title=safe(session.title)
      const messages=session.messages.map(m=>({...m,text:safe(m.text)}))
      const metadata={...viewSession(session),title}
      // Text is a human-readable snapshot; JSON keeps exact multiline content and message states.
      const plain=value=>value.replace(/[^\P{Cc}\r\n\t]/gu,'')
      const content=format==='json'?JSON.stringify({version:1,session:metadata,messages},null,2)+'\n':
        [plain(title),'Session: '+id,'Archived: '+(metadata.archived?'yes':'no'),
          ...(metadata.model?['Model: '+metadata.model.modelID+' ('+metadata.model.reasoningEffort+')']:[]),
          ...messages.map(m=>'\n['+m.role+' | '+m.state+' | '+m.createdAt+']\n'+plain(m.text))].join('\n')+'\n'
      if(Buffer.byteLength(content)>MAX_EXPORT_BYTES)fail('This Direct DeepSeek export exceeds the 1 MiB export limit.')
      return {format,filename:id+(format==='json'?'.json':'.txt'),mimeType:format==='json'?'application/json':'text/plain',content}
    })
  }
  async #prompt(params){
    requirePlainChat(params,['sessionID','sessionId','text','model','inferenceProfile'])
    if(params.inferenceProfile!==undefined&&params.inferenceProfile!=='standard')
      fail('Direct DeepSeek supports native effort only; Persistent is not available.')
    const id=sessionOf(params),text=validateText(params.text,{nonempty:true})
    const model=selectModel(params.model)
    const key=this.#key
    if(this.#statusName!=='ready'||!key)fail('Enter a session-only DeepSeek API key before sending.')
    if(text.includes(key))fail('The Direct DeepSeek API key cannot be included in chat text.')
    if(this.#job)fail('Direct DeepSeek is already answering. Stop the active request first.')
    const completion=Promise.withResolvers(),controller=new AbortController()
    const job={sessionID:id,messageID:'direct-message-'+randomUUID(),controller,done:completion.promise,resolve:completion.resolve}
    this.#job=job
    let messages
    try{
      await this.#order(async()=>{
        const s=this.#find(this.#history,id)
        if(s.archived)fail('Unarchive this Direct DeepSeek chat before sending.')
        if(s.messages.length+2>MAX_MESSAGES)historyFull()
        messages=conversation(s,text,key)
        const user={id:'direct-message-'+randomUUID(),role:'user',text,createdAt:now(),state:'complete'}
        const assistant={id:job.messageID,role:'assistant',text:'',createdAt:now(),state:'streaming'}
        const title=s.title==='New session'&&!s.titleCustomized&&!s.messages.length?titleFromPrompt(text):s.title
        const next=this.#replace(this.#history,{...s,title,model,updatedAt:now(),messages:[...s.messages,user,assistant]})
        // Reserve worst-case escaped output bytes before transmitting any user data.
        if(this.#data(next).length+MAX_REPLY_BYTES*6+4096>MAX_HISTORY_BYTES)historyFull()
        await this.#save(next)
      })
    }catch(error){
      if(this.#job===job)this.#job=undefined
      job.resolve()
      throw error
    }
    this.#publish()
    // Return acceptance before the asynchronously streamed events.
    setImmediate(()=>{void this.#run(job,key,model,messages)})
    return {accepted:true}
  }
  async #run(job,key,model,messages){
    const deadline=AbortSignal.timeout(DEADLINE),signal=AbortSignal.any([job.controller.signal,deadline])
    let output='',usage,reason,state='error'
    try{
      signal.throwIfAborted()
      const payload={model:model.modelID,messages,stream:true,thinking:{type:'enabled'},
        reasoning_effort:model.reasoningEffort,max_tokens:EFFORTS[model.reasoningEffort]}
      let response
      try{
        const pending=this.#fetch(DIRECT_ENDPOINT,{method:'POST',redirect:'error',signal,
          headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Accept':'text/event-stream'},
          body:JSON.stringify(payload)})
        // Real fetch honors its signal. Also dispose a late injected response after cancellation.
        Promise.resolve(pending).then(res=>{if(signal.aborted){try{void res.body?.cancel().catch(()=>{})}catch{}}},()=>{})
        response=await abortable(pending,signal)
      }catch{fail('Could not reach the official DeepSeek API. No automatic retry was made.')}
      if(signal.aborted){try{void response.body?.cancel().catch(()=>{})}catch{};throw abortError()}
      await streamReply(response,signal,key,delta=>{
        if(signal.aborted||this.#job!==job)return
        output+=delta
        this.#event('text',{sessionID:job.sessionID,messageID:job.messageID,delta})
      },value=>{if(!signal.aborted)usage=value})
      signal.throwIfAborted();state='complete'
    }catch(error){
      if(job.controller.signal.aborted)state='stopped'
      else if(deadline.aborted)reason='DeepSeek API request timed out.'
      else if(SAFE_FAILURES.has(error?.message)||error?.message==='Could not reach the official DeepSeek API. No automatic retry was made.')
        reason=error.message
      else reason='DeepSeek could not finish this response. No automatic retry was made.'
    }
    try{
      await this.#order(async()=>{
        const s=this.#find(this.#history,job.sessionID)
        const last=s.messages.at(-1)
        if(last?.id!==job.messageID||last.state!=='streaming')failHistory()
        const finished={...last,text:output,state:job.controller.signal.aborted?'stopped':state,...(usage?{usage}:{})}
        await this.#save(this.#replace(this.#history,{...s,updatedAt:now(),messages:[...s.messages.slice(0,-1),finished]}))
      })
    }catch{
      // The input was saved before the network call. Keep an unresolved state in memory even if final persistence fails.
      const s=this.#history?.find(x=>x.id===job.sessionID)
      if(s?.messages.at(-1)?.id===job.messageID){
        s.messages[s.messages.length-1]={...s.messages.at(-1),text:output,state:job.controller.signal.aborted?'stopped':'error',...(usage?{usage}:{})}
      }
      reason='Could not save the final Direct DeepSeek response. Your original prompt remains in local history.'
    }finally{
      if(this.#job===job)this.#job=undefined
      if(reason&&!job.controller.signal.aborted)this.#event('error',{sessionID:job.sessionID,message:reason})
      this.#event('idle',{sessionID:job.sessionID})
      this.#publish()
      job.resolve()
    }
  }
  async #usage(params){
    requirePlainChat(params,['sessionID','sessionId'])
    const id=sessionOf(params)
    return this.#order(()=>{
      const s=this.#find(this.#history,id),rows=s.messages.filter(m=>m.role==='assistant')
      const reports=rows.filter(m=>m.usage)
      if(!reports.length)return {source:'dsh',scope:'session',state:'unavailable'}
      const totals={}
      for(const row of reports)for(const k of USAGE_FIELDS)if(Object.hasOwn(row.usage,k))totals[k]=(totals[k]??0)+row.usage[k]
      return {source:'dsh',scope:'session',state:reports.length<rows.length||this.#job?.sessionID===id?'partial':'reported',...totals}
    })
  }
  async call(method,params={}){
    if(!object(params))fail('Invalid Direct DeepSeek request.')
    if(this.#closed&&method!=='status')fail('Direct DeepSeek is closed.')
    switch(method){
      case 'status':return this.#status()
      case 'start':if(this.#stopping)fail('Direct DeepSeek is still stopping.');this.#statusName='ready';return this.#publish()
      case 'stop':return this.#stop()
      case 'providers':return this.#providers()
      case 'authMethods':
        return params.providerID===DIRECT_PROVIDER_ID?[{id:'api-key',type:'api',label:'DeepSeek API key',
          inputs:[{id:'apiKey',label:'API key',secret:true,placeholder:'Enter your API key'}]}]:[]
      case 'authorize':return this.#authorize(params)
      case 'signOut':
        if(params.providerID!==DIRECT_PROVIDER_ID)fail('This provider is not available in Direct DeepSeek.')
        await this.#stop(false);return {connected:false}
      case 'cancelAuth':return {cancelled:false}
      case 'newSession':return this.#newSession(params)
      case 'renameSession':case 'archiveSession':return this.#changeSession(method,params)
      case 'exportSession':return this.#exportSession(params)
      case 'sessions':
        requirePlainChat(params,['archived'])
        if(params.archived!==undefined&&typeof params.archived!=='boolean')fail('Invalid Direct DeepSeek archive filter.')
        return this.#order(()=>this.#history.filter(s=>!!s.archived===!!params.archived).sort((a,b)=>b.updatedAt-a.updatedAt).map(viewSession))
      case 'messages':{
        requirePlainChat(params,['sessionID','sessionId'])
        const id=sessionOf(params)
        return this.#order(()=>structuredClone(this.#find(this.#history,id).messages))
      }
      case 'usage':return this.#usage(params)
      case 'permissionContext':{
        requirePlainChat(params,['sessionID','sessionId'])
        const id=sessionOf(params)
        return this.#order(()=>({sessionID:id,title:this.#find(this.#history,id).title,permissionMode:'read-only',canChange:false}))
      }
      case 'prompt':return this.#prompt(params)
      case 'abort':{
        requirePlainChat(params,['sessionID','sessionId'])
        const id=sessionOf(params),job=this.#job
        if(!job||job.sessionID!==id)return {aborted:false}
        job.controller.abort();return {aborted:true}
      }
      default:fail('This operation is not available in Direct DeepSeek chat.')
    }
  }
  async close(){this.#closed=true;await this.#stop()}
}
