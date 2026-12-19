/** Privileged channels exposed only on Relay's packaged panel documents. */
import { contextBridge, ipcRenderer } from 'electron'

const document = location.href
const channel = document === 'dsh-app://relay-opencode/index.html' ? 'opencode'
  : document === 'dsh-app://relay-freefall/index.html' ? 'freefall' : undefined
if (process.isMainFrame && channel !== undefined) {
  const name = channel === 'opencode' ? 'relayOpenCode' : 'relayFreefall'
  contextBridge.exposeInMainWorld(name, {
    getTheme: () => ipcRenderer.invoke(`relay:${channel}:theme:get`) as Promise<'dark' | 'light'>,
    subscribeTheme: (listener: (theme: 'dark' | 'light') => void) => {
      const event = `relay:${channel}:theme:changed`
      const handle = (_event: unknown, theme: 'dark' | 'light'): void => { listener(theme) }
      ipcRenderer.on(event, handle)
      return () => { ipcRenderer.off(event, handle) }
    },
    invoke: (action: unknown, payload: unknown) => ipcRenderer.invoke(`relay:${channel}:invoke`, action, payload),
    subscribe: (listener: (payload: unknown) => void) => {
      const event = `relay:${channel}:event`
      const onEvent = (_event: unknown, payload: unknown): void => { listener(payload) }
      ipcRenderer.on(event, onEvent)
      return () => { ipcRenderer.off(event, onEvent) }
    },
  })
}
