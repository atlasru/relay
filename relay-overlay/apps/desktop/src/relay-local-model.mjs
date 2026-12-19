/** Relay's explicitly selected llama.cpp child: no shell, download, or external listener. */
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdtemp, open, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export const RELAY_LOCAL_MODEL_KEY_ENV = 'RELAY_LOCAL_MODEL_API_KEY'
export const RELAY_LOCAL_MODEL_PATCH_ENV = 'RELAY_LOCAL_MODEL_PATCH'
export const RELAY_LOCAL_MODEL_PROVIDER = 'relay-desktop-local'
const HOST = '127.0.0.1'
const SAFE_ENV = new Set([
  'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL',
  'CUDA_VISIBLE_DEVICES', 'HIP_VISIBLE_DEVICES', 'ROCR_VISIBLE_DEVICES', 'ONEAPI_DEVICE_SELECTOR',
])

function boundedInt(value, fallback, min, max, label) {
  const resolved = value ?? fallback
  if (!Number.isSafeInteger(resolved) || resolved < min || resolved > max) {
    throw new Error(`${label} must be an integer from ${min} to ${max}.`)
  }
  return resolved
}
function localPath(value) {
  return typeof value === 'string' && !/[\x00-\x1f]/u.test(value) && isAbsolute(value)
    && (process.platform !== 'win32' || /^[a-z]:[\\/]/iu.test(value))
}
async function ordinaryFile(value, label) {
  if (!localPath(value)) throw new Error(`${label}: select an absolute local file path.`)
  try {
    const path = await realpath(value)
    if (!localPath(path) || !(await stat(path)).isFile()) throw new Error('not a regular local file')
    return path
  } catch {
    throw new Error(`${label}: the selected file is missing or not a regular local file.`)
  }
}
async function ggufFile(value, label) {
  const path = await ordinaryFile(value, label)
  if (extname(path).toLowerCase() !== '.gguf') throw new Error(`${label}: select a .gguf file.`)
  let header
  try {
    const file = await open(path, 'r')
    try {
      const magic = Buffer.alloc(4)
      const { bytesRead } = await file.read(magic, 0, magic.length, 0)
      header = bytesRead === 4 && magic.toString('ascii') === 'GGUF'
    } finally { await file.close() }
  } catch { throw new Error(`${label}: cannot read the selected .gguf file.`) }
  if (!header) throw new Error(`${label}: the file is not GGUF.`)
  return path
}
function ephemeralPort() {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', () => reject(new Error('Cannot reserve a loopback port for llama-server.')))
    probe.listen(0, HOST, () => {
      const { port } = probe.address()
      probe.close(error => error ? reject(new Error('Cannot release the loopback test socket.')) : resolve(port))
    })
  })
}
/** Use a direct Node HTTP request: no proxy, redirect, DNS, or external URL. */
function modelsRequest(port, bearer, signal) {
  return new Promise((resolve, reject) => {
    const req = request({
      host: HOST, port, path: '/v1/models', method: 'GET', agent: false, signal,
      headers: bearer === undefined ? undefined : { Authorization: `Bearer ${bearer}` },
    }, res => {
      const code = res.statusCode ?? 0
      if (code !== 200 || bearer === undefined) {
        res.on('error', reject)
        res.destroy()
        resolve({ code })
        return
      }
      const chunks = []
      let size = 0
      res.on('error', reject)
      res.on('data', chunk => {
        size += chunk.length
        if (size > 256 * 1024) res.destroy(new Error('llama-server returned an invalid model list.'))
        else chunks.push(chunk)
      })
      res.on('end', () => {
        try {
          const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          resolve({ code, value })
        } catch { reject(new Error('llama-server returned an invalid model list.')) }
      })
    })
    req.setTimeout(800, () => req.destroy(new Error('llama-server readiness request timed out.')))
    req.on('error', reject)
    req.end()
  })
}
function safeEndpoint(port) {
  return `http://${HOST}:${port}/v1`
}
/** Cordis accepts a YAML list in JSON syntax. Only an environment reference belongs on disk. */
function providerPatch(port, modelId, modelName, contextWindow, images) {
  return [{
    insert: [{
      id: 'relay-desktop-local-provider',
      name: '@deepseek-ai/dsh-llm-pi-ai/provider',
      config: {
        provider: RELAY_LOCAL_MODEL_PROVIDER,
        displayName: 'Relay · local GGUF',
        api: 'openai-completions',
        apiKeyEnv: RELAY_LOCAL_MODEL_KEY_ENV,
        baseURL: safeEndpoint(port),
        compat: { maxTokensField: 'max_tokens', supportsDeveloperRole: false },
        models: [{ id: modelId, name: modelName, contextWindow,
          maxTokens: Math.min(1024, Math.floor(contextWindow / 4)), input: images ? ['text', 'image'] : ['text'] }],
      },
    }],
  }]
}
function childEnvironment(apiKey) {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (SAFE_ENV.has(k.toUpperCase()) && v !== undefined) env[k] = v
  }
  env.LLAMA_API_KEY = apiKey
  return env
}

