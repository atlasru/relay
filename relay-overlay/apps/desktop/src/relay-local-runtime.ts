/** Owns the GUI-selected llama-server and exposes its provider only to a child Host. */
import { BrowserWindow, dialog, type MenuItemConstructorOptions } from 'electron'
import { basename } from 'node:path'
import { startLocalModel, type RelayLocalModel } from './relay-local-model.mjs'

interface Hooks {
  owner(): BrowserWindow | undefined
  menuChanged(): void
  restartHost(): Promise<void>
  isRussian(): boolean
}

/** One local model at a time; no automatic startup, and no credentials in UI. */
export class RelayLocalRuntime {
  private model: RelayLocalModel | undefined
  private pending: Promise<void> | undefined
  private abort: AbortController | undefined
  private closing = false
  private transitioning = false
  private readonly closingSignal = new AbortController()

  /** @param hooks - UI and Host admission hooks owned by Desktop. */
  constructor(hooks: Hooks) { this.hooks = hooks }

  private readonly hooks: Hooks

  /**
   * Apply the current local model to a newly spawned Host only.
   * @param inherited - Desktop's normal launch environment.
   * @returns Environment with ephemeral provider configuration and local proxy exception.
   */
  environment(inherited: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const env = { ...inherited }
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === 'RELAY_LOCAL_MODEL_API_KEY' || key.toUpperCase() === 'RELAY_LOCAL_MODEL_PATCH') delete env[key]
    }
    if (this.model !== undefined) {
      const noProxy = [env.NO_PROXY, env.no_proxy, '127.0.0.1', 'localhost'].filter(Boolean).join(',')
      env.NO_PROXY = noProxy
      env.no_proxy = noProxy
      env.RELAY_LOCAL_MODEL_API_KEY = this.model.apiKey
      env.RELAY_LOCAL_MODEL_PATCH = this.model.patchPath
    }
    return env
  }

  /** @returns Status safe to present without exposing file paths or passwords. */
  snapshot(): { active: boolean; busy: boolean } {
    return { active: Boolean(this.model), busy: Boolean(this.pending) }
  }

  /** Start/stop only from confirmed native picks and dialogs, never from model text. */
  choose(): Promise<void> {
    return !this.model ? this.perform(() => this.start()) : Promise.resolve()
  }

  /** Stop the owned model, leaving an already running DSH task alone. */
  stopFromUi(): Promise<void> { return this.perform(() => this.stop(true)) }

  /** @returns Model setup actions for the native application menu. */
  menu(): MenuItemConstructorOptions[] {
    return [{ label: this.text('Start local GGUF…', 'Запустить локальную GGUF…'), enabled: !this.pending && !this.model && !this.closing,
      click: () => { void this.choose() } },
    { label: this.text('Stop local model', 'Остановить локальную модель'), enabled: !this.pending && Boolean(this.model) && !this.closing,
      click: () => { void this.stopFromUi() } }]
  }

  /** @returns Completion of process exit and cleanup on Desktop quit. */
  async dispose(): Promise<void> {
    this.closing = true
    this.closingSignal.abort()
    this.abort?.abort()
    if (this.transitioning) await this.pending
    await this.stop(false)
  }

  private text(en: string, ru: string): string { return this.hooks.isRussian() ? ru : en }
  private perform(action: () => Promise<void>): Promise<void> {
    if (this.pending || this.closing) return Promise.resolve()
    this.pending = action().catch(async (error: unknown) => {
      if (!this.closing) await this.notice('error', this.text('Local model unavailable', 'Локальная модель недоступна'),
        error instanceof Error ? error.message : this.text('Unknown error.', 'Неизвестная ошибка.'))
    }).finally(() => { this.pending = undefined; this.hooks.menuChanged() })
    this.hooks.menuChanged()
    return this.pending
  }

  private async pick(title: string, filters: Electron.FileFilter[]): Promise<string | undefined> {
    const owner = this.hooks.owner()
    if (!owner || owner.isDestroyed()) return undefined
    const result = await dialog.showOpenDialog(owner, { title, properties: ['openFile'], filters })
    return result.canceled ? undefined : result.filePaths[0]
  }

  private async notice(type: 'info' | 'error', message: string, detail: string): Promise<void> {
    const owner = this.hooks.owner()
    if (owner && !owner.isDestroyed()) await dialog.showMessageBox(owner, { type, message, detail, signal: this.closingSignal.signal })
  }

  private async confirm(message: string, detail: string): Promise<boolean> {
    const owner = this.hooks.owner()
    if (!owner || owner.isDestroyed() || this.closing) return false
    const { response } = await dialog.showMessageBox(owner, { type: 'question', message, detail,
      buttons: [this.text('Cancel', 'Отмена'), this.text('Continue', 'Продолжить')], cancelId: 0, defaultId: 0,
      signal: this.closingSignal.signal })
    return response === 1 && !this.closing
  }

  private async start(): Promise<void> {
    const executable = await this.pick(this.text('Select a trusted llama-server executable', 'Выбери проверенный llama-server'),
      process.platform === 'win32' ? [{ name: 'llama-server', extensions: ['exe'] }] : [{ name: 'llama-server', extensions: ['*'] }])
    if (executable === undefined || this.closing) return
    const modelPath = await this.pick(this.text('Select GGUF model', 'Выбери модель GGUF'), [{ name: 'GGUF', extensions: ['gguf'] }])
    if (modelPath === undefined || this.closing) return
    if (!await this.confirm(this.text('Run local model?', 'Запустить локальную модель?'),
      `${basename(executable)} · ${basename(modelPath)}\n${this.text('Only select software and model files you trust. Relay refreshes its engine when ready.', 'Выбирай только проверенные файлы. Relay перезапустит движок после подготовки локального сервера.')}`)) return
    this.abort = new AbortController()
    this.transitioning = true
    try {
      const model = await startLocalModel({ executable, modelPath, signal: this.abort.signal })
      this.model = model
      try { await this.hooks.restartHost() } catch (error) {
        this.model = undefined
        await model.stop()
        throw error
      }
      if (this.closing) return
      this.hooks.menuChanged()
      void model.exit.then(() => {
        if (this.model !== model || this.closing) return
        this.hooks.menuChanged()
        // Keep this dead provider's overlay intact until Host refresh removes the reference.
        void this.notice('error', this.text('Local model exited', 'Локальная модель завершилась'),
          this.text('Choose Stop local model to refresh the engine before starting it again.', 'Выбери остановку локальной модели, чтобы обновить движок перед повторным запуском.'))
      })
      await this.notice('info', this.text('Local model is ready', 'Локальная модель запущена'),
        this.text('Choose the Relay local model in the workspace model selector.', 'Выбери локальную модель Relay в списке моделей.'))
    } finally { this.abort = undefined; this.transitioning = false }
  }

  private async stop(restart: boolean): Promise<void> {
    const model = this.model
    if (model === undefined) return
    if (restart && !await this.confirm(this.text('Stop local model?', 'Остановить локальную модель?'),
      this.text('Relay will refresh its engine. Finish any running request first.', 'Relay перезапустит движок. Сначала заверши текущие запросы.'))) return
    this.transitioning = true
    this.model = undefined
    try {
      try { if (restart) await this.hooks.restartHost() } catch (error) { this.model = model; throw error }
      await model.stop()
    } finally { this.transitioning = false }
  }
}
