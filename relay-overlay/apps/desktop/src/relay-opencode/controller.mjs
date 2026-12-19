import { randomBytes } from "node:crypto";
import { OpenCodeClient, OpenCodeError, validID } from "./client.mjs";

const cap = (v, n) => typeof v === "string" ? v.slice(0, n) : "";
const errorText = error => error instanceof OpenCodeError ? error.message : "The OpenCode operation did not complete.";
function sessionView(row, managed) {
  return validID(row?.id) ? { id: row.id, title: cap(row.title, 160) || "Untitled", managed: managed.has(row.id) } : null;
}
function historyView(data) {
  if (!Array.isArray(data)) throw new OpenCodeError("Expected an OpenCode message list.");
  return data.slice(-50).flatMap(row => {
    if (!["user", "assistant"].includes(row?.info?.role) || !Array.isArray(row.parts)) return [];
    const text = row.parts.filter(p => p?.type === "text" && !p.synthetic && !p.ignored)
      .map(p => cap(p.text, 50_000)).join("\n").slice(0, 50_000);
    return text ? [{ role: row.info.role, text }] : [];
  });
}
function promptID() {
  return "msg_" + ((BigInt(Date.now()) << 12n).toString(16)).padStart(12, "0") + randomBytes(8).toString("hex");
}

