import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, copyFile, writeFile, readFile, rm, symlink, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'

const fixture = String.raw`
import { writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
let releases = [];
export class LocalEngine {
  constructor({stateDir, emit}) { this.stateDir=stateDir; this.emit=emit; this.owner=randomUUID(); }
  async call(method,{text}){
    if(method==='hold') return new Promise(resolve=>releases.push(resolve));
    if(method==='stop') { for(const release of releases) release({stopped:true}); releases=[]; return {stopped:true}; }
    if(method==='error') throw Error(text);
    if(method==='large') return {data:'a'.repeat(8*1024*1024)};
    if(method==='event') {
      console.log('fixture log outside RPC');
      this.emit({engine:'dsh',type:'not-ours',data:{}});
      this.emit({engine:'local',type:'ours',data:{example:true}});
    }
    return {owner:this.owner,stateDir:this.stateDir};
  }
  async close() { await writeFile(path.join(this.stateDir,'closed.txt'),'fixture closed'); }
}
`;
const probes = [
  'Authorization: Basic dGhpcy1pcy1maXh0dXJlLW9ubHk=',
  '{"access_token":"mock-access-token-string-ONLY"}',
  '{"refreshToken":"mock-refresh-token-string-ONLY"}',
  '[REDIRECT] https://localhost/oauth?code=mock-auth-code-ONLY&state=state1',
];
const fictional = ['dGhpcy1pcy1maXh0dXJlLW9ubHk=', 'mock-access-token-string-ONLY', 'mock-refresh-token-string-ONLY', 'mock-auth-code-ONLY'];

async function setup(t, {link=false}={}){
  const root=await mkdtemp(path.join(await realpath(os.tmpdir()),'relay-review-'));
  let cleanupChild;
  t.after(async()=>{if(cleanupChild) await cleanupChild(); await rm(root,{recursive:true,force:true});});
  const work=path.join(root,'relay');
  await mkdir(path.join(work,'modules'),{recursive:true});
  await copyFile(new URL('../bridge.mjs',import.meta.url),path.join(work,'bridge.mjs'));
  await writeFile(path.join(work,'modules','local.mjs'),fixture);
  const state=path.join(root,'data');
  if(link) {
    const target=path.join(root,'outside');
    await mkdir(target);
    try { await symlink(target,state,process.platform==='win32'?'junction':'dir'); }
    catch(error) {
      if(['EPERM','EACCES','ENOTSUP'].includes(error?.code)){t.skip('creating a test directory link not permitted');return null;}
      throw error;
    }
  }
  const child=spawn(process.execPath,[path.join(work,'bridge.mjs'),root,state],{cwd:work,windowsHide:true,stdio:['pipe','pipe','pipe']});
  const exit=once(child,'exit');
  const pending=new Map(), events=[], errors=[], other=[];
  let id=0;
  child.stdin.on('error',()=>{});
  child.stderr.setEncoding('utf8');child.stderr.on('data',s=>errors.push(s));
  const lines=createInterface({input:child.stdout});
  lines.on('line',line=>{
    try {
      const o=JSON.parse(line);
      if(o.event) events.push(o.event);
      else if(pending.has(o.id)){pending.get(o.id)(o);pending.delete(o.id);}
      else other.push(o);
    } catch {other.push(line);}
  });
  cleanupChild=async()=>{if(child.exitCode===null&&child.signalCode===null){child.stdin.end(); await exit;} child.stdout.destroy();child.stderr.destroy();};
  function command(method,params={}) {
    const q={id:++id,engine:'local',method,params};
    return new Promise(resolve=>{
      pending.set(q.id,resolve);
      child.stdin.write(JSON.stringify(q)+'\n');
    });
  }
  return {child,exit,state,command,events,errors,other};
}

test('real bridge multiplexes fixture replies, keeps stdout structured, and closes cleanly on EOF',{timeout:10_000},async t=>{
  const f=await setup(t);
  const [a,b]=await Promise.all([f.command('status'),f.command('event')]);
  assert.equal(a.ok,true);assert.equal(b.ok,true);
  assert.equal(a.result.owner,b.result.owner);
  assert.equal(a.result.stateDir,path.join(f.state,'local'));
  assert.deepEqual(f.events,[{engine:'local',type:'ours',data:{example:true}}]);
  assert.deepEqual(f.other,[]);
  f.child.stdin.end();
  assert.deepEqual(await f.exit,[0,null]);
  assert.equal(await readFile(path.join(f.state,'local','closed.txt'),'utf8'),'fixture closed');
  assert.match(f.errors.join(''),/fixture log outside RPC/);
});

test('rejects a reparse-point state directory without starting any engine',{timeout:10_000},async t=>{
  const f=await setup(t,{link:true});
  if(!f)return;
  assert.deepEqual(await f.exit,[2,null]);
  assert.deepEqual(f.events,[]);
});

test('a huge response fails cleanly and the next request still succeeds',{timeout:10_000},async t=>{
  const f=await setup(t);
  const r=await f.command('large');
  assert.equal(r.ok,false);
  assert.match(r.error,/size limit/);
  assert.equal((await f.command('status')).ok,true);
});

test('engine exception text redacts structured credentials and callback code',{timeout:10_000},async t=>{
  const f=await setup(t);
  const results=await Promise.all(probes.map(text=>f.command('error',{text})));
  assert.ok(results.every(x=>x.ok===false));
  const leaks=fictional.filter((secret,i)=>results[i].error.includes(secret));
  assert.equal(leaks.length,0,'synthetic credentials appeared in engine error responses');
});

test('Stop can cancel outstanding work even with saturated normal-request quota',{timeout:10_000},async t=>{
  const f=await setup(t);
  const hold=Array.from({length:24},()=>f.command('hold'));
  await sleep(350);
  const stop=await f.command('stop');
  assert.equal(stop.ok,true,'Stop was rejected under load');
  const outcomes=await Promise.all(hold);
  assert.ok(outcomes.some(x=>x.ok && x.result.stopped),'no admitted request stopped');
  assert.ok(outcomes.some(x=>!x.ok && /too many/i.test(x.error)),'normal quota was not saturated');
  assert.ok(outcomes.every(x=>x.ok ? x.result.stopped===true : /too many/i.test(x.error)));
});


