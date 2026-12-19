/** Relay Desktop's local model launcher joins the actual Models settings. */
import { useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import styles from './ModelsSection.module.css'

type Bridge = {
  chooseLocalModel(): Promise<void>
  stopLocalModel(): Promise<void>
  localModelState(): Promise<boolean>
  subscribe(listener: (event: { kind: string; active?: boolean; busy?: boolean }) => void): () => void
}

export function RelayLocalModel() {
  const bridge = (window as unknown as { dshDesktop?: { relayWorkspace?: Bridge } }).dshDesktop?.relayWorkspace
  const [active, setActive] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const russian = document.documentElement.lang.startsWith('ru')

  useEffect(() => {
    if (!bridge) return
    let disposed = false
    let sawEvent = false
    const unsubscribe = bridge.subscribe(event => {
      if (event.kind !== 'local-model') return
      sawEvent = true
      setActive(event.active === true)
      setBusy(event.busy === true)
    })
    void bridge.localModelState().then(current => {
      if (!disposed && !sawEvent) setActive(current)
    }).catch(() => {
      if (!disposed && !sawEvent) setFailed(true)
    })
    return () => { disposed = true; unsubscribe() }
  }, [bridge])

  if (!bridge) return null
  const copy = russian ? {
    title: 'Локальная модель',
    help: 'Выбери llama-server и GGUF. Запросы к этой модели обрабатываются на компьютере.',
    start: 'Выбрать GGUF',
    stop: 'Остановить',
    busy: 'Подождите…',
    unavailable: 'Не удалось выполнить действие с локальной моделью.',
  } : {
    title: 'Local model',
    help: 'Choose llama-server and a GGUF. This model processes prompts on your computer.',
    start: 'Choose GGUF',
    stop: 'Stop model',
    busy: 'Working…',
    unavailable: 'Could not complete the local model action.',
  }

  return (
    <section className={styles['relayLocal']} aria-label={copy.title}>
      <div>
        <h3>{copy.title} <code>GGUF</code></h3>
        <p>{copy.help}</p>
        {failed && <p role="status" className={styles['relayLocalError']}>{copy.unavailable}</p>}
      </div>
      <Button disabled={busy || pending || active === undefined} onClick={() => {
        setPending(true)
        setFailed(false)
        const job = active ? bridge.stopLocalModel() : bridge.chooseLocalModel()
        void job.catch(() => { setFailed(true) }).finally(() => { setPending(false) })
      }}>{busy || pending ? copy.busy : active ? copy.stop : copy.start}</Button>
    </section>
  )
}
