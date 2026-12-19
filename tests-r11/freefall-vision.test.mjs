import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { FreefallEngine } from '../modules-r11/freefall.mjs';
import {
  FreefallError, WindowsWindowCapture, normalizeVisionEndpoint as endpoint, checkedKey,
  checkedPrompt, guideFromSnapshot, listVisionModels, parseVisionGuide, visionExchange,
} from '../modules-r11/freefall-process.mjs';

const exec = promisify(execFile);
const cwd=path.dirname(fileURLToPath(import.meta.url));
const target=Object.freeze({
  handle:'1a4',pid:200,thread:191,creation:'134000000000000000',tag:'abcd13',title:'Private fixture',
  process:'relay-fixture.exe',signature:'fixture-1',
});
const packet = {source:'window',endpoint:'https://vision.example.test/api/v1',model:'vision-qa',
  apiKey:'fixture-opaque-key',prompt:'Which format control is visible?'};
const image=Buffer.from([255,216,255,224,1,2,255,217]); // JPEG envelope fixture only; no real desktop image.
const reply = (value) => Buffer.from(JSON.stringify({choices:[{message:{content:JSON.stringify(value)}}]}));
const expected = {summary:'Apply the format.',steps:[{title:'Select format',instruction:'Click the visible format control.',target:{x:.24,y:.54}}]};

function fixture(overrides={}) {
  const calls={list:0,validate:0,capture:0,guide:0,check:0,events:[]};
  const defaults = {
    capture: {
      status:async()=>({ready:true,reason:''}),
      targets:async()=>{++calls.list;return [target];},
      validate:async(w)=>{++calls.validate;assert.equal(w,target);},
      capture:async(w)=>{++calls.capture;assert.equal(w,target);return image;},
    },
    guide:async(cfg,frame)=>{++calls.guide;assert.equal(cfg.endpoint.analyze,'https://vision.example.test/api/v1/chat/completions');assert.equal(cfg.key,packet.apiKey);assert.deepEqual(frame,image);return {output:'Format tab',steps:[]};},
    checkModel:async()=>{++calls.check;return {connected:true,models:['vision-qa']};},
  };
  const engine=new FreefallEngine({stateDir:cwd,baseDir:cwd,emit:e=>calls.events.push(e)}, {...defaults,...overrides});
  return {engine,calls,defaults};
}
const selected = async(engine) => (await engine.call('targets')).targets[0].app;
const approved = p => ({consentId:p.consentId,nativeApproved:true});

