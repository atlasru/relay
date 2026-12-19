export const RELAY_LOCAL_MODEL_KEY_ENV: 'RELAY_LOCAL_MODEL_API_KEY'
export const RELAY_LOCAL_MODEL_PATCH_ENV: 'RELAY_LOCAL_MODEL_PATCH'
export const RELAY_LOCAL_MODEL_PROVIDER: 'relay-desktop-local'
export interface RelayLocalModelOptions {
  executable: string
  modelPath: string
  mmprojPath?: string
  contextSize?: number
  gpuLayers?: number
  bootTimeoutMs?: number
  signal?: AbortSignal
}
export interface RelayLocalModel {
  readonly baseUrl: string
  readonly modelId: string
  /** Server-side only. Used for the Host child's environment; never display or log it. */
  readonly apiKey: string
  readonly patchPath: string
  readonly exit: Promise<{ code: number | null; signal: NodeJS.Signals | null }>
  stop(): Promise<void>
}
export function startLocalModel(options: RelayLocalModelOptions): Promise<RelayLocalModel>
