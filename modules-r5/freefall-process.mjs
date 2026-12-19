/** Relay preview bridge to Freefall v0.3.0. Local backend only, never a model tool. */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const FREEFALL_RELEASE = Object.freeze({
  version: '0.3.0',
  commit: '8fc22dd0255aebf05d1aa777dd2920ebdcdd472a',
  windowsMsi: 'https://github.com/walidboulanouar/freefall/releases/download/v0.3.0/Freefall-windows-x64.msi',
  windowsMsiSha256: '3d8e58fe9de50db96f83176f8855cac56ed002b3a0c885660820832f03c96da9',
  linuxAppImageSha256: '40750bd353c954faa61611cdf4afc6e819dec972d1028a6199eb9b20e6834327',
});

export const DENIED_APP = new Set([
  'applicationframehost', 'windowsterminal', 'openconsole', 'conhost', 'cmd', 'pwsh', 'powershell', 'explorer', 'relay', 'relay-r4', 'electron', 'chatgpt', 'codex', 'credentialuibroker', 'consent', 'logonui',
]);
const ONE_LINE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
const MAX_OUTPUT = 128 * 1024;
const START_MS = 25_000;
const LINUX_CLIENT = 'd76c51113603e1d5bb229dc5f21c4b184ef1f0c267ef8293b4082238d5e334e4';

// Host the official Hub in the same shape as its clients/scripts/fake_brain.py,
// without opening an extra CLI control / MCP endpoint.
const BRAIN = [
  'import asyncio, sys',
  'from importlib.metadata import version',
  'from freefall.config import load_config',
  'from freefall.safety.egress import keep_unnamed_local',
  'from freefall.server import Hub, take_owner_token, ws_logger',
  'from websockets.asyncio.server import serve',
  'if version("freefall") != "0.3.0":',
  '    raise RuntimeError("Relay needs the official Freefall v0.3.0 runtime.")',
  'async def main():',
  '    cfg = load_config(sys.argv[1])',
  '    cfg.kept_local += keep_unnamed_local(cfg, "Relay keeps this session local")',
  '    token = take_owner_token()',
  '    if not token:',
  '        raise RuntimeError("Missing Freefall session owner")',
  '    hub = Hub(cfg, owner_token=token)',
  '    async with serve(hub.websocket, "127.0.0.1", 0, max_size=8 << 20, origins=[None], logger=ws_logger()) as server:',
  '        print("RELAY_FREEFALL_PORT " + str(server.sockets[0].getsockname()[1]), flush=True)',
  '        await asyncio.get_running_loop().run_in_executor(None, sys.stdin.read)',
  'asyncio.run(main())',
].join('\n');

function normalized(input) {
  if (!input || typeof input !== 'object') throw new Error('Freefall settings are missing.');
  const { installRoot, fixture = false, seconds = 35, apiKey } = input;
  if (typeof installRoot !== 'string' || ONE_LINE.test(installRoot) || !path.isAbsolute(installRoot)) {
    throw new Error('Choose an absolute path to the Freefall 0.3.0 runtime folder.');
  }
  if (typeof fixture !== 'boolean') throw new Error('Invalid Freefall mode.');
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 300) {
    throw new Error('Time limit must be 5–300 seconds.');
  }
  let prompt = input.prompt;
  if (fixture && (prompt == null || prompt === '')) prompt = 'Show me a dry run.';
  if (typeof prompt !== 'string' || ONE_LINE.test(prompt) || !prompt.trim() || prompt.length > 2000) {
    throw new Error('Task must be one line of 1–2,000 characters.');
  }
  prompt = prompt.trim();
  if (fixture) {
    if (input.endpoint || input.model || apiKey || input.app) {
      throw new Error('The offline demo uses a built-in fake picture, not an app or model endpoint.');
    }
    return Object.freeze({ installRoot, fixture, seconds, prompt, app: null, endpoint: null, model: 'fake:demo' });
  }
  const app = typeof input.app === 'string' ? input.app.trim().replace(/\.exe$/i, '') : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(app) || DENIED_APP.has(app.toLowerCase())) {
    throw new Error('Choose the executable name of one app, not an app host, shell, or desktop.');
  }
  const endpoint = typeof input.endpoint === 'string' ? input.endpoint.trim().replace(/\/$/, '') : '';
  const port = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/v1$/.exec(endpoint)?.[1];
  if (!port || Number(port) > 65535) throw new Error('Use a local vision server: http://127.0.0.1:PORT/v1.');
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  if (!model || model.length > 160 || ONE_LINE.test(model)) throw new Error('Choose a local vision model ID.');
  if (apiKey != null && (typeof apiKey !== 'string' || apiKey.length > 2048 || ONE_LINE.test(apiKey))) {
    throw new Error('Invalid local server key.');
  }
  return Object.freeze({ installRoot, fixture, app, prompt, endpoint, model, apiKey, seconds });
}

