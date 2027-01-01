import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, link, symlink, unlink, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolveOpenCodeRuntime, compareOpenCodeVersions, officialPublisher, recheckOpenCodeRuntime } from '../modules-r13/opencode-runtime.mjs';
import { openCodeEngineForTest } from '../modules-r13/opencode.mjs';

const signature={subject:'CN="Anomaly Innovations, Inc https://anoma.ly/", O="Anomaly Innovations, Inc https://anoma.ly/", L=Dover, S=Delaware, C=US',issuer:'CN=Microsoft ID Verified CS AOC CA 03, O=Microsoft Corporation, C=US'};
const fakeBundle={source:'bundled',version:'2.6.3'};
async function fixture(t, version='2.7.0', nativeName='cli-windows-x64') {
  const dir=await mkdtemp(join(await realpath(tmpdir()),'relay-runtime-fixture-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const profile=join(dir,'profile'), appdata=join(profile,'AppData','Roaming');
  const root=join(appdata,'npm','node_modules','@opencode','cli');
  const packageDir=join(root,'node_modules','@opencode',nativeName);
  const path=join(root,'bin','opencode.exe'), peer=join(packageDir,'bin','opencode.exe');
  await mkdir(join(root,'bin'),{recursive:true}); await mkdir(join(packageDir,'bin'),{recursive:true});
  const m={name:'@opencode/cli',version,bin:{opencode:'./bin/opencode.exe'}};
  const nm={name:'@opencode/'+nativeName,version,os:['win32'],cpu:['x64']};
  await writeFile(join(root,'package.json'),JSON.stringify(m));
  await writeFile(join(packageDir,'package.json'),JSON.stringify(nm));
  await writeFile(path,'Synthetic inert payload, not executable'); await link(path,peer);
  let calls=0;
  const input={profile,appdata,bundled:join(dir,'missing.exe'),scratch:dir,
    verifier:async(p,s)=>{assert.equal(p,path);assert.equal(s,dir);calls++;return signature;},checkBundle:async()=>fakeBundle};
  return {dir,root,path,peer,packageDir,m,nm,input,calls:()=>calls};
}

test('numeric stable 2.x comparison; exact Windows publisher and issuer only',()=>{
  assert.ok(compareOpenCodeVersions('2.10.0','2.9.9')>0);
  assert.ok(compareOpenCodeVersions('2.7.12','2.7.3')>0);
  assert.equal(compareOpenCodeVersions('2.7.0','2.7.0'),0);
  for(const s of ['3.0.0','2.07.0','2.7.0-pre.1','2.7','2.7.0+build','v2.7.0','2.99999999.0'])
    assert.throws(()=>compareOpenCodeVersions(s,'2.6.3'));
  assert.ok(officialPublisher(signature));
  assert.ok(officialPublisher({...signature,issuer:signature.issuer.replace(' 03',' 07')}));
  for(const s of [{...signature,subject:'Fake '+signature.subject},{...signature,issuer:'Proxy '+signature.issuer},{...signature,issuer:'CN=Microsoft, C=US'}]) assert.ok(!officialPublisher(s));
});
test('signed local native npm package selected over fallback, rechecked before startup', async t=>{
  const f=await fixture(t,'2.10.0');
  const actual=await resolveOpenCodeRuntime(f.input);
  assert.equal(actual.path,f.path); assert.equal(actual.version,'2.10.0'); assert.equal(actual.source,'installed'); assert.equal(f.calls(),1);
  await recheckOpenCodeRuntime(actual);
  await writeFile(f.path,'changed');
  await assert.rejects(recheckOpenCodeRuntime(actual),/changed/);
});
test('baseline is used only when it is the CLI-selected native hardlink',async t=>{
  const f=await fixture(t,'2.10.0','cli-windows-x64-baseline');
  const other=join(f.root,'node_modules','@opencode','cli-windows-x64');
  await mkdir(join(other,'bin'),{recursive:true});
  await writeFile(join(other,'bin','opencode.exe'),'Other native binary');
  await writeFile(join(other,'package.json'),JSON.stringify({...f.nm,name:'@opencode/cli-windows-x64'}));
  const actual=await resolveOpenCodeRuntime(f.input);
  assert.equal(actual.path,f.path); assert.equal(actual.source,'installed'); assert.equal(f.calls(),1);
  await unlink(f.peer); await writeFile(f.peer,'Synthetic inert payload, not executable');
  assert.equal((await resolveOpenCodeRuntime(f.input)).source,'bundled'); assert.equal(f.calls(),1);
});
test('old, unsupported, wrong package metadata and untrusted publisher fail closed',async t=>{
  for(const value of ['2.6.2','3.0.0','2.7.0-beta.1']) {
    const f=await fixture(t,value); assert.equal((await resolveOpenCodeRuntime(f.input)).source,fakeBundle.source); assert.equal(f.calls(),0);
  }
  const f=await fixture(t);
  assert.equal((await resolveOpenCodeRuntime({...f.input,verifier:async()=>({...signature,subject:'Unknown'})})).source,fakeBundle.source);
  await assert.rejects(resolveOpenCodeRuntime({...f.input,verifier:async()=>{throw Error('offline unavailable')},checkBundle:async()=>{throw Error()}}),/local package\/version\/publisher could not be verified/);
  await writeFile(join(f.packageDir,'package.json'),JSON.stringify({...f.nm,version:'2.7.1'}));
  assert.equal((await resolveOpenCodeRuntime(f.input)).source,fakeBundle.source); assert.equal(f.calls(),0);
});
test('foreign, relative and redirected roots and replaced native copy rejected before verifier',async t=>{
  const f=await fixture(t);
  for(const appdata of [f.dir,'AppData/Roaming',join(f.dir,'foreign')]) assert.equal((await resolveOpenCodeRuntime({...f.input,appdata})).source,fakeBundle.source);
  await unlink(f.peer); await writeFile(f.peer,'Synthetic inert payload, not executable');
  assert.equal((await resolveOpenCodeRuntime(f.input)).source,fakeBundle.source); assert.equal(f.calls(),0);
  // Use junction on Windows so no developer-mode symlink permission is needed.
  const linkProfile=join(f.dir,'redirected');
  try { await symlink(f.input.profile,linkProfile,process.platform==='win32'?'junction':'dir'); }
  catch(e) { if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(e.code)) { t.diagnostic('Windows runner does not allow fixture junctions'); return; } throw e; }
  assert.equal((await resolveOpenCodeRuntime({...f.input,profile:linkProfile,appdata:join(linkProfile,'AppData','Roaming')})).source,fakeBundle.source);
  assert.equal(f.calls(),0);
});
test('changed runtime during verification is never started',async t=>{
  const f=await fixture(t);
  assert.equal((await resolveOpenCodeRuntime({...f.input,verifier:async()=>{await writeFile(f.path,'modified');return signature}})).source,fakeBundle.source);
});

test('local /api/info identity and actual selected version; private discovery env does not leak',async t=>{
  const dir=await mkdtemp(join(await realpath(tmpdir()),'relay-runtime-api-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const script=join(dir,'fixture.cjs');
  await writeFile(script,`const http=require('node:http'),fs=require('node:fs');let port;const mode=process.env.FIXTURE_MODE;
  const server=http.createServer((req,res)=>{if(req.headers.authorization!=='Basic '+Buffer.from('opencode:'+process.env.OPENCODE_PASSWORD).toString('base64')){res.writeHead(401);return res.end()}
  res.writeHead(200,{'content-type':'application/json'});const c=JSON.parse(fs.readFileSync(process.env.OPENCODE_CONFIG));
  const deny=JSON.stringify(c.permissions)==='[{"action":"*","resource":"*","effect":"deny"}]';
  const safe=!process.env.RELAY_OPENCODE_DISCOVERY_APPDATA&&!process.env.RELAY_OPENCODE_DISCOVERY_PROFILE&&process.env.OPENCODE_DISABLE_AUTOUPDATE==='1'&&process.env.OPENCODE_DISABLE_PROJECT_CONFIG==='1'&&deny;
  let data=req.url==='/api/info'?{version:safe&&mode!=='version'?'2.10.3':'2.6.3',pid:mode==='pid'?process.pid+1:process.pid,urls:['http://127.0.0.1:'+(mode==='url'?port+1:port)]}:{data:{directory:process.cwd()}};res.end(JSON.stringify(data));});
  server.listen(0,'127.0.0.1',()=>{port=server.address().port;console.log('http://127.0.0.1:'+port)});`);
  process.env.RELAY_OPENCODE_DISCOVERY_APPDATA='SYNTHETIC_DISCOVERY_ONLY';process.env.RELAY_OPENCODE_DISCOVERY_PROFILE='SYNTHETIC_DISCOVERY_ONLY';
  t.after(()=>{delete process.env.RELAY_OPENCODE_DISCOVERY_APPDATA;delete process.env.RELAY_OPENCODE_DISCOVERY_PROFILE});
  for(const mode of ['ok','version','pid','url']) {
    const engine=openCodeEngineForTest({stateDir:join(dir,mode),baseDir:dir},{exe:process.execPath,version:'2.10.3',prefixArgs:[script],env:{FIXTURE_MODE:mode}});
    try {
      if(mode==='ok') assert.equal((await engine.call('start')).version,'2.10.3');
      else await assert.rejects(engine.call('start'),/could not verify/);
    } finally {await engine.close()}
  }
});
