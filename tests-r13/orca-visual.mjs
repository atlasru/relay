import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,dirname,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {ART} from '../ui-r13/orca-art.mjs';
import {orcaFrame,ORCA_MS,ORCA_FPS} from '../ui-r13/orca-intro.mjs';
import {installFixture} from './ui-fixture.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const target=join(root,'tests-r13','orca-captures');await mkdir(target,{recursive:true});
const checks=[], pass=name=>{checks.push(name);console.log('PASS '+name);};

assert.equal(ART.length,27);
assert(ART.every(row=>row.length<=88&&/^[ -~]*$/.test(row)));
assert(orcaFrame(0).trim().length===0);
assert(/[%#@]{3,}/.test(orcaFrame(1100)));
assert.equal(orcaFrame(800),orcaFrame(800));
assert.notEqual(orcaFrame(400),orcaFrame(800));
pass('Original bounded deterministic ASCII grid');

const ico=await readFile(join(root,'src-tauri-r13','icons','icon.ico'));
assert.deepEqual([ico.readUInt16LE(0),ico.readUInt16LE(2),ico.readUInt16LE(4)],[0,1,9]);
const sizes=[];
let last=6+16*9;
for(let i=0;i<9;i++){
  const at=6+i*16,size=ico[at]||256,n=ico.readUInt32LE(at+8),position=ico.readUInt32LE(at+12);
  assert.deepEqual([ico[at+1]||256,ico.readUInt16LE(at+4),ico.readUInt16LE(at+6),position],[size,1,32,last]);
  assert.equal(ico.subarray(position,position+8).toString('hex'),'89504e470d0a1a0a');
  assert.deepEqual([ico.readUInt32BE(position+16),ico.readUInt32BE(position+20),ico[position+25]],[size,size,6]);
  sizes.push(size);last+=n;
}
assert.deepEqual(sizes,[16,20,24,32,40,48,64,128,256]);assert.equal(last,ico.length);
pass('Nine internally valid 32-bit Windows icon frames');

const types={'.woff2':'font/woff2','.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript'};
const server=createServer(async(req,res)=>{
  const name=req.url==='/'?'index.html':req.url.slice(1);
  if(!['fonts/InterVariable.woff2','fonts/InterVariable-Italic.woff2'].includes(name)&&!/^[A-Za-z0-9_.-]+\.(?:html|css|m?js)$/.test(name)){res.writeHead(404).end();return;}
  try{res.writeHead(200,{'content-type':types[extname(name)]+'; charset=utf-8','cache-control':'no-store'}).end(await readFile(join(root,'ui-r13',name)));}
  catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const pw=await import(pathToFileURL(process.argv[2]).href);
const browser=await pw.chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
const errors=[],outside=[];
async function open(options={},light=false){
  const ctx=await browser.newContext({viewport:{width:1280,height:800},colorScheme:light?'light':'dark',serviceWorkers:'block',...options});
  await ctx.route('**/*',route=>{
    const url=route.request().url();
    if(url.startsWith(base+'/')||url.startsWith('data:'))return route.continue();
    if(new URL(url).hostname!=='local.adguard.org')outside.push(url);
    return route.abort();
  });
  const prefs=light?"localStorage.setItem('relay-theme','light');":'';
  await ctx.addInitScript({content:'('+installFixture.toString()+')();\n'+prefs+
    '\nwindow.__fixture.state.opencode.ready=true;window.__fixture.state.local.ready=true;'});
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  page.on('console',msg=>{if(/Content Security Policy|Refused to/.test(msg.text()))errors.push(msg.text());});
  await page.goto(base,{waitUntil:'domcontentloaded',timeout:10000});
  return [page,ctx];
}

try{
  // Independent isolated race test: the intro leaves layout stable and send/UI
  // readiness is not gated on it.
  const [p,c]=await open({viewport:{width:1440,height:900}});
  await p.locator('#orca-intro').waitFor({state:'visible',timeout:5000});
  await p.locator('#model-text').filter({hasText:'DeepSeek V4.1 Flash'}).waitFor();
  await p.locator('#running').waitFor({state:'hidden'});
  const initial=await p.locator('#welcome-title').boundingBox();
  await p.locator('#prompt').fill('Проверка плавности');
  const entered=await p.locator('#prompt').inputValue();
  assert.equal(entered,'Проверка плавности');
  assert(await p.locator('#orca-intro').isVisible());
  await p.locator('#prompt').fill('');
  await p.waitForFunction(()=>Number(document.getElementById('orca-intro').dataset.frames)>17,{},{timeout:4500});
  assert(await p.locator('#orca-intro').innerText().then(v=>/[%#@]{3,}/.test(v)));
  assert.deepEqual(await p.locator('.orca-light').evaluate(x=>[getComputedStyle(x).color,/[#%@]{3,}/.test(x.textContent)]),['rgb(239, 247, 255)',true]);
  await p.screenshot({path:join(target,'relay-r12-orca-startup-1440.png'),animations:'allow'});
  await p.waitForFunction(()=>document.getElementById('orca-intro').dataset.phase==='settled',{},{timeout:4500});
  assert(await p.locator('#orca-intro').isHidden());
  const later=await p.locator('#welcome-title').boundingBox();
  assert.deepEqual(initial,later);
  const count=await p.locator('#orca-intro').getAttribute('data-frames');
  assert(+count>17&&+count<=Math.ceil(ORCA_MS*ORCA_FPS/1000));
  await p.waitForTimeout(340);
  assert.equal(await p.locator('#orca-intro').getAttribute('data-frames'),count);
  assert.equal(await p.locator('#orca-intro').textContent(),'');
  assert.equal(await p.locator('#orca-intro').getAttribute('aria-hidden'),'true');
  assert.equal(await p.locator('.brand-mark svg').getAttribute('viewBox'),'0 0 320 138');
  assert.equal(await p.locator('.brand-mark path[fill-rule]').getAttribute('fill-rule'),'evenodd');
  pass('Startup finishes, leaves layout/typing intact, and causes no idle redraw');
  await p.screenshot({path:join(target,'relay-r12-settled-home-1440.png'),animations:'disabled'});
  await p.locator('#model').click();
  await p.locator('#catalog .model-option').first().waitFor();
  await p.waitForFunction(()=>document.getElementById('catalog').getAnimations().every(a=>a.playState!=='running'));
  const material=await p.locator('#catalog').evaluate(x=>{
    const css=getComputedStyle(x);
    return [css.backdropFilter,css.backgroundImage,css.color,document.querySelectorAll('canvas').length];
  });
  assert.deepEqual(material.slice(2),['rgb(243, 243, 243)',0]);
  assert(material[0]==='none'||material[0].startsWith('blur(9px)'));
  assert(material[1]==='none'||material[1].startsWith('linear-gradient'));
  await p.screenshot({path:join(target,'relay-r12-glass-models-1440.png'),animations:'disabled'});
  await p.keyboard.press('Escape');assert(await p.locator('#catalog').isHidden());
  pass('Bounded model glass, no canvas, native Escape dismissal');
  await c.close();

  const [rp,rc]=await open({viewport:{width:1024,height:640},deviceScaleFactor:1.25,reducedMotion:'reduce'},true);
  await rp.waitForFunction(()=>document.getElementById('orca-intro').dataset.phase==='reduced');
  assert(await rp.locator('#orca-intro').isHidden());
  assert.equal(await rp.locator('#orca-intro').getAttribute('data-frames'),null);
  await rp.locator('#model').click();await rp.locator('#catalog .model-option').first().waitFor();
  assert.equal(await rp.evaluate(()=>document.getAnimations().length),0);
  assert(await rp.locator('#catalog').evaluate(x=>x.getBoundingClientRect().bottom<=innerHeight));
  await rp.screenshot({path:join(target,'relay-r12-glass-light-125dpi.png'),animations:'disabled'});
  await rc.close();
  pass('Light, 125% DPI, reduced motion renders no intro frames/transitions');

  const [sp,sc]=await open({viewport:{width:640,height:520}});
  await sp.waitForFunction(()=>document.getElementById('orca-intro').dataset.phase==='skipped');
  assert(await sp.locator('#orca-intro').isHidden());assert(await sp.locator('#prompt').isVisible());
  await sc.close();
  pass('Short-window fallback skips artwork');

  if(process.argv.includes('--motion')){
    const [mp,mc]=await open({viewport:{width:1280,height:800}});
    await mp.waitForFunction(()=>document.querySelector('#orca-intro').dataset.phase==='settled');
    const cdp=await mc.newCDPSession(mp), frames=[];
    const start=performance.now();
    cdp.on('Page.screencastFrame',frame=>{
      const t=Math.round(performance.now()-start);
      cdp.send('Page.screencastFrameAck',{sessionId:frame.sessionId}).catch(()=>{});
      if(frames.length>=155||(frames.length&&t-frames.at(-1).t<33))return;
      frames.push({t,data:Buffer.from(frame.data,'base64')});
    });
    await cdp.send('Page.startScreencast',{format:'jpeg',quality:91,maxWidth:1024,maxHeight:640,everyNthFrame:2});
    await mp.waitForTimeout(230);
    // Use the same production intro mount to capture its frames without a real
    // desktop screen or a service request.
    await mp.evaluate(async()=>{(await import('/orca-intro.mjs')).mountOrca();});
    await mp.waitForFunction(()=>document.querySelector('#orca-intro').dataset.phase==='settled');
    await mp.waitForTimeout(300);
    await mp.locator('#model').click();
    await mp.locator('#catalog .model-option').first().waitFor();
    await mp.waitForTimeout(1150);
    await mp.keyboard.press('Escape');
    await mp.waitForTimeout(340);
    const end=Math.round(performance.now()-start);
    await cdp.send('Page.stopScreencast');
    assert(frames.length>=14&&frames.length<=155);
    const dir=join(target,'motion-frames'), timing=[];
    await mkdir(dir,{recursive:true});
    for(const [i,frame] of frames.entries()){
      const name=String(i).padStart(3,'0')+'.jpg';
      timing.push({name,ms:Math.min(1200,Math.max(33,(frames[i+1]?.t??end)-frame.t))});
      await writeFile(join(dir,name),frame.data);
    }
    await writeFile(join(dir,'timing.json'),JSON.stringify(timing,null,2));
    await mc.close();
    pass('Animated visual proof: '+frames.length+' observed Chromium frames');
  }

  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  pass('No JS, CSP or app network errors');
  await writeFile(join(target,'result.json'),JSON.stringify({checks,fixture:'Actual renderer on synthetic messages/provider inventory, no desktop or account data'},null,2));
} finally {
  await browser.close();await new Promise(r=>server.close(r));
}

