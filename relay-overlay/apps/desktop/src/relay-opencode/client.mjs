const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);
const MAX_RESPONSE = 8 * 1024 * 1024;
const MAX_EVENT = 1024 * 1024;

export class OpenCodeError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = "OpenCodeError";
    this.status = status;
  }
}
function required(s, label, max) {
  if (typeof s !== "string" || !s.trim() || s.length > max || s.includes("\0")) {
    throw new OpenCodeError(`Invalid ${label}.`);
  }
  return s;
}
export function validID(id) { return /^[\w-]{1,128}$/.test(typeof id === "string" ? id : ""); }
function idPath(id) {
  if (!validID(id)) throw new OpenCodeError("Invalid OpenCode identifier.");
  return id;
}
export function endpointInfo(endpoint, trustRemote = false) {
  const clean = required(endpoint, "endpoint", 2048).trim();
  if (/[\u0000-\u0020\u007f\\]/.test(clean) || !/^https?:\/\/[^/?#@]+(?:\/[^?#]*)?$/i.test(clean)) {
    throw new OpenCodeError("Enter an HTTP(S) endpoint without user info, query or fragment.");
  }
  let url;
  try { url = new URL(clean); }
  catch { throw new OpenCodeError("Invalid OpenCode endpoint."); }
  if (url.username || url.password || url.search || url.hash) throw new OpenCodeError("Credentials do not belong in the endpoint.");
  const local = LOOPBACK.has(url.hostname);
  if (!local && url.protocol !== "https:") throw new OpenCodeError("Non-loopback OpenCode endpoints require HTTPS.");
  if (!local && trustRemote !== true) throw new OpenCodeError("Confirm that you trust this remote OpenCode server.");
  if (url.protocol === "http:" && url.hostname === "localhost") url.hostname = "127.0.0.1";
  return { address: url.href.replace(/\/+$/, ""), local };
}
function authorization(username, password) {
  if (password === undefined || password === "") return undefined;
  if (typeof username !== "string" || !username || /[:\x00-\x1f\x7f]/.test(username) || username.length > 200 ||
      typeof password !== "string" || password.length > 4096 || /[\x00-\x1f\x7f]/.test(password)) {
    throw new OpenCodeError("Invalid OpenCode username or password.");
  }
  return "Basic " + Buffer.from(`${username}:${password}`, "utf8").toString("base64");
}
async function* chunks(response, contentType) {
  if (!response.headers.get("content-type")?.toLowerCase().includes(contentType) || !response.body) {
    await response.body?.cancel();
    throw new OpenCodeError("Unexpected OpenCode content type.");
  }
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
async function parseResponse(response) {
  if (response.status === 204) return null;
  const decoder = new TextDecoder();
  let total = 0, text = "";
  for await (const chunk of chunks(response, "application/json")) {
    total += chunk.byteLength;
    if (total > MAX_RESPONSE) throw new OpenCodeError("OpenCode response is too large.");
    text += decoder.decode(chunk, { stream: true });
  }
  try { return JSON.parse(text + decoder.decode()); }
  catch { throw new OpenCodeError("Malformed OpenCode response."); }
}
async function* parseSSE(response) {
  const decoder = new TextDecoder();
  let buffer = "", lines = [], size = 0;
  for await (const chunk of chunks(response, "text/event-stream")) {
    buffer += decoder.decode(chunk, { stream: true });
    let pos;
    while ((pos = buffer.search(/[\r\n]/)) >= 0) {
      if (buffer[pos] === "\r" && pos === buffer.length - 1) break;
      if (pos > MAX_EVENT) throw new OpenCodeError("OpenCode event line is too large.");
      const line = buffer.slice(0, pos);
      buffer = buffer.slice(pos + (buffer.startsWith("\r\n", pos) ? 2 : 1));
      if (!line && lines.length) {
        let event;
        try { event = JSON.parse(lines.join("\n")); }
        catch { throw new OpenCodeError("Malformed OpenCode event."); }
        lines = [];
        size = 0;
        if (typeof event?.type !== "string") throw new OpenCodeError("Malformed OpenCode event shape.");
        yield event;
      } else if (line === "data" || line.startsWith("data:")) {
        size += line.length + 1;
        if (size > MAX_EVENT) throw new OpenCodeError("OpenCode event is too large.");
        lines.push(line.slice(5).replace(/^ /, ""));
      }
    }
    if (buffer.length > MAX_EVENT) throw new OpenCodeError("OpenCode event line is too large.");
  }
}
export class OpenCodeClient {
  #auth;
  #dir;
  #endpoint;
  constructor({ endpoint, username = "opencode", password, directory, trustRemote = false }) {
    this.#endpoint = endpointInfo(endpoint, trustRemote).address;
    if (directory !== undefined && directory !== "") this.#dir = required(directory, "server project directory", 4096);
    this.#auth = authorization(username, password);
  }
  get endpoint() { return this.#endpoint; }
  async #request(path, { method = "GET", body, query = {}, signal, streaming = false, includeDirectory = true } = {}) {
    const url = new URL(this.#endpoint + path);
    if (includeDirectory && this.#dir !== undefined) url.searchParams.set("directory", this.#dir);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
    const deadline = AbortSignal.timeout(streaming ? 300_000 : 15_000);
    const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const headers = { Accept: streaming ? "text/event-stream" : "application/json" };
    if (this.#auth) headers.Authorization = this.#auth;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual", signal: bounded, cache: "no-store", credentials: "omit" });
    } catch {
      if (signal?.aborted) throw new OpenCodeError("OpenCode request was cancelled.");
      if (deadline.aborted) throw new OpenCodeError("OpenCode request timed out.");
      throw new OpenCodeError("Could not reach the selected OpenCode server.");
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status >= 300 && response.status < 400) {
        throw new OpenCodeError("OpenCode redirects are not followed. Select the final HTTPS endpoint.", response.status);
      }
      if ([401, 403].includes(response.status)) throw new OpenCodeError("OpenCode server authentication was rejected.", response.status);
      throw new OpenCodeError(`OpenCode returned HTTP ${response.status}.`, response.status);
    }
    return streaming ? response : parseResponse(response);
  }
  async health({ signal } = {}) {
    const result = await this.#request("/global/health", { signal, includeDirectory: false });
    if (result?.healthy !== true || typeof result.version !== "string" || result.version.length > 128) {
      throw new OpenCodeError("Expected an OpenCode server with a healthy v1-compatible API.");
    }
    return { healthy: true, version: result.version };
  }
  listSessions({ signal } = {}) {
    return this.#request("/session", { signal, query: { limit: 50, roots: true, scope: "project" } });
  }
  createSession(title = "Relay Desktop", { signal } = {}) {
    return this.#request("/session", { method: "POST", signal, body: {
      title: required(title, "session title", 160), permission: [{ permission: "*", pattern: "*", action: "ask" }]
    } });
  }
  listMessages(id, { signal } = {}) {
    return this.#request(`/session/${idPath(id)}/message`, { signal, query: { limit: 50 } });
  }
  submitPrompt(id, text, { model, messageID, signal } = {}) {
    const body = { parts: [{ type: "text", text: required(text, "prompt", 50_000) }] };
    if (messageID !== undefined) body.messageID = idPath(messageID);
    if (model) body.model = {
      providerID: required(model.providerID, "provider ID", 200), modelID: required(model.modelID, "model ID", 200)
    };
    return this.#request(`/session/${idPath(id)}/prompt_async`, { method: "POST", body, signal });
  }
  abortSession(id, { signal } = {}) {
    return this.#request(`/session/${idPath(id)}/abort`, { method: "POST", signal });
  }
  replyPermission(id, reply, { signal } = {}) {
    if (!["once", "reject"].includes(reply)) throw new OpenCodeError("Only one-time approval or rejection is allowed.");
    return this.#request(`/permission/${idPath(id)}/reply`, { method: "POST", body: { reply }, signal });
  }
  async *events({ sessionID, signal } = {}) {
    idPath(sessionID);
    const response = await this.#request("/event", { signal, streaming: true });
    for await (const event of parseSSE(response)) {
      const p = event.properties;
      if (["server.connected", "server.heartbeat"].includes(event.type)) yield { type: event.type };
      else if ([p?.sessionID, p?.info?.sessionID, p?.part?.sessionID].includes(sessionID)) yield event;
    }
  }
}
