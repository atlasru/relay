import assert from 'node:assert/strict';
import test from 'node:test';
import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {access,mkdtemp,readFile,realpath,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';
import {promisify} from 'node:util';
import {deflateSync} from 'node:zlib';

const root=path.resolve(import.meta.dirname,'..');
const csc=path.join(process.env.windir??'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe');
const windows=process.platform==='win32'&&await access(csc).then(()=>true,()=>false);
const gguf=Buffer.from('GGUF\u0003\0\0\0','latin1');
const png=(color=23)=>{
  function chunk(type,data){
    const payload=Buffer.concat([Buffer.from(type),data]), size=Buffer.alloc(4), crc=Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    let state=0xffffffff;
    for(const byte of payload){state^=byte;for(let i=0;i<8;i++)state=(state>>>1)^((state&1)?0xedb88320:0);}
    crc.writeUInt32BE((state^0xffffffff)>>>0);
    return Buffer.concat([size,payload,crc]);
  }
  const header=Buffer.alloc(13), image=Buffer.alloc(65*16,color);
  header.writeUInt32BE(16);header.writeUInt32BE(16,4);header.set([8,6],8);
  for(let y=0;y<16;y++)image[y*65]=0;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(image)),chunk('IEND',Buffer.alloc(0))]);
};

test('DeskMate owned GGUF vision through actual R12 bridge and Windows WIC', {skip:!windows,timeout:40000}, async t=>{
  const temp=await realpath(tmpdir()), scratch=await realpath(await mkdtemp(path.join(temp,'relay-local-vision-')));
  assert.equal(path.dirname(scratch).toLowerCase(),temp.toLowerCase());
  assert.match(path.basename(scratch),/^relay-local-vision-[A-Za-z0-9]{6}$/u);
  const scratchProfile=path.join(scratch,'profile');
  const executable=path.join(scratch,'llama-server.exe');
  const projection=path.join(scratch,'projector.gguf');
  await promisify(execFile)(csc,['/nologo','/target:exe','/out:'+executable,path.join(root,'tests-r13','local-fixture.cs')],{windowsHide:true,timeout:10000});
  for(const name of ['text','projector','vision-arch','vision-legacy','vision-negative','vision-wrong-props','vision-decisions']){
    await writeFile(path.join(scratch,name+'.gguf'),gguf);
  }
  const imagePath=path.join(scratch,'screen-secret-path.png');
  await writeFile(imagePath,png());
  const env={};
  for(const key of ['SystemRoot','SystemDrive','ComSpec','WINDIR','PATHEXT','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS']){
    if(process.env[key])env[key]=process.env[key];
  }
  Object.assign(env,{PATH:[path.dirname(process.execPath),path.join(process.env.SystemRoot,'System32'),process.env.SystemRoot].join(';'),
    USERPROFILE:scratch,HOME:scratch,APPDATA:scratch,LOCALAPPDATA:scratch,TEMP:scratch,TMP:scratch});
  const child=spawn(process.execPath,[path.join(root,'bridge-r13.mjs'),path.dirname(root),scratchProfile],
    {env,stdio:['pipe','pipe','ignore'],windowsHide:true,cwd:root});
  const exited=once(child,'exit');
  const lines=createInterface({input:child.stdout});
  const frames=[],pending=new Map();
  let seq=0,badWire=0;
  lines.on('line',line=>{
    let x;try{x=JSON.parse(line);}catch{badWire++;return;}
    if(!x?.result?.preview&&!x?.event?.data?.message?.content)frames.push(line);
    pending.get(x.id)?.(x);
  });
  async function request(engine,method,params={}){
    const id=++seq;
    let timer;
    try{
      return await new Promise((resolve,reject)=>{
        timer=setTimeout(()=>reject(Error(engine+'.'+method+' timed out')),12000);
        pending.set(id,resolve);
        child.stdin.write(JSON.stringify({id,engine,method,params})+'\n');
      });
    }finally{pending.delete(id);clearTimeout(timer);}
  }
  async function call(engine,method,p){
    const frame=await request(engine,method,p);
    assert.equal(frame.ok,true,engine+'.'+method+' '+(frame.error??''));
    return frame.result;
  }
  const local=(m,p)=>call('local',m,p), ff=(m,p)=>call('freefall',m,p);
  const start=async (name,includeProjection=true)=>{
    const s=await local('start',{executable,modelPath:path.join(scratch,name+'.gguf'),
      ...(includeProjection?{mmprojPath:projection}:{}),contextSize:4096});
    assert.equal(s.ready,true,s.error);
    const picked=await ff('visionModels');
    return {status:s,models:picked.models};
  };
  const input=async (id,prompt='What color is the synthetic sample?')=>{
    const {stamp}=await ff('probeImageGrant',{imagePath,nativeFileGranted:true});
    return {source:'file',imagePath,nativeFileGranted:true,nativeFileStamp:stamp,localModelID:id,prompt};
  };
  const approved=consentId=>({consentId,nativeApproved:true});
  const capture=async (id,prompt)=>{
    const prepared=await ff('prepare',await input(id,prompt));
    const review=await ff('review',approved(prepared.consentId));
    assert.equal(review.status,'review',review.detail);
    return {prepared,review};
  };
  try{
    await t.test('asking for vision models never starts or constructs a local runtime',async()=>{
      assert.deepEqual(await ff('visionModels'),{models:[]});
      await assert.rejects(stat(path.join(scratchProfile,'local')),{code:'ENOENT'});
    });
    await t.test('verified GGUF image-to-text only; missing projector, audio/metadata and stale alias stay out',async()=>{
      for(const [file,projector,expected] of [
        ['vision-arch',false,false],['text',true,false],['vision-negative',true,false],
        ['vision-decisions',true,false],['vision-wrong-props',true,false],['vision-legacy',true,true],['vision-arch',true,true],
      ]){
        const {status,models}=await start(file,projector);
        assert.equal(status.vision,expected,file);
        assert.equal(models.length,expected?1:0,file);
        if(expected){
          const choice=models[0];
          assert.deepEqual(Object.keys(choice).sort(),['busy','destination','id','label','local','ready','source']);
          assert.equal(choice.label,file);
          assert.equal(choice.local,true);
          assert.equal(choice.ready,true);
          assert.equal(choice.busy,false);
          assert.match(choice.id,/^llama-vision-[a-f0-9]{36}$/u);
          assert.match(choice.destination,/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/v1\/chat\/completions$/u);
        }
        if(file!=='vision-arch'||!projector)await local('stop');
      }
      assert.equal((await request('local','bindVision',{id:'any'})).ok,false);
      assert.equal((await request('local','visionModels')).ok,false);
    });
    let choice=(await ff('visionModels')).models[0];
    await t.test('exact reviewed bytes are sent only once to the owned local endpoint, not chat history',async()=>{
      const args=await input(choice.id);
      const mixed=await request('freefall','prepare',{...args,endpoint:'https://example.invalid/v1'});
      assert.equal(mixed.ok,false);
      const pre=await ff('prepare',args);
      assert.equal(pre.destination,choice.destination);
      assert.equal(pre.model,choice.label);
      assert.ok(!JSON.stringify(pre).includes(args.nativeFileStamp));
      assert.equal((await request('freefall','run',approved(pre.consentId))).ok,false);
      assert.equal((await request('freefall','review',{consentId:pre.consentId})).ok,false);
      const review=await ff('review',approved(pre.consentId));
      assert.equal(review.status,'review',review.detail);
      assert.equal((await local('status')).busy,false);
      await writeFile(imagePath,png(58)); // Replacing data after preview must not trigger another decode.
      assert.equal((await request('freefall','run',{consentId:pre.consentId})).ok,false);
      const result=await ff('run',approved(pre.consentId));
      assert.equal(result.status,'done',result.detail);
      const exact=createHash('sha256').update(Buffer.from(review.preview.dataUrl.split(',')[1],'base64')).digest('hex');
      assert.equal(result.output,'exact:'+exact);
      assert.equal(result.preview.dataUrl,review.preview.dataUrl);
      assert.equal((await request('freefall','run',approved(pre.consentId))).ok,false);
      assert.deepEqual(await local('sessions'),{sessions:[]});
      await assert.rejects(stat(path.join(scratchProfile,'local','history.json')),{code:'ENOENT'});
    });
    await t.test('stop/restart invalidates reviewed bytes and the old model row even with identical weights',async()=>{
      const old=await capture(choice.id);
      await local('stop');
      assert.deepEqual(await ff('visionModels'),{models:[]});
      const next=await start('vision-arch');
      assert.notEqual(next.models[0].id,choice.id);
      const discarded=await ff('run',approved(old.prepared.consentId));
      assert.equal(discarded.status,'failed');
      assert.match(discarded.detail,/перезапущена|остановлена/u);
      assert.equal((await request('freefall','prepare',await input(choice.id))).ok,false);
      choice=next.models[0];
      const stale=await ff('prepare',await input(choice.id));
      await local('stop');
      const noReview=await ff('review',approved(stale.consentId));
      assert.equal(noReview.status,'failed');
      assert.equal(noReview.preview,undefined);
      choice=(await start('vision-arch')).models[0];
    });
    await t.test('local image inference holds the one owned slot and abort releases it',async()=>{
      const privateSession=(await local('newSession')).session;
      const first=await local('prompt',{sessionId:privateSession.id,text:'fixture-history'});
      assert.equal(first.message.state,'complete');
      const whileChat=await ff('prepare',await input(choice.id));
      const textRun=local('prompt',{sessionId:privateSession.id,text:'fixture-abort'});
      for(let tries=0;tries<50 && !(await local('status')).busy;tries++) await sleep(15);
      assert.equal((await ff('visionModels')).models[0].busy,true);
      const busyReview=await ff('review',approved(whileChat.consentId));
      assert.equal(busyReview.status,'failed');
      assert.match(busyReview.detail,/уже отвечает/u);
      assert.equal(busyReview.preview,undefined);
      assert.equal((await local('abort',{sessionId:privateSession.id})).stopped,true);
      assert.equal((await textRun).message.state,'stopped');
      const before=await readFile(path.join(scratchProfile,'local','history.json'));
      const selected=await capture(choice.id,'fixture-hold');
      const pendingCall=ff('run',approved(selected.prepared.consentId));
      for(let tries=0;tries<50 && !(await local('status')).busy;tries++) await sleep(15);
      assert.equal((await ff('visionModels')).models[0].busy,true);
      assert.equal((await request('local','prompt',{sessionId:privateSession.id,text:'should not enqueue'})).ok,false);
      assert.equal((await ff('stop')).stopping,true);
      assert.equal((await pendingCall).status,'stopped');
      assert.equal((await local('status')).busy,false);
      const after=await readFile(path.join(scratchProfile,'local','history.json'));
      assert.deepEqual(after,before);
      const second=await local('prompt',{sessionId:privateSession.id,text:'fixture-context'});
      assert.equal(second.message.state,'complete');
      const running=await capture(choice.id,'fixture-hold');
      const waiting=ff('run',approved(running.prepared.consentId));
      for(let tries=0;tries<50 && !(await local('status')).busy;tries++) await sleep(15);
      assert.equal((await local('status')).busy,true);
      assert.equal((await local('stop')).phase,'stopped');
      const cancelled=await waiting;
      assert.notEqual(cancelled.status,'done');
      assert.deepEqual(await ff('visionModels'),{models:[]});
    });
    assert.equal(badWire,0);
    assert.doesNotMatch(frames.join('\n'),/relay-local-[a-f0-9]{32}\b/u,'private transport alias appeared in a JSON frame');
    assert.ok(!frames.join('\n').includes('Authorization'),'private auth fields appeared in a JSON frame');
  }finally{
    child.stdin.end();
    await Promise.race([exited,sleep(5500,undefined,{ref:false})]);
    if(child.exitCode===null){child.kill();await exited;}
    lines.close();
    if(await realpath(scratch)===scratch)await rm(scratch,{recursive:true,force:true,maxRetries:2,retryDelay:125});
  }
});