test('URL and in-memory input boundaries: canonical local, explicit HTTPS, no unsafe URL form or key separators',()=>{
  assert.equal(endpoint('http://localhost:11434/v1/').base,'http://127.0.0.1:11434/v1');
  assert.equal(endpoint('http://[::1]:11434').analyze,'http://[::1]:11434/v1/chat/completions');
  assert.equal(endpoint('https://openrouter.ai/api/v1').remote,true);
  assert.equal(endpoint('https://Vision.Example/v1').models,'https://vision.example/v1/models');
  for(const raw of ['http://192.168.1.1:11434/v1','http://127.1:123/v1','http://2130706433:123/v1',
      'http://localhost.evil:11434/v1','file:///c:/foo','https://a:b@example.org/v1','https://example.org/v1?x=5',
      'https://example.org/v1#none','https://example.org/%2e%2e/v1','https://example.org/raw/../v1',
      'https://example.org//v1','https://example.org/v1/models','https://example.org/v1/chat/completions',
      'https://example.org\\127.0.0.1/v1','https://example.org/v1\n/path']) {
    assert.throws(()=>endpoint(raw),FreefallError,raw);
  }
  assert.throws(()=>checkedKey('key\nBearer other'),FreefallError);
  assert.throws(()=>checkedPrompt('direction\u202esecret'),FreefallError);
  assert.equal(checkedPrompt('First line\r\nSecond line'),'First line\nSecond line');
});
test('list/model-check/prepare never capture or send a frame; native approval is exact and one-shot',async()=>{
  const {engine,calls}=fixture();
  try {
    assert.equal((await engine.call('status')).ready,true);
    await assert.rejects(engine.call('prepare',{...packet,app:'forged hwnd'}));
    await assert.rejects(engine.call('prepare',{source:'sample',prompt:'offline'}));
    const app=await selected(engine);
    assert.match(app,/^win-[a-f0-9]{36}$/u);
    const check=await engine.call('checkModel',packet);
    assert.deepEqual(check.models,['vision-qa']);
    const p=await engine.call('prepare',{...packet,app});
    assert.equal(p.destination,'https://vision.example.test/api/v1/chat/completions');
    assert.match(p.target,/Private fixture/u);
    assert.doesNotMatch(JSON.stringify(p),/fixture-opaque-key|Which format/u);
    assert.equal(calls.capture,0);
    assert.equal(calls.guide,0);
    await assert.rejects(engine.call('run',{consentId:p.consentId}));
    await assert.rejects(engine.call('run',{consentId:'different',nativeApproved:true}));
    assert.equal(calls.capture,0);
    await assert.rejects(engine.call('run',approved(p)),/проверь снимок/u);
    await assert.rejects(engine.call('review',{consentId:p.consentId}));
    const shown=await engine.call('review',approved(p));
    assert.equal(shown.status,'review');
    assert.equal(shown.preview.dataUrl,'data:image/jpeg;base64,'+image.toString('base64'));
    assert.equal(calls.capture,1);
    assert.equal(calls.guide,0);
    await assert.rejects(engine.call('review',approved(p)));
    const result=await engine.call('run',approved(p));
    assert.equal(result.status,'done');
    assert.equal(calls.validate,2);
    assert.equal(calls.capture,1);
    assert.equal(calls.guide,1);
    assert.doesNotMatch(JSON.stringify(calls.events),/fixture-opaque-key|Private fixture|image\/|base64/u);
    await assert.rejects(engine.call('run',approved(p)));
  } finally {await engine.close();}
});
test('window identity is rechecked after native yes and target failure never reaches model',async()=>{
  let nth=0;
  const {engine,calls,defaults}=fixture();
  defaults.capture.validate=async()=>{if(++nth>1)throw new FreefallError('Окно изменилось.','FF_TARGET');};
  try {
    const p=await engine.call('prepare',{...packet,app:await selected(engine)});
    const result=await engine.call('review',approved(p));
    assert.equal(result.status,'failed');
    assert.match(result.detail,/изменилось/u);
    assert.equal(calls.capture,0);
    assert.equal(calls.guide,0);
  } finally {await engine.close();}
});
test('Stop racing an asynchronous prepare cannot leave a pending key or fresh grant',async()=>{
  let resume; const wait=new Promise(r=>resume=r);
  let entered; const pending=new Promise(r=>entered=r);
  const {engine,calls,defaults}=fixture();
  defaults.capture.validate=async()=>{entered();await wait;};
  try{
    const app=await selected(engine);
    const preparing=engine.call('prepare',{...packet,app});
    const rejected=assert.rejects(preparing,/отменена/u);
    await pending;
    assert.equal((await engine.call('stop')).stopping,true);
    resume();
    await rejected;
    await assert.rejects(engine.call('run',{nativeApproved:true,consentId:'stale'}));
    assert.equal(calls.capture,0);
    assert.equal(calls.guide,0);
  }finally{resume();await engine.close();}
});
test('exact native cancel and 120 s expiration discard consent without image or endpoint calls',async()=>{
  let now=1000;
  const {engine,calls}=fixture({now:()=>now});
  try {
    const app=await selected(engine);
    const p=await engine.call('prepare',{...packet,app});
    assert.equal((await engine.call('cancelPrepare',{consentId:'wrong'})).cancelled,false);
    assert.equal((await engine.call('cancelPrepare',{consentId:p.consentId})).cancelled,true);
    await assert.rejects(engine.call('run',approved(p)));
    const second=await engine.call('prepare',{...packet,app});
    now+=120_001;
    await assert.rejects(engine.call('run',approved(second)));
    assert.equal(calls.capture,0);
    assert.equal(calls.guide,0);
  } finally {await engine.close();}
});
test('Stop during analysis signals transport, suppresses late response and preview',async()=>{
  let entered;
  const pending=new Promise(r=>entered=r);
  const {engine,calls}=fixture({
    guide:async(_cfg,_frame,signal)=>{
      entered();
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      return {output:'Late content',steps:[],preview:{dataUrl:'not sent'}};
    },
  });
  try {
    const p=await engine.call('prepare',{...packet,app:await selected(engine)});
    await engine.call('review',approved(p));
    const running=engine.call('run',approved(p));
    await pending;
    assert.equal((await engine.call('stop')).stopping,true);
    const result=await running;
    assert.equal(result.status,'stopped');
    assert.ok(!result.preview);
    assert.equal(calls.capture,1);
  } finally {await engine.close();}
});
test('after local review, changed source bytes cannot alter what is sent; Stop and expiry discard reviewed frames',async()=>{
  const captured=Buffer.from(image);
  let now=1000, delivered=[];
  const {engine,defaults}=fixture({now:()=>now,guide:async(_cfg,frame)=>{delivered.push(Buffer.from(frame));return {output:'done'};}});
  defaults.capture.capture=async()=>captured;
  try{
    const app=await selected(engine);
    let p=await engine.call('prepare',{...packet,app});
    await engine.call('review',approved(p));
    captured[4]=8;
    await engine.call('run',approved(p));
    assert.deepEqual(delivered,[image]);
    p=await engine.call('prepare',{...packet,app});
    await engine.call('review',approved(p));
    await engine.call('stop');
    await assert.rejects(engine.call('run',approved(p)));
    p=await engine.call('prepare',{...packet,app});
    await engine.call('review',approved(p));
    now+=120001;
    await assert.rejects(engine.call('run',approved(p)));
    assert.equal(delivered.length,1);
  }finally{await engine.close();}
});
test('hostile model outputs remain safe text and cannot add out-of-range markers',()=>{
  const raw={summary:'Test fixture-opaque-key',
      steps:[{title:'Open',instruction:'Read the visible button.',target:{x:1.75,y:0}},
        {title:'\u202eMenu',instruction:'Click manually.',target:{x:.5,y:1}},
        {title:'invalid',instruction:'',target:{x:.3,y:.1}}]};
  const result=parseVisionGuide(reply(raw),'fixture-opaque-key');
  assert.match(result.output,/\[скрыто\]/u);
  assert.deepEqual(result.steps.map(s=>s.target??null),[null,{x:.5,y:1}]);
  assert.equal(result.steps[1].title,'Menu');
  const fence=String.fromCharCode(96).repeat(3);
  assert.equal(parseVisionGuide(Buffer.from(JSON.stringify({choices:[{message:{content:fence+'json\n'+JSON.stringify(expected)+'\n'+fence}}]}))).steps.length,1);
  const text=parseVisionGuide(Buffer.from(JSON.stringify({choices:[{message:{content:'<img src=x onerror=alert(1)> is plain text'}}]})));
  assert.match(text.output,/^<img/u); // renderer receives only a string, never HTML or an action.
  assert.throws(()=>parseVisionGuide(Buffer.from('{"choices":[{"message":{"tool_calls":[]}}]}')),FreefallError);
});

