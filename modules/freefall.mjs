/** Relay's native-shell Freefall integration. Renderer input is data, never authority. */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { DENIED_APP, FREEFALL_RELEASE, describeFreefallRun, runFreefall, validateFreefallRuntime } from './freefall-process.mjs';

const exec = promisify(execFile);
const RELEASE = 'https://github.com/walidboulanouar/freefall/releases/tag/v0.3.0';
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
const APP = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/u;
const TTL = 120_000;
const PORT = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/v1$/u;
const NO_SHELLS = new Set([...DENIED_APP, 'msedgewebview2', 'taskmgr', 'securityhealthsystray','openwith']);
const SELECT_TARGETS = [
  '$sid=(Get-Process -Id $PID).SessionId',
  'Get-Process | Where-Object { $_.SessionId -eq $sid -and $_.MainWindowHandle -ne 0 }',
  'ForEach-Object { try { "{0}|{1}|{2}" -f $_.ProcessName, $_.Id, $_.StartTime.ToUniversalTime().Ticks } catch {} }',
].join('; ').replace('; ForEach-Object', ' | ForEach-Object');

function appName(text) {
  const name = typeof text === 'string' ? text.trim().replace(/\.exe$/iu, '') : '';
  return APP.test(name) && !NO_SHELLS.has(name.toLowerCase()) ? name : null;
}

function localEndpoint(raw) {
  const value = typeof raw === 'string' ? raw.trim().replace(/\/$/u, '') : '';
  const port = PORT.exec(value)?.[1];
  if (!port || Number(port) > 65535) throw new Error('Use a local vision server: http://127.0.0.1:PORT/v1.');
  return value;
}
function kindOfError(err) {
  if (err?.code === 'ENOENT') return 'missing';
  if (/match official|not the pinned|outside the selected/u.test(err?.message || '')) return 'integrity';
  return 'unavailable';
}
function localDirectory(dir) {
  if (typeof dir !== 'string' || CONTROL.test(dir) || dir.length > 500 || !path.isAbsolute(dir)) return false;
  return process.platform !== 'win32' || /^[A-Za-z]:[\\/]/u.test(dir) && !dir.slice(2).includes(':');
}
async function knownRuntime(dir) {
  if (!localDirectory(dir)) throw new Error('Select a local Freefall installation folder.');
  const root = await realpath(dir);
  await validateFreefallRuntime({ installRoot: root, fixture: true });
  return root;
}
async function windowApps() {
  if (process.platform !== 'win32') return [];
  const windows = process.env.SystemRoot;
  if (!windows || !localDirectory(windows)) throw new Error('Windows app list is unavailable.');
  const exe = path.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await exec(exe, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', SELECT_TARGETS,
  ], { windowsHide: true, timeout: 8000, maxBuffer: 64 * 1024 });
  return stdout.split(/\r?\n/u);
}

function safeTargets(list) {
  const apps = new Map();
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const [image,pid,started,...extra] = raw.trim().split('|');
    const name = appName(image);
    if (!name || extra.length || !/^[1-9][0-9]{0,9}$/u.test(pid||'') || !/^[1-9][0-9]{0,18}$/u.test(started||'')) continue;
    const key = name.toLowerCase();
    const n = (apps.get(key)?.count || 0) + 1;
    apps.set(key, { app: name, label: name + '.exe' + (n > 1 ? ' · ' + n + ' instances' : ''), count: n, identity:pid+'|'+started });
  }
  return [...apps.values()].sort((a,b) => a.app.localeCompare(b.app)).slice(0, 100);
}

async function defaultModelCheck(endpoint, key) {
  const headers = typeof key === 'string' && key ? { Authorization: 'Bearer ' + key } : {};
  const response = await fetch(endpoint + '/models', { headers, redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!response.ok) {
    await response.body?.cancel();
    return { connected: false, models: [], reason: 'Vision server returned HTTP ' + response.status + '.' };
  }
  const rd = response.body?.getReader();
  if (!rd) return { connected: true, models: [], reason: 'No model list returned.' };
  const decode = new TextDecoder();
  let total = 0, text = '';
  try {
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      total += value.byteLength;
      if (total > 256 * 1024) return { connected: true, models: [], reason: 'Model list omitted because it is too large.' };
      text += decode.decode(value, {stream:true});
    }
    text += decode.decode();
  } finally { await rd.cancel().catch(() => {}); }
  let models = [];
  try {
    const items = JSON.parse(text).data;
    if (Array.isArray(items)) models = [...new Set(items.map(x => x?.id).filter(x => typeof x === 'string' && x.length && x.length <= 160 && !CONTROL.test(x)))].slice(0,100);
  } catch {}
  return { connected: true, models, reason: 'Choose a vision-capable model. Listing models does not check image support.' };
}

