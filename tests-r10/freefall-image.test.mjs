import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp, writeFile, truncate, realpath, mkdir, rmdir, unlink, symlink, rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {FreefallEngine} from '../modules-r10/freefall.mjs';
import {WindowsWindowCapture, normalizeImagePath} from '../modules-r10/freefall-process.mjs';

const cwd=path.dirname(fileURLToPath(import.meta.url));
const EXIF_TEST='not forwarded synthetic metadata';
const winOnly={skip:process.platform!=='win32'};
async function pickerGrant(engine,args) {
  const {stamp}=await engine.call('probeImageGrant',{imagePath:args.imagePath,nativeFileGranted:true});
  return {...args,nativeFileGranted:true,nativeFileStamp:stamp};
}

function png(width=192,height=128) {
  function block(type,data) {
    const name=Buffer.from(type);
    const length=Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    let crc=0xffffffff;
    for(const byte of Buffer.concat([name,data])) {
      crc^=byte;
      for(let j=0;j<8;j++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    const crcBuffer=Buffer.alloc(4);crcBuffer.writeUInt32BE((crc^0xffffffff)>>>0);
    return Buffer.concat([length,name,data,crcBuffer]);
  }
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);
  header[8]=8;header[9]=6;
  // Generated pixels only. Distinct opaque colors and transparent non-white data.
  const scan=Buffer.alloc((width*4+1)*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
    const i=y*(width*4+1)+x*4+1;
    const red=(y<height/2)!==(x<width/2);
    scan.set(red?[225,35,60,255]:[35,195,100,255],i);
    if(x<8 && y<8) scan[i+3]=0;
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),block('IHDR',header),
    block('tEXt',Buffer.from('Comment\0'+EXIF_TEST)),block('IDAT',deflateSync(scan)),block('IEND',Buffer.alloc(0))]);
}
function jpegSize(b) {
  assert.equal(b.readUInt16BE(0),0xffd8);
  assert.equal(b.readUInt16BE(b.length-2),0xffd9);
  let i=2;
  while(i+9<b.length && b[i]===255) {
    const marker=b[i+1], segment=b.readUInt16BE(i+2);
    assert.ok(segment>=2 && i+2+segment<=b.length);
    if(marker===0xc0 || marker===0xc1 || marker===0xc2) return [b.readUInt16BE(i+7),b.readUInt16BE(i+5)];
    if(marker===0xda) break;
    i+=2+segment;
  }
  throw Error('Fixture received no JPEG dimensions');
}

async function fixture(t) {
  const work=await realpath(await mkdtemp(path.join(tmpdir(),'relay-ff-image-')));
  assert.equal(path.dirname(work).toLowerCase(),(await realpath(tmpdir())).toLowerCase());
  assert.ok(path.basename(work).startsWith('relay-ff-image-'));
  const cleanup=[];
  t.after(async()=>{
    for(const fn of cleanup.reverse()) await fn();
    await rmdir(work);
  });
  const createFile=async(name,data)=>{
    assert.equal(path.basename(name),name);
    const f=path.join(work,name);
    await writeFile(f,data);
    cleanup.push(async()=>unlink(f).catch(e=>{if(e.code!=='ENOENT')throw e;}));
    return f;
  };
  return {work,createFile,cleanup};
}

test('screenshot source requires an exact local DOS PNG/JPEG path, no aliases, streams, or control characters',()=>{
  assert.equal(normalizeImagePath('C:\\Folder\\Снимок 1.JPG'),'C:\\Folder\\Снимок 1.JPG');
  for(const p of [
    'local.png','C:local.png','http://image.test/x.png','\\\\server\\share\\x.png','\\\\?\\C:\\x.png',
    'C:\\safe\\..\\x.png','C:\\safe\\\\x.png','C:\\x.png:secret.jpg','C:\\a.\\x.png','C:\\a \\x.png',
    'C:\\x\u202e.png','C:\\x.svg','C:\\x.tiff','C:/x.png',
  ])assert.throws(()=>normalizeImagePath(p),{code:'FF_IMAGE'});
});

