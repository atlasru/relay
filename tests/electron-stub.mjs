import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
export const app = { getAppPath: () => resolve(import.meta.dirname, '..', 'relay-overlay/apps/desktop') }
export const handlers = new Map()
export const windows = []
export const opened = []
export const nativeTheme = new EventEmitter()
nativeTheme.shouldUseDarkColors = true
export const dialogs = { result: { canceled: true, filePaths: [] }, questions: [] }
export const dialog = {
  async showOpenDialog() { return dialogs.result },
  async showMessageBox(_owner, input) { dialogs.questions.push(input); return { response: 0 } },
}
export const ipcMain = { handle: (name, fn) => { if (handlers.has(name)) throw new Error('Duplicate handler'); handlers.set(name, fn) },
  removeHandler: (name) => { handlers.delete(name) } }
const sessions = new Map()
export const session = { fromPartition(partition) {
  if (sessions.has(partition)) return sessions.get(partition)
  const value = new EventEmitter()
  value.partition = partition
  value.protocol = { handle: (scheme, handle) => { value.scheme = scheme; value.handler = handle } }
  value.webRequest = { onBeforeRequest: (_filter, handle) => { value.request = handle } }
  value.setPermissionCheckHandler = check => { value.permissionCheck = check }
  value.setPermissionRequestHandler = check => { value.permissionRequest = check }
  sessions.set(partition, value)
  return value
} }
function contents() {
  const view = new EventEmitter()
  view.mainFrame = { url: '' }
  view.events = []
  view.setWindowOpenHandler = fn => { view.openHandler = fn }
  view.send = (...params) => { view.events.push(params) }
  view.getURL = () => view.mainFrame.url
  view.isDestroyed = () => Boolean(view.closed)
  view.getZoomFactor = () => 1
  view.focus = () => { view.focused = true }
  view.close = () => { view.closed = true; view.emit('destroyed') }
  view.loadURL = async url => { view.mainFrame.url = url }
  return view
}
export class BrowserWindow extends EventEmitter {
  constructor(opts = {}) {
    super(); this.opts = opts; this.closed = false; this.shown = true; this.minimized = false
    this.webContents = contents()
    this.webContents.mainFrame.url = 'dsh-app://app/'
    this.size = { x: 0, y: 0, width: 900, height: 720 }
    const views = []
    this.contentView = {
      children: views,
      addChildView(view) { views.push(view) },
      removeChildView(view) { const i = views.indexOf(view); if (i !== -1) views.splice(i, 1) },
    }
    windows.push(this)
  }
  isDestroyed() { return this.closed }
  isVisible() { return this.shown }
  isMinimized() { return this.minimized }
  isFullScreen() { return false }
  getContentBounds() { return this.size }
  minimize() { this.minimized = true; this.emit('minimize') }
  restore() { this.minimized = false; this.emit('restore') }
  destroy() { this.closed = true; this.emit('closed') }
}
export class WebContentsView {
  constructor(opts) { this.opts = opts; this.webContents = contents(); opened.push(this) }
  setBounds(bounds) { this.bounds = bounds }
  setVisible(visible) { this.visible = visible }
}
