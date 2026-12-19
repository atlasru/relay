/** Relay Desktop navigation. The native tool views only occupy the measured tool seat. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import css from './RelayWorkspace.module.css'

export type RelayRoute = 'workspace' | 'opencode' | 'freefall'
type Bounds = { x: number; y: number; width: number; height: number }
type DesktopEvent =
  | { kind: 'route'; route: RelayRoute }
  | { kind: 'local-model'; active: boolean; busy: boolean }

type Bridge = {
  show(route: RelayRoute, bounds?: Bounds): Promise<void>
  updateBounds(bounds: Bounds | null): Promise<void>
  chooseLocalModel(): Promise<void>
  stopLocalModel(): Promise<void>
  localModelState(): Promise<boolean>
  subscribe(listener: (event: DesktopEvent) => void): () => void
}

export function relayBridge(): Bridge | undefined {
  return (window as unknown as { dshDesktop?: { relayWorkspace?: Bridge } }).dshDesktop?.relayWorkspace
}

const ROUTES: readonly RelayRoute[] = ['workspace', 'opencode', 'freefall']
const LOCK = 'data-relay-desktop'

/** Rail and app background belong to the DSH renderer, never to the embedded tools. */
export function useRelayWorkspace() {
  const [bridge] = useState(relayBridge)
  const [route, setRoute] = useState<RelayRoute>('workspace')
  const [busy, setBusy] = useState(false)
  const [local, setLocal] = useState(false)
  const [error, setError] = useState(false)
  const [russian, setRussian] = useState(() => document.documentElement.lang.startsWith('ru'))
  const mount = useRef<HTMLDivElement>(null)
  const routeSerial = useRef<Promise<boolean>>(Promise.resolve(true))
  const routeRequest = useRef(0)
  const shown = useRef<RelayRoute>('workspace')

  const measure = useCallback((): Bounds | undefined => {
    const rect = mount.current?.getBoundingClientRect()
    if (!rect || rect.width < 1 || rect.height < 1) return undefined
    return {
      x: Math.ceil(rect.left),
      y: Math.ceil(rect.top),
      width: Math.max(1, Math.floor(rect.right) - Math.ceil(rect.left)),
      height: Math.max(1, Math.floor(rect.bottom) - Math.ceil(rect.top)),
    }
  }, [])

  const navigate = useCallback((next: RelayRoute): Promise<boolean> => {
    if (!bridge) return Promise.resolve(false)
    const id = ++routeRequest.current
    setBusy(true)
    setError(false)
    const queued = routeSerial.current.then(async () => {
      // Ctrl+1 arriving while a tool opens must still close that tool.
      if (id !== routeRequest.current) return false
      if (shown.current === next) return true
      try {
        const bounds = next === 'workspace' ? undefined : measure()
        if (next !== 'workspace' && bounds === undefined) throw new Error('Relay tool has no visible viewport')
        await bridge.show(next, bounds)
        shown.current = next
        setRoute(next)
        return true
      } catch {
        if (id === routeRequest.current) setError(true)
        return false
      }
    }).finally(() => {
      if (id === routeRequest.current) setBusy(false)
    })
    routeSerial.current = queued
    return queued
  }, [bridge, measure])

  useLayoutEffect(() => {
    if (!bridge) return
    document.documentElement.setAttribute(LOCK, '')
    return () => { document.documentElement.removeAttribute(LOCK) }
  }, [bridge])

  useEffect(() => {
    if (!bridge) return
    let disposed = false
    let sawModelEvent = false
    const root = document.documentElement
    const observer = new MutationObserver(() => { setRussian(root.lang.startsWith('ru')) })
    observer.observe(root, { attributeFilter: ['lang'] })
    const unsubscribe = bridge.subscribe(event => {
      if (event.kind === 'local-model') {
        sawModelEvent = true
        setLocal(event.active)
      } else if (event.kind === 'route' && ROUTES.includes(event.route)) {
        // Native shortcuts request navigation; only the renderer knows its viewport.
        void navigate(event.route)
      }
    })
    void bridge.localModelState().then(active => {
      if (!disposed && !sawModelEvent) setLocal(active)
    }).catch(() => {})
    return () => { disposed = true; observer.disconnect(); unsubscribe() }
  }, [bridge, navigate])

  useLayoutEffect(() => {
    if (!bridge || route === 'workspace') return
    const el = mount.current
    const root = document.getElementById('root')
    if (!el || !root) return
    let previous: string | undefined
    let frame = 0
    const update = () => {
      frame = 0
      // Native child layers are above the outer renderer. Hide the child if a
      // DSH modal or system overlay now owns keyboard interaction.
      if (shown.current === 'workspace') return
      const hasOverlay = root.hasAttribute('inert') || Array.from(document.querySelectorAll<HTMLElement>(
        '[aria-modal="true"], [role="menu"], [role="listbox"], dialog[open]',
      )).some(node => !node.closest('[inert]') && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible')
      const bounds = hasOverlay ? null : measure() ?? null
      const key = JSON.stringify(bounds)
      if (key === previous) return
      previous = key
      void bridge.updateBounds(bounds).catch(() => { previous = undefined })
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    const resize = new ResizeObserver(schedule)
    resize.observe(el)
    const modals = new MutationObserver(schedule)
    modals.observe(document.body, { childList: true, subtree: true, attributeFilter: ['inert', 'aria-modal', 'role', 'open', 'hidden'] })
    window.addEventListener('resize', schedule)
    update()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      resize.disconnect()
      modals.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [bridge, route, measure])

  const openWorkspace = useCallback(() => { void navigate('workspace') }, [navigate])

  const openSettings = useCallback(async (section?: 'models') => {
    if (!bridge) return
    // Leaving a queued native route before opening Settings prevents an in-flight child
    // from taking the focus back after the modal has acquired it.
    if (await navigate('workspace')) {
      document.dispatchEvent(new CustomEvent('relay:open-settings', { detail: section }))
    }
  }, [bridge, navigate])

  return { enabled: bridge !== undefined, route, mount, busy, local, error, russian, navigate, openWorkspace, openSettings }
}

function Glyph({ name }: { name: RelayRoute | 'models' | 'settings' }) {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'workspace' && <path d="M17.5 9.5a7.5 6.3 0 0 1-11.84 5.11L2.6 15.7l.92-3.05A5.74 5.74 0 0 1 2.5 9.5a7.5 6.3 0 0 1 15 0Z"/>}
      {name === 'opencode' && <path d="m6 6-4 4 4 4m8-8 4 4-4 4m-2-9-4 10"/>}
      {name === 'freefall' && <><path d="M2.5 5.5v-2a1 1 0 0 1 1-1h2m9 0h2a1 1 0 0 1 1 1v2m0 9v2a1 1 0 0 1-1 1h-2m-9 0h-2a1 1 0 0 1-1-1v-2"/><path d="m8 7 5 3-5 3V7Z"/></>}
      {name === 'models' && <><rect x="5" y="5" width="10" height="10" rx="2"/><rect x="8" y="8" width="4" height="4" rx=".75"/><path d="M8 2.5V5m4-2.5V5m-4 10v2.5m4-2.5v2.5M2.5 8H5m-2.5 4H5m10-4h2.5M15 12h2.5"/></>}
    </svg>
  )
}

export function RelayNavigation({ state, selectChat }: { state: ReturnType<typeof useRelayWorkspace>; selectChat?: () => void }) {
  const { route, busy, error, russian, navigate } = state
  const labels = { workspace: russian ? 'Чаты' : 'Chats', opencode: 'OpenCode', freefall: 'Freefall' }
  return (
    <nav className={css.routes} aria-label={russian ? 'Разделы Relay' : 'Relay views'}>
      {ROUTES.map(name => (
        <button key={name} type="button" className={css.route} aria-current={route === name ? 'page' : undefined}
          aria-label={labels[name]} title={labels[name]} data-relay-route={name} aria-busy={busy && route === name || undefined}
          onClick={() => { if (name === 'workspace') selectChat?.(); void navigate(name) }}>
          <Glyph name={name}/><span>{labels[name]}</span>
        </button>
      ))}
      {error && <span className={css.error} role="status">{russian ? 'Не удалось открыть раздел' : 'Could not open this view'}</span>}
    </nav>
  )
}

export function RelayManagement({ state }: { state: ReturnType<typeof useRelayWorkspace> }) {
  const { local, russian, openSettings } = state
  const label = russian ? 'Модели' : 'Models'
  return (
    <button type="button" className={css.route} aria-label={label} title={label}
      aria-haspopup="dialog" data-relay-models onClick={() => { void openSettings('models') }}>
      <Glyph name="models"/><span>{label}</span>
      {local && <i className={css.localDot} aria-label={russian ? 'Локальная модель запущена' : 'Local model running'}/>}
    </button>
  )
}
