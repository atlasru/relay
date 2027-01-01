import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { lstat, mkdir, realpath, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { DshProjectTools, inspectProjectWorkspace, sameProject } from './dsh-project-files.mjs';
import { projectToolSchemas } from './dsh-project-plugin.mjs';

import { projectInstruction } from './project-instructions.mjs';
import { openCodeVariants, openCodeSelection, inferenceProfile } from './inference-profiles.mjs';

import { OPENCODE_VERSION, resolveOpenCodeRuntime, recheckOpenCodeRuntime } from "./opencode-runtime.mjs";
export { OPENCODE_VERSION }; // exact fallback bundle version, not the current runtime version
const INTEGRATIONS = ["openai", "github-copilot"];
// Deny all stock model tools. Only the exact transient client-MCP names for the
// current picked project are added, and all their operations stay in the shared
// handle-relative Relay file broker. There is no shell or generic networking.
const PERMISSIONS = Object.freeze([{ action: "*", resource: "*", effect: "deny" }]);
const PERMISSION_MODES = new Set(["read-only", "ask", "workspace"]);
const PROJECT_TOOLS = Object.freeze(projectToolSchemas.filter(tool => tool.name !== "relay_weather_get"));
const READ_TOOLS = new Set(["relay_list_files","relay_read_file"]);
const CLIENT_MCP = "/api/experimental/client-mcp";
const ENV_ALLOW = new Set([
  "systemroot", "windir", "systemdrive", "comspec", "pathext", "path", "os",
  "number_of_processors", "processor_architecture", "processor_architew6432", "programfiles",
  "programfiles(x86)", "programw6432", "commonprogramfiles", "commonprogramfiles(x86)",
  "commonprogramw6432", "programdata", "username", "userdomain", "lang", "lc_all",
]);
const MAX_JSON = 12 * 1024 * 1024;
const MAX_EVENT = 1024 * 1024;
const MAX_RUN_MS = 15 * 60_000;
const ACTIVE_ID = /^[a-zA-Z0-9:_-]{1,192}$/;
const OAUTH_ID = /^[a-zA-Z0-9_-]{1,192}$/;
const TEST_RUNTIME = Symbol("test-runtime");

class EngineError extends Error {
  constructor(message, status) { super(message); this.name = "OpenCodeError"; this.status = status; }
}
function requireValue(value, label, max) {
  if (typeof value !== "string" || !value.trim() || value.includes("\0") || value.length > max)
    throw new EngineError("Invalid " + label + ".");
  return value;
}
function asID(value, label, pattern = ACTIVE_ID) {
  if (typeof value !== "string" || !pattern.test(value)) throw new EngineError("Invalid " + label + ".");
  return value;
}
function short(value, max = 500) {
  return typeof value === "string" ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, max) : "";
}
function list(value) { return Array.isArray(value) ? value : []; }
function matchesRules(actual, expected) {
  return Array.isArray(actual) && Array.isArray(expected) && actual.length===expected.length &&
    expected.every((p,i)=>p.action===actual[i]?.action && p.resource===actual[i]?.resource && p.effect===actual[i]?.effect);
}
function activeServerSession(row) {
  const {busy,idle}=row?.time ?? {};
  return Number.isFinite(busy) && (!Number.isFinite(idle) || busy > idle);
}
function pathKey(v) {
  if (typeof v !== "string" || !isAbsolute(v)) return null;
  const path = resolve(v);
  return process.platform === "win32" ? path.toLowerCase() : path;
}
function modelKey(providerID, modelID) { return providerID + "\0" + modelID; }
function endpointError(status) {
  if (status === 401 || status === 403) return "OpenCode rejected the connection or provider authorization.";
  if (status === 409) return "OpenCode already has work pending for this session.";
  if (status === 404) return "That OpenCode resource is no longer available.";
  return "OpenCode returned HTTP " + status + ".";
}