export class FreefallEngine {
  #stateDir; #baseDir; #emit; #probe; #lookup; #run; #modelCheck;
  #selected = null; #preparing = false; #pending = null; #expiry = null; #job = null; #ctl = null; #closing = false;
  constructor({stateDir,baseDir,emit}, dependencies = {}) {
    if (!path.isAbsolute(stateDir) || !path.isAbsolute(baseDir)) throw new Error('Freefall requires isolated absolute paths.');
    this.#stateDir=path.join(stateDir,'freefall');
    this.#baseDir=baseDir;
    this.#emit=typeof emit === 'function' ? emit : () => {};
    // Injection is available only in the native Node module tests, never through RPC.
    this.#probe=dependencies.probe ?? knownRuntime;
    this.#lookup=dependencies.lookup ?? windowApps;
    this.#run=dependencies.run ?? runFreefall;
    this.#modelCheck=dependencies.checkModel ?? defaultModelCheck;
  }
  #send(type,data) { try {this.#emit({engine:'freefall',type,data});} catch {} }
  #clearPending() {clearTimeout(this.#expiry); this.#expiry=null; this.#pending=null;}
  async #runtime() {
    const file = path.join(this.#stateDir,'runtime.json');
    let preference = this.#selected;
    if (!preference) try {
      if ((await stat(file)).size <= 4096) preference = JSON.parse(await readFile(file,'utf8')).path;
    } catch {}
    const portable = path.join(this.#baseDir,'r4-native','runtime','freefall');
    const installed = process.env.ProgramFiles ? path.join(process.env.ProgramFiles,'Freefall') : null;
    // Never fall back silently if user chose a different runtime.
    const options = preference ? [[preference,'Selected Freefall 0.3.0']] :
      [[portable,'Freefall 0.3.0 · included'], ...(installed ? [[installed,'Freefall 0.3.0 · installed']] : [])];
    let last = 'missing';
    for (const [location,label] of options) try {
      const root=await this.#probe(location);
      return { root,label,defaultRuntimeFound:!preference, reason:'' };
    } catch (err) {
      const failure=kindOfError(err);
      if (failure !== 'missing') last=failure;
    }
    return { root:null,label:'Not configured',defaultRuntimeFound:false,
      reason:last==='integrity'?'Files do not match the official Freefall 0.3.0 runtime. Pick or restore a clean copy.':
      preference?'The selected Freefall folder is unavailable. Pick its new location.':'Freefall 0.3.0 was not found. Pick the folder containing bin and brain.' };
  }
  async #status() {
    const r=await this.#runtime();
    return {ready:!!r.root,busy:!!this.#job,runtimeLabel:r.label,platform:process.platform,
      version:FREEFALL_RELEASE.version,releaseUrl:RELEASE,reason:r.reason,
      defaultRuntimeFound:r.defaultRuntimeFound };
  }
  async #setRuntime(params) {
    if (this.#job || this.#preparing) throw new Error('Stop the current preview before changing the Freefall runtime.');
    if (!localDirectory(params.path)) throw new Error('Select a local Freefall installation folder.');
    let selected;
    try { selected=await this.#probe(params.path); }
    catch (err) { throw new Error(kindOfError(err)==='integrity'?'The folder does not match official Freefall 0.3.0.':'Choose the Freefall 0.3.0 folder containing bin and brain.'); }
    if (this.#job || this.#preparing || this.#closing) throw new Error('Wait for the current Freefall operation.');
    this.#clearPending();
    await mkdir(this.#stateDir,{recursive:true});
    const tmp=path.join(this.#stateDir,'runtime-'+randomBytes(8).toString('hex')+'.tmp');
    await writeFile(tmp,JSON.stringify({path:selected}),{flag:'wx',mode:0o600});
    await rename(tmp,path.join(this.#stateDir,'runtime.json'));
    this.#selected=selected;
    return this.#status();
  }
  async #windowList() {
    if (process.platform !== 'win32') return { targets:[],reason:'App capture is supported only on Windows.' };
    try {const targets=safeTargets(await this.#lookup()); return {targets,reason:targets.length?'':'Open a normal app window, then refresh.'};}
    catch {return {targets:[],reason:'Could not list app windows. Freefall never falls back to the full desktop.'};}
  }
  async #targets() {
    const found=await this.#windowList();
    return {...found,targets:found.targets.map(({app,label,count})=>({app,label,count}))};
  }
  async #prepare(p) {
    if (this.#job || this.#preparing) throw new Error('A Freefall preview is already in progress.');
    this.#preparing=true; this.#clearPending();
    try {
      if (p.source !== 'window' && p.source !== 'sample') throw new Error('Choose a sample or one Windows app.');
      const fixture=p.source==='sample';
      const runtime=await this.#runtime();
      if (!runtime.root) throw new Error(runtime.reason);
      let input, identity=null;
      if (fixture) {
        if (p.app || p.endpoint || p.model || p.apiKey) throw new Error('Sample does not accept a target, model or key.');
        input = {installRoot:runtime.root,fixture:true,prompt:p.prompt,seconds:p.seconds??8};
      } else {
        const name=appName(p.app);
        if (!name) throw new Error('Choose one supported app from the list.');
        const {targets}=await this.#windowList();
        const target=targets.find(x => x.app.toLowerCase()===name.toLowerCase());
        if (!target) throw new Error('Selected app has no visible window. Open it and refresh the list.');
        if (target.count>1) throw new Error('Several instances are open. Leave only the one you want Freefall to read.');
        identity=target.identity;
        input = {installRoot:runtime.root,fixture:false,app:target.app,endpoint:localEndpoint(p.endpoint),
          model:p.model,apiKey:p.apiKey,prompt:p.prompt,seconds:p.seconds??90};
      }
      const disclosure = describeFreefallRun(input);
      if (this.#closing) throw new Error('Freefall is closing.');
      const consentId=randomBytes(24).toString('hex');
      this.#pending={consentId,input,identity,expires:Date.now()+TTL};
      this.#expiry=setTimeout(()=>this.#clearPending(),TTL);
      this.#expiry.unref();
      return {consentId,target:disclosure.target,destination:disclosure.destination,model:disclosure.model,
        seconds:disclosure.seconds, summary:disclosure.summary+' Runtime: '+runtime.label+'.'};
    } finally {this.#preparing=false;}
  }
  async #execute(pending,ctl) {
    const {input}=pending;
    try {
      const confirmTarget=async () => {
        if (input.fixture) return true;
        const {targets}=await this.#windowList();
        return targets.some(x=>x.count===1 && x.identity===pending.identity && x.app.toLowerCase()===input.app.toLowerCase());
      };
      if (!await confirmTarget()) return {status:'failed',detail:'The selected app changed while waiting for approval. No screen was read.',output:''};
      if (ctl.signal.aborted) return {status:'stopped',detail:'Stopped before capture.',output:''};
      await mkdir(this.#stateDir,{recursive:true});
      const result=await this.#run(input,{signal:ctl.signal,scratchRoot:this.#stateDir,
        confirm:async () => !ctl.signal.aborted, confirmTarget, onStatus:message=>this.#send('progress',{message})});
      if (input.fixture && result.status==='done') return {...result,detail:'Sample finished. Generated by a test model; no action was executed.'};
      return result;
    } catch {
      return {status:ctl.signal.aborted?'stopped':'failed',detail:ctl.signal.aborted?'Freefall stopped.':'Freefall could not start or cleanly stop its local process.',output:''};
    }
  }
  async #approvedRun(p) {
    if (this.#closing || this.#job) throw new Error('Freefall is busy or closing.');
    const pending=this.#pending;
    // The Rust gate is the only sender of this field. Consent never comes from
    // request JSON submitted to the generic renderer-facing RPC command.
    if (!pending || p.nativeApproved!==true || pending.expires<=Date.now() || p.consentId!==pending.consentId) {
      throw new Error('Freefall requires current native confirmation for this exact run.');
    }
    this.#clearPending();
    const ctl=new AbortController();
    this.#ctl=ctl;
    this.#job=this.#execute(pending,ctl);
    try {return await this.#job;}
    finally {this.#job=null; this.#ctl=null;}
  }
  async call(method,params={}) {
    if (this.#closing) throw new Error('Freefall is closing.');
    const p=params && typeof params==='object' && !Array.isArray(params)?params:{};
    switch (method) {
      case 'status':return this.#status();
      case 'setRuntime':return this.#setRuntime(p);
      case 'targets':return this.#targets();
      case 'checkModel':{
        const endpoint=localEndpoint(p.endpoint);
        if (p.apiKey != null && (typeof p.apiKey!=='string' || p.apiKey.length>2048 || CONTROL.test(p.apiKey))) throw new Error('Invalid local server key.');
        try { return await this.#modelCheck(endpoint,p.apiKey); }
        catch {return {connected:false,models:[],reason:'Could not reach that local vision server.'};}
      }
      case 'prepare':return this.#prepare(p);
      case 'run':return this.#approvedRun(p);
      case 'stop':{
        this.#clearPending(); const stopping=!!this.#ctl; this.#ctl?.abort(); return {stopping};
      }
      default:throw new Error('Unknown Freefall command.');
    }
  }
  async close() {
    this.#closing=true; this.#clearPending(); this.#ctl?.abort(); await this.#job;
  }
}