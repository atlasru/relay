/** Text chat for one user-started, authenticated llama.cpp runtime. */
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { startLocalModel } from './local-runtime.mjs'
import { FreefallError, guideFromSnapshot, normalizeVisionEndpoint } from './freefall-process.mjs'

import { projectInstruction } from './project-instructions.mjs'
import { inferenceProfile } from './inference-profiles.mjs'
import { persistentPlan, initialInference, validInference, runPersistent } from './persistent.mjs'

const MAX_PROMPT = 16000
const MAX_REPLY = 80000
const MAX_WIRE_BYTES = 4 * 1024 * 1024
const MAX_HISTORY_BYTES = 8 * 1024 * 1024
const MAX_SESSIONS = 128
const MAX_MESSAGES = 512
const knownStates = new Set(['complete','stopped','error','streaming'])
const now = () => new Date().toISOString()
const validId = value => typeof value === 'string' && /^[a-z0-9-]{1,80}$/iu.test(value)
const textLabel = (value,limit) => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu,' ').trim().slice(0,limit) : ''
const errorText = error => textLabel(error?.message,220) || 'Локальный движок не ответил.'
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function normalizedParams(value) {
  if (value === undefined || value === null) return {}
  if (!object(value)) throw new Error('Неверные параметры локального движка.')
  return value
}
function sessionID(params) {
  if (params.sessionId !== undefined && params.sessionID !== undefined && params.sessionId !== params.sessionID) {
    throw new Error('Переданы разные идентификаторы чата.')
  }
  return params.sessionId ?? params.sessionID
}
function publicSession({id,title,updatedAt,modelId,modelLabel}) {
  return {id,title,updatedAt,modelId,modelLabel}
}
function validatedHistory(value) {
  if (!object(value) || value.version !== 1 || !Array.isArray(value.sessions) || value.sessions.length > MAX_SESSIONS) throw Error()
  const found = new Set()
  return value.sessions.map(session => {
    if (!object(session) || !validId(session.id) || found.has(session.id) || !validId(session.modelId)
      || typeof session.title !== 'string' || session.title.length > 120 || typeof session.modelLabel !== 'string'
      || session.modelLabel.length > 120 || !Number.isFinite(Date.parse(session.updatedAt))
      || !Array.isArray(session.messages) || session.messages.length > MAX_MESSAGES) throw Error()
    found.add(session.id)
    const seen = new Set()
    const messages = session.messages.map(message => {
      if (!object(message) || !validId(message.id) || seen.has(message.id) || !['user','assistant'].includes(message.role)
        || typeof message.content !== 'string' || message.content.length > MAX_REPLY || !Number.isFinite(Date.parse(message.createdAt))
        || !knownStates.has(message.state)) throw Error()
      seen.add(message.id)
      const inference=message.inference===undefined?undefined:validInference(message.inference)
      if(message.inference!==undefined&&(!inference||message.role!=='assistant'))throw Error()
      return {id:message.id,role:message.role,content:message.content,createdAt:message.createdAt,
        state:message.state === 'streaming' ? 'stopped' : message.state,...(inference?{inference}:{})}
    })
    return {...publicSession(session),messages}
  })
}
function historyBeforePrompt(history, prompt, contextSize, system) {
  // Tokens vary by model; leave some room and let llama-server enforce its hard context limit.
  const budget = Math.min(64000,Math.max(800,Math.floor(contextSize * 2)))
  const result = []
  let total = prompt.length + 16 + (system ? system.length + 24 : 0)
  if (system && total > budget) throw new Error('Project instructions and prompt exceed the local model context. Shorten them or increase the GGUF context size.')
  for (let i = history.length - 2; i >= 0; i -= 2) {
    const user = history[i]
    const assistant = history[i+1]
    if (user?.role !== 'user' || assistant?.role !== 'assistant' || !assistant.content || assistant.state === 'error') continue
    const length = user.content.length + assistant.content.length + 32
    if (total + length > budget) break
    total += length
    result.unshift({role:'user',content:user.content},{role:'assistant',content:assistant.content})
  }
  return {messages:[...(system ? [{role:'system',content:system}] : []),...result,{role:'user',content:prompt}],contextTruncated:result.length < history.length}
}

