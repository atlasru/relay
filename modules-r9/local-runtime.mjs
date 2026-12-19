/** Owned, explicitly selected llama.cpp child: no shell, proxy, PID reuse, or remote endpoint. */
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { access, lstat, open, realpath, stat } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { basename, dirname, extname, isAbsolute, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const HOST = '127.0.0.1'
const MAX_MODELS_BYTES = 256 * 1024
const SAFE_ENV = new Set([
  'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL',
  'CUDA_VISIBLE_DEVICES', 'HIP_VISIBLE_DEVICES', 'ROCR_VISIBLE_DEVICES', 'ONEAPI_DEVICE_SELECTOR',
])

export function boundedInt(value, fallback, min, max, label) {
  const resolved = value ?? fallback
  if (!Number.isSafeInteger(resolved) || resolved < min || resolved > max) {
    throw new Error(`${label}: целое число от ${min} до ${max}.`)
  }
  return resolved
}
function localPath(value) {
  return typeof value === 'string' && value.length <= 32768 && !/[\x00-\x1f]/u.test(value) && isAbsolute(value)
    && (process.platform !== 'win32' || (/^[a-z]:[\\/]/iu.test(value)
      && !/[<>:"|?*]/u.test(value.slice(2))))
}
async function ordinaryFile(value, label) {
  if (!localPath(value)) throw new Error(`${label}: выбери локальный файл.`)
  try {
    const normalize = input => process.platform === 'win32' ? resolve(input).toLowerCase() : resolve(input)
    const path = await realpath(value)
    // No indirection through UNC, devices, junctions or symlinks. The native picker
    // additionally checks Windows drive/reparse attributes before granting the path.
    if (!localPath(path) || normalize(path) !== normalize(value)) throw new Error('ordinary file required')
    const info = await stat(path)
    if (!info.isFile()) throw new Error('ordinary file required')
    for (let cursor = resolve(value); ; cursor = dirname(cursor)) {
      if ((await lstat(cursor)).isSymbolicLink()) throw new Error('local files only')
      if (dirname(cursor) === cursor) break
    }
    return {path,info}
  } catch { throw new Error(`${label}: не удалось открыть локальный файл.`) }
}
async function ggufFile(value, label) {
  const {path,info} = await ordinaryFile(value, label)
  if (extname(path).toLowerCase() !== '.gguf') throw new Error(`${label}: нужен файл .gguf.`)
  let valid
  try {
    const file = await open(path, 'r')
    try {
      const signature = Buffer.alloc(4)
      const {bytesRead} = await file.read(signature, 0, signature.length, 0)
      valid = bytesRead === 4 && signature.toString('ascii') === 'GGUF'
    } finally { await file.close() }
  } catch { throw new Error(`${label}: не удалось прочитать GGUF.`) }
  if (!valid) throw new Error(`${label}: в файле нет заголовка GGUF.`)
  return {path,info}
}
function ephemeralPort() {
  return new Promise((resolve,reject) => {
    const probe = createServer()
    probe.once('error', () => reject(new Error('Не удалось выделить локальный порт llama-server.')))
    probe.listen(0, HOST, () => {
      const {port} = probe.address()
      probe.close(error => error ? reject(new Error('Не удалось освободить пробный порт.')) : resolve(port))
    })
  })
}
function childEnvironment(apiKey) {
  const env = {}
  for (const [k,v] of Object.entries(process.env)) if (SAFE_ENV.has(k.toUpperCase()) && v !== undefined) env[k] = v
  env.LLAMA_API_KEY = apiKey
  return env
}
function modelMetadata(port, bearer, signal, route = '/v1/models') {
  return new Promise((resolve,reject) => {
    const req = request({
      host: HOST, port, path: route, method: 'GET', agent: false, signal,
      headers: bearer === undefined ? undefined : {Authorization: `Bearer ${bearer}`},
    }, res => {
      const code = res.statusCode ?? 0
      res.on('error',reject)
      if (code !== 200 || bearer === undefined) { resolve({code}); res.destroy(); return }
      const chunks = []
      let size = 0
      res.on('data', chunk => {
        size += chunk.length
        if (size > MAX_MODELS_BYTES) res.destroy(new Error('Model catalog exceeds limit.'))
        else chunks.push(chunk)
      })
      res.on('end', () => {
        try { resolve({code,value:JSON.parse(Buffer.concat(chunks).toString('utf8'))}) }
        catch { reject(new Error('Invalid model catalog.')) }
      })
    })
    req.setTimeout(800, () => req.destroy(new Error('Model readiness request timed out.')))
    req.on('error',reject)
    req.end()
  })
}

/** A projector path alone is not proof of loaded image-to-text capability.
 * Recent llama-server exposes OpenAI-compatible model architecture; older builds
 * use /props. Never use unknown model names or runtime arguments as capabilities.
 */
function architectureVision(model) {
  const arch = model?.architecture
  if (arch === undefined) return undefined
  return Array.isArray(arch?.input_modalities) && arch.input_modalities.includes('image')
    && Array.isArray(arch?.output_modalities) && arch.output_modalities.includes('text')
}
async function imageToTextAvailable(port, apiKey, model, alias, projector, signal) {
  if (!projector) return false
  const vision = architectureVision(model)
  if (vision !== undefined) return vision
  // The scoped legacy metadata request contains no image, prompt or history.
  // /props describes the loaded model; only trust the exact random launch alias.
  const props = await modelMetadata(port,apiKey,signal,'/props').catch(() => undefined)
  return props?.code === 200 && props.value?.model_alias === alias
    && props.value?.modalities?.vision === true
}

export async function startLocalModel(options) {
  const {signal} = options
  signal?.throwIfAborted()
  const {path:executable} = await ordinaryFile(options.executable, 'llama-server')
  const exeName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
  if (basename(executable).toLowerCase() !== exeName) throw new Error(`Выбери официальный ${exeName} из llama.cpp.`)
  try { await access(executable,constants.X_OK) } catch { throw new Error('Не удалось выполнить llama-server.') }
  const model = await ggufFile(options.modelPath, 'Модель')
  const projector = options.mmprojPath === undefined ? undefined : await ggufFile(options.mmprojPath, 'Проектор')
  const contextSize = boundedInt(options.contextSize,4096,512,262144,'Контекст')
  const gpuLayers = boundedInt(options.gpuLayers,0,0,999,'Слои GPU')
  const threads = options.threads === undefined ? undefined : boundedInt(options.threads,4,1,128,'Потоки CPU')
  // Test fixtures can bound readiness separately. Public RPC never passes this option.
  const bootTimeoutMs = boundedInt(options.bootTimeoutMs,120000,100,600000,'Время запуска')
  const port = await ephemeralPort()
  signal?.throwIfAborted()
  const apiKey = randomBytes(32).toString('base64url')
  const alias = `relay-local-${randomBytes(16).toString('hex')}`
  const modelId = `relay-gguf-${createHash('sha256').update(JSON.stringify([
    model.path,model.info.size,model.info.mtimeMs,projector?.path,projector?.info.size,projector?.info.mtimeMs,
  ])).digest('hex').slice(0,20)}`
  const label = basename(model.path,extname(model.path)).replace(/[\p{Cc}\p{Cf}]/gu,'').slice(0,120) || 'Local GGUF'
  let child
  let exit
  let closed = false
  let stopPromise
  const stop = () => stopPromise ??= (async () => {
    if (child !== undefined && !closed) child.kill('SIGKILL')
    let timer
    try {
      await Promise.race([exit, new Promise((_,reject) => {
        timer = setTimeout(() => reject(new Error('llama-server не подтвердил остановку.')),5000)
      })])
    } finally { clearTimeout(timer) }
  })()
  try {
    child = spawn(executable,[
      '--host',HOST,'--port',String(port),'--model',model.path,'--alias',alias,
      '--ctx-size',String(contextSize),'--n-gpu-layers',String(gpuLayers),'--parallel','1',
      '--no-webui','--no-slots','--jinja','--offline',
      ...(threads === undefined ? [] : ['--threads',String(threads)]),
      ...(projector === undefined ? [] : ['--mmproj',projector.path]),
    ],{cwd:dirname(executable),env:childEnvironment(apiKey),windowsHide:true,shell:false,stdio:'ignore'})
    let startError
    // Both spawn errors and later failed kill signals are absorbed by the owner.
    child.on('error', () => {startError = new Error('Не удалось запустить выбранный llama-server.')})
    exit = new Promise(resolve => child.once('close',(code,termSignal) => {
      closed = true
      resolve({code,signal:termSignal})
    }))
    const deadline = AbortSignal.timeout(bootTimeoutMs)
    const gate = signal === undefined ? deadline : AbortSignal.any([signal,deadline])
    while (!gate.aborted && !closed && startError === undefined) {
      const first = await modelMetadata(port,undefined,gate).catch(() => undefined)
      if (first?.code === 200) throw new Error('llama-server не требует ключ. Relay не будет отправлять туда сообщения.')
      if (first?.code === 401) {
        const ready = await modelMetadata(port,apiKey,gate).catch(() => undefined)
        const loaded = ready?.code === 200 && Array.isArray(ready.value?.data) ?
          ready.value.data.find(item => item?.id === alias) : undefined
        if (loaded && !closed) {
          const vision = await imageToTextAvailable(port,apiKey,loaded,alias,projector,gate)
          gate.throwIfAborted()
          if (closed) break
          const handle = {port,alias,modelId,label,contextSize,exit,stop,alive:() => !closed,
            ...(vision ? {visionID:`llama-vision-${randomBytes(18).toString('hex')}`} : {})}
          Object.defineProperty(handle,'apiKey',{value:apiKey,enumerable:false})
          return Object.freeze(handle)
        }
      }
      await sleep(175,undefined,{signal:gate}).catch(() => undefined)
    }
    signal?.throwIfAborted()
    if (startError !== undefined) throw startError
    if (closed) {
      const result = await exit
      throw new Error(`llama-server завершился до загрузки модели (код ${result.code ?? result.signal ?? 'неизвестен'}). Проверь версию, GGUF и настройки GPU.`)
    }
    throw new Error('llama-server не загрузил модель за отведённое время.')
  } catch (error) {
    await stop().catch(() => undefined)
    throw error
  }
}