test('native screenshot file -> sanitized JPEG -> actual local vision request and exact preview',winOnly,async t=>{
  const {createFile}=await fixture(t);
  const input=png();
  const imagePath=await createFile('synthetic screenshot.png',input);
  const requests=[];
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    requests.push({url:req.url,headers:req.headers,body:Buffer.concat(chunks).toString('utf8')});
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({summary:'Synthetic fixture guide',
      steps:[{title:'Select section',instruction:'Select the red region.',target:{x:.22,y:.25}}]})}}]}));
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  const engine=new FreefallEngine({stateDir:cwd,baseDir:cwd});
  t.after(async()=>{await engine.close();await new Promise(r=>server.close(r));});
  const args={source:'file',imagePath,endpoint:'http://127.0.0.1:'+server.address().port+'/v1',
    apiKey:'fixture-screenshot-key',model:'test-image',prompt:'Which synthetic section?',seconds:5};
  await assert.rejects(engine.call('probeImageGrant',{imagePath}),/диалоге Windows/u);
  await assert.rejects(engine.call('prepare',args),/диалоге Windows/u);
  await assert.rejects(engine.call('prepare',{...args,nativeFileGranted:true}),/диалоге Windows/u);
  const picked=await pickerGrant(engine,args);
  const grant=await engine.call('prepare',picked);
  assert.equal(grant.source,'file');
  assert.equal(grant.target,imagePath);
  assert.equal(grant.destination,args.endpoint+'/chat/completions');
  assert.ok(!JSON.stringify(grant).includes(picked.nativeFileStamp));
  assert.equal(requests.length,0);
  await assert.rejects(engine.call('run',{consentId:grant.consentId}));
  assert.equal(requests.length,0);
  const reviewed=await engine.call('review',{consentId:grant.consentId,nativeApproved:true});
  assert.equal(reviewed.status,'review',reviewed.detail);
  assert.equal(requests.length,0);
  const result=await engine.call('run',{consentId:grant.consentId,nativeApproved:true});
  assert.equal(result.preview.dataUrl,reviewed.preview.dataUrl);
  assert.equal(result.status,'done',result.detail);
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,'/v1/chat/completions');
  assert.equal(requests[0].headers.authorization,'Bearer '+args.apiKey);
  const sent=JSON.parse(requests[0].body);
  const href=sent.messages[1].content[1].image_url.url;
  assert.equal(href,result.preview.dataUrl);
  assert.ok(href.startsWith('data:image/jpeg;base64,') && href.length<=1_200_000);
  const output=Buffer.from(href.split(',')[1],'base64');
  assert.deepEqual(jpegSize(output),[192,128]);
  assert.ok(!output.includes(EXIF_TEST));
  assert.ok(!requests[0].body.includes(path.basename(imagePath)));
  assert.ok(!requests[0].body.includes(args.apiKey));
  assert.equal(result.steps[0].title,'Select section');
  assert.deepEqual(result.steps[0].target,{x:.22,y:.25});
  await assert.rejects(engine.call('run',{consentId:grant.consentId,nativeApproved:true}));
  assert.equal(requests.length,1);

  // The actual JPEG decoder also strips metadata; preserving an exact original file is not the goal.
  const metadata=Buffer.from(EXIF_TEST);
  const comment=Buffer.from([255,254,0,metadata.length+2]); // JPEG COM.
  const original=Buffer.concat([output.subarray(0,2),comment,metadata,output.subarray(2)]);
  const jpg=await createFile('synthetic input.jpg',original);
  const helper=new WindowsWindowCapture();
  const prepared=await helper.prepareImage(jpg);
  const removed=await helper.captureImage(prepared);
  assert.deepEqual(jpegSize(removed),[192,128]);
  assert.ok(!removed.includes(metadata));

  const scaled=await createFile('wide.png',png(2400,1600));
  const resized=await helper.captureImage(await helper.prepareImage(scaled));
  assert.deepEqual(jpegSize(resized),[1600,1066]);
});

test('metadata-only prepare, native denial, malformed/oversize files, and changed-file races never send pixels',winOnly,async t=>{
  const {createFile}=await fixture(t);
  let calls=0;
  const engine=new FreefallEngine({stateDir:cwd,baseDir:cwd},{guide:async()=>{++calls;throw Error('egress forbidden');}});
  t.after(()=>engine.close());
  const fileArgs={source:'file',endpoint:'http://127.0.0.1:51839/v1',
    model:'local',prompt:'Describe the synthetic screenshot.'};
  const picked=(imagePath)=>pickerGrant(engine,{...fileArgs,imagePath});
  const invalid=await createFile('invalid.png',Buffer.from('made for test, invalid format'));
  const p=await engine.call('prepare',await picked(invalid));
  assert.equal(p.target,invalid); // Probe opened no data and did not invoke the decoder.
  assert.equal((await engine.call('cancelPrepare',{consentId:p.consentId})).cancelled,true);
  await assert.rejects(engine.call('run',{consentId:p.consentId,nativeApproved:true}));
  const q=await engine.call('prepare',await picked(invalid));
  const malformed=await engine.call('review',{consentId:q.consentId,nativeApproved:true});
  assert.equal(malformed.status,'failed');
  assert.match(malformed.detail,/декодировать/u);
  assert.equal(calls,0);
  const large=await createFile('too-large.png',Buffer.from([0]));
  await truncate(large,5*1024*1024+1);
  await assert.rejects(picked(large),{code:'FF_IMAGE'});

  const dimensions=await createFile('oversize-dimensions.png',png(8193,20));
  const tooWide=await engine.call('prepare',await picked(dimensions));
  const over=await engine.call('review',{consentId:tooWide.consentId,nativeApproved:true});
  assert.equal(over.status,'failed');
  assert.match(over.detail,/8192/u);
  assert.equal(calls,0);

  const notSame=await createFile('before-prepare.png',png());
  const original=await picked(notSame);
  const firstReplacement=await createFile('first-replacement.png',png());
  await rename(firstReplacement,notSame);
  await assert.rejects(engine.call('prepare',original),/изменился/u);
  assert.equal(calls,0);

  const changed=await createFile('changed.png',png());
  const chosen=await engine.call('prepare',await picked(changed));
  const helper=new WindowsWindowCapture();
  const stamp=await helper.prepareImage(changed);
  const replacement=await createFile('replacement.png',png()); // same size and pixels; different NTFS file ID
  await rename(replacement,changed);
  const denied=await engine.call('review',{consentId:chosen.consentId,nativeApproved:true});
  assert.equal(denied.status,'failed');
  assert.match(denied.detail,/изменился/u);
  await assert.rejects(helper.captureImage(stamp),{code:'FF_IMAGE'}); // Native helper rechecks again before read.
  assert.equal(calls,0);
});

test('native screenshot probe refuses a reparse ancestor',winOnly,async t=>{
  const {work,createFile,cleanup}=await fixture(t);
  const real=await createFile('regular.png',png());
  const outside=path.join(work,'ancestor-link');
  try {await symlink(work,outside,'junction');}
  catch(e){if(e.code==='EPERM'||e.code==='EACCES'){t.skip('Junction creation was denied by the executor.');return;}throw e;}
  cleanup.push(()=>rmdir(outside));
  const helper=new WindowsWindowCapture();
  assert.ok(await helper.prepareImage(real));
  await assert.rejects(helper.prepareImage(path.join(outside,'regular.png')),{code:'FF_IMAGE'});
});