function post(runtime,payload,signal) {
  return new Promise((resolve,reject) => {
    const body = Buffer.from(JSON.stringify(payload),'utf8')
    const req = request({
      host:'127.0.0.1', port:runtime.port, path:'/v1/chat/completions', method:'POST', agent:false, signal,
      headers:{Authorization:`Bearer ${runtime.apiKey}`,'Content-Type':'application/json','Content-Length':body.length,'Accept':'text/event-stream, application/json'},
    }, resolve)
    req.on('error',reject)
    // So a half-open local HTTP stream cannot pin one session forever.
    req.setTimeout(120000,() => req.destroy(new Error('Локальная модель слишком долго не отвечает.')))
    req.end(body)
  })
}

/** Parse OpenAI-compatible responses without exposing internal reasoning or executing tools. */
export async function* completionText(runtime,messages,signal,{maxTokens,onFinish}={}) {
  const limit=Math.min(2048,Math.floor(runtime.contextSize/4))
  if(maxTokens!==undefined&&(!Number.isSafeInteger(maxTokens)||maxTokens<1||maxTokens>limit))throw Error('Invalid local token limit.')
  const res = await post(runtime,{model:runtime.alias,messages,stream:true,
    max_tokens:maxTokens??limit},signal)
  const status = res.statusCode ?? 0
  if (status !== 200) {
    res.destroy()
    if (status === 400 || status === 413) throw new Error('llama-server отклонил запрос. Проверь шаблон чата и размер контекста.')
    throw new Error(`llama-server вернул HTTP ${status}.`)
  }
  const contentType = String(res.headers['content-type'] ?? '').split(';',1)[0].trim().toLowerCase()
  const decoder = new StringDecoder('utf8')
  if (contentType === 'application/json') {
    let data = ''
    let bytes = 0
    for await (const chunk of res) {
      if ((bytes += chunk.length) > MAX_WIRE_BYTES) throw new Error('Ответ локальной модели слишком большой.')
      data += decoder.write(chunk)
    }
    let response
    try { response = JSON.parse(data + decoder.end()) } catch { throw new Error('llama-server прислал непонятный ответ.') }
    if (response?.error || typeof response?.choices?.[0]?.message?.content !== 'string') throw new Error('llama-server не прислал текстовый ответ.')
    onFinish?.(response.choices[0].finish_reason)
    yield response.choices[0].message.content
    return
  }
  if (contentType !== 'text/event-stream') { res.destroy(); throw new Error('llama-server не открыл поток ответа.') }
  let bytes = 0, pending = '', fragments = [], fragmentSize = 0, terminal = false
  const flush = () => {
    if (fragments.length === 0) return ''
    const value = fragments.join('\n')
    fragments = []
    fragmentSize = 0
    if (value.trim() === '[DONE]') { terminal = true; return '' }
    let response
    try { response = JSON.parse(value) } catch { throw new Error('llama-server прислал повреждённый фрагмент ответа.') }
    if (response?.error) throw new Error('llama-server остановил генерацию с ошибкой.')
    const choice = response?.choices?.[0]
    if (choice?.finish_reason != null) { terminal = true; onFinish?.(choice.finish_reason) }
    return typeof choice?.delta?.content === 'string' ? choice.delta.content : ''
  }
  const consume = function* (text, final = false) {
    pending += text
    let separator
    while ((separator = pending.indexOf('\n')) >= 0 || (final && pending.length > 0)) {
      const line = (separator < 0 ? pending : pending.slice(0,separator)).replace(/\r$/u,'')
      pending = separator < 0 ? '' : pending.slice(separator+1)
      if (line === '') {
        const content = flush()
        if (content) yield content
        if (terminal) return
      } else if (line.startsWith('data:')) {
        const value = line.slice(5).replace(/^ /u,'')
        if ((fragmentSize += value.length) > 256 * 1024) throw new Error('Фрагмент ответа слишком большой.')
        fragments.push(value)
      }
    }
    if (pending.length > 256 * 1024) throw new Error('Фрагмент ответа слишком большой.')
    if (final) {
      const content = flush()
      if (content) yield content
    }
  }
  for await (const chunk of res) {
    if ((bytes += chunk.length) > MAX_WIRE_BYTES) throw new Error('Ответ локальной модели слишком большой.')
    yield* consume(decoder.write(chunk))
    if (terminal) return
  }
  yield* consume(decoder.end(),true)
  if (!terminal) throw new Error('Поток оборвался до завершения ответа.')
}

