/** Exact advertised provider capabilities; never invent an upstream effort or variant. */
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const validID = value => typeof value === 'string' && value.length > 0 && value.length <= 96 && !/[\p{Cc}\p{Cf}]/u.test(value) && value.trim() === value
const label = (value, fallback) => typeof value === 'string' && value.trim() ? value.replace(/[\p{Cc}\p{Cf}]/gu,' ').trim().slice(0,120) : fallback

export function dshReasoning(model) {
  const reasoning = model?.reasoning
  if (!object(reasoning) || !Array.isArray(reasoning.efforts)) return undefined
  const efforts = [], seen = new Set()
  for (const effort of reasoning.efforts) {
    if (!object(effort) || !validID(effort.id) || seen.has(effort.id)) continue
    seen.add(effort.id)
    efforts.push({id:effort.id,name:label(effort.name,effort.id)})
    if (efforts.length === 64) break
  }
  if (!efforts.length) return undefined
  return {efforts,...(seen.has(reasoning.defaultEffort) ? {defaultEffort:reasoning.defaultEffort} : {})}
}

export function dshSelection(catalog, provider, model, effort) {
  if (effort === undefined) return {provider,model}
  if (!validID(effort)) throw Error('Invalid DSH reasoning effort.')
  const group = Array.isArray(catalog?.groups) ? catalog.groups.find(g=>g?.id===provider) : undefined
  const row = Array.isArray(group?.models) ? group.models.find(m=>m?.id===model) : undefined
  if (!dshReasoning(row)?.efforts.some(x=>x.id===effort)) throw Error('This DSH model does not advertise the selected reasoning effort.')
  return {provider,model,reasoningEffort:effort}
}
export function verifyDshSelection(result, selection) {
  if (selection.reasoningEffort === undefined) return
  const actual = result?.selected
  if (actual?.provider!==selection.provider || actual.model!==selection.model || actual.reasoningEffort!==selection.reasoningEffort)
    throw Error('DSH did not confirm the requested reasoning effort. The prompt was not sent.')
}

/** Select through the pinned Harness API; an unsupported effort never reaches selectModel. */
export async function selectDshModel(rpc,sessionId,provider,model,effort) {
  const catalog=effort===undefined?undefined:await rpc('models/catalog')
  const selection=dshSelection(catalog,provider,model,effort)
  const selected=await rpc('session/selectModel',{request:{sessionId,...selection}})
  verifyDshSelection(selected,selection)
  return selection
}

export function openCodeVariants(model) {
  const variants = [], seen = new Set()
  if (!Array.isArray(model?.variants)) return undefined
  for (const v of model.variants) {
    if (!object(v) || !validID(v.id) || seen.has(v.id)) continue
    seen.add(v.id);variants.push({id:v.id})
    if (variants.length===64) break
  }
  if (!variants.length) return undefined
  const d=model?.experimental?.defaultVariant
  return {variants,...(seen.has(d)?{defaultVariant:d}:{})}
}
export function openCodeSelection(providerID, id, variant, metadata) {
  if (variant===undefined) return {providerID,id}
  if (!validID(variant)) throw Error('Invalid OpenCode model variant.')
  if (!metadata?.variants?.some(v=>v.id===variant)) throw Error('This OpenCode model does not advertise the selected variant.')
  return {providerID,id,variant}
}

export function inferenceProfile(value, engine) {
  if (value===undefined || value==='standard') return 'standard'
  if (value==='persistent' && engine==='local') return value
  throw Error('This inference profile is not available for the selected engine. For hosted models use an advertised reasoning effort or variant.')
}
