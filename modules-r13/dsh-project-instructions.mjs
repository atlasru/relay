/** DSH Host plugin, loaded only into Relay-owned presets.
 * The Relay parent sends the current project text on child IPC, scoped to the
 * Host's actual session ID. No model or user message can call this channel.
 */
export const name = 'relay-project-instructions'
export const inject = ['systemPrompt']
const PREFIX = 'deployment:persona-prefix'
const UPDATE = 'relay-r12-project-system'
const ACK = 'relay-r12-project-system-ack'
const sessions = new Map()
const validSession = id => typeof id === 'string' && /^session-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(id)
if (typeof process.send === 'function') {
  process.on('message', value => {
    if (value?.type !== UPDATE || !validSession(value.sessionID) ||
        typeof value.requestID !== 'string' || typeof value.text !== 'string' ||
        Buffer.byteLength(value.text) > 86000 || value.text.includes('\0')) return
    const id = value.sessionID
    const applied = !value.text || sessions.has(id) || sessions.size < 512
    if (applied) {
      if (value.text) sessions.set(id,value.text)
      else sessions.delete(id)
    }
    if (process.connected) process.send({type:ACK,requestID:value.requestID,applied}, () => {})
  })
}
export function apply(ctx, config) {
  // Same complete prefix, scope and tool behavior as the prior stock persona
  // plugin, plus a literal extension only inside the associated session.
  ctx.systemPrompt.section({
    name: PREFIX,
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
    complete: true, interpolate: false,
    text({session}) {
      const current = sessions.get(session?.id)
      return current ? config.prefix + '\n\n' + current : config.prefix
    },
  })
  ctx.systemPrompt.suppressRuntimeContext()
}