export function allowedAuthURL(integrationID, raw) {
  if (typeof raw !== "string" || raw.length > 10000 || /[\u0000-\u0020\\\u007f]/u.test(raw))
    throw new EngineError("OpenCode did not provide a valid authorization URL.");
  let target;
  try { target = new URL(raw); } catch { throw new EngineError("Invalid authorization URL."); }
  const route = target.pathname;
  const allowed = integrationID === "github-copilot"
    ? target.hostname === "github.com" && /^\/login\/device\/?$/.test(route)
    : integrationID === "openai" && target.hostname === "auth.openai.com" && ["/api/accounts/authorize", "/oauth/authorize", "/codex/device"].includes(route);
  if (!allowed || target.protocol !== "https:" || target.username || target.password || target.port)
    throw new EngineError("OpenCode proposed an unexpected authorization site.");
  return target.href;
}
async function ownedChild(root, name) {
  const full = join(root, name);
  await mkdir(full, { recursive: false, mode: 0o700 }).catch(e => { if (e.code !== "EEXIST") throw e; });
  const stat = await lstat(full);
  const actual = await realpath(full);
  if (!stat.isDirectory() || stat.isSymbolicLink() || relative(root, actual) !== name)
    throw new EngineError("OpenCode data directory is not isolated.");
  return actual;
}
async function stateFolders(stateDir) {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  if ((await lstat(stateDir)).isSymbolicLink()) throw new EngineError("OpenCode data directory cannot be redirected.");
  const root = await realpath(stateDir);
  const keys = ["home", "roaming", "local", "config", "cache", "data", "state", "tmp", "workspace"];
  return Object.fromEntries(await Promise.all(keys.map(async k => [k, await ownedChild(root, k)])));
}
function privateEnv(folders) {
  const safe = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => ENV_ALLOW.has(k.toLowerCase()) && typeof v === "string"));
  return {
    ...safe,
    HOME: folders.home, USERPROFILE: folders.home, APPDATA: folders.roaming, LOCALAPPDATA: folders.local,
    XDG_CONFIG_HOME: folders.config, XDG_CACHE_HOME: folders.cache, XDG_DATA_HOME: folders.data,
    XDG_STATE_HOME: folders.state, TEMP: folders.tmp, TMP: folders.tmp,
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0",
    OPENCODE_DISABLE_PROJECT_CONFIG: "1", OPENCODE_DISABLE_AUTOUPDATE: "1",
    GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: process.platform === "win32" ? "NUL" : "/dev/null",

  };
}
function bootURL(child, signal) {
  return new Promise((ok, no) => {
    let output = "";
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      child.off("error", onError);
      child.off("exit", onExit);
      child.stdout?.off("data", onStdout);
      if (error) no(error); else ok(value);
    };
    const onAbort = () => finish(new EngineError("OpenCode did not start before the deadline."));
    const onError = () => finish(new EngineError("Windows could not start the verified OpenCode executable."));
    const onExit = () => finish(new EngineError("OpenCode closed before it was ready."));
    const onStdout = (chunk) => {
      output = (output + chunk.toString("utf8")).slice(-4096);
      const match = /https?:\/\/127\.0\.0\.1:(\d{1,5})(?=[/\s]|$)/.exec(output);
      const port = Number(match?.[1]);
      if (port > 0 && port <= 65535) finish(null, "http://127.0.0.1:" + port);
    };
    child.stdout?.on("data", onStdout);
    child.once("error", onError);
    child.once("exit", onExit);
    if (signal.aborted) onAbort(); else signal.addEventListener("abort", onAbort, { once: true });
  });
}
async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  let listener;
  const closed = new Promise(ok => { listener = () => ok(true); child.once("exit", listener); });
  try {
    child.kill();
    if (!(await Promise.race([closed, delay(2500, false)])) && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      if (!(await Promise.race([closed, delay(2500, false)]))) throw new EngineError("OpenCode did not stop.");
    }
  } finally { child.off("exit", listener); }
}
async function readCapped(response, max = MAX_JSON) {
  if (!response.body) throw new EngineError("OpenCode returned an empty response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, text = "";
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      bytes += item.value.byteLength;
      if (bytes > max) throw new EngineError("OpenCode returned too much data.");
      text += decoder.decode(item.value, { stream: true });
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  return text + decoder.decode();
}


async function* events(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new EngineError("OpenCode event stream has no body.");
  const decoder = new TextDecoder();
  let buffer = "", data = "", eventType = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let at;
      while ((at = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, at).replace(/\r$/, "");
        buffer = buffer.slice(at + 1);
        if (!line) {
          if (data) {
            let item;
            try { item = JSON.parse(data); } catch { throw new EngineError("OpenCode sent a malformed event."); }
            if (item && typeof item === "object") yield { ...item, type: item.type ?? eventType };
          }
          data = ""; eventType = "";
        } else if (line.startsWith("data:")) data += line.slice(5).replace(/^ /, "") + "\n";
        else if (line.startsWith("event:")) eventType = line.slice(6).trim();
        if (data.length > MAX_EVENT) throw new EngineError("OpenCode event was too large.");
      }
      if (buffer.length > MAX_EVENT) throw new EngineError("OpenCode event was too large.");
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
// OpenCode V2 reports these values in /api/session/{id} and each completed
// assistant message. They are engine estimates, not provider bills or limits.
function observedUsage(x) {
  const tokens = x?.tokens;
  const counters = {
    inputTokens: tokens?.input,
    outputTokens: tokens?.output,
    reasoningTokens: tokens?.reasoning,
    cacheReadTokens: tokens?.cache?.read,
    cacheWriteTokens: tokens?.cache?.write,
  };
  const fields = Object.fromEntries(Object.entries(counters)
    .filter(([, value]) => Number.isSafeInteger(value) && value >= 0));
  if (typeof x?.cost === "number" && Number.isFinite(x.cost) && x.cost >= 0) fields.costUsd = x.cost;
  // Empty/new sessions report all-zero counters even without any provider usage.
  // A zero estimate is meaningful alongside nonzero observed counters.
  return Object.values(fields).some(value => value > 0) ? { source: "opencode", ...fields } : undefined;
}
function messageFrom(x) {
  if (!ACTIVE_ID.test(x?.id ?? "") || !["user", "assistant"].includes(x.type)) return null;
  const text = x.type === "user" ? short(x.text, 50000)
    : list(x.content).filter(c => c?.type === "text").map(c => short(c.text, 50000)).join("\n").slice(0, 100000);
  const usage = x.type === "assistant" ? observedUsage(x) : undefined;
  return { id: x.id, role: x.type, text, createdAt: Number(x.time?.created) || 0, ...(usage ? { usage } : {}) };
}
function sessionFrom(x) {
  if (!ACTIVE_ID.test(x?.id ?? "")) return null;
  return { id: x.id, title: short(x.title, 160) || "New session", updatedAt: Number(x.time?.updated) || 0 };
}
function oauthInstructions(x) {
  // Display only; never open URLs found in instructions.
  const instructions = short(x.instructions, 1200).replace(/[\u202a-\u202e\u2066-\u2069]/g, "");
  const code = /\b(?:code(?:\s+is)?(?:\s+below)?\s*[:=]?\s*|enter\s+)([A-Z0-9]{4}-[A-Z0-9]{4}|[A-Z0-9]{4}-[A-Z0-9]{5})\b/i.exec(instructions)?.[1];
  return { instructions, ...(code ? { code } : {}) };
}

export class OpenCodeEngine {
  #stateDir; #baseDir; #emit; #runtime; #version; #test; #projectTools;
  #live = null; #startPromise = null; #stopping = null; #bootAbort = null;
  #work = new Map(); #attempts = new Map(); #permissionModes = new Map(); #sessions = new Map(); #models = new Set(); #modelVariants = new Map();
  #phase = { status: "stopped" };

  constructor({ stateDir, baseDir, emit = () => {}, [TEST_RUNTIME]: test = null }) {
    if (!isAbsolute(stateDir) || !isAbsolute(baseDir)) throw new EngineError("OpenCode requires absolute private paths.");
    this.#stateDir = resolve(stateDir);
    this.#baseDir = resolve(baseDir);
    this.#emit = emit;
    this.#projectTools = new DshProjectTools((type,data)=>this.#send(type,data));
    this.#test = test;
    this.#runtime = join(dirname(dirname(fileURLToPath(import.meta.url))), "runtime", "opencode", "opencode.exe");
    this.#version = OPENCODE_VERSION;
  }
  #send(type, data) { try { this.#emit({ engine: "opencode", type, data }); } catch {} }
  #state(status, extra = {}) { this.#phase = { status, ...extra }; this.#send("status", this.#phase); return { ...this.#phase }; }

  async #start(workspace) {
    if (this.#stopping) await this.#stopping;
    if (this.#live) {
      if (workspace !== undefined && !sameProject(workspace,this.#live.binding?.workspace))
        throw new EngineError("Stop OpenCode before changing workspace folders.");
      return { ...this.#phase };
    }
    if (this.#startPromise) {
      const phase = await this.#startPromise;
      if (workspace !== undefined && !sameProject(workspace,this.#live?.binding?.workspace))
        throw new EngineError("Stop OpenCode before changing workspace folders.");
      return phase;
    }
    this.#bootAbort = new AbortController();
    const boot = this.#bootAbort;
    this.#state("starting");
    this.#startPromise = (async () => {
      let child, config;
      try {
        const folders = await stateFolders(this.#stateDir);
        const binding = workspace !== undefined
          ? await this.#inspectWorkspace(workspace) : undefined;
        const dir = binding?.workspace ?? folders.workspace;
        let candidate;
        try {
          candidate = this.#test?.exe ? { path: this.#test.exe, version: this.#test.version ?? OPENCODE_VERSION, source: "fixture" }
            : await resolveOpenCodeRuntime({ bundled: this.#runtime, scratch: folders.tmp,
              profile: process.env.RELAY_OPENCODE_DISCOVERY_PROFILE, appdata: process.env.RELAY_OPENCODE_DISCOVERY_APPDATA });
        } catch(e) { throw new EngineError(e.message); }
        this.#version = candidate.version;
        const password = randomBytes(32).toString("base64url");
        boot.signal.throwIfAborted();
        config = join(folders.tmp, "relay-opencode-" + randomUUID() + ".json");
        await writeFile(config, JSON.stringify({ update: "disable", ...this.#test?.config, permissions: PERMISSIONS }), { flag: "wx", mode: 0o600 });
        const env = { ...privateEnv(folders), ...this.#test?.env, OPENCODE_PASSWORD: password, OPENCODE_CONFIG: config };
        const args = [...(this.#test?.prefixArgs ?? []), "serve", "--hostname", "127.0.0.1", "--port", "0"];
        if (!this.#test?.exe) {
          try { await recheckOpenCodeRuntime(candidate); } catch(e) { throw new EngineError(e.message); }
        }
        boot.signal.throwIfAborted();
        child = spawn(candidate.path, args, { cwd: dir, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        // Never forward process output: it may contain model names, paths, or auth data.
        child.stderr.resume(); child.stdout.resume();
        child.on("error", () => {});
        const url = await bootURL(child, AbortSignal.any([boot.signal, AbortSignal.timeout(30000)]));
        const live = {
          child, url, config, workspace: dir, privateWorkspace: folders.workspace, binding, close: new AbortController(),
          auth: "Basic " + Buffer.from("opencode:" + password).toString("base64"),
        };
        let info;
        try { info = await this.#request(live, "/api/info", { signal: boot.signal, timeout: 5000 }); }
        catch { throw new EngineError("Relay could not verify the installed OpenCode API version or local process."); }
        if (info?.version !== this.#version || info?.pid !== child.pid || !list(info?.urls).includes(url))
          throw new EngineError("Relay could not verify its local OpenCode process or the installed version is incompatible with its API.");
        boot.signal.throwIfAborted();
        if (child.exitCode !== null || child.signalCode !== null) throw new EngineError("OpenCode closed during startup.");
        this.#live = live;
        // API readiness and project/catalog readiness differ in OpenCode V2.
        // Warm the latter without making the first Relay window wait for it.
        live.warm = this.#request(live, "/api/location", { timeout: 20_000 }).then(() => true, () => false);
        child.once("exit", () => {
          if (this.#live === live) {
            live.close.abort();
            void unlink(live.config).catch(() => {});
            this.#live = null;
            this.#clearRunState();
            this.#state("error", { message: "The local OpenCode server stopped." });
          }
        });
        return this.#state("ready", { version: this.#version, source: candidate.source, ...(candidate.fallbackReason ? {fallbackReason:candidate.fallbackReason} : {}), workspace: dir });
      } catch (e) {
        await stopChild(child).catch(() => {});
        if (config) await unlink(config).catch(() => {});
        if (!boot.signal.aborted) this.#state("error", { message: e instanceof EngineError ? e.message : "Could not start OpenCode." });
        throw e instanceof EngineError ? e : new EngineError(boot.signal.aborted ? "OpenCode startup was cancelled." : "Could not start OpenCode.");
      } finally { this.#startPromise = null; this.#bootAbort = null; }
    })();
    return this.#startPromise;
  }
  #clearRunState() {
    for (const [id,run] of this.#work) {
      run.closeProject?.();
      this.#projectTools.end(id);
      run.signal.abort();
    }
    this.#work.clear(); this.#attempts.clear(); this.#permissionModes.clear(); this.#sessions.clear(); this.#models.clear(); this.#modelVariants.clear();
  }
  async #stop() {
    if (this.#stopping) return this.#stopping;
    this.#stopping = (async () => {
      this.#bootAbort?.abort();
      await this.#startPromise?.catch(() => {});
      const live = this.#live;
      if (live) {
        await Promise.allSettled([...this.#work].map(async ([id,run])=>{
          run.closeProject?.();
          await this.#request(live, "/api/session/" + id + "/interrupt", {method:"POST",timeout:2500});
          await this.#restorePermissions(live,id,run);
        }));
        this.#live = null;
        live.close.abort();
        await stopChild(live.child);
        await unlink(live.config).catch(() => {});
      }
      this.#clearRunState();
      return this.#state("stopped");
    })();
    try { return await this.#stopping; } finally { this.#stopping = null; }
  }
  async #request(live, route, { method = "GET", body, query, signal, stream = false, timeout = 20_000, clientMcpTicket = false } = {}) {
    const u = new URL(route, live.url);
    if (u.origin !== live.url) throw new EngineError("Invalid OpenCode API address.");
    if (query) for (const [k,v] of Object.entries(query)) u.searchParams.set(k, String(v));
    const deadline = AbortSignal.timeout(timeout);
    const bounded = AbortSignal.any([live.close.signal, deadline, ...(signal ? [signal] : [])]);
    const headers = { Authorization: live.auth, Accept: stream ? "text/event-stream" : "application/json" };
    if (clientMcpTicket) headers["x-opencode-ticket"] = "1";
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetch(u, { method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error", cache: "no-store", credentials: "omit", signal: bounded });
    } catch {
      throw new EngineError(deadline.aborted ? "OpenCode did not respond in time." :
        bounded.aborted ? "OpenCode request was cancelled." : "Could not reach the local OpenCode server.");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new EngineError(endpointError(response.status), response.status);
    }
    if (response.status === 204) return null;
    const ct = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (!ct.includes(stream ? "text/event-stream" : "application/json")) {
      await response.body?.cancel().catch(() => {});
      throw new EngineError("OpenCode returned an unexpected response type.");
    }
    if (stream) return response;
    try { return JSON.parse(await readCapped(response)); }
    catch (e) { throw e instanceof EngineError ? e : new EngineError("OpenCode returned a malformed or incomplete response."); }
  }
  #getLive() {
    if (!this.#live || this.#stopping) throw new EngineError("Start the local OpenCode server first.");
    return this.#live;
  }


  async #integration(live, key) {
    if (!INTEGRATIONS.includes(key)) throw new EngineError("This provider is not supported for account sign-in.");
    await live.warm;
    const route = "/api/integration/" + key;
    for (let attempt = 0; ; attempt++) {
      try {
        const integration = (await this.#request(live, route))?.data;
        // Sign-in plugins attach after the project's initial registry is published.
        if (key !== "openai" || list(integration?.methods).some(m => m.type === "oauth") || attempt >= 5)
          return integration;
      } catch (e) {
        if (e.status !== 404 || attempt >= 5) throw e;
      }
      await delay(350 * (attempt + 1), undefined, { signal: live.close.signal });
    }
  }
  #methods(data) {
    return list(data?.methods).flatMap(m => {
      if (m?.type === "oauth" && OAUTH_ID.test(m.id ?? "")) return [{ id: m.id, label: short(m.label, 150) || m.id, type: "oauth" }];
      if (m?.type === "key" && !list(m.form).length) return [{ id: "api-key", label: short(m.label, 150) || "API key", type: "api" }];
      return [];
    });
  }
  async #providers(live) {
    await live.warm;
    const results = await Promise.all(INTEGRATIONS.map(id => this.#integration(live, id).catch(e => {
      if (e.status === 404) return null;
      throw e;
    })));
    const [providers, models] = await Promise.all([
      this.#request(live, "/api/provider"), this.#request(live, "/api/model"),
    ]);
    const active = new Map(), seen = new Set(), variants = new Map();
    for (const m of list(models?.data)) {
      if (m?.enabled === false || (m?.type && m.type !== "chat") || !ACTIVE_ID.test(m?.providerID ?? "")) continue;
      const modelID = short(m.id ?? m.modelID, 200);
      if (!modelID || /[\x00-\x1f]/.test(modelID)) continue;
      const k = modelKey(m.providerID, modelID);
      if (seen.has(k)) continue;
      seen.add(k);
      const rows = active.get(m.providerID) ?? [];
      const metadata=openCodeVariants(m);
      if(metadata)variants.set(k,metadata);
      rows.push({ id: modelID, name: short(m.name, 150) || modelID, providerID: m.providerID, ...(metadata??{}) });
      active.set(m.providerID, rows);
      if (seen.size >= 750) break;
    }
    this.#models = seen; this.#modelVariants = variants;
    const merged = new Map();
    for (const provider of list(providers?.data)) {
      if (!ACTIVE_ID.test(provider?.id ?? "") || provider.activation === "disabled") continue;
      const items = active.get(provider.id) ?? [];
      merged.set(provider.id, { id: provider.id, name: short(provider.name, 150) || provider.id,
        connected: items.length > 0, models: items });
    }
    for (const [i, id] of INTEGRATIONS.entries()) {
      const integration = results[i];
      if (!integration) continue;
      const row = merged.get(id) ?? { id, name: short(integration.name, 150) || id, connected: false, models: active.get(id) ?? [] };
      row.connected ||= list(integration.connections).some(c => c?.type === "credential" && !["expired", "error", "blocked"].includes(c.status?.type ?? c.status));
      row.authAvailable = this.#methods(integration).length > 0;
      row.oauthAvailable = this.#methods(integration).some(m => m.type === "oauth");
      merged.set(id, row);
    }
    return [...merged.values()].slice(0, 200);
  }
  async #authorize(live, p) {
    const id = p.providerID;
    const catalog = await this.#integration(live, id);
    const method = this.#methods(catalog).find(m => m.id === p.methodID);
    if (!method) throw new EngineError("This sign-in method is unavailable in the local OpenCode catalog.");
    if (method.type === "api") {
      const key = requireValue(p.inputs?.key, "API key", 8192).trim();
      await this.#request(live, "/api/integration/" + id + "/connect/key", { method: "POST", body: { key } });
      return { connected: true };
    }
    for (const [key, active] of this.#attempts) if (active.expiresAt <= Date.now()) this.#attempts.delete(key);
    if (this.#attempts.size >= 8) throw new EngineError("Finish or cancel one of the pending sign-ins first.");
    const body = { methodID: method.id };
    if (id === "github-copilot") body.answer = { deploymentType: "github.com" };
    const response = await this.#request(live, "/api/integration/" + id + "/connect/oauth", { method: "POST", body });
    const data = response?.data;
    const serverID = asID(data?.attemptID, "OpenCode sign-in attempt", OAUTH_ID);
    let url;
    try { url = allowedAuthURL(id, data.url); }
    catch (e) {
      await this.#request(live, "/api/integration/" + id + "/connect/oauth/" + serverID, { method: "DELETE" }).catch(() => {});
      throw e;
    }
    if (!["auto", "code"].includes(data.mode)) throw new EngineError("OpenCode returned an unknown sign-in mode.");
    const expiry = Number(data.time?.expires);
    const expiresAt = Number.isFinite(expiry) && expiry > Date.now() ? Math.min(expiry, Date.now() + 30 * 60_000) : Date.now() + 10 * 60_000;
    const attemptID = randomUUID();
    this.#attempts.set(attemptID, { id, serverID, expiresAt, paste: data.paste === true, mode: data.mode, submitted: false });
    return { attemptID, url, ...oauthInstructions(data), needsCode: data.mode === "code", paste: data.paste === true, expiresAt };
  }
  async #completeAuth(live, p, cancel = false) {
    const publicID = asID(p.attemptID, "Relay sign-in attempt", OAUTH_ID);
    const a = this.#attempts.get(publicID);
    if (!a) throw new EngineError("This sign-in attempt is no longer active.");
    const route = "/api/integration/" + a.id + "/connect/oauth/" + a.serverID;
    if (cancel || a.expiresAt <= Date.now()) {
      this.#attempts.delete(publicID);
      await this.#request(live, route, { method: "DELETE", timeout: 5000 }).catch(() => {});
      if (cancel) return { cancelled: true };
      throw new EngineError("The sign-in attempt expired. Start a new one.");
    }
    if (p.code !== undefined && p.code !== "" && !a.submitted) {
      if (a.mode !== "code" && !a.paste) throw new EngineError("This sign-in waits for browser approval.");
      const code = requireValue(p.code, "authorization code", 10000).trim();
      if (a.paste) {
        let callback;
        try { callback = new URL(code); } catch { throw new EngineError("Paste the callback URL shown by the provider."); }
        if (callback.protocol !== "http:" || !["localhost","127.0.0.1","[::1]"].includes(callback.hostname) ||
          callback.username || callback.password || callback.pathname !== "/auth/callback" || callback.hash)
          throw new EngineError("The callback must be OpenCode's local sign-in URL.");
      }
      a.submitted = true;
      try { await this.#request(live, route + "/complete", { method: "POST", body: { code } }); }
      catch (e) { a.submitted = false; throw e; }
    }
    const result = await this.#request(live, route);
    if (result?.data?.status === "pending") return { connected: false, pending: true };
    this.#attempts.delete(publicID);
    if (result?.data?.status === "complete") return { connected: true };
    if (result?.data?.status === "expired") throw new EngineError("The sign-in attempt expired. Start a new one.");
    throw new EngineError("The provider did not complete sign-in. Check your account and try again.");
  }
  #rememberSession(live, raw) {
    const row = sessionFrom(raw);
    const here = pathKey(raw?.location?.directory);
    if (!row || !here || here!==pathKey(live.workspace)&&here!==pathKey(live.privateWorkspace)) return null;
    const isChat=here===pathKey(live.privateWorkspace);
    this.#sessions.set(row.id, {key:here, isChat});
    return {...row,mode:isChat?"chat":"project",
      ...(isChat?{}:{workspace:live.workspace,workspaceGranted:true}),
      permissionMode:this.#permissionMode(live,row.id)};
  }
  async #listSessions(live) {
    const folders = pathKey(live.workspace)===pathKey(live.privateWorkspace) ? [live.workspace] : [live.workspace,live.privateWorkspace];
    const results = await Promise.all(folders.map(directory => this.#request(live, "/api/session",
      { query: { directory, parentID: "null", limit: 100, order: "desc" } })));
    const found = new Map();
    for (const result of results) for (const candidate of list(result?.data)) {
      const row=this.#rememberSession(live,candidate);
      if(row)found.set(row.id,row);
    }
    return [...found.values()].sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,100);
  }
  async #newSession(live, p) {
    const title = p.title === undefined || p.title === "" ? undefined : requireValue(p.title, "session title", 160).trim();
    if (p.mode!==undefined && p.mode!=="chat" && p.mode!=="project") throw new EngineError("Unknown OpenCode chat mode.");
    if (p.expectedProjectWorkspace !== undefined &&
        (p.mode === "chat" || !live.binding || !sameProject(live.binding.workspace,p.expectedProjectWorkspace)))
      throw new EngineError("OpenCode is not running in this project's folder. Restart its server in the selected folder.");
    const directory=p.mode==="chat" ? live.privateWorkspace : live.workspace;
    const result = await this.#request(live, "/api/session", { method: "POST", body: { title, permissions: PERMISSIONS,
      location: { directory } } });
    if (pathKey(result?.data?.location?.directory) !== pathKey(directory)) throw new EngineError("OpenCode did not create a session in the chosen workspace.");
    const row=this.#rememberSession(live,result?.data);
    if (!row) throw new EngineError("OpenCode did not return a valid session.");
    return row;
  }
  async #session(live, value) {
    const id = asID(value, "session ID");
    if (this.#sessions.has(id)) return id;
    const result = await this.#request(live, "/api/session/" + id);
    if (result?.data?.id !== id || !this.#rememberSession(live,result?.data))
      throw new EngineError("This session is not in the chosen workspace.");
    return id;
  }
  async #inspectWorkspace(workspace) {
    try { return await inspectProjectWorkspace(workspace,{baseDir:this.#baseDir,stateDir:this.#stateDir}); }
    catch (e) { throw new EngineError(short(e?.message,220) || "Choose a regular local project folder."); }
  }
  #permissionMode(live,id) {
    return live.binding && this.#sessions.get(id)?.isChat===false ? (this.#permissionModes.get(id) ?? "ask") : "read-only";
  }
  async #permissionContext(live,params) {
    const id = asID(params.sessionID,"session ID");
    const result = await this.#request(live, "/api/session/" + id);
    const row = result?.data?.id===id?this.#rememberSession(live,result?.data):null;
    if (!row) throw new EngineError("This session is not in the chosen workspace.");
    const bound=row.mode==="project"&&!!live.binding;
    return {sessionID:id,title:row.title,workspace:bound?live.binding.workspace:undefined,
      permissionMode:row.permissionMode,canChange:bound && !activeServerSession(result.data) && !this.#work.has(id)};
  }
  async #setPermissionMode(live,params) {
    if (params.nativeApproved !== true || !PERMISSION_MODES.has(params.mode))
      throw new EngineError("Change access with the native Relay confirmation.");
    if (!live.binding || params.expectedWorkspace !== live.binding.workspace)
      throw new EngineError("Choose the exact project folder again before changing access.");
    const info = await this.#permissionContext(live,params);
    if (!info.canChange) throw new EngineError("Stop the active OpenCode turn before changing access.");
    const fresh = await this.#inspectWorkspace(live.binding.workspace);
    if (this.#live !== live || this.#stopping || this.#work.has(info.sessionID) || fresh.rootId !== live.binding.rootId)
      throw new EngineError("The project folder or active turn changed. Pick the folder again.");
    this.#permissionModes.set(info.sessionID,params.mode);
    return {permissionMode:params.mode};
  }
  async #usage(live, sessionID) {
    const id = asID(sessionID, "session ID");
    const result = await this.#request(live, "/api/session/" + id, { timeout: 5000 });
    const data = result?.data;
    if (data?.id !== id || pathKey(data?.location?.directory) !== pathKey(live.workspace))
      throw new EngineError("This session is not in the chosen workspace.");
    const { busy, idle } = data.time ?? {};
    const partial = this.#work.has(id) || (typeof busy === "number" && Number.isFinite(busy) &&
      (!(typeof idle === "number" && Number.isFinite(idle)) || busy > idle));
    const metrics = observedUsage(data);
    return { source: "opencode", scope: "session",
      state: partial ? "partial" : metrics ? "reported" : "unavailable", ...metrics };
  }
  async #messages(live, id) {
    const result = await this.#request(live, "/api/session/" + id + "/message", { query: { order: "desc", limit: 150 } });
    return list(result?.data).map(messageFrom).filter(Boolean).reverse();
  }


  async #openProject(live,sessionID,run) {
    const binding = live.binding;
    if (!binding || this.#sessions.get(sessionID)?.isChat!==false) return PERMISSIONS;
    const fresh = await this.#inspectWorkspace(binding.workspace);
    if (fresh.rootId !== binding.rootId || !sameProject(fresh.workspace,binding.workspace))
      throw new EngineError("The project folder was replaced. Stop OpenCode and pick it again.");
    const mode = this.#permissionMode(live,sessionID);
    const tools = mode === "read-only" ? PROJECT_TOOLS.filter(x=>READ_TOOLS.has(x.name)) : PROJECT_TOOLS;
    const names = new Set(tools.map(x=>x.name));
    const name = "rw_" + randomBytes(9).toString("hex");
    const signal = run.signal.signal;
    const {data} = await this.#request(live,CLIENT_MCP+"/token",{method:"POST",query:{name},
      signal,timeout:10_000,clientMcpTicket:true});
    const ticket = requireValue(data?.ticket,"OpenCode tool handshake",2048);
    const url = new URL(CLIENT_MCP,live.url);
    url.protocol = "ws:";
    url.searchParams.set("name",name);
    url.searchParams.set("ticket",ticket);
    // Reuse the already packaged WebSocket stack; no new install.
    const WS = createRequire(join(this.#baseDir,"source","apps","desktop","package.json"))("ws");
    signal.throwIfAborted();
    const ready = Promise.withResolvers();
    const pending = new Map();
    const child = { connected:true, send(message,callback) {
      const call = pending.get(message?.requestID);
      if (message?.type === "relay-r6-project-result" && call && typeof message?.result === "string") {
        pending.delete(message.requestID);
        send(call.id,{content:[{type:"text",text:message.result}]});
      }
      callback?.();
    }};
    let socket, closed=false, initialized=false, listed=false, timeout;
    const dispose = () => {
      if (closed) return;
      closed=true; child.connected=false;
      clearTimeout(timeout);
      signal.removeEventListener("abort",dispose);
      this.#projectTools.end(sessionID);
      pending.clear();
      socket?.terminate();
      ready.reject(new EngineError("The OpenCode project tools are unavailable."));
    };
    const failed = () => {
      if (closed) return;
      dispose();
      if (run.submitting && this.#work.get(sessionID) === run && !signal.aborted) {
        this.#send("error",{sessionID,message:"The project tools disconnected; OpenCode was stopped."});
        run.signal.abort();
        void this.#request(live,"/api/session/"+sessionID+"/interrupt",{method:"POST",timeout:3000}).catch(()=>{});
      }
    };
    function send(id,value,error=false) {
      if (closed || socket?.readyState !== WS.OPEN) return;
      try { socket.send(JSON.stringify({jsonrpc:"2.0",id,[error?"error":"result"]:value}),e=>{ if(e) failed(); }); }
      catch { failed(); }
    }
    run.closeProject = dispose;
    try {
      this.#projectTools.start(sessionID,binding,child,mode);
      socket = new WS(url,{handshakeTimeout:8000,maxPayload:MAX_EVENT,followRedirects:false});
      socket.on("error",failed);
      socket.on("close",failed);
      socket.on("message",(frame,isBinary)=>{
        if (closed || signal.aborted || isBinary) return;
        try {
          const message = JSON.parse(frame.toString("utf8"));
          if (message?.jsonrpc !== "2.0") return;
          const {id,method,params} = message;
          if (method === "notifications/cancelled") {
            for (const [requestID,call] of pending) if (call.id === params?.requestId) {
              pending.delete(requestID);
              this.#projectTools.message(child,{type:"relay-r6-project-cancel",requestID,sessionID});
            }
            return;
          }
          if (!(Number.isSafeInteger(id) || (typeof id==="string" && id.length<=192))) return;
          if (method === "initialize" && !initialized) {
            const protocolVersion = params?.protocolVersion;
            if (typeof protocolVersion !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(protocolVersion)) { failed(); return; }
            initialized=true;
            send(id,{protocolVersion,capabilities:{tools:{listChanged:false}},serverInfo:{name:"Relay workspace",version:"0.2.8"}});
          } else if (method === "tools/list" && initialized) {
            send(id,{tools}); listed=true; clearTimeout(timeout); ready.resolve();
          } else if (method === "ping") send(id,{});
          else if (method === "tools/call" && listed && run.submitting && this.#work.get(sessionID) === run &&
              names.has(params?.name) && Object.hasOwn(params,"arguments") && params.arguments &&
              typeof params.arguments === "object" && !Array.isArray(params.arguments)) {
            if (pending.size >= 24 || [...pending.values()].some(call=>call.id===id)) {
              send(id,{code:-32000,message:"Too many or duplicate project calls."},true); return;
            }
            const requestID = randomUUID();
            pending.set(requestID,{id});
            this.#projectTools.message(child,{type:"relay-r6-project-call",requestID,sessionID,
              tool:params.name,args:params.arguments});
          } else send(id,{code:-32601,message:"This workspace operation is unavailable."},true);
        } catch { failed(); }
      });
      signal.addEventListener("abort",dispose,{once:true});
      timeout=setTimeout(failed,10_000);
      timeout.unref();
      if (signal.aborted) dispose();
      await ready.promise;
      if (closed || signal.aborted) throw new EngineError("OpenCode project tool setup was stopped.");
      // OpenCode 2.6.3 uses the server prefix plus the raw MCP tool name.
      return [...PERMISSIONS,...tools.map(x=>({action:name+"_"+x.name,resource:"*",effect:"allow"}))];
    } catch (error) {
      dispose();
      await ready.promise.catch(()=>{});
      throw error;
    }
  }
  #matchingSession(live,id,row) {
    const scope=this.#sessions.get(id);
    return !!scope && row?.id===id && pathKey(row?.location?.directory)===scope.key;
  }
  async #applyPermissions(live,sessionID,permissions,run) {
    const route = "/api/session/"+sessionID;
    const signal = run.signal.signal;
    const before = (await this.#request(live,route,{signal})).data;
    if (!this.#matchingSession(live,sessionID,before) || activeServerSession(before))
      throw new EngineError("OpenCode already has work pending for this session.");
    if (!matchesRules(before.permissions,permissions)) {
      // Only a successful turn's temporary rules should change shared profiles.
      // Capture prior rules as data for R6 rollback; do not expose them as tools.
      const prior=before.permissions ?? null;
      if (prior===null || (Array.isArray(prior) && prior.length<=256 && JSON.stringify(prior).length<=64_000))
        run.restore={prior,permissions};
      await this.#request(live,route,{method:"PATCH",body:{permissions},signal});
    }
    const current=(await this.#request(live,route,{signal})).data;
    if (!this.#matchingSession(live,sessionID,current) || !matchesRules(current?.permissions,permissions))
      throw new EngineError("OpenCode did not apply the required project permissions.");
  }
  async #restorePermissions(live,sessionID,run) {
    if (!run.restore) return;
    return run.restoring ??= (async ()=>{
      const route="/api/session/"+sessionID;
      const current=(await this.#request(live,route,{timeout:3000})).data;
      // Do not touch a running session or rules somebody else changed. If the
      // process crashed or was interrupted before we verified idle, the strict
      // rules and expired MCP names fail closed.
      if (!this.#matchingSession(live,sessionID,current) || activeServerSession(current) ||
          !matchesRules(current.permissions,run.restore.permissions)) return;
      await this.#request(live,route,{method:"PATCH",body:{permissions:run.restore.prior},timeout:3000});
    })().catch(()=>{});
  }
  async #prompt(live, p) {
    inferenceProfile(p.inferenceProfile,"opencode");
    if(p.model?.reasoningEffort!==undefined)throw new EngineError("OpenCode uses variant, not DSH reasoningEffort.");
    const sessionID = await this.#session(live, p.sessionID);
    const text = requireValue(p.text, "prompt", 50000);
    const system = projectInstruction(p);
    if (p.expectedProjectWorkspace !== undefined &&
        (!live.binding || !sameProject(live.binding.workspace,p.expectedProjectWorkspace) ||
         this.#sessions.get(sessionID)?.isChat !== false ||
         this.#sessions.get(sessionID)?.key !== pathKey(p.expectedProjectWorkspace)))
      throw new EngineError("OpenCode session is not in this project's folder.");
    if (this.#work.has(sessionID)) throw new EngineError("This session is already running.");
    const run = { signal: new AbortController(), known: new Set(), outcome: null };
    this.#work.set(sessionID, run);
    try {
      // Official session-scoped instruction store. Never rewrite global config
      // or prepend invisible text to a saved user turn. Empty means retire it.
      if (system !== undefined) {
        const entry = "/api/experimental/session/" + sessionID + "/instructions/entries/relay-project";
        try {
          if (system) await this.#request(live, entry, {method:"PUT",body:{value:system},signal:run.signal.signal});
          else await this.#request(live, entry, {method:"DELETE",signal:run.signal.signal});
        } catch {
          throw new EngineError("OpenCode could not apply this project's session instructions. The prompt was not sent.");
        }
      }
      const permissions = p.noProjectTools === true ? PERMISSIONS : await this.#openProject(live,sessionID,run);
      await this.#applyPermissions(live,sessionID,permissions,run);
      if (p.model !== undefined) {
        const providerID = asID(p.model?.providerID, "provider ID");
        const modelID = requireValue(p.model?.modelID, "model ID", 200);
        const key=modelKey(providerID,modelID);
        if(p.model?.variant!==undefined||!this.#models.has(key))await this.#providers(live);
        if(!this.#models.has(key))throw new EngineError("Choose an available OpenCode model.");
        const selection=openCodeSelection(providerID,modelID,p.model?.variant,this.#modelVariants.get(key));
        await this.#request(live, "/api/session/" + sessionID + "/model", { method: "POST", body: { model: selection } });
        if(selection.variant!==undefined){
          const selected=(await this.#request(live,"/api/session/"+sessionID))?.data?.model;
          if(selected?.providerID!==providerID||selected.id!==modelID||selected.variant!==selection.variant)
            throw new EngineError("OpenCode did not confirm the selected model variant. The prompt was not sent.");
        }
      }
      const before = await this.#messages(live, sessionID);
      run.known = new Set(before.map(m => m.id));
      const response = await this.#request(live, "/api/event", { stream: true, timeout: MAX_RUN_MS, signal: run.signal.signal });
      // Subscribe before submitting so a fast local response cannot beat the event listener.
      run.consume = this.#consume(live,response,sessionID,run).catch(() => {});
      if (run.signal.signal.aborted) throw new EngineError("OpenCode request was cancelled.");
      run.submitting = true;
      await this.#request(live, "/api/session/" + sessionID + "/prompt", { method: "POST", body: { text }, signal: run.signal.signal });
      if (run.cancelRequested) await this.#request(live, "/api/session/" + sessionID + "/interrupt", { method: "POST", timeout: 3000 }).catch(() => {});
      void this.#settle(live, sessionID, run);
      return { accepted: true };
    } catch (e) {
      run.closeProject?.();
      run.signal.abort();
      if (run.submitting) await this.#request(live,"/api/session/"+sessionID+"/interrupt",{method:"POST",timeout:3000}).catch(()=>{});
      await this.#restorePermissions(live,sessionID,run);
      if (this.#work.get(sessionID) === run) this.#work.delete(sessionID);
      throw e;
    }
  }
  async #consume(live,response,sessionID,run) {
    for await (const event of events(response)) {
      const p = event?.data;
      if (p?.sessionID !== sessionID || run.signal.signal.aborted) continue;
      if (event.type === "session.text.delta" && ACTIVE_ID.test(p.assistantMessageID ?? "")) {
        const delta = short(p.delta, 32000);
        if (delta) this.#send("text", { sessionID, messageID: p.assistantMessageID, delta });
      } else if (event.type === "permission.asked" && ACTIVE_ID.test(p.id ?? "")) {
        // Only the handle-checked broker can request native approval. Never
        // approve upstream shell, file, web or external-directory requests.
        void this.#request(live,"/api/session/"+sessionID+"/permission/"+p.id+"/reply",
          {method:"POST",body:{decision:"reject"},timeout:3000}).catch(()=>{});
      } else if (event.type === "session.execution.failed") {
        run.outcome = "failed";
      } else if (event.type === "session.execution.interrupted") {
        run.outcome = "interrupted";
      } else if (event.type === "session.execution.succeeded") {
        run.outcome = "succeeded";
      }
    }
  }
  async #settle(live, sessionID, run) {
    try {
      await this.#request(live, "/api/experimental/session/" + sessionID + "/wait", { method: "POST", timeout: MAX_RUN_MS, signal: run.signal.signal });
      const messages = await this.#messages(live, sessionID);
      for (const message of messages) {
        if (!run.known.has(message.id)) this.#send("message", { sessionID, message });
      }
      if (run.outcome === "failed") this.#send("error", { sessionID, message: "OpenCode could not generate a reply. Check the selected model and provider." });
    } catch (e) {
      if (!live.close.signal.aborted && !run.signal.signal.aborted) {
        this.#send("error", { sessionID, message: e instanceof EngineError ? e.message : "OpenCode response failed." });
        await this.#request(live, "/api/session/" + sessionID + "/interrupt", { method: "POST", timeout: 3000 }).catch(() => {});
      }
    } finally {
      run.closeProject?.();
      run.signal.abort();
      await this.#restorePermissions(live,sessionID,run);
      if (this.#work.get(sessionID) === run) this.#work.delete(sessionID);
      this.#send("idle", { sessionID });
    }
  }
  async #abort(live, p) {
    const sessionID = await this.#session(live, p.sessionID);
    const run = this.#work.get(sessionID);
    if (run && !run.submitting) {
      run.signal.abort();
      return { aborted: true };
    }
    if (run) { run.cancelRequested = true; run.closeProject?.(); }
    const result = await this.#request(live, "/api/session/" + sessionID + "/interrupt", { method: "POST" });
    return { aborted: result?.interrupted === true || !!run };
  }
  #reply(p) {
    const result = this.#projectTools.decide(p);
    return {...result,resolved:result.accepted};
  }
  async call(method, params = {}) {
    if (!params || typeof params !== "object" || Array.isArray(params)) throw new EngineError("Invalid OpenCode arguments.");
    if (method === "status") return { ...this.#phase };
    if (method === "start") return this.#start(params.workspace);
    if (method === "stop") return this.#stop();
    const live = this.#getLive();
    switch (method) {
      case "providers": return this.#providers(live);
      case "authMethods": return this.#methods(await this.#integration(live, params.providerID));
      case "authorize": return this.#authorize(live, params);
      case "completeAuth": return this.#completeAuth(live, params);
      case "cancelAuth": return this.#completeAuth(live, params, true);
      case "sessions": return this.#listSessions(live);
      case "newSession": return this.#newSession(live, params);
      case "messages": return this.#messages(live, await this.#session(live, params.sessionID));
      case "usage": return this.#usage(live, params.sessionID);
      case "prompt": return this.#prompt(live, params);
      case "abort": return this.#abort(live, params);
      case "permissionContext": return this.#permissionContext(live,params);
      case "setPermissionMode": return this.#setPermissionMode(live,params);
      case "permission": return this.#reply(params);
      default: throw new EngineError("Unknown OpenCode operation.");
    }
  }
  async close() { await this.#stop(); }
}

// Not reachable through Relay RPC. Only tests can inject a local stub process.
export function openCodeEngineForTest(options, runtime) { return new OpenCodeEngine({ ...options, [TEST_RUNTIME]: runtime }); }

