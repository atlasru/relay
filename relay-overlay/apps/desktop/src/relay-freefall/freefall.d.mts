export interface FreefallInput {
  /** Official Freefall 0.3.0 runtime directory. Linux AppDir supported for fixture only. */
  installRoot: string;
  /** True uses a synthetic image and scripted model, never any screen. */
  fixture?: boolean;
  /** Executable name of the one app to capture, not a path. Required unless fixture. */
  app?: string;
  prompt?: string;
  /** http://127.0.0.1:PORT/v1, required for real runs. */
  endpoint?: string;
  /** OpenAI-compatible local vision model ID, required for real runs. */
  model?: string;
  /** Optional key to the selected local server, passed only to brain in memory. */
  apiKey?: string;
  seconds?: number;
}
export interface FreefallDisclosure {
  preview: boolean;
  target: string;
  destination: string;
  model: string;
  seconds: number;
  summary: string;
}
export interface FreefallResult {
  status: 'done' | 'stopped' | 'cancelled' | 'failed';
  detail: string;
  output: string;
}
export function describeFreefallRun(input: FreefallInput): Readonly<FreefallDisclosure>;
export function runFreefall(input: FreefallInput, options: {
  confirm: (disclosure: Readonly<FreefallDisclosure>) => boolean | Promise<boolean>;
  signal?: AbortSignal;
  onStatus?: (line: string) => void;
}): Promise<FreefallResult>;
export const FREEFALL_RELEASE: Readonly<{
  version: string; commit: string; windowsMsi: string;
  windowsMsiSha256: string; linuxAppImageSha256: string;
}>;