export async function startLocalModel(options) {
  const { signal } = options
  signal?.throwIfAborted()
  const executable = await ordinaryFile(options.executable, 'llama-server')
  if (basename(executable).toLowerCase() !== (process.platform === 'win32' ? 'llama-server.exe' : 'llama-server')) {
    throw new Error('Select the native llama-server executable from llama.cpp.')
  }
  try { await access(executable, constants.X_OK) } catch { throw new Error('The selected llama-server is not executable.') }
  const modelPath = await ggufFile(options.modelPath, 'Model')
  const mmprojPath = options.mmprojPath === undefined ? undefined : await ggufFile(options.mmprojPath, 'Vision projector')
  const contextWindow = boundedInt(options.contextSize, 4096, 512, 262144, 'Context size')
  const gpuLayers = boundedInt(options.gpuLayers, 0, 0, 999, 'GPU layers')
  const bootTimeoutMs = boundedInt(options.bootTimeoutMs, 120_000, 100, 600_000, 'Startup timeout')
  const port = await ephemeralPort()
  signal?.throwIfAborted()
  const apiKey = randomBytes(32).toString('base64url')
  // Keep the model identity across restarts of the same selected file.
  const info = await stat(modelPath)
  const modelId = `relay-gguf-${createHash('sha256')
    .update(JSON.stringify([modelPath, info.size, info.mtimeMs, mmprojPath])).digest('hex').slice(0, 20)}`
  const modelName = basename(modelPath, extname(modelPath)).replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 96) || 'Local GGUF'
  const temp = await mkdtemp(join(tmpdir(), 'relay-local-model-'))
  const patchPath = join(temp, 'relay-local-model.patch.yml')
  let cleanup
  const clean = () => cleanup ??= rm(temp, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 })
  let child
  let nativeExit
  let nativeClosed = false
  let stopping
  const stop = () => stopping ??= (async () => {
    if (child !== undefined && !nativeClosed) child.kill('SIGKILL')
    await nativeExit
    await clean()
  })()
  try {
    await writeFile(patchPath, `${JSON.stringify(providerPatch(port, modelId, modelName, contextWindow, mmprojPath !== undefined), null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    signal?.throwIfAborted()
    child = spawn(executable, [
      '--host', HOST, '--port', String(port), '--model', modelPath, '--alias', modelId,
      '--ctx-size', String(contextWindow), '--n-gpu-layers', String(gpuLayers), '--parallel', '1',
      '--no-webui', '--no-slots', '--jinja', '--offline',
      ...(mmprojPath === undefined ? [] : ['--mmproj', mmprojPath]),
    ], {
      cwd: dirname(executable), env: childEnvironment(apiKey),
      windowsHide: true, shell: false, stdio: 'ignore',
    })
    let startError
    child.once('error', () => { startError = new Error('Could not start the selected llama-server executable.') })
    nativeExit = new Promise(resolve => {
      child.once('close', (code, termSignal) => {
        nativeClosed = true
        resolve({ code, signal: termSignal })
      })
    })
    const exit = nativeExit.then(async status => {
      await clean().catch(() => undefined)
      return status
    })
    const deadline = AbortSignal.timeout(bootTimeoutMs)
    const startupSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline])
    try {
      while (!startupSignal.aborted && !nativeClosed && startError === undefined) {
        const first = await modelsRequest(port, undefined, startupSignal).catch(() => undefined)
        if (first?.code === 200) throw new Error('Local endpoint did not require authentication. Refusing to register it.')
        if (first?.code === 401) {
          const ready = await modelsRequest(port, apiKey, startupSignal).catch(() => undefined)
          if (ready?.code === 200 && Array.isArray(ready.value?.data)
            && ready.value.data.some(model => model?.id === modelId) && !nativeClosed) {
            startupSignal.throwIfAborted()
            const handle = { baseUrl: safeEndpoint(port), modelId, patchPath, exit, stop }
            Object.defineProperty(handle, 'apiKey', { value: apiKey, enumerable: false })
            return Object.freeze(handle)
          }
        }
        await sleep(175, undefined, { signal: startupSignal }).catch(() => undefined)
      }
    } finally { signal?.throwIfAborted() }
    if (startError !== undefined) throw startError
    if (nativeClosed) {
      const result = await nativeExit
      throw new Error(`llama-server exited before the model loaded (${result.code ?? result.signal ?? 'unknown status'}). Check the server version, model, and GPU settings.`)
    }
    throw new Error('llama-server startup timed out before the selected model became ready.')
  } catch (error) {
    await stop().catch(() => undefined)
    throw error
  }
}
