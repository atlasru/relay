import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FreefallEngine } from '../modules/freefall.mjs';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const baseDir=path.dirname(root);
const owned=new Set();
const scratch=path.join(root,'tests');
const fresh=async()=>{const p=await mkdtemp(path.join(scratch,'freefall-test-')); owned.add(p); return p;};
after(async()=>{for(const p of owned) if(path.dirname(p)===scratch && /^freefall-test-[A-Za-z0-9]{6}$/u.test(path.basename(p))) await rm(p,{recursive:true,force:true});});
const quiet=()=>{};
const fixture=()=>({source:'sample',prompt:'Practice one dry-run preview',seconds:6});
const live=(endpoint='http://127.0.0.1:8123/v1')=>({source:'window',app:'Notepad',endpoint,model:'vision-local',apiKey:'TEST_NOT_A_REAL_KEY',prompt:'Read a sample paragraph',seconds:5});
function harness(stateDir, deps = {}, emit = quiet) {
  return new FreefallEngine({stateDir,baseDir,emit},{probe:async p=>p,lookup:async()=>['Notepad|1|1','Relay|2|2','WindowsTerminal|3|3','explorer|4|4'],
    run:async()=>({status:'done',detail:'fixture transport test',output:'test only'}),...deps});
}

test('absent runtime gives a recovery path with no executable spawn', async()=>{
  const e=harness(await fresh(),{probe:async()=>{throw Object.assign(Error('missing'),{code:'ENOENT'});}});
  const s=await e.call('status');
  assert.equal(s.ready,false);
  assert.match(s.reason,/pick/i);
  assert.match(s.releaseUrl,/releases\/tag\/v0\.3\.0$/u);
  await assert.rejects(e.call('prepare',fixture()),/not found/i);
  await e.close();
});