export class LocalEngine {
  #dir; #emit; #history; #writes = Promise.resolve(); #runtime
  #load; #stop; #current; #visionJob; #phase = 'stopped'; #error; #closed = false

  constructor({stateDir,emit = () => {}}) {
    if (typeof stateDir !== 'string' || !isAbsolute(stateDir)) throw new Error('Локальный движок требует отдельную папку данных.')
    this.#dir = stateDir
    this.#emit = emit
  }
  #event(type,data) {
    try { this.#emit({engine:'local',type,data}) } catch { /* Do not fail a generation if the transport has gone away. */ }
  }
  #status() {
    const runtime = this.#runtime
    const ready = this.#phase === 'ready' && runtime?.alive() === true
    return {ready,busy:this.#current !== undefined || this.#visionJob !== undefined || this.#phase === 'starting' || this.#phase === 'stopping',phase:this.#phase,
      ...(ready ? {modelId:runtime.modelId,label:runtime.label,vision:!!runtime.visionID} : {}),...(this.#error ? {error:this.#error} : {})}
  }
  #publish() { const status = this.#status(); this.#event('status',status); return status }
  #phaseTo(phase,error) { this.#phase = phase; this.#error = error; return this.#publish() }
  #ready() {
    if (!this.#status().ready) throw new Error('Сначала запусти локальную модель.')
    return this.#runtime
  }
  // Internal, in-process API, deliberately not reachable through call()/IPC.
  visionModels() {
    const runtime = this.#runtime
    const status = this.#status()
    if (!status.ready || !runtime.visionID) return []
    return [Object.freeze({id:runtime.visionID,label:runtime.label,source:'local',local:true,
      ready:true,busy:status.busy,destination:`http://127.0.0.1:${runtime.port}/v1/chat/completions`})]
  }
  bindVision(id) {
    const runtime = this.#runtime
    const choice = this.visionModels().find(item => item.id === id)
    if (!choice) throw new FreefallError('Эта локальная модель больше недоступна. Обнови список и выбери её заново.', 'FF_LOCAL_STALE')
    const endpoint = normalizeVisionEndpoint(`http://127.0.0.1:${runtime.port}/v1`)
    const assertAvailable = () => {
      if (this.#closed || this.#runtime !== runtime || !this.#status().ready)
        throw new FreefallError('Локальная модель остановлена или перезапущена. Выбери модель и просмотри кадр заново.', 'FF_LOCAL_STALE')
      if (this.#current || this.#visionJob)
        throw new FreefallError('Локальная модель уже отвечает. Дождись завершения или останови текущий запрос.', 'FF_LOCAL_BUSY')
    }
    assertAvailable()
    // The actual alias and the ephemeral API key stay inside this closure.
    // There is no model choice, endpoint override, shell or session on this path.
    return Object.freeze({label:choice.label,endpoint,assertAvailable,
      run:(config,frame,outerSignal) => {
        assertAvailable()
        const controller = new AbortController()
        const signal = outerSignal ? AbortSignal.any([outerSignal,controller.signal]) : controller.signal
        const job = {controller,promise:undefined}
        this.#visionJob = job
        job.promise = Promise.resolve().then(() => {
          signal.throwIfAborted()
          if (this.#runtime !== runtime || !this.#status().ready)
            throw new FreefallError('Локальная модель больше недоступна. Кадр не отправлен.', 'FF_LOCAL_STALE')
          return guideFromSnapshot({endpoint,key:runtime.apiKey,model:runtime.alias,prompt:config.prompt,
            seconds:config.seconds,maxTokens:Math.min(1400,Math.floor(runtime.contextSize/4))},frame,signal)
        }).finally(() => {
          if (this.#visionJob === job) { this.#visionJob = undefined; this.#publish() }
        })
        this.#publish()
        return job.promise
      },
    })
  }
  #state() {
    return this.#history ??= (async () => {
      const source = join(this.#dir,'history.json')
      let info
      try { info = await lstat(source) } catch (error) {
        if (error.code === 'ENOENT') return []
        throw new Error('Не удалось открыть историю Local GGUF.')
      }
      if (!info.isFile() || info.size > MAX_HISTORY_BYTES) throw new Error('Не удалось открыть историю Local GGUF. Файл не изменён.')
      try {
        const file = await open(source,'r')
        try {
          const bytes = Buffer.alloc(info.size + 1)
          const {bytesRead} = await file.read(bytes,0,bytes.length,0)
          if (bytesRead !== info.size) throw Error()
          return validatedHistory(JSON.parse(bytes.subarray(0,bytesRead).toString('utf8')))
        } finally { await file.close() }
      } catch { throw new Error('История Local GGUF повреждена. Файл не изменён.') }
    })()
  }
  #save(state) {
    const write = this.#writes.then(async () => {
      await mkdir(this.#dir,{recursive:true,mode:0o700})
      const dirInfo = await lstat(this.#dir)
      if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) throw new Error('Небезопасный путь истории Local GGUF.')
      const data = Buffer.from(JSON.stringify({version:1,sessions:state}),'utf8')
      if (data.length > MAX_HISTORY_BYTES) throw new Error('История Local GGUF достигла лимита.')
      const target = join(this.#dir,'history.json')
      const temp = join(this.#dir,`.history-${randomUUID()}.tmp`)
      try {
        const file = await open(temp,'wx',0o600)
        try { await file.writeFile(data); await file.sync() } finally { await file.close() }
        await rename(temp,target)
      } catch { throw new Error('Не удалось сохранить историю Local GGUF.') }
      finally { await rm(temp,{force:true}).catch(() => undefined) }
    })
    this.#writes = write.catch(() => undefined)
    return write
  }
  async #session(params) {
    const id = sessionID(params)
    if (!validId(id)) throw new Error('Выбери чат Local GGUF.')
    const state = await this.#state()
    const session = state.find(item => item.id === id)
    if (!session) throw new Error('Чат Local GGUF не найден.')
    return {state,session}
  }
  async #messages(params) {
    const {session} = await this.#session(params)
    let end = session.messages.length
    if (params.before != null) {
      end = session.messages.findIndex(message => message.id === params.before)
      if (end < 0) throw new Error('Граница истории Local GGUF не найдена.')
    }
    const list = []
    let bytes = 0
    for (let i = end - 1; i >= 0; i--) {
      const message = session.messages[i]
      bytes += Buffer.byteLength(JSON.stringify(message), 'utf8')
      if (list.length >= 100 || (list.length > 0 && bytes > 520000)) break
      list.unshift({...message})
    }
    return {messages:list,...(end > list.length ? {nextBefore:list[0].id} : {})}
  }
  #start(params) {
    if (this.#load || this.#stop || this.#runtime || this.#current || this.#visionJob) throw new Error('Сначала останови текущую локальную модель.')
    if (typeof params.executable !== 'string' || typeof params.modelPath !== 'string') throw new Error('Выбери llama-server и файл GGUF.')
    const controller = new AbortController()
    const operation = {controller,promise:undefined}
    this.#load = operation
    this.#phaseTo('starting')
    operation.promise = (async () => {
      try {
        const runtime = await startLocalModel({executable:params.executable,modelPath:params.modelPath,
          mmprojPath:params.mmprojPath ?? undefined,contextSize:params.contextSize,gpuLayers:params.gpuLayers,
          threads:params.threads,signal:controller.signal})
        if (controller.signal.aborted) { await runtime.stop(); return this.#status() }
        this.#runtime = runtime
        void runtime.exit.then(({code}) => {
          if (this.#runtime !== runtime) return
          this.#runtime = undefined
          if (this.#phase !== 'stopping') this.#phaseTo('error',`llama-server завершился${code == null ? '.' : ` (код ${code}).`}`)
        })
        return this.#phaseTo('ready')
      } catch (error) {
        if (controller.signal.aborted) return this.#status()
        return this.#phaseTo('error',/^([a-z-]+: |Модель: |Проектор: |Контекст: |Слои GPU: |Потоки CPU: |Время запуска: |Выбери официальный |Не удалось |llama-server )/u.test(String(error?.message))
          ? errorText(error) : 'Не удалось запустить локальную модель.')
      } finally { if (this.#load === operation) this.#load = undefined }
    })()
    return operation.promise
  }
  #shutdown() {
    if (this.#stop) return this.#stop
    if (!this.#load && !this.#runtime && !this.#current && !this.#visionJob) return Promise.resolve(this.#phaseTo('stopped'))
    this.#phaseTo('stopping')
    this.#load?.controller.abort()
    this.#current?.controller.abort()
    this.#visionJob?.controller.abort()
    this.#stop = (async () => {
      try {
        await Promise.allSettled([this.#load?.promise,this.#current?.promise,this.#visionJob?.promise])
        await this.#runtime?.stop()
        this.#runtime = undefined
        return this.#phaseTo('stopped')
      } catch (error) { return this.#phaseTo('error',errorText(error)) }
      finally { this.#stop = undefined }
    })()
    return this.#stop
  }
  async #newSession(params) {
    const runtime = this.#ready()
    const state = await this.#state()
    if (state.length >= MAX_SESSIONS) throw new Error(`Достигнут лимит в ${MAX_SESSIONS} локальных чатов.`)
    const item = {id:randomUUID(),title:textLabel(params.title,120) || 'Новый локальный чат',updatedAt:now(),
      modelId:runtime.modelId,modelLabel:runtime.label,messages:[]}
    state.push(item)
    try { await this.#save(state) } catch (error) {
      const index = state.indexOf(item)
      if (index >= 0) state.splice(index,1)
      throw error
    }
    return {session:publicSession(item)}
  }
  #prompt(params) {
    const profile=inferenceProfile(params.inferenceProfile,'local')
    if(params.model?.reasoningEffort!==undefined||params.model?.variant!==undefined)throw Error('Local GGUF uses inferenceProfile, not a hosted model variant.')
    const runtime = this.#ready()
    if (this.#current || this.#visionJob) throw new Error('Локальная модель уже отвечает.')
    if (typeof params.text !== 'string' || !params.text.trim() || params.text.length > MAX_PROMPT) {
      throw new Error(`Нужен текст до ${MAX_PROMPT} символов.`)
    }
    const input = params.text.trim()
    const system = projectInstruction(params)
    const controller = new AbortController()
    const job = {id:sessionID(params),controller,promise:undefined}
    this.#current = job
    this.#publish()
    job.promise = (async () => {
      const {state,session} = await this.#session(params)
      if (session.modelId !== runtime.modelId) throw new Error('Этот чат создан с другой GGUF-моделью. Выбери её или создай новый чат.')
      if (session.messages.length + 2 > MAX_MESSAGES) throw new Error('Этот чат достиг лимита сообщений. Создай новый.')
      const {messages,contextTruncated} = historyBeforePrompt(session.messages,input,runtime.contextSize,system)
      const plan=profile==='persistent'?persistentPlan(messages,runtime.contextSize):undefined
      if(plan&&contextTruncated)plan.contextTruncated=true
      const user = {id:randomUUID(),role:'user',content:input,createdAt:now(),state:'complete'}
      const reply = {id:randomUUID(),role:'assistant',content:'',createdAt:now(),state:'streaming',...(plan?{inference:initialInference(plan)}:{})}
      const previous = {title:session.title,updatedAt:session.updatedAt}
      if (session.messages.length === 0 && session.title === 'Новый локальный чат') session.title = textLabel(input,62) || session.title
      session.messages.push(user,reply)
      session.updatedAt = reply.createdAt
      try { await this.#save(state) } catch (error) {
        session.messages.splice(session.messages.length-2,2)
        Object.assign(session,previous)
        throw error
      }
      this.#event('message-start',{sessionId:session.id,messageId:reply.id})
      let error
      try {
        const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(600000)])
        signal.throwIfAborted()
        const append=delta=>{
          if (reply.content.length + delta.length > MAX_REPLY) throw new Error('Ответ локальной модели слишком длинный.')
          reply.content += delta
          this.#event('text-delta',{sessionId:session.id,messageId:reply.id,delta})
        }
        if(plan){
          await runPersistent({plan,signal,execute:({messages,maxTokens,signal,onFinish})=>completionText(runtime,messages,signal,{maxTokens,onFinish}),
            onDelta:append,onProgress:async inference=>{
              reply.inference=inference
              await this.#save(state)
              this.#event('inference-progress',{sessionId:session.id,messageId:reply.id,inference})
            }})
        }else for await (const delta of completionText(runtime,messages,signal))append(delta)
        if (controller.signal.aborted) reply.state = 'stopped'
        else if (!reply.content) throw new Error('Модель завершила запрос без текстового ответа.')
        else reply.state = 'complete'
      } catch (failure) {
        if (controller.signal.aborted) reply.state = 'stopped'
        else {
          reply.state = 'error'
          // Socket error details can contain a path or process information; do not expose them.
          error = ['AbortError','TimeoutError'].includes(failure?.name) ? 'Локальная модель слишком долго не отвечает.'
            : /^llama-server |^Поток |^Ответ |^Фрагмент |^Модель |^Локальная |^Persistent /u.test(String(failure?.message)) ? errorText(failure)
            : 'Соединение с локальной моделью прервалось.'
        }
      }
      session.updatedAt = now()
      try { await this.#save(state) } catch (failure) { error ??= errorText(failure) }
      const result = {message:{...reply},...((contextTruncated||plan?.contextTruncated) ? {contextTruncated:true} : {}),...(error ? {error} : {})}
      this.#event('message-end',{sessionId:session.id,...result})
      return result
    })().finally(() => { if (this.#current === job) { this.#current = undefined; this.#publish() } })
    return job.promise
  }

  async call(method,rawParams) {
    if (this.#closed) throw new Error('Локальный движок завершён.')
    const params = normalizedParams(rawParams)
    switch (method) {
      case 'status':return this.#status()
      case 'start':return this.#start(params)
      case 'stop':return this.#shutdown()
      case 'providers': {
        const status = this.#status()
        return {providers:status.ready ? [{id:'local',name:'Local GGUF',models:[{id:status.modelId,name:status.label,inferenceProfiles:this.#runtime.contextSize>=4096?['standard','persistent']:['standard']}]}] : []}
      }
      case 'sessions':return {sessions:(await this.#state()).map(publicSession).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))}
      case 'newSession':return this.#newSession(params)
      case 'messages':return this.#messages(params)
      case 'prompt':return this.#prompt(params)
      case 'abort': {
        const job = this.#current
        const id = sessionID(params)
        if (!job || (id !== undefined && job.id !== id)) return {stopped:false}
        job.controller.abort()
        return {stopped:true}
      }
      default:throw new Error('Неизвестная команда локального движка.')
    }
  }
  async close() {
    this.#closed = true
    await this.#shutdown()
    await this.#writes
  }
}