test('real loopback wiring: exact image payload, key only in Authorization and bounded structured steps',async()=>{
  const reqs=[];
  const server=createServer(async (req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    reqs.push({method:req.method,url:req.url,headers:req.headers,body:Buffer.concat(chunks).toString('utf8')});
    res.setHeader('Content-Type','application/json');
    if (req.url==='/v1/models') return res.end(JSON.stringify({data:[{id:'vision-test'}]}));
    if (req.url==='/v1/chat/completions') return res.end(reply(expected));
    if (req.url==='/redirect/models') {res.writeHead(307,{Location:'/never'});return res.end();}
    if (req.url==='/invalid/models') {res.writeHead(401);return res.end('Do not expose fixture-opaque-key');}
    res.writeHead(404);res.end();
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  try {
    const base='http://127.0.0.1:'+server.address().port;
    const dest=endpoint(base+'/v1');
    const key='fixture-opaque-key';
    assert.deepEqual((await listVisionModels(dest,key)).models,['vision-test']);
    await assert.rejects(listVisionModels(endpoint(base+'/redirect'),key),e=>e.code==='FF_REDIRECT');
    await assert.rejects(listVisionModels(endpoint(base+'/invalid'),key),e=>e.code==='FF_AUTH' && !e.message.includes(key));
    assert.equal(reqs.length,3); assert.ok(reqs.every(x=>x.method==='GET' && !x.body));
    const guide=await guideFromSnapshot({endpoint:dest,model:'vision-test',key,prompt:'Explain format panel.',seconds:5},image);
    assert.deepEqual(guide.steps,expected.steps);
    const data=JSON.parse(reqs[3].body);
    assert.equal(reqs[3].url,'/v1/chat/completions');
    assert.equal(reqs[3].headers.authorization,'Bearer '+key);
    assert.equal(guide.preview.dataUrl,'data:image/jpeg;base64,'+image.toString('base64'));
    assert.equal(data.messages[1].content[1].image_url.url,guide.preview.dataUrl);
    assert.ok(!reqs[3].body.includes(key));
    assert.equal(reqs[3].method,'POST');
    assert.ok(!JSON.stringify(guide).includes(key));
  } finally {await new Promise(r=>server.close(r));}
});

const openssl=process.platform==='win32'?'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe':'/usr/bin/openssl';
test('real HTTPS verifies certificate before key traffic; trusted local fixture then serves the model catalog',async t=>{
  let server;
  const work=await mkdtemp(path.join(tmpdir(),'relay-ff-tls-'));
  const certPath=path.join(work,'cert.pem'), keyPath=path.join(work,'key.pem');
  const old=getCACertificates('default');
  let seen=0;
  try {
    try {
      await exec(openssl,['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=localhost',
        '-addext','subjectAltName=IP:127.0.0.1','-keyout',keyPath,'-out',certPath],{windowsHide:true,timeout:12000});
    } catch (e) {
      if(e.code==='ENOENT'){t.skip('Trusted OpenSSL install is not present for local TLS fixture.');return;}
      throw e;
    }
    const [cert,key]=await Promise.all([readFile(certPath,'utf8'),readFile(keyPath,'utf8')]);
    server=createTlsServer({key,cert},(req,res)=>{
      ++seen;
      assert.equal(req.url,'/v1/models');
      assert.equal(req.headers.authorization,'Bearer fixture-tls-key');
      res.end(JSON.stringify({data:[{id:'vision-tls'}]}));
    });
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const dest=endpoint('https://127.0.0.1:'+server.address().port+'/v1');
    await assert.rejects(listVisionModels(dest,'fixture-tls-key'),e=>e.code==='FF_TLS');
    assert.equal(seen,0);
    setDefaultCACertificates([...old,cert]);
    assert.deepEqual((await listVisionModels(dest,'fixture-tls-key')).models,['vision-tls']);
    assert.equal(seen,1);
  } finally {
    setDefaultCACertificates(old);
    if(server) await new Promise(r=>server.close(r));
    if(path.dirname(work)===tmpdir() && path.basename(work).startsWith('relay-ff-tls-')) {
      // Only test-created paths, confirmed within the one new fixture directory.
      await Promise.all([rm(certPath,{force:true}),rm(keyPath,{force:true})]);
      await (await import('node:fs/promises')).rmdir(work);
    }
  }
});

test('production Windows helper hash check and rejected invalid target; no live windows listed/captured',{skip:process.platform!=='win32'},async()=>{
  const helper=new WindowsWindowCapture();
  assert.equal((await helper.status()).ready,true);
  await assert.rejects(helper.validate({...target,handle:'1',pid:1,thread:1,creation:'1',tag:'1'}),e=>e.code==='FF_TARGET');
});