export function createController(publish) {
  let client = null, active = null, selected = null, connecting = false, disposed = false;
  let lifetime = new AbortController();
  const managed = new Set();

  function emit(type, payload = {}) { if (!disposed) publish({ type, ...payload }); }
  function disconnect() {
    // Drop the transport only. A remotely accepted prompt is never retried or implicitly aborted.
    active?.controller.abort();
    lifetime.abort();
    lifetime = new AbortController();
    client = active = selected = null;
    connecting = false;
    managed.clear();
  }
  function ensureClient() {
    if (!client || disposed) throw new OpenCodeError("Connect to your OpenCode server first.");
    return client;
  }
  function ensureSelected(id) {
    if (!validID(id) || id !== selected) throw new OpenCodeError("Select an OpenCode session.");
  }
  async function sessions(conn, signal) {
    const rows = await conn.listSessions({ signal });
    if (!Array.isArray(rows)) throw new OpenCodeError("Expected an OpenCode session list.");
    return rows.slice(0, 50).map(row => sessionView(row, managed)).filter(Boolean);
  }
  async function history(conn, id) { return historyView(await conn.listMessages(id, { signal: lifetime.signal })); }

  function start(conn, sessionID, text, model) {
    const controller = new AbortController();
    const signal = lifetime.signal;
    const run = { controller, sessionID, id: promptID(), pending: new Set(), messageIDs: new Set(),
      draftChars: 0, submitted: false, stopping: false, done: false };
    active = run;
    void (async () => {
      let listening = false;
      const handshake = setTimeout(() => controller.abort("no handshake"), 8_000);
      try {
        for await (const event of conn.events({ sessionID, signal: controller.signal })) {
          if (active !== run) break;
          const p = event.properties;
          if (!listening) {
            if (event.type !== "server.connected") continue;
            listening = true;
            clearTimeout(handshake);
            run.submitted = true;
            run.submission = conn.submitPrompt(sessionID, text, { model, messageID: run.id, signal });
            await run.submission;
            continue;
          }
          if (event.type === "message.updated" && p?.info?.role === "assistant" &&
              p.info.parentID === run.id && validID(p.info.id)) run.messageIDs.add(p.info.id);
          if (event.type === "message.part.delta" && p?.field === "text" && run.messageIDs.has(p.messageID)) {
            const delta = cap(p.delta, Math.min(20_000, 50_000 - run.draftChars));
            run.draftChars += delta.length;
            if (delta) emit("delta", { sessionID, text: delta });
          }
          if (event.type === "permission.asked" && validID(p?.id) && run.pending.size < 20) {
            const patterns = Array.isArray(p.patterns) ? p.patterns : [];
            const truncated = patterns.length > 16 || patterns.some(s => typeof s !== "string" || s.length > 500);
            run.pending.add(p.id);
            if (truncated) {
              run.truncated ??= new Set();
              run.truncated.add(p.id);
            }
            emit("permission", { id: p.id, sessionID, permission: cap(p.permission, 140),
              patterns: patterns.slice(0, 16).map(s => cap(s, 500)), truncated });
          }
          if (event.type === "permission.replied" && validID(p?.requestID)) {
            run.pending.delete(p.requestID);
            emit("permission-closed", { id: p.requestID, sessionID });
          }
          if (event.type === "question.asked") emit("notice", { sessionID,
            message: "OpenCode is asking a question. Answer in its own UI, or press Stop." });
          if (event.type === "session.error") throw new OpenCodeError("OpenCode could not complete the prompt. Check the server’s model and permissions.");
          if (event.type === "session.idle" || (event.type === "session.status" && p?.status?.type === "idle")) {
            if (!run.messageIDs.size) continue;
            const entries = await history(conn, sessionID);
            if (active !== run) break;
            emit("history", { sessionID, entries });
            run.done = true;
            break;
          }
        }
        if (active === run && !run.done && !run.stopping) {
          throw new OpenCodeError("The OpenCode event stream ended. The server may still be working; press Stop if needed.");
        }
      } catch (error) {
        if (active === run && !run.stopping) emit("notice", { sessionID, message: controller.signal.reason === "no handshake"
          ? "OpenCode did not open its event stream before the timeout." : errorText(error) });
      } finally {
        clearTimeout(handshake);
        if (active === run && !run.stopping) {
          if (run.done || !run.submitted) active = null;
          emit("state", { sessionID, running: active === run, listening: false });
        }
      }
    })();
  }
  async function invoke(action, payload = {}) {
    if (disposed || !payload || Array.isArray(payload) || typeof payload !== "object") {
      return { ok: false, error: "Invalid OpenCode request, or the panel is closed." };
    }
    try {
      let value;
      if (action === "connect") {
        if (active || connecting) throw new OpenCodeError("Finish the current OpenCode operation first.");
        disconnect();
        connecting = true;
        const current = lifetime;
        try {
          const candidate = new OpenCodeClient({ endpoint: payload.endpoint, username: payload.username,
            password: payload.password, directory: payload.directory, trustRemote: payload.trustRemote === true });
          const health = await candidate.health({ signal: current.signal });
          const rows = await sessions(candidate, current.signal);
          if (lifetime !== current || disposed) throw new OpenCodeError("OpenCode connection was cancelled.");
          client = candidate;
          value = { endpoint: candidate.endpoint, version: health.version, sessions: rows };
        } finally { if (lifetime === current) connecting = false; }
      } else if (action === "disconnect") {
        if (active) throw new OpenCodeError("Stop the running session before disconnecting.");
        disconnect();
        value = null;
      } else {
        const conn = ensureClient(), signal = lifetime.signal, id = payload.sessionID;
        switch (action) {
          case "sessions": value = await sessions(conn, signal); break;
          case "create": {
            if (active) throw new OpenCodeError("Stop the current session first.");
            const row = await conn.createSession(payload.title || "Relay Desktop", { signal });
            if (signal.aborted || conn !== client) throw new OpenCodeError("OpenCode connection changed.");
            if (!validID(row?.id)) throw new OpenCodeError("OpenCode did not return a valid session.");
            // Fail closed on incompatible servers which do not confirm our session rules.
            const rules = row.permission;
            if (!Array.isArray(rules) || rules.length !== 1 || rules[0]?.permission !== "*" ||
                rules[0]?.pattern !== "*" || rules[0]?.action !== "ask") {
              throw new OpenCodeError("The server did not confirm the permission policy. The session remains read-only.");
            }
            managed.add(row.id);
            selected = row.id;
            value = sessionView(row, managed);
            break;
          }
          case "select": {
            if (!validID(id)) throw new OpenCodeError("Invalid OpenCode session.");
            if (active && active.sessionID !== id) throw new OpenCodeError("Stop the current session before switching.");
            const entries = await history(conn, id);
            if (signal.aborted || conn !== client) throw new OpenCodeError("OpenCode connection changed.");
            selected = id;
            value = { entries, managed: managed.has(id), running: active?.sessionID === id };
            break;
          }
          case "send":
            ensureSelected(id);
            if (!managed.has(id)) throw new OpenCodeError("Existing sessions are read-only here. Create a Relay session to send.");
            if (active) throw new OpenCodeError("One OpenCode prompt is already running.");
            if (typeof payload.text !== "string" || !payload.text.trim() || payload.text.length > 50_000 || payload.text.includes("\0")) {
              throw new OpenCodeError("Enter a non-empty prompt, up to 50,000 characters.");
            }
            if ((payload.providerID && !payload.modelID) || (!payload.providerID && payload.modelID) ||
                [payload.providerID, payload.modelID].some(v => v !== undefined && (typeof v !== "string" || v.length > 200))) {
              throw new OpenCodeError("Set both provider and model, or leave both empty.");
            }
            start(conn, id, payload.text, payload.providerID ?
              { providerID: payload.providerID, modelID: payload.modelID } : undefined);
            value = null;
            break;
          case "stop": {
            const run = active;
            ensureSelected(id);
            if (!run || run.sessionID !== id || run.stopping) throw new OpenCodeError("No matching OpenCode prompt to stop.");
            run.stopping = true;
            run.controller.abort();
            try {
              // The POST must settle before aborting: don't let a queued operation land
              // after the matching Stop request. Submission itself is deadline-bound.
              await run.submission?.catch(() => {});
              if (run.submitted && await conn.abortSession(id, { signal }) !== true) {
                throw new OpenCodeError("The server did not confirm it stopped. Check OpenCode or try Stop again.");
              }
              if (active === run) active = null;
              emit("state", { sessionID: id, running: false, listening: false });
              try { emit("history", { sessionID: id, entries: await history(conn, id) }); } catch {}
            } finally { run.stopping = false; }
            value = null;
            break;
          }
          case "reply": {
            const run = active;
            ensureSelected(id);
            if (!run || run.stopping || run.sessionID !== id || !run.pending.has(payload.requestID) ||
                (payload.reply === "once" && run.truncated?.has(payload.requestID))) {
              throw new OpenCodeError("Cannot act on this OpenCode permission request. Review it in OpenCode.");
            }
            run.pending.delete(payload.requestID);
            try { await conn.replyPermission(payload.requestID, payload.reply, { signal }); }
            catch (error) { if (active === run) run.pending.add(payload.requestID); throw error; }
            emit("permission-closed", { id: payload.requestID, sessionID: id });
            value = null;
            break;
          }
          default: throw new OpenCodeError("Unknown OpenCode action.");
        }
      }
      return { ok: true, value };
    } catch (error) { return { ok: false, error: errorText(error) }; }
  }
  return { invoke, dispose() { disposed = true; disconnect(); } };
}
