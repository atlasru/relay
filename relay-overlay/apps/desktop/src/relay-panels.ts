/** Embedded Relay tools: only local files, a dedicated session per tool and exact main-frame IPC ownership. */
import { app, dialog, ipcMain, nativeTheme, session, WebContentsView,
  type BrowserWindow, type Input, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WINDOWS_TITLEBAR_HEIGHT } from './windows-layout.ts'
import { DESKTOP_IPC, type RelayWorkspaceBounds, type RelayWorkspaceEvent, type RelayWorkspaceRoute } from './ipc.ts'
import { createController } from './relay-opencode/controller.mjs'
import { runFreefall, type FreefallInput } from './relay-freefall/freefall.mjs'

const files = {
  'relay-opencode': new Map([['/index.html', 'text/html'], ['/panel.css', 'text/css'], ['/panel.mjs', 'text/javascript']]),
  'relay-freefall': new Map([['/index.html', 'text/html'], ['/panel.css', 'text/css'], ['/panel.mjs', 'text/javascript']]),
}
type Tool = Exclude<RelayWorkspaceRoute, 'workspace'>
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const page = (tool: Tool): string => `dsh-app://relay-${tool}/index.html`
const minimumSidebarWidth = 56
const theme = (): 'dark' | 'light' => nativeTheme.shouldUseDarkColors ? 'dark' : 'light'

