import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerHooks } from 'node:module'
import { BrowserWindow, handlers, opened, windows, dialogs, nativeTheme } from './electron-stub.mjs'
registerHooks({resolve(specifier, context, next) {
  return specifier === 'electron' ? { url: new URL('./electron-stub.mjs', import.meta.url).href, shortCircuit: true } : next(specifier, context)
}})
const { relayDesktopState } = await import('../relay-overlay/apps/desktop/src/relay-desktop-state.ts')
const { RelayPanels, serveRelayPanel, relayWorkspaceBounds } = await import('../relay-overlay/apps/desktop/src/relay-panels.ts')
const { RelayLocalRuntime } = await import('../relay-overlay/apps/desktop/src/relay-local-runtime.ts')

const bounds = { x: 244, y: 40, width: 656, height: 680 }

const scope = async (fn) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'relay-wiring-test-')))
  try { await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

test('creates only owned paths; refuses an alias to another profile', () => scope(async (dir) => {
  const upstream = join(dir, '.dsh')
  await mkdir(upstream)
  await writeFile(join(upstream, 'sentinel'), 'unchanged')
  const state = relayDesktopState(dir)
  assert.deepEqual(state, { home: join(dir, 'Relay Desktop', 'harness'), agents: join(dir, 'Relay Desktop', 'agents'), userData: join(dir, 'Relay Desktop', 'browser') })
  const separate = join(dir, 'isolated')
  assert.deepEqual(relayDesktopState(dir, separate), { home: join(separate, 'harness'), agents: join(separate, 'agents'), userData: join(separate, 'browser') })
  assert.throws(() => relayDesktopState(dir, 'relative-path-do-not-create'), /absolute path/)
  const alias = join(dir, 'alias')
  await symlink(upstream, alias, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => relayDesktopState(dir, alias), /symbolic link/)
  assert.equal(await readFile(join(upstream, 'sentinel'), 'utf8'), 'unchanged')
}))

test('serves exactly bundled local panel files with no connections or framing', async () => {
  const res = await serveRelayPanel(new Request('dsh-app://relay-opencode/index.html'))
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-security-policy'), /connect-src 'none'.*frame-ancestors 'none'/)
  assert.equal((await serveRelayPanel(new Request('dsh-app://relay-freefall/panel.mjs'))).headers.get('content-type'), 'text/javascript; charset=utf-8')
  assert.equal((await serveRelayPanel(new Request('dsh-app://relay-opencode/index.html?other'))).status, 404)
  assert.equal((await serveRelayPanel(new Request('dsh-app://relay-opencode/../../settings.json'))).status, 404)
  assert.equal(await serveRelayPanel(new Request('dsh-app://app/')), undefined)
})

test('OpenCode panel IPC requires the exact owner main frame, closes its authority', async () => {
  const panes = new RelayPanels()
  const owner = new BrowserWindow()
  panes.bind(owner)
  await panes.show(owner, 'opencode', bounds)
  const pane = opened.at(-1), endpoint = 'relay:opencode:invoke', handle = handlers.get(endpoint)
  assert.deepEqual(owner.contentView.children, [pane])
  assert.equal(pane.opts.webPreferences.sandbox, true)
  assert.equal(pane.opts.webPreferences.session.partition, 'relay-tool-opencode')
  assert.equal(pane.opts.webPreferences.session.permissionCheck(), false)
  const denied = await pane.opts.webPreferences.session.handler(new Request('dsh-app://relay-freefall/index.html'))
  assert.equal(denied.status, 404)
  assert.deepEqual(pane.webContents.openHandler(), { action: 'deny' })
  await assert.rejects(() => handle({sender: {}, senderFrame: pane.webContents.mainFrame}, 'sessions', null), /rejected the panel sender/)
  await assert.rejects(() => handle({sender: pane.webContents, senderFrame: {url: pane.webContents.mainFrame.url}}, 'sessions', null), /rejected the panel sender/)
  const sender = { sender: pane.webContents, senderFrame: pane.webContents.mainFrame }
  const result = await handle(sender, 'sessions', null)
  assert.equal(result.ok, false)
  await panes.dispose()
  assert.equal(handlers.has(endpoint), false)
  await assert.rejects(() => handle(sender, 'sessions', null), /rejected the panel sender/)
})

test('Freefall requires a native runtime pick and rejects malformed or remote runs', async () => {
  const panes = new RelayPanels()
  const owner = new BrowserWindow()
  panes.bind(owner)
  await panes.show(owner, 'freefall', bounds)
  const pane = opened.at(-1), handle = handlers.get('relay:freefall:invoke')
  const sender = { sender: pane.webContents, senderFrame: pane.webContents.mainFrame }
  await assert.rejects(() => handle(sender, 'run', null), /runtime first/)
  dialogs.result = { canceled: false, filePaths: ['/not-a-freefall-install'] }
  assert.equal((await handle(sender, 'pick', null)).accepted, true)
  await assert.rejects(() => handle(sender, 'run', { fixture: false, app: 'notepad.exe', prompt: 'Count buttons', endpoint: 'https://example.test/v1', model: 'test', apiKey: '' }), /loopback|127\.0\.0\.1/i)
  assert.equal(dialogs.questions.length, 0)
  await panes.dispose()
})

test('local model launcher does not inherit stale model credentials or patch', async () => {
  const local = new RelayLocalRuntime({ owner: () => undefined, menuChanged() {}, async restartHost() {}, isRussian: () => false })
  assert.deepEqual(local.environment({PATH:'kept', RELAY_LOCAL_MODEL_API_KEY:'ignored', relay_local_model_patch:'ignored'}), {PATH:'kept'})
  assert.equal(local.menu()[1].enabled, false)
  await local.dispose()
  assert.equal(local.menu()[0].enabled, false)
})

test('same window navigation keeps OpenCode alive and rejects hidden invocations', async () => {
  const count = windows.length
  const owner = new BrowserWindow()
  const panes = new RelayPanels()
  panes.bind(owner)
  await panes.show(owner, 'opencode', bounds)
  const opencode = opened.at(-1)
  await panes.show(owner, 'freefall', bounds)
  const freefall = opened.at(-1)
  assert.equal(windows.length, count + 1)
  assert.deepEqual(owner.contentView.children, [freefall])
  assert.equal(opencode.visible, false)
  assert.equal(opencode.webContents.isDestroyed(), false)
  await assert.rejects(() => handlers.get('relay:opencode:invoke')({
    sender: opencode.webContents, senderFrame: opencode.webContents.mainFrame,
  }, 'sessions', null), /rejected/)
  await panes.show(owner, 'opencode', bounds)
  assert.deepEqual(owner.contentView.children, [opencode])
  owner.minimize()
  assert.deepEqual(owner.contentView.children, [])
  owner.restore()
  assert.deepEqual(owner.contentView.children, [opencode])
  panes.setBounds(owner, null)
  assert.deepEqual(owner.contentView.children, [])
  panes.setBounds(owner, bounds)
  assert.deepEqual(owner.contentView.children, [opencode])
  await panes.dispose()
  assert.deepEqual(owner.contentView.children, [])
  assert.equal(opencode.webContents.isDestroyed(), true)
  assert.equal(freefall.webContents.isDestroyed(), true)
})
test('untrusted geometry never covers chrome or extends beyond the owner', async () => {
  assert.throws(() => relayWorkspaceBounds({ ...bounds, x: 0 }), /do not cover/)
  if (process.platform !== 'darwin') assert.throws(() => relayWorkspaceBounds({ ...bounds, y: 0 }), /do not cover/)
  for (const n of [-1, Number.NaN, Number.POSITIVE_INFINITY, 3e8, '80']) {
    assert.throws(() => relayWorkspaceBounds({ ...bounds, x: n }), /Invalid Relay/)
  }
  assert.equal(relayWorkspaceBounds({ ...bounds, width: 0 }), null)
  const owner = new BrowserWindow()
  const panes = new RelayPanels()
  panes.bind(owner)
  await panes.show(owner, 'opencode', relayWorkspaceBounds({ x: 244, y: 40, width: 1600, height: 1200 }))
  const view = opened.at(-1)
  assert.deepEqual(view.bounds, { x: 244, y: 40, width: 656, height: 680 })
  panes.setBounds(owner, relayWorkspaceBounds({ x: 56, y: 40, width: 844, height: 680 }))
  assert.deepEqual(view.bounds, { x: 56, y: 40, width: 844, height: 680 })
  assert.deepEqual(owner.contentView.children, [view])
  // A privileged trusted renderer still cannot put the child over the collapsed rail.
  panes.setBounds(owner, { x: 0, y: 0, width: 900, height: 720 })
  assert.deepEqual(view.bounds, { x: 56, y: 40, width: 844, height: 680 })
  owner.size = { ...owner.size, width: 650 }
  owner.emit('resize')
  assert.deepEqual(view.bounds, { x: 56, y: 40, width: 594, height: 680 })
  await panes.dispose()
})
test('keyboard and current theme bridge work from the tool without extra authority', async () => {
  const owner = new BrowserWindow()
  const panes = new RelayPanels()
  panes.bind(owner)
  await panes.show(owner, 'opencode', bounds)
  const view = opened.at(-1)
  const sender = { sender: view.webContents, senderFrame: view.webContents.mainFrame }
  assert.equal(handlers.get('relay:opencode:theme:get')(sender), 'dark')
  nativeTheme.shouldUseDarkColors = false; nativeTheme.emit('updated')
  assert.deepEqual(view.webContents.events.at(-1), ['relay:opencode:theme:changed', 'light'])
  nativeTheme.shouldUseDarkColors = true
  let ignored = false
  view.webContents.emit('before-input-event', { preventDefault() { ignored = true } },
    { key: '1', type: 'keyDown', shift: false, alt: false, meta: process.platform === 'darwin', control: process.platform !== 'darwin' })
  assert.equal(ignored, true)
  assert.deepEqual(owner.webContents.events.at(-1), ['relay-desktop:event', { kind: 'route', route: 'workspace' }])
  assert.deepEqual(owner.contentView.children, [])
  await panes.dispose()
})