test('one shot run requires exact prepared ID and native approval, sample is conspicuously synthetic',async()=>{
  let called=0;
  const e=harness(await fresh(),{run:async(input,opts)=>{
    called++;
    assert.equal(input.fixture,true);
    assert(await opts.confirm());
    return {status:'done',detail:'fixture transport test',output:'test only'};
  }});
  const p=await e.call('prepare',fixture());
  assert.match(p.summary,/canned walkthrough/iu);
  assert.match(p.target,/fixture/iu);
  await assert.rejects(e.call('run',{consentId:p.consentId}),/native confirmation/iu);
  await assert.rejects(e.call('run',{consentId:'unrelated',nativeApproved:true}),/native confirmation/iu);
  assert.equal(called,0);
  const out=await e.call('run',{consentId:p.consentId,nativeApproved:true});
  assert.equal(out.status,'done');assert.match(out.detail,/test model/u);
  await assert.rejects(e.call('run',{consentId:p.consentId,nativeApproved:true}),/native confirmation/iu);
  assert.equal(called,1);
  await e.close();
});
test('sample refuses any target, endpoint or key',async()=>{
  const e=harness(await fresh());
  for(const payload of [{endpoint:'http://127.0.0.1:8123/v1'},{app:'Notepad'},{model:'nefarious'},{apiKey:'private'}])
    await assert.rejects(e.call('prepare',{...fixture(),...payload}),/does not accept/u);
  await e.close();
});
test('prepare and model check reject non-loopback endpoints', {skip:process.platform!=='win32'}, async()=>{
  const e=harness(await fresh(),{checkModel:async()=>{throw Error('must not dispatch');}});
  for(const raw of ['http://localhost:8123/v1','http://127.0.0.1:8123/v1?q=1','https://example.com/v1','http://127.0.0.1@8.8.8.8:8123/v1','http://127.0.0.1:65536/v1']) {
    await assert.rejects(e.call('prepare',live(raw)),/local vision server/iu);
    await assert.rejects(e.call('checkModel',{endpoint:raw}),/local vision server/iu);
  }
  await e.close();
});
test('target list hides shell and app itself, no fallback on missing or ambiguous apps', {skip:process.platform!=='win32'}, async()=>{
  let names=['Notepad|1|1','Notepad|2|2','winDoWsTerminal|3|3','explorer|4|4','relay|5|5'];
  const e=harness(await fresh(),{lookup:async()=>names});
  const list=await e.call('targets');assert.equal(list.targets.length,1);assert.equal(list.targets[0].count,2);
  await assert.rejects(e.call('prepare',live()),/several instances/iu);
  names=['Chrome|6|6'];await assert.rejects(e.call('prepare',live()),/no visible window/iu);
  await assert.rejects(e.call('prepare',{...live(),app:'explorer'}),/supported app/iu);
  await e.close();
});
test('approved live preview revalidates the target before any process starts', {skip:process.platform!=='win32'}, async()=>{
  let names=['Notepad|1|1'];
  const e=harness(await fresh(),{lookup:async()=>names,run:async()=>{assert.fail('Target disappeared');}});
  const p=await e.call('prepare',live());
  assert.match(p.summary,/Notepad\.exe/u);
  assert.match(p.summary,/127\.0\.0\.1:8123/u);
  assert.doesNotMatch(JSON.stringify(p),/TEST_NOT_A_REAL_KEY/u);
  names=['Notepad|2|2'];
  const out=await e.call('run',{consentId:p.consentId,nativeApproved:true});
  assert.equal(out.status,'failed');
  assert.match(out.detail,/no screen was read/iu);
  await e.close();
});
test('new preparation and stop invalidate prior consent',async()=>{
  const e=harness(await fresh());
  const a=await e.call('prepare',fixture());
  const b=await e.call('prepare',fixture());
  await assert.rejects(e.call('run',{consentId:a.consentId,nativeApproved:true}),/native confirmation/iu);
  await e.call('stop');
  await assert.rejects(e.call('run',{consentId:b.consentId,nativeApproved:true}),/native confirmation/iu);
  await e.close();
});
test('running job is single-flight and stop aborts it',async()=>{
  let started;
  const running=new Promise(r=>started=r);
  const e=harness(await fresh(),{run:async(input,{signal})=>{
    started();
    while(!signal.aborted) await sleep(10);
    return {status:'stopped',detail:'stopped',output:''};
  }});
  const p=await e.call('prepare',fixture());
  const job=e.call('run',{consentId:p.consentId,nativeApproved:true});
  await running;
  assert.equal((await e.call('status')).busy,true);
  await assert.rejects(e.call('prepare',fixture()),/already in progress/u);
  assert.equal((await e.call('stop')).stopping,true);
  assert.equal((await job).status,'stopped');
  await e.close();
});
test('selected runtime persists only the path and cannot change a prepared approval',async()=>{
  const e=harness(await fresh());
  const p=await e.call('prepare',fixture());
  const status=await e.call('setRuntime',{path:path.join(baseDir,'runtime-for-test')});
  assert.equal(status.runtimeLabel,'Selected Freefall 0.3.0');
  await assert.rejects(e.call('run',{consentId:p.consentId,nativeApproved:true}),/native confirmation/iu);
  await e.close();
});
test('real produced Freefall v0.3.0 on Windows performs offline synthetic preview, then cleans up',
  {skip:process.env.RELAY_FREEFALL_RUN_REAL_TEST!=='1',timeout:50_000},async()=>{
    const stateDir=await fresh();
    const events=[];
    const e=new FreefallEngine({stateDir,baseDir,emit:event=>events.push(event)});
    try {
      const status=await e.call('status');
      assert.equal(status.ready,true,status.reason);
      const p=await e.call('prepare',fixture());
      const result=await e.call('run',{consentId:p.consentId,nativeApproved:true});
      assert.equal(result.status,'done',JSON.stringify(result));
      assert.match(result.output,/brain verified:/iu);
      assert.match(result.detail,/test model/u);
      assert(events.some(e => e.type==='progress' && /offline demo/u.test(e.data.message)));
      const files=await readdir(path.join(stateDir,'freefall'));
      assert(!files.some(s=>s.startsWith('relay-freefall-')));
      console.info('Real Freefall sample output:',result.output.replace(/stream=(?:[A-Za-z0-9_-]+)/gu,'stream=<test>'));
    } finally {await e.close();}
  });
test('model picker checks a real loopback endpoint, neither sends images nor follows redirects', async()=>{
  const stateDir=await fresh();
  let called=0, redirected=0;
  const server=createServer((req,res)=>{
    assert.equal(req.method,'GET');
    if (req.url==='/other') {
      redirected++; res.end('unexpected'); return;
    }
    assert.equal(req.url,'/v1/models');
    assert.equal(req.headers.authorization,'Bearer TEST_LOCAL_ONLY');
    called++;
    if (called===1) res.end(JSON.stringify({data:[{id:'qwen3-vl:4b'},{id:'qwen3-vl:4b'},{id:5},{id:'llava'}]}));
    else {res.writeHead(302,{Location:'/other'});res.end();}
  });
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
  const e=new FreefallEngine({stateDir,baseDir,emit:quiet});
  try {
    const endpoint='http://127.0.0.1:'+server.address().port+'/v1';
    const p={endpoint,apiKey:'TEST_LOCAL_ONLY'};
    const a=await e.call('checkModel',p);
    const b=await e.call('checkModel',p);
    assert.deepEqual(a.models,['qwen3-vl:4b','llava']);
    assert.equal(b.connected,false);
    assert.equal(called,2);
    assert.equal(redirected,0);
    assert.doesNotMatch(JSON.stringify({a,b}),/TEST_LOCAL_ONLY/u);
  } finally {await e.close();await new Promise(ok=>server.close(ok));}
});