function disclosure(cfg) {
  return Object.freeze({
    preview: cfg.fixture, target: cfg.app ? cfg.app + '.exe' : 'Built-in fixture image',
    destination: cfg.endpoint ?? 'Nowhere outside the Freefall loopback demo',
    model: cfg.model, seconds: cfg.seconds,
    summary: cfg.fixture
      ? 'Freefall runs a canned walkthrough with a synthetic image and test model. No screen, microphone, input or API key is used.'
      : 'Freefall will send windows from the topmost running ' + cfg.app + '.exe instance, visible app text, and your task to '
        + cfg.endpoint + ' (model ' + cfg.model + ') for up to ' + cfg.seconds + ' seconds. Close sensitive views first. '
        + 'No microphone, desktop-wide capture, clicking or typing. The selected local server is responsible for what it does with its requests. '
        + 'Stop from Relay; double Esc can also stop the run from a non-elevated window.',
  });
}

export function describeFreefallRun(input) {
  return disclosure(normalized(input));
}

export async function validateFreefallRuntime(cfg) {
  const root = await realpath(cfg.installRoot);
  const win = process.platform === 'win32';
  if (!win && !(process.platform === 'linux' && cfg.fixture)) {
    throw new Error('Real Freefall capture is supported by this preview on Windows only.');
  }
  if (process.arch !== 'x64') throw new Error('This Freefall preview uses the official x64 runtime.');
  const files = await Promise.all([
    realpath(path.join(root, win ? 'bin/freefall-windows.exe' : 'usr/bin/freefall-linux')),
    realpath(path.join(root, win ? 'brain/python/python.exe' : 'python/bin/python3')),
  ]);
  for (const file of files) {
    const rel = path.relative(root, file);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !(await stat(file)).isFile()) {
      throw new Error('Freefall file resolves outside the selected runtime.');
    }
  }
  const [app, python] = files;
  if (win) {
    // Official v0.3.0 payload files, derived directly from the pinned Windows MSI.
    const expected = [
      ['bin/freefall-windows.exe', 'b1505a9db8569e5c6e1aba9f542b2ee6a3ed99a486b2d28cbab2e93aaf421c2b'],
      ['brain/python/python.exe', '7c2fc2b303a4ee3cc14cc17b47bc6e8bca98c78792edd123b846a560da44b203'],
      ['brain/python/Lib/site-packages/freefall/server/__init__.py', 'e315e2f30f4bcdd395686840a048aa738c3eeb2b77e58983f712a3d56002f87d'],
      ['brain/python/Lib/site-packages/freefall/config.py', 'dd0faaaa736b1aa4edd866f677fc778bce8ff75f656ec1a7cd08524f5bff9399'],
    ];
    for (const [file, digest] of expected) {
      const resolved = await realpath(path.join(root, file));
      const rel = path.relative(root,resolved);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !(await stat(resolved)).isFile()) {
        throw new Error('Freefall file resolves outside the selected runtime.');
      }
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(resolved)) hash.update(chunk);
      if (hash.digest('hex') !== digest) throw new Error('Required files do not match official Freefall v0.3.0.');
    }
  } else {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(app)) hash.update(chunk);
    if (hash.digest('hex') !== LINUX_CLIENT) throw new Error('This is not the pinned Linux Freefall v0.3.0 client.');
  }
  return { app, python, name: win ? 'freefall-windows.exe' : 'freefall-linux' };
}

function inheritedEnv(home) {
  const env = {};
  // No ambient proxy, model keys, script search paths, or debugger environment.
  for (const [k,v] of Object.entries(process.env)) {
    if (['WINDIR', 'SYSTEMROOT', 'SYSTEMDRIVE', 'LANG', 'LC_ALL', 'LC_CTYPE'].includes(k.toUpperCase())) env[k] = v;
  }
  return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home, TMPDIR: home };
}

