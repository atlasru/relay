const ui = Object.fromEntries([
  'pick','emptyPick','runtime','fixture','real','configure','sourcePicker','sourceSummary','targetLabel','settings',
  'closeSettings','modelForm','fields','app','endpoint','model','apiKey','saveSetup','taskForm','task','run','stop','notice',
  'runStatus','runStatusText','empty','timeline','runOutput','result','runSurface','setupError','conversation',
].map(id => [id, document.getElementById(id)]));
const api = globalThis.relayFreefall;
const wired = Boolean(api?.invoke && api?.subscribe);
const windows = /windows/i.test(navigator.userAgentData?.platform || navigator.userAgent);
const teardowns = [];
function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
}
if (api?.subscribeTheme) {
  let updated = false;
  const unsubscribe = api.subscribeTheme(theme => { updated = true; applyTheme(theme); });
  if (typeof unsubscribe === 'function') teardowns.push(unsubscribe);
  Promise.resolve(api.getTheme?.()).then(theme => { if (!updated) applyTheme(theme); }).catch(() => {});
}

let runtime = '', fixture = true, draftFixture = true, busy = false, picking = false, stopping = false, local = null;
let logLines = 0;
const warned = { done: 'ok', failed: 'warn' };
function state(text, tone = '') {
  ui.runStatusText.textContent = text;
  ui.runStatus.dataset.tone = tone;
}
function notice(text = '') { ui.notice.textContent = text; }
function refresh() {
  ui.taskForm.hidden = !runtime;
  ui.conversation.dataset.composeIdle = String(Boolean(runtime) && !ui.empty.hidden);
  ui.run.disabled = !wired || !runtime || busy || picking || !ui.task.value.trim() || (!fixture && !local);
  ui.run.hidden = busy;
  ui.pick.disabled = ui.emptyPick.disabled = !wired || busy || picking;
  ui.emptyPick.hidden = !!runtime;
  ui.stop.disabled = !busy || stopping;
  ui.stop.hidden = !busy;
  ui.stop.title = stopping ? 'Stopping…' : 'Stop preview';
  ui.task.disabled = busy;
  ui.fixture.disabled = !wired || busy || picking;
  ui.real.disabled = !wired || !windows || busy || picking;
  ui.real.title = windows ? '' : 'App capture is only available on Windows.';
  ui.fixture.setAttribute('aria-pressed', String(draftFixture));
  ui.real.setAttribute('aria-pressed', String(!draftFixture));
  ui.configure.disabled = ui.sourcePicker.disabled = busy || picking || !wired;
  ui.saveSetup.disabled = busy || picking;
  ui.fields.hidden = draftFixture;
  ui.app.required = ui.endpoint.required = ui.model.required = !draftFixture;
  ui.sourceSummary.textContent = draftFixture
    ? (windows ? 'Uses a sample image without screen capture.' : 'Uses a sample image. App capture requires Windows.')
    : 'Read one Windows app using a local vision model.';
  ui.targetLabel.textContent = fixture ? 'Sample screen'
    : local ? local.app : 'No app selected';
}
function addLog(text, tone = '') {
  if (typeof text !== 'string' || !text.trim() || logLines >= 32) return;
  const pane = ui.runSurface;
  const follow = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 68;
  const item = document.createElement('li');
  item.textContent = text;
  item.dataset.tone = tone;
  ui.timeline.hidden = false;
  ui.timeline.append(item);
  logLines++;
  if (follow) pane.scrollTop = pane.scrollHeight;
}
async function choose() {
  if (!wired || busy || picking) return;
  picking = true; ui.setupError.textContent = ''; refresh();
  try {
    const selection = await api.invoke('pick', null);
    if (selection?.accepted) {
      runtime = String(selection.label || 'Runtime selected');
      ui.runtime.textContent = runtime;
    }
  } catch (error) { ui.setupError.textContent = error?.message || 'Could not select Freefall.'; }
  finally { picking = false; refresh(); }
}
function configure() {
  if (!wired || busy || ui.settings.open) return;
  draftFixture = fixture;
  ui.setupError.textContent = '';
  ui.app.value = local?.app || '';
  ui.endpoint.value = local?.endpoint || 'http://127.0.0.1:8080/v1';
  ui.model.value = local?.model || '';
  ui.apiKey.value = local?.apiKey || '';
  refresh();
  ui.settings.showModal();
}
ui.pick.onclick = choose;
ui.emptyPick.onclick = ui.configure.onclick = ui.sourcePicker.onclick = configure;
ui.closeSettings.onclick = () => ui.settings.close();
ui.settings.addEventListener('close', () => {
  ui.apiKey.value = '';
  if (runtime && !busy && !picking) ui.task.focus();
});
ui.fixture.onclick = () => { draftFixture = true; refresh(); };
ui.real.onclick = () => {
  if (!windows || busy || !wired) return;
  draftFixture = false; refresh(); ui.app.focus();
};
ui.modelForm.addEventListener('submit', event => {
  event.preventDefault();
  ui.setupError.textContent = '';
  if (!draftFixture) {
    const app = ui.app.value.trim(), model = ui.model.value.trim();
    const endpoint = ui.endpoint.value.trim().replace(/\/$/, '');
    const port = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/v1$/.exec(endpoint)?.[1];
    if (!port || Number(port) > 65535) {
      ui.setupError.textContent = 'Use a local vision server: http://127.0.0.1:PORT/v1.';
      ui.endpoint.focus(); return;
    }
    if (!app || !model) return;
    local = { app, endpoint, model, apiKey: ui.apiKey.value };
  } else if (local) local.apiKey = '';
  fixture = draftFixture;
  ui.settings.close();
  refresh();
});
ui.task.addEventListener('input', refresh);
ui.task.addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
    event.preventDefault(); if (!ui.run.disabled) ui.taskForm.requestSubmit();
  }
});
ui.taskForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (ui.run.disabled) return;
  busy = true; stopping = false;
  notice(); ui.empty.hidden = true; ui.timeline.replaceChildren(); logLines = 0;
  refresh(); state('Awaiting approval', 'active');
  ui.runOutput.hidden = true; ui.runOutput.open = false; ui.result.textContent = '';
  addLog('Waiting for confirmation.');
  const params = { fixture, prompt: ui.task.value.replace(/[\r\n]+/g, ' ').trim(), ...(fixture ? {} : local) };
  if (local) local.apiKey = '';
  ui.apiKey.value = '';
  try {
    const result = await api.invoke('run', params);
    const label = { done:'Finished', failed:'Failed', stopped:'Stopped', cancelled:'Cancelled' }[result?.status];
    const tone = warned[result?.status] || '';
    state(label || 'Finished', tone);
    addLog(result?.detail || 'No result was returned.', tone);
    if (result?.output) {
      ui.result.textContent = String(result.output);
      ui.runOutput.hidden = false;
      ui.runOutput.open = result.status === 'done';
    }
  } catch (error) {
    state('Failed', 'warn');
    addLog(error?.message || 'Could not run preview.', 'warn');
  } finally { busy = false; stopping = false; refresh(); }
});
ui.stop.onclick = async () => {
  if (!busy || stopping) return;
  stopping = true; state('Stopping', 'active'); refresh();
  try { await api.invoke('stop', null); }
  catch (error) { stopping = false; state('Running', 'active'); notice(error?.message || 'Could not stop preview.'); refresh(); }
};
if (wired) {
  const unsubscribe = api.subscribe(line => {
    if (!busy || stopping) return;
    state('Running', 'active'); addLog(line);
  });
  if (typeof unsubscribe === 'function') teardowns.push(unsubscribe);
} else notice('Open this pane in Relay Desktop.');
window.addEventListener('pagehide', () => { for (const teardown of teardowns) teardown(); }, { once: true });
refresh();