export async function serveRelayPanel(request: Request): Promise<Response | undefined> {
  const url = new URL(request.url)
  const host = url.hostname
  if (host !== 'relay-opencode' && host !== 'relay-freefall') return undefined
  const mime = files[host].get(url.pathname)
  if (mime === undefined || url.search || request.method !== 'GET' || url.username || url.password || url.port) return new Response(null, { status: 404 })
  const content = await readFile(join(app.getAppPath(), 'renderer', 'relay', host, url.pathname.slice(1)))
  return new Response(new Uint8Array(content), { headers: { 'content-type': `${mime}; charset=utf-8`, 'content-security-policy': policy,
    'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } })
}

/** Normalize a CSS rectangle; clamp to the current native viewport after zoom, not to an arbitrary screen. */
export function relayWorkspaceBounds(value: unknown): RelayWorkspaceBounds | null {
  if (value === null) return null
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid Relay pane bounds.')
  const row = value as Record<string, unknown>
  const bounds = { x: 0, y: 0, width: 0, height: 0 }
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    const n = row[key]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 16_384) throw new Error('Invalid Relay pane bounds.')
    bounds[key] = n
  }
  if (bounds.width === 0 || bounds.height === 0) return null
  if (bounds.x < minimumSidebarWidth || (process.platform !== 'darwin' && bounds.y < WINDOWS_TITLEBAR_HEIGHT)) {
    throw new Error('Relay panes do not cover the persistent sidebar or native caption.')
  }
  return bounds
}

function send(contents: WebContents, channel: string, value: unknown): void {
  if (!contents.isDestroyed()) contents.send(channel, value)
}

function record(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('Invalid Freefall request.')
  return input as Record<string, unknown>
}
function field(input: Record<string, unknown>, key: string, max: number): string {
  const value = input[key]
  if (typeof value !== 'string' || value.length > max) throw new Error(`Invalid Freefall field: ${key}.`)
  return value
}
interface Mounted {
  readonly view: WebContentsView
  readonly ready: Promise<void>
  readonly isReady: () => boolean
  readonly deactivate: () => void
  readonly close: () => Promise<void>
}

export class RelayPanels {
  private readonly panels = new Map<Tool, Mounted>()
  private readonly sessions = new Map<Tool, Session>()
  private readonly closing = new Set<Promise<void>>()
  private owner: BrowserWindow | undefined
  private route: RelayWorkspaceRoute = 'workspace'
  private bounds: RelayWorkspaceBounds | null = null
  private attached: Mounted | undefined
  private releaseOwner: (() => void) | undefined
  private disposed = false
  private revision = 0

  bind(owner: BrowserWindow): void {
    if (this.disposed || this.owner === owner) return
    this.reset()
    this.releaseOwner?.()
    this.owner = owner
    const onVisibility = () => { this.updatePresentation() }
    const onClosed = () => { this.reset(); this.releaseOwner?.(); this.owner = undefined }
    const onRendererGone = () => { this.reset() }
    const onNavigation = (_event: Electron.Event, _url: string, inPlace: boolean, main: boolean) => {
      if (main && !inPlace) this.reset()
    }
    const onInput = (event: Electron.Event, input: Input): void => { this.keyInput(event, input) }
    const onTheme = () => {
      for (const [tool, panel] of this.panels) send(panel.view.webContents, `relay:${tool}:theme:changed`, theme())
    }
    owner.on('hide', onVisibility)
    owner.on('show', onVisibility)
    owner.on('resize', onVisibility)
    owner.on('minimize', onVisibility)
    owner.on('restore', onVisibility)
    owner.on('enter-full-screen', onVisibility)
    owner.on('leave-full-screen', onVisibility)
    owner.on('closed', onClosed)
    owner.webContents.on('did-start-navigation', onNavigation)
    owner.webContents.on('render-process-gone', onRendererGone)
    owner.webContents.on('before-input-event', onInput)
    nativeTheme.on('updated', onTheme)
    this.releaseOwner = () => {
      owner.removeListener('hide', onVisibility)
      owner.removeListener('show', onVisibility)
      owner.removeListener('resize', onVisibility)
      owner.removeListener('minimize', onVisibility)
      owner.removeListener('restore', onVisibility)
      owner.removeListener('enter-full-screen', onVisibility)
      owner.removeListener('leave-full-screen', onVisibility)
      owner.removeListener('closed', onClosed)
      owner.webContents.removeListener('did-start-navigation', onNavigation)
      owner.webContents.removeListener('render-process-gone', onRendererGone)
      owner.webContents.removeListener('before-input-event', onInput)
      nativeTheme.removeListener('updated', onTheme)
      this.releaseOwner = undefined
    }
  }

  /** Desktop menu/shortcut requests the same route as the on-screen navigation. */
  request(route: RelayWorkspaceRoute): void {
    const owner = this.owner
    if (!this.disposed && owner !== undefined && !owner.isDestroyed() && owner.webContents.getURL().startsWith('dsh-app://app/')) {
      this.publish({ kind: 'route', route })
    }
  }

  publish(event: RelayWorkspaceEvent): void {
    if (this.owner !== undefined && !this.owner.isDestroyed()) send(this.owner.webContents, DESKTOP_IPC.relayEvent, event)
  }

  /** Only the owned DSH main frame can request a finite box for a known, packaged view. */
  async show(owner: BrowserWindow, route: RelayWorkspaceRoute, bounds: RelayWorkspaceBounds | null): Promise<void> {
    if (this.disposed || owner !== this.owner || owner.isDestroyed()) return
    const revision = ++this.revision
    const entering = this.route !== route
    if (entering) this.detach()
    this.route = route
    this.bounds = bounds
    if (route === 'workspace') return
    let pane = this.panels.get(route)
    if (pane === undefined) pane = this.mount(owner, route)
    try { await pane.ready } catch (error) {
      if (this.panels.get(route) === pane) this.closePane(route)
      if (revision === this.revision && this.owner === owner) this.leaveTool()
      throw error
    }
    if (revision === this.revision && this.owner === owner && this.route === route) {
      this.updatePresentation()
      if (entering && this.attached === pane) pane.view.webContents.focus()
    }
  }

  setBounds(owner: BrowserWindow, bounds: RelayWorkspaceBounds | null): void {
    if (owner !== this.owner) return
    this.bounds = bounds
    this.updatePresentation()
  }

  /** Hide immediately when a modal/main navigation must be unobstructed. */
  leaveTool(): void {
    this.revision++
    this.detach()
    this.route = 'workspace'
    this.bounds = null
    this.request('workspace')
  }

  private keyInput(event: Electron.Event, input: Input): void {
    if (input.type !== 'keyDown' || input.isAutoRepeat || input.alt || input.shift || !(process.platform === 'darwin' ? input.meta : input.control)) return
    if (input.key !== '1' && input.key !== '2' && input.key !== '3' && input.key !== 'F6') return
    const owner = this.owner
    if (owner === undefined || owner.isDestroyed() || !owner.webContents.getURL().startsWith('dsh-app://app/')) return
    event.preventDefault()
    if (input.key === 'F6') {
      owner.webContents.focus()
    } else if (input.key === '1') {
      this.leaveTool()
      owner.webContents.focus()
    } else this.request(input.key === '2' ? 'opencode' : 'freefall')
  }

  private nativeBounds(owner: BrowserWindow): RelayWorkspaceBounds | null {
    if (this.bounds === null || !owner.isVisible() || owner.isMinimized()) return null
    const { width, height } = owner.getContentBounds()
    const zoom = owner.webContents.getZoomFactor()
    // The first-party layout provides the expanded width. Keep a second native
    // floor for the collapsed rail so no renderer-drawn pane crosses it.
    const x = Math.ceil(Math.max(minimumSidebarWidth, this.bounds.x) * zoom)
    const nativeTop = process.platform === 'darwin' && owner.isFullScreen() ? 0 : WINDOWS_TITLEBAR_HEIGHT
    const y = Math.ceil(Math.max(nativeTop, this.bounds.y) * zoom)
    const w = Math.min(width, Math.floor((this.bounds.x + this.bounds.width) * zoom)) - x
    const h = Math.min(height, Math.floor((this.bounds.y + this.bounds.height) * zoom)) - y
    return w > 0 && h > 0 ? { x, y, width: w, height: h } : null
  }

  private updatePresentation(): void {
    if (this.disposed || this.owner === undefined || this.owner.isDestroyed() || this.route === 'workspace') {
      this.detach(); return
    }
    const pane = this.panels.get(this.route)
    const bounds = this.nativeBounds(this.owner)
    if (pane === undefined || bounds === null || !pane.isReady() || pane.view.webContents.isDestroyed() || pane.view.webContents.getURL() !== page(this.route)) {
      this.detach(); return
    }
    if (this.attached !== pane) {
      this.detach()
      this.owner.contentView.addChildView(pane.view)
      this.attached = pane
    }
    pane.view.setBounds(bounds)
    pane.view.setVisible(true)
  }

  private detach(): void {
    const pane = this.attached
    this.attached = undefined
    if (pane === undefined) return
    pane.deactivate()
    pane.view.setVisible(false)
    if (this.owner !== undefined && !this.owner.isDestroyed()) this.owner.contentView.removeChildView(pane.view)
  }

  private closePane(tool: Tool): void {
    const pane = this.panels.get(tool)
    if (pane === undefined) return
    if (this.attached === pane) this.detach()
    this.panels.delete(tool)
    const closing = pane.close().finally(() => { this.closing.delete(closing) })
    this.closing.add(closing)
    void closing.catch((error: unknown) => { console.error('Could not close Relay tool.', error) })
  }

  private reset(): void {
    this.revision++
    this.detach()
    this.route = 'workspace'
    this.bounds = null
    for (const tool of [...this.panels.keys()]) this.closePane(tool)
  }

  private toolSession(tool: Tool): Session {
    const found = this.sessions.get(tool)
    if (found !== undefined) return found
    const isolated = session.fromPartition(`relay-tool-${tool}`, { cache: false })
    isolated.setPermissionCheckHandler(() => false)
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
    isolated.on('will-download', event => { event.preventDefault() })
    isolated.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'file://*/*'] }, (_request, callback) => { callback({ cancel: true }) })
    isolated.protocol.handle('dsh-app', async request => {
      const parsed = new URL(request.url)
      return parsed.hostname === `relay-${tool}` ? await serveRelayPanel(request) ?? new Response(null, { status: 404 })
        : new Response(null, { status: 404 })
    })
    this.sessions.set(tool, isolated)
    return isolated
  }

  private mount(owner: BrowserWindow, tool: Tool): Mounted {
    const url = page(tool)
    const channel = `relay:${tool}:invoke`
    const themeChannel = `relay:${tool}:theme:get`
    const eventChannel = `relay:${tool}:event`
    const view = new WebContentsView({ webPreferences: { session: this.toolSession(tool),
      preload: fileURLToPath(new URL('./preload-relay.cjs', import.meta.url)),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, devTools: false } })
    view.setVisible(false)
    const contents = view.webContents
    const blockEvent = (event: Electron.Event): void => { event.preventDefault() }
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', blockEvent)
    contents.on('will-frame-navigate', blockEvent)
    contents.on('will-redirect', blockEvent)
    contents.on('will-attach-webview', blockEvent)
    contents.on('before-input-event', (event, input) => this.keyInput(event, input))
    const controller = tool === 'opencode' ? createController((data: unknown) => send(contents, eventChannel, data)) : undefined
    let chosenRoot: string | undefined
    let freefallAbort: AbortController | undefined
    let freefallRun: Promise<unknown> | undefined
    let choosing = false
    const assertSender = (event: IpcMainInvokeEvent, visible = true): void => {
      if (this.disposed || this.owner !== owner || this.panels.get(tool)?.view !== view
        || owner.isDestroyed() || contents.isDestroyed()
        || event.sender !== contents || event.senderFrame !== contents.mainFrame
        || event.senderFrame.url !== url || (visible && this.attached?.view !== view)) throw new Error('Relay rejected the panel sender.')
    }
    ipcMain.handle(themeChannel, (event) => { assertSender(event, false); return theme() })
    ipcMain.handle(channel, async (event, action: unknown, payload: unknown) => {
      assertSender(event)
      if (controller !== undefined) {
        if (typeof action !== 'string') throw new Error('Invalid OpenCode action.')
        return controller.invoke(action, payload)
      }
      if (action === 'pick') {
        if (freefallRun !== undefined || choosing) return { accepted: false }
        choosing = true
        try {
          const response = await dialog.showOpenDialog(owner, { title: 'Select the verified Freefall 0.3.0 runtime folder',
            properties: ['openDirectory'] })
          assertSender(event)
          const picked = response.canceled ? undefined : response.filePaths[0]
          if (picked !== undefined) chosenRoot = picked
          return { accepted: picked !== undefined, label: picked === undefined ? undefined : basename(picked) }
        } finally { choosing = false }
      }
      if (action === 'stop') { freefallAbort?.abort(); return { accepted: true } }
      if (action !== 'run' || freefallRun !== undefined || choosing || chosenRoot === undefined) throw new Error('Select an installed Freefall runtime first.')
      const options = record(payload)
      if (typeof options.fixture !== 'boolean') throw new Error('Choose a Freefall preview mode.')
      const fixture = options.fixture
      const prompt = field(options, 'prompt', 2_000)
      const key = fixture ? '' : field(options, 'apiKey', 4096)
      const input: FreefallInput = { installRoot: chosenRoot, fixture, prompt, seconds: 60,
        ...fixture ? {} : { app: field(options, 'app', 128), endpoint: field(options, 'endpoint', 256), model: field(options, 'model', 128),
          ...(key ? { apiKey: key } : {}) } }
      const abort = new AbortController()
      freefallAbort = abort
      const run = runFreefall(input, { signal: abort.signal, onStatus: line => send(contents, eventChannel, String(line).slice(0, 512)),
        confirm: async (disclosure) => {
          if (abort.signal.aborted || owner.isDestroyed() || this.attached?.view !== view) return false
          const result = await dialog.showMessageBox(owner, { type: 'question', message: disclosure.preview ? 'Run the synthetic preview?' : 'Read the selected app window?',
            detail: disclosure.summary, buttons: ['Cancel', 'Run preview'], cancelId: 0, defaultId: 0, signal: abort.signal })
          return result.response === 1 && !abort.signal.aborted && !owner.isDestroyed() && this.attached?.view === view
        } })
      freefallRun = run
      try { return await run } finally { freefallAbort = undefined; freefallRun = undefined }
    })
    let loaded = false
    const mounted: Mounted = {
      view,
      ready: contents.loadURL(url).then(() => { loaded = true }),
      isReady: () => loaded,
      deactivate: () => { freefallAbort?.abort() },
      close: async () => {
        ipcMain.removeHandler(channel)
        ipcMain.removeHandler(themeChannel)
        freefallAbort?.abort()
        if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false })
        await Promise.allSettled([freefallRun, controller?.dispose()])
      },
    }
    this.panels.set(tool, mounted)
    contents.on('render-process-gone', () => {
      if (this.panels.get(tool) === mounted) {
        this.closePane(tool)
        if (this.route === tool) this.leaveTool()
      }
    })
    return mounted
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.reset()
    this.releaseOwner?.()
    this.owner = undefined
    await Promise.allSettled(this.closing)
  }
}