function startChild(exec, args, cwd, env, inputPipe = false) {
  const child = spawn(exec, args, {
    cwd, env, shell: false, windowsHide: true,
    stdio: [inputPipe ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
  let err = null, result = null, out = '', stderr = '';
  for (const [stream, append] of [
    [child.stdout, chunk => { out = (out + chunk).slice(-MAX_OUTPUT); }],
    [child.stderr, chunk => { stderr = (stderr + chunk).slice(-MAX_OUTPUT); }],
  ]) {
    stream.setEncoding('utf8');
    stream.on('data', append);
  }
  child.stdin?.on('error', () => {});
  child.on('error', e => { err = e; });
  const done = new Promise(resolve => {
    child.once('close', (code, signal) => {
      result = { code, signal, err, stdout: out, stderr };
      resolve(result);
    });
  });
  return { child, done, peek: () => result, stdout: () => out, output: () => out + stderr };
}

async function stopChild(proc) {
  if (!proc) return;
  if (!proc.peek()) {
    proc.child.stdin?.end();
    const exited = await Promise.race([proc.done.then(() => true), sleep(300).then(() => false)]);
    if (!exited) proc.child.kill();
    const killed = await Promise.race([proc.done.then(() => true), sleep(1_000).then(() => false)]);
    if (!killed) proc.child.kill('SIGKILL');
  }
  await proc.done;
}

function clean(s, secrets) {
  let text = s.replace(ANSI, '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu, '');
  for (const value of secrets) if (value) text = text.split(value).join('[redacted]');
  return text.trim().slice(-MAX_OUTPUT);
}

function brainToml(cfg, home) {
  // JSON basic strings are legal TOML strings for validated input.
  const q = JSON.stringify;
  const provider = cfg.fixture ? 'fake:demo' : 'openai-compatible:' + cfg.model;
  return [
    'provider = ' + q(provider), 'decider = "local"', 'stt = "off"', 'pointer = "off"',
    'app_notes = false', 'log_sessions = false', 'dry_run = true', 'confirmations = true',
    'drive_allowed = false', 'ring_size = 2', 'max_turns = 12', 'max_seconds = ' + cfg.seconds + '.0',
    'data_dir = ' + q(path.join(home, 'data')), 'runs_dir = ' + q(path.join(home, 'runs')),
    ...(cfg.fixture ? [] : ['[base_urls]', '"openai-compatible" = ' + q(cfg.endpoint)]),
  ].join('\n') + '\n';
}

let running = false;

/** Starts exactly one user-approved preview; the result is text, never an action. */
export async function runFreefall(input, options) {
  const cfg = normalized(input);
  if (!options || typeof options.confirm !== 'function') throw new Error('Freefall requires a native consent prompt.');
  if (running) return { status: 'failed', detail: 'A Freefall run is already active.', output: '' };
  running = true;
  const userSignal = options.signal;
  const progress = options.onStatus ?? (() => {});
  let home, brain, client, token, timeout;
  const ctl = new AbortController();
  const abort = () => ctl.abort(userSignal.reason);
  const result = (status, detail, output = '') => ({ status, detail, output: clean(output, [token, cfg.apiKey, home]) });
  try {
    if (userSignal?.aborted) return result('stopped', 'Stopped before capture.');
    userSignal?.addEventListener('abort', abort, { once: true });
    const bin = await validateFreefallRuntime(cfg);
    if (await options.confirm(disclosure(cfg)) !== true) return result('cancelled', 'Nothing was captured.');
    if (ctl.signal.aborted) return result('stopped', 'Stopped before capture.');
    timeout = setTimeout(() => ctl.abort(new Error('Freefall time limit reached.')), START_MS + cfg.seconds * 1000 + 5000);
    progress('Starting a private Freefall session…');
    home = await mkdtemp(path.join(options.scratchRoot ?? tmpdir(), 'relay-freefall-'));
    const config = path.join(home, 'freefall.toml');
    const binDir = path.join(home, 'bin');
    await mkdir(binDir, { mode: 0o700 });
    // No adjacent brain/python: the copied client cannot start an alternative brain.
    const clientPath = path.join(binDir, bin.name);
    await copyFile(bin.app, clientPath);
    await writeFile(config, brainToml(cfg, home), { flag: 'wx', mode: 0o600 });
    token = randomBytes(32).toString('hex');
    const env = inheritedEnv(home);
    if (ctl.signal.aborted) return result('stopped', 'Stopped before capture.');
    brain = startChild(bin.python, ['-I', '-B', '-c', BRAIN, config], home, {
      ...env, FREEFALL_OWNER_TOKEN: token,
      ...(cfg.apiKey ? { OPENAI_COMPATIBLE_API_KEY: cfg.apiKey } : {}),
    }, true);
    const started = Date.now();
    let port;
    for (;;) {
      if (ctl.signal.aborted) return result('stopped', 'Stopped before capture.');
      if (brain.peek()) return result('failed', 'Freefall brain could not start.', brain.output());
      const announced = /(?:^|\n)RELAY_FREEFALL_PORT ([1-9][0-9]{0,4})\r?\n/.exec(brain.stdout())?.[1];
      if (announced && Number(announced) <= 65535) { port = announced; break; }
      if (Date.now() - started > START_MS) return result('failed', 'Freefall brain did not start in time.', brain.output());
      await sleep(100);
    }
    if (ctl.signal.aborted) return result('stopped', 'Stopped before capture.');
    const url = 'ws://127.0.0.1:' + port + '/v1/session';
    progress(cfg.fixture ? 'Running the offline demo…' : 'Planning with ' + cfg.app + '.exe; no actions are executed…');
    if (ctl.signal.aborted) return result('stopped', 'Stopped before capture.');
    if (!cfg.fixture && (typeof options.confirmTarget !== 'function' || await options.confirmTarget() !== true)) {
      return result('failed', 'The selected app changed during startup. No screen was read.');
    }
    if (ctl.signal.aborted) return result('stopped', 'Stopped before capture.');
    // --yes transfers this run's affirmative native consent, not approval of any
    // action. Both programs enforce dry run; capture only after owner proof.
    client = startChild(clientPath, ['--brain', url, '--mode', 'dry-run',
      ...(cfg.fixture ? ['--fake'] : ['--private', cfg.app, '--yes']),
      '--seconds', String(cfg.seconds), '--text', cfg.prompt],
    home, { ...env, FREEFALL_OWNER_TOKEN: token, FREEFALL_OWNER_BRAIN: url });
    const stopped = new Promise(resolve => {
      if (ctl.signal.aborted) resolve({ stop: true });
      else ctl.signal.addEventListener('abort', () => resolve({ stop: true }), { once: true });
    });
    const finished = await Promise.race([client.done, stopped, brain.done.then(() => ({ brainDied: true }))]);
    const clientOut = client.output();
    if (finished.stop) return result('stopped', 'Freefall stopped.', clientOut);
    if (finished.brainDied) return result('failed', 'Freefall brain stopped unexpectedly.', brain.output() + clientOut);
    if (finished.err || finished.code !== 0) {
      const blocked = process.platform === 'win32' && (['EPERM','EACCES'].includes(finished.err?.code) || [1073751882,1259,577].includes(finished.code));
      return result('failed', blocked ? 'Windows could not start the unsigned Freefall client. Check Windows Security; Relay does not change policy.' : 'Freefall could not finish this dry run.', brain.output() + clientOut);
    }
    if (!finished.stdout.includes('brain verified:')) {
      return result('failed', 'The client did not verify the Freefall brain.', clientOut);
    }
    if (finished.stdout.includes('stopped: Esc pressed twice')) return result('stopped', 'Freefall stopped.', clientOut);
    if (finished.stdout.includes('first capture sent no frame')) {
      return result('failed', 'Freefall could not capture that app at the start; no screen interpretation is claimed.', clientOut);
    }
    const combined = brain.output() + clientOut;
    if (/(?:^|\n)[ \t]*provider error:/iu.test(combined)) {
      return result('failed', 'The vision model did not return a usable plan. Check its endpoint, key and image support.', combined);
    }
    return result('done', 'Dry run finished. No actions were executed.', clientOut);
  } catch (e) {
    return result(ctl.signal.aborted ? 'stopped' : 'failed', clean(e instanceof Error ? e.message : String(e), [cfg.apiKey, token, home]));
  } finally {
    clearTimeout(timeout);
    userSignal?.removeEventListener('abort', abort);
    try {
      await stopChild(client);
    } finally {
      try {
        await stopChild(brain);
        if (home) {
          const scope = path.resolve(options.scratchRoot ?? tmpdir());
          const rel = path.relative(scope, path.resolve(home));
          if (/^relay-freefall-[A-Za-z0-9]+$/.test(rel)) await rm(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        }
      } finally {
        running = false;
      }
    }
  }
}
