export type OpenCodePanelEvent = { type: string; sessionID?: string } & Record<string, unknown>
export type OpenCodeInvokeResult = { ok: true; value: unknown } | { ok: false; error: string }
export declare function createController(publish: (event: OpenCodePanelEvent) => void): {
  invoke(action: string, payload?: unknown): Promise<OpenCodeInvokeResult>
  dispose(): void
}
