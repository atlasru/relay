const el = id => document.getElementById(id);
const bridge = globalThis.relayOpenCode;
const wired = Boolean(bridge?.invoke && bridge?.subscribe);
const teardowns = [];
function applyTheme(theme) {
  if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
}
if (bridge?.subscribeTheme) {
  let updated = false;
  const unsubscribe = bridge.subscribeTheme(theme => { updated = true; applyTheme(theme); });
  if (typeof unsubscribe === "function") teardowns.push(unsubscribe);
  Promise.resolve(bridge.getTheme?.()).then(theme => { if (!updated) applyTheme(theme); }).catch(() => {});
}
let connection = null, current = null, sessions = [], managed = false, running = false, busy = false, stopping = false;
let entries = [], draftNode = null, model = {};
let pending = new Map();
const empty = el("empty");
const emptyAction = el("emptyAction"), emptyTitle = el("emptyTitle"), emptyText = el("emptyText");
const notice = (text = "") => {
  el("notice").textContent = text;
  el("serverNotice").textContent = text;
};
function make(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function buttons() {
  const connected = connection !== null;
  const selected = current !== null;
  el("compose").hidden = !selected || !managed;
  el("readOnly").hidden = !selected || managed;
  el("runBadge").hidden = !running;
  el("runBadge").textContent = stopping ? "Stopping" : "Running";
  el("send").hidden = running;
  el("send").disabled = !selected || !managed || busy || running || !el("prompt").value.trim();
  el("prompt").disabled = !selected || !managed || running || busy;
  el("model").disabled = running || busy;
  el("stop").hidden = !running;
  el("stop").disabled = !running || stopping;
  for (const id of ["create", "refresh", "disconnect"]) el(id).disabled = !connected || running || busy;
  for (const button of el("sessions").querySelectorAll("button")) button.disabled = running || busy;
  el("server").disabled = !wired || busy;
  el("sessionPicker").disabled = !wired || running || busy;
  el("connectButton").disabled = !wired || busy;
  emptyAction.disabled = !wired || busy || running;
  el("connections").hidden = !connected;
  el("connect").hidden = connected;
}
async function call(action, payload = {}) {
  try {
    const result = await bridge.invoke(action, payload);
    if (!result?.ok) { notice(result?.error || "No response from the OpenCode bridge."); return null; }
    return result;
  } catch { notice("The OpenCode panel is not connected to its host."); return null; }
}
function list() {
  el("sessions").replaceChildren(...sessions.map(row => {
    const button = make("button", undefined, "session-link");
    button.type = "button";
    button.setAttribute("aria-pressed", String(current === row.id));
    button.append(make("span", row.title), make("small", row.managed ? "Ask before tools" : "Read-only", "mono"));
    button.title = row.title;
    button.onclick = () => { void select(row); };
    return button;
  }));
  el("sessionsCaption").hidden = sessions.length > 0;
  el("sessionsCaption").textContent = connection ? "No sessions yet." : "Connect a server to load sessions.";
  buttons();
}
function prepareEmpty() {
  const connected = connection !== null;
  const selected = current !== null;
  emptyTitle.textContent = !connected ? "Connect to OpenCode" : selected ? (managed ? "What should we work on?" : "No messages yet") : "Start a conversation";
  emptyText.textContent = !connected ? "Choose an OpenCode server you control."
    : selected ? (managed ? "" : "This session is read-only in Relay.")
      : "Start a new session, or open one from the OpenCode menu.";
  emptyAction.hidden = selected;
  emptyAction.setAttribute("aria-haspopup", !connected ? "dialog" : "false");
  emptyAction.disabled = !wired || busy || running;
  emptyAction.textContent = connected ? "New session" : "Connect server";
  emptyText.hidden = !emptyText.textContent;
}
function transcript(forceBottom = false) {
  const pane = el("history"), oldTop = pane.scrollTop;
  pane.parentElement.dataset.composeIdle = String(managed && current !== null && !entries.length);
  const follow = forceBottom || pane.scrollHeight - oldTop - pane.clientHeight < 60;
  draftNode = null;
  if (!entries.length) { prepareEmpty(); pane.replaceChildren(empty); }
  else pane.replaceChildren(...entries.map(entry => {
    const article = make("article", undefined, "message");
    article.dataset.role = entry.role === "user" ? "user" : "assistant";
    article.append(make("p", entry.role === "user" ? "You" : "Assistant", "author"));
    if (entry.role === "user") article.append(make("p", entry.text, "message-copy"));
    else appendAnswer(article, entry.text);
    return article;
  }));
  pane.scrollTop = follow ? pane.scrollHeight : oldTop;
}
// Render fenced blocks as literal text. No Markdown HTML, links, or insertAdjacentHTML.
function appendAnswer(article, text) {
  const fence = /^```[^\n]*\n([\s\S]*?)^```[ \t]*(?:\n|$)/gm;
  let cursor = 0;
  for (const match of text.matchAll(fence)) {
    const prose = text.slice(cursor, match.index).trim();
    if (prose) article.append(make("p", prose, "message-copy"));
    const pre = make("pre", undefined, "code-block");
    pre.append(make("code", match[1].trimEnd()));
    article.append(pre);
    cursor = match.index + match[0].length;
  }
  const prose = text.slice(cursor).trim();
  if (prose) article.append(make("p", prose, "message-copy"));
}
function appendDelta(text) {
  if (typeof text !== "string") return;
  const pane = el("history");
  const follow = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 60;
  if (!draftNode) {
    const article = make("article", undefined, "message");
    article.dataset.role = "assistant";
    const pre = make("p", undefined, "message-copy");
    draftNode = document.createTextNode("");
    pre.append(draftNode);
    article.append(make("p", "Assistant", "author"), pre);
    empty.remove();
    pane.append(article);
  }
  draftNode.appendData(text);
  if (follow) pane.scrollTop = pane.scrollHeight;
}
function permissions() {
  el("permissions").replaceChildren(...Array.from(pending.values(), p => {
    const panel = make("section", undefined, "permission stack");
    panel.append(make("h3", "OpenCode wants permission"),
      make("p", `${p.permission}\n${p.patterns.join("\n")}`, "description"));
    if (p.truncated) panel.append(make("p", "Full request is not shown. Review it in OpenCode.", "sub"));
    const row = make("div", undefined, "row");
    for (const [label, reply] of [["Reject", "reject"], ["Allow once", "once"]]) {
      const button = make("button", label);
      button.type = "button";
      button.disabled = p.truncated && reply === "once";
      button.onclick = async () => {
        if (reply === "once" && !confirm("Allow this specific OpenCode request once?")) return;
        for (const sibling of row.children) sibling.disabled = true;
        const result = await call("reply", { sessionID: current, requestID: p.id, reply });
        if (result) pending.delete(p.id);
        permissions();
      };
      row.append(button);
    }
    panel.append(row);
    return panel;
  }));
}
function sessionTitle(title) {
  el("sessionTitle").textContent = title || "";
  el("access").hidden = current === null;
  el("access").textContent = managed ? "Ask before tools" : "Read-only";
}
async function select(row) {
  if (busy || running) return;
  notice(); busy = true; buttons();
  try {
    const result = await call("select", { sessionID: row.id });
    if (!result) return;
    current = row.id;
    ({ managed, running, entries } = result.value);
    sessionTitle(row.title);
    pending.clear();
    permissions(); transcript(true); list();
    if (el("sessionDialog").open) el("sessionDialog").close();
  } finally { busy = false; buttons(); }
}
function openServer() {
  if (!wired || busy || el("serverDialog").open) return;
  notice();
  el("serverDialog").showModal();
  if (!connection) el("endpoint").focus();
}
el("server").onclick = openServer;
el("sessionPicker").onclick = () => {
  if (!connection) openServer();
  else if (!el("sessionDialog").open) el("sessionDialog").showModal();
};
el("closeSessions").onclick = () => el("sessionDialog").close();
el("closeServer").onclick = () => el("serverDialog").close();
el("serverDialog").addEventListener("close", () => { el("password").value = ""; });
emptyAction.onclick = () => { if (connection) void create(); else openServer(); };
el("endpoint").addEventListener("input", () => {
  el("trustRemote").checked = false;
  try { el("trustRow").hidden = ["127.0.0.1", "[::1]", "localhost"].includes(new URL(el("endpoint").value).hostname); }
  catch { el("trustRow").hidden = true; }
});
el("connect").addEventListener("submit", async event => {
  event.preventDefault();
  if (!wired || busy || connection) return;
  notice(); busy = true; buttons();
  const payload = { endpoint: el("endpoint").value.trim(), username: el("username").value,
    password: el("password").value, directory: el("directory").value, trustRemote: el("trustRemote").checked };
  el("password").value = "";
  try {
    const result = await call("connect", payload);
    if (!result) {
      if (!el("serverDialog").open) el("serverDialog").showModal();
      return;
    }
    connection = result.value;
    sessions = connection.sessions;
    el("connection").dataset.tone = "ok";
    el("connectionText").textContent = "Connected";
    el("liveEndpoint").textContent = `${connection.endpoint} · ${connection.version}`;
    el("serverDialog").close();
    list(); transcript(true);
  } finally { busy = false; buttons(); if (connection) el("sessionPicker").focus(); }
});
el("disconnect").onclick = async () => {
  if (busy || running || !connection) return;
  notice(); busy = true; buttons();
  try {
    if (!await call("disconnect")) return;
    connection = current = null; managed = running = false;
    entries = []; sessions = []; pending.clear();
    model = {}; updateModelLabel();
    el("prompt").value = "";
    el("trustRemote").checked = false;
    sessionTitle(null); permissions(); transcript(true); list();
    el("liveEndpoint").textContent = "";
    el("connection").dataset.tone = "";
    el("connectionText").textContent = "Disconnected";
    el("endpoint").focus();
  } finally { busy = false; buttons(); }
};
el("refresh").onclick = async () => {
  if (busy || running || !connection) return;
  notice(); busy = true; buttons();
  try { const result = await call("sessions"); if (result) { sessions = result.value; list(); } }
  finally { busy = false; buttons(); }
};
async function create() {
  if (busy || running || !connection) return;
  notice(); busy = true; buttons();
  const result = await call("create");
  busy = false; buttons();
  if (!result) return;
  sessions = [result.value, ...sessions.filter(row => row.id !== result.value.id)];
  list();
  await select(result.value);
  if (current === result.value.id) el("prompt").focus();
}
el("create").onclick = create;
function updateModelLabel() {
  el("modelLabel").textContent = model.modelID || "Server default";
  el("model").title = model.modelID ? `${model.providerID}/${model.modelID}` : "Use the server default model";
}
el("model").onclick = () => {
  el("providerID").value = model.providerID || "";
  el("modelID").setCustomValidity("");
  el("modelID").value = model.modelID || "";
  el("modelDialog").showModal();
};
el("closeModel").onclick = () => el("modelDialog").close();
el("clearModel").onclick = () => { model = {}; updateModelLabel(); el("modelDialog").close(); };
for (const id of ["providerID", "modelID"]) el(id).addEventListener("input", () => el("modelID").setCustomValidity(""));
el("modelForm").addEventListener("submit", event => {
  event.preventDefault();
  const providerID = el("providerID").value.trim(), modelID = el("modelID").value.trim();
  if (Boolean(providerID) !== Boolean(modelID)) {
    el("modelID").setCustomValidity("Set both provider ID and model ID, or leave both empty.");
    el("modelID").reportValidity();
    return;
  }
  model = providerID ? { providerID, modelID } : {};
  updateModelLabel(); el("modelDialog").close();
});
el("compose").addEventListener("submit", async event => {
  event.preventDefault();
  const text = el("prompt").value;
  if (running || busy || !current || !managed || !text.trim()) return;
  notice();
  const entry = { role: "user", text };
  entries.push(entry); el("prompt").value = "";
  running = true; buttons(); transcript(true);
  if (!await call("send", { sessionID: current, text, ...model })) {
    entries = entries.filter(row => row !== entry);
    el("prompt").value = text; running = false; buttons(); transcript(true);
    el("prompt").focus();
  }
});
el("prompt").addEventListener("input", buttons);
el("prompt").addEventListener("keydown", event => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
    event.preventDefault(); if (!el("send").disabled) el("compose").requestSubmit();
  }
});
el("stop").onclick = async () => {
  if (!running || stopping) return;
  notice(); stopping = true; buttons();
  try { await call("stop", { sessionID: current }); } finally { stopping = false; buttons(); }
};
if (wired) {
  const unsubscribe = bridge.subscribe(event => {
    if (event?.sessionID !== current) return;
    switch (event.type) {
      case "delta": appendDelta(event.text); break;
      case "history": entries = event.entries; transcript(); break;
      case "permission": pending.set(event.id, event); permissions(); break;
      case "permission-closed": pending.delete(event.id); permissions(); break;
      case "notice": notice(event.message); break;
      case "state":
        running = event.running;
        if (!running) { pending.clear(); permissions(); }
        buttons(); break;
    }
  });
  if (typeof unsubscribe === "function") teardowns.push(unsubscribe);
} else notice("Open this pane in Relay Desktop.");
window.addEventListener("pagehide", () => { for (const teardown of teardowns) teardown(); }, { once: true });
buttons(); transcript(true);
