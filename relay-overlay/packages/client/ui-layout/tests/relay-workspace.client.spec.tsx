// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RelayManagement, RelayNavigation, useRelayWorkspace } from '../src/client/RelayWorkspace.tsx'

function Surface() {
  const state = useRelayWorkspace()
  return <>
    {state.enabled && <aside><RelayNavigation state={state} /><RelayManagement state={state} /></aside>}
    <div ref={state.mount} data-testid="tool-seat" />
    <output data-testid="active">{state.route}</output>
  </>
}

const rect = { x: 236, y: 40, width: 1044, height: 680 }

function mockDesktop() {
  const routeListeners = new Set<(event: object) => void>()
  const fake = {
    show: vi.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
    updateBounds: vi.fn().mockResolvedValue(undefined),
    localModelState: vi.fn().mockResolvedValue(false),
    subscribe: (listener: (event: object) => void) => {
      routeListeners.add(listener)
      return () => { routeListeners.delete(listener) }
    },
    route: (route: string) => { for (const listener of routeListeners) listener({ kind: 'route', route }) },
  }
  vi.stubGlobal('dshDesktop', { relayWorkspace: fake })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    ...rect, top: 40, right: 1280, bottom: 720, left: 236, toJSON: () => ({}),
  })
  return fake
}

afterEach(() => {
  cleanup()
  document.getElementById('root')?.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Relay Desktop shell', () => {
  it('never exposes the desktop navigation in upstream web', () => {
    const view = render(<Surface />)
    expect(view.queryByRole('navigation')).toBeNull()
    expect(document.documentElement.hasAttribute('data-relay-desktop')).toBe(false)
  })

  it('opens tools beside the navigation and opens Models through shared settings', async () => {
    const bridge = mockDesktop()
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)
    const view = render(<Surface />, { container: root })
    const settings = vi.fn()
    const onOpen = (event: Event) => settings((event as CustomEvent).detail)
    document.addEventListener('relay:open-settings', onOpen)
    try {
      const openCode = view.getByRole('button', { name: 'OpenCode' })
      await act(async () => { fireEvent.click(openCode) })
      expect(bridge.show).toHaveBeenCalledWith('opencode', rect)
      expect(openCode.getAttribute('aria-current')).toBe('page')
      expect(view.getByTestId('tool-seat')).toBeTruthy()
      await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Models' })) })
      expect(bridge.show).toHaveBeenLastCalledWith('workspace', undefined)
      expect(settings).toHaveBeenCalledWith('models')
      expect(view.getByTestId('active').textContent).toBe('workspace')
    } finally {
      document.removeEventListener('relay:open-settings', onOpen)
    }
  })

  it('handles a native switch back to Workspace during a slow tool open', async () => {
    const bridge = mockDesktop()
    const slow = Promise.withResolvers<void>()
    bridge.show.mockImplementationOnce(() => slow.promise)
    const view = render(<Surface />)
    await act(async () => { fireEvent.click(view.getByRole('button', { name: 'Freefall' })) })
    expect(bridge.show).toHaveBeenCalledWith('freefall', rect)
    await act(async () => {
      bridge.route('workspace')
      slow.resolve()
    })
    expect(bridge.show).toHaveBeenLastCalledWith('workspace', undefined)
    expect(view.getByTestId('active').textContent).toBe('workspace')
  })
})
