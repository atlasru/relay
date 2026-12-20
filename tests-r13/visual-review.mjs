import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { dirname,extname,join,resolve } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { installFixture } from './ui-fixture.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'), ui=join(root,'ui-r13');
const target=join(root,'tests-r13','visual-captures');
const types={'.woff2':'font/woff2','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{
  const pathname=req.url==='/'?'index.html':req.url.slice(1);
  if(!['fonts/InterVariable.woff2','fonts/InterVariable-Italic.woff2'].includes(pathname)&&(!/^[a-z0-9][a-z0-9.-]*$/i.test(pathname)||!Object.hasOwn(types,extname(pathname)))){res.writeHead(404).end();return;}
  try{
    const content=await readFile(join(ui,pathname));
    res.writeHead(200,{'content-type':types[extname(pathname)],'cache-control':'no-store'});
    res.end(content);
  }catch{res.writeHead(404).end();}
});
const [pwPath,binary]=process.argv.slice(2);
assert(pwPath&&binary,'Usage: node tests-r13/visual-review.mjs <playwright index.mjs> <browser executable>');
await mkdir(target,{recursive:true});
const pw=await import(pathToFileURL(pwPath).href);
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const errors=[],outside=[],checks=[],shots=[];
let browser;
const pass=(label)=>{checks.push(label);console.log('PASS '+label);};
const capture=async(p,name,allowMotion=false)=>{
  const file=join(target,name+'.png');
  await p.screenshot({path:file,animations:allowMotion?'allow':'disabled'});
  shots.push(file);
};
async function open(options={},seed=false) {
  const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block',...options});
  context.setDefaultTimeout(12500);
  const seedScript=seed?"window.__fixture.state.opencode.ready=true;window.__fixture.state.local.ready=true;":"";
  await context.addInitScript({content:'('+installFixture.toString()+')();\n'+seedScript});
  await context.route('**/*',route=>{
    const url=route.request().url();
    if(url.startsWith(base+'/')||url.startsWith('data:'))return route.continue();
    const dest=new URL(url);
    if(dest.hostname!=='local.adguard.org')outside.push(url);
    return route.abort();
  });
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',msg=>{if(/Content Security Policy|Refused to/.test(msg.text()))errors.push(msg.text());});
  await page.goto(base,{timeout:22000,waitUntil:'domcontentloaded'});
  await page.locator('#welcome-title').waitFor();
  await page.locator('#model-text').filter({hasText:'DeepSeek V4.1 Flash'}).waitFor();
  return [page,context];
}
const click=(p,id)=>p.locator('#'+id).click();
const type=(p,s)=>p.locator('#prompt').fill(s);
const send=async(p,s)=>{await type(p,s);await p.locator('#prompt').press('Enter');};
const result=async p=>{await p.locator('.msg.assistant .md-table').waitFor();await p.locator('#abort').waitFor({state:'hidden'});};
function contrast(a,b){
  const L=x=>x.slice(1).match(/../g).map(y=>parseInt(y,16)/255)
    .map(n=>n<=.04045?n/12.92:Math.pow((n+.055)/1.055,2.4))
    .reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
  const x=L(a),y=L(b);
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
async function palette(p) {
  const out=await p.evaluate(()=>{
    const c=getComputedStyle(document.documentElement); const hex=v=>v.length===4?"#"+Array.from(v.slice(1),x=>x+x).join(""):v;
    return ['accent','accent-fill','accent-ink','accent-soft','accent-soft-hover','bg','text','dim','console'].map(k=>hex(c.getPropertyValue('--'+k).trim()));
  });
  const [accent,fill,ink,selection,selectionHover,bg,text,dim,consoleBg]=out;
  for(const [fg,back] of [[accent,bg],[accent,selection],[accent,selectionHover],[fill,ink],[bg,text],[dim,consoleBg]]){
    assert.match(fg,/^#[a-f0-9]{6}$/i);assert.match(back,/^#[a-f0-9]{6}$/i);
    assert(contrast(fg,back)>=4.5,`Contrast ${fg} on ${back}: ${contrast(fg,back).toFixed(2)}`);
  }
}
async function bounds(p,id) {
  const rect=await p.locator('#'+id).boundingBox();
  const {width,height}=p.viewportSize();
  assert(rect&&rect.width>0&&rect.height>0);
  assert(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=width+.5&&rect.y+rect.height<=height+.5,JSON.stringify({rect,width,height,id}));
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  return rect;
}
try {
  browser=await pw.chromium.launch({timeout:30000,headless:true,executablePath:binary,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check','--disable-features=OptimizationHints']});
  const [p,c]=await open({viewport:{width:1920,height:1080}},true);
  await palette(p);
  const material=await p.evaluate(async()=>{
    const sample='Шрифт: Съешь ещё этих мягких французских булок. Relay Æ';
    const loaded=await document.fonts.load('14px "Relay Sans"',sample);
    const composer=getComputedStyle(document.querySelector('#composer'));
    const opaque=['.shell','.rail','.main','.topbar','.composer','.statusline','.compose-menu','.overlay'].every(key=>{
      const style=getComputedStyle(document.querySelector(key));
      return style.backgroundImage==='none'&&style.backdropFilter==='none';
    });
    return {loaded:loaded.some(f=>f.status==='loaded'),family:composer.fontFamily,
      optical:composer.fontOpticalSizing,radius:composer.borderTopLeftRadius,
      opaque};
  });
  assert.deepEqual(material,{loaded:true,family:'"Relay Sans", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',optical:'auto',radius:'28px',opaque:true});
  const width=await bounds(p,'composer');
  assert(width.width>=760&&width.width<=810&&width.height<70);
  assert.equal(await p.locator('#send').isDisabled(),true);
  assert.equal(await p.evaluate(()=>document.getAnimations().some(a=>a.animationName==='active-light-band')),false);
  await capture(p,'relay-r12-home-dark');
  await type(p,'Собери короткую заметку о новой версии Relay.');
  assert(await p.locator('#send').isEnabled());
  await capture(p,'relay-r12-draft-dark');
  const size=await p.locator('#prompt').evaluate(el=>{
   const before=el.getBoundingClientRect().height;
   el.value='Начало\nВторая строка\nТретья строка\nЧетвёртая строка';
   el.dispatchEvent(new Event('input',{bubbles:true}));
   const animation=el.getAnimations().find(a=>a.effect.getKeyframes().some(f=>f.height));
   return [before,animation?.effect.getTiming().duration,animation?.effect.getKeyframes().map(f=>parseFloat(f.height))];
  });
  assert.equal(size[1],165);
  assert(size[2][1]>size[0]+40);
  await p.waitForFunction(()=>!document.querySelector('#prompt').getAnimations().length);
  assert((await bounds(p,'composer')).height>width.height);
  await type(p,'');
  pass('Dark 1920×1080: slim composer, primary contrast, no idle shimmer, measured smooth expansion');
  await click(p,'model');
  await p.locator('#catalog .model-option').first().waitFor();
  await p.waitForFunction(()=>document.querySelector('#catalog [role=heading]')||document.querySelector('#catalog h2'));
  await p.waitForFunction(()=>document.querySelector('#catalog').getAnimations().every(a=>a.playState!=='running'));
  await bounds(p,'catalog');
  const rows=await p.locator('#catalog .model-option').count();
  assert(rows>=1);
  assert.match(await p.locator('#catalog').evaluate(el=>getComputedStyle(el).backdropFilter),/blur\([1-9][0-9]*px\)/);
  await capture(p,'relay-r12-models-dark');
  const client=await c.newCDPSession(p);
  await client.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'},{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.deepEqual(await p.locator('#catalog').evaluate(el=>[matchMedia('(prefers-reduced-transparency:reduce)').matches,getComputedStyle(el).backdropFilter,getComputedStyle(el).backgroundImage]),[true,'none','none']);
  await client.send('Emulation.setEmulatedMedia',{features:[]});
  await client.detach();
  pass('Locally loaded Cyrillic/Latin font, matte chrome, one composited model menu, opaque fallback under reduced transparency');
  await p.keyboard.press('Escape');
  assert(await p.locator('#catalog').isHidden());
  pass('Unified provider list fits desktop; Escape dismisses');
  await send(p,'Собери короткую заметку о новой версии Relay.');
  await result(p);
  await capture(p,'relay-r12-chat-dark');
  pass('Real chat layout and safe Markdown in desktop renderer');
  await click(p,'mode-select');
  await p.locator('#mode-options .mode-row').nth(1).click();
  await p.locator('#permission-mode').waitFor();
  await send(p,'Запиши итог в notes.md в рабочей папке.');
  await p.locator('.permission').waitFor();
  await p.locator('.msg.stream').waitFor();
  const active=await p.evaluate(async()=>{
    const active=document.querySelector('#tool-state [class~="active-label"]');
    const light=active?.getAnimations().find(a=>a.animationName==='active-light-band');
    if(!light)return {shimmer:false};
    light.pause();
    light.currentTime=850;
    const first=getComputedStyle(active).backgroundPosition;
    light.currentTime=1450;
    const second=getComputedStyle(active).backgroundPosition;
    light.currentTime=950;
    const node=document.querySelector('.msg.stream');
    const args=window.__fixture.calls.filter(([,a])=>a?.method==='prompt').at(-1)[1];
    const event={sessionID:args.params.sessionID,messageID:'reply-0',delta:' Сверяю изменения с рабочей папкой.'};
    window.__fixture.emit(args.engine,'text',event);
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return {shimmer:first!==second,period:light.effect.getTiming().duration,stable:node===document.querySelector('.msg.stream'),real:node.textContent.includes('Сверяю изменения'),reveal:node.querySelector('[data-live-fragment],.stream-append')?.getAnimations().some(a=>a.animationName==='stream-text-in')??false};
  });
  assert.deepEqual(active,{shimmer:true,period:2450,stable:true,real:true,reveal:true});
  await capture(p,'relay-r12-active-work',true);
  await p.getByRole('button',{name:'Проверить и разрешить',exact:true}).click();
  await result(p);
  await p.waitForFunction(()=>document.getAnimations().every(a=>a.animationName!=='active-light-band'));
  pass('Action shimmer advances only while waiting; real stream text fades in within same article');
  await c.close();

  const [lp,lc]=await open({viewport:{width:1024,height:640},deviceScaleFactor:1.25});
  await click(lp,'settings');
  await click(lp,'theme');
  await lp.keyboard.press('Escape');
  await palette(lp);
  assert.equal(await lp.evaluate(()=>window.devicePixelRatio),1.25);
  await bounds(lp,'composer');
  await capture(lp,'relay-r12-home-light-125dpi');
  await click(lp,'model');
  await lp.locator('#catalog .model-option').first().waitFor();
  await lp.waitForFunction(()=>document.querySelector('#catalog').getAnimations().every(a=>a.playState!=='running'));
  await bounds(lp,'catalog');
  await capture(lp,'relay-r12-models-light-125dpi');
  await lp.keyboard.press('Escape');
  pass('Light higher-DPI 1024 CSS pixels at 125%: contrast/geometry');
  await lc.close();

  const [np,nc]=await open({viewport:{width:640,height:520},reducedMotion:'reduce'});
  assert(await np.locator('#rail').isHidden());
  await click(np,'rail-toggle');
  assert(await np.locator('#rail').isVisible());
  assert(await np.locator('#main').evaluate(x=>x.inert));
  await np.keyboard.press('Escape');
  await type(np,'Первая строка\nВторая строка\nТретья строка');
  await bounds(np,'composer');
  assert.equal(await np.locator('#prompt').evaluate(el=>el.getAnimations().length),0);
  await click(np,'model');
  await np.locator('#catalog .model-option').first().waitFor();
  await bounds(np,'catalog');
  assert.equal(await np.evaluate(()=>document.getAnimations().length),0);
  await np.keyboard.press('Escape');
  await capture(np,'relay-r12-narrow-640');
  pass('Narrow 640×520 fallback: rail inertness, keyboard dismissal, no overflow or motion');
  await nc.close();
  if(process.argv.includes('--motion')) {
    const [mp,mc]=await open({viewport:{width:1280,height:800}},true);
    const cdp=await mc.newCDPSession(mp);
    const frames=[], maxFrames=155, started=performance.now();
    cdp.on('Page.screencastFrame',frame=>{
      const t=Math.round(performance.now()-started);
      cdp.send('Page.screencastFrameAck',{sessionId:frame.sessionId}).catch(()=>{});
      if(frames.length>=maxFrames||frames.length&&t-frames.at(-1).t<34)return;
      frames.push({t,data:Buffer.from(frame.data,'base64')});
    });
    await cdp.send('Page.startScreencast',{format:'jpeg',quality:90,maxWidth:1024,maxHeight:640,everyNthFrame:2});
    await mp.waitForTimeout(320);
    await click(mp,'model');
    await mp.locator('#catalog .model-option').first().waitFor();
    await mp.waitForTimeout(780);
    await mp.keyboard.press('Escape');
    await click(mp,'mode-select');
    await mp.locator('#mode-options .mode-row').nth(1).click();
    await mp.locator('#permission-mode').waitFor();
    await type(mp,'Запиши короткую заметку.');
    await mp.waitForTimeout(220);
    await type(mp,'Запиши короткую заметку.\nФайл notes.md в рабочей папке.\nФормат: два пункта без вступления.');
    await mp.waitForTimeout(520);
    await mp.locator('#prompt').press('Enter');
    await mp.locator('.permission').waitFor();
    await mp.waitForTimeout(420);
    await mp.evaluate(()=>{
      const args=window.__fixture.calls.filter(([,a])=>a?.method==='prompt').at(-1)[1];
      window.__fixture.emit(args.engine,'text',{sessionID:args.params.sessionID,messageID:'reply-0',delta:' Файл подготовлен, жду подтверждения записи.'});
    });
    await mp.waitForTimeout(1450);
    const end=Math.round(performance.now()-started);
    await cdp.send('Page.stopScreencast');
    assert(frames.length>=14,'Need clean measured animation frames');
    const out=join(target,'motion-frames');
    await mkdir(out,{recursive:true});
    const timing=[];
    for(const [i,frame] of frames.entries()){
      const name=String(i).padStart(3,'0')+'.jpg';
      await writeFile(join(out,name),frame.data);
      timing.push({name,ms:Math.min(1200,Math.max(33,(frames[i+1]?.t??end)-frame.t))});
    }
    await writeFile(join(out,'timing.json'),JSON.stringify(timing,null,2));
    await mc.close();
    pass('Captured '+frames.length+' actual Chromium frames, no desktop recording');
  }

  assert.deepEqual(errors,[]);
  assert.deepEqual(outside,[]);
  pass('No JS or CSP errors and no app network requests outside loopback');
  await writeFile(join(target,'result.json'),JSON.stringify({checks,shots,fixture:'Real renderer, isolated Chromium and synthetic IPC records; no user chats, snapshots or accounts.'},null,2));
} catch(error) {
  console.error({error,errors,outside,checks,shots});
  process.exitCode=1;
} finally {
  await browser?.close();
  await new Promise(r=>server.close(r));
}

