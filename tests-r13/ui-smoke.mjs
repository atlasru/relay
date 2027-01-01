import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile,mkdir,readdir,writeFile } from 'node:fs/promises';
import { dirname,join,resolve,extname } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import os from 'node:os';
import { installFixture } from './ui-fixture.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const files=new Set((await readdir(join(root,'ui-r13'))).filter(x=>/^[a-z0-9._-]+\.(?:mjs|js|css|html|png|svg)$/iu.test(x)));
for(const name of await readdir(join(root,'ui-r13','fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(name))files.add('fonts/'+name);
const types={'.woff2':'font/woff2','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8'};
const server=createServer(async(req,res)=>{
  const path=req.url==='/'?'index.html':req.url.slice(1);
  if(req.method!=='GET'||!files.has(path)){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'content-type':types[extname(path)],'cache-control':'no-store'});
  res.end(await readFile(join(root,'ui-r13',path)));
});
console.log('starting loopback renderer server');
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
console.log('loopback renderer server listening');
const base='http://127.0.0.1:'+server.address().port;
const pw=await import(pathToFileURL(process.argv[2]).href);
const release=process.argv[3];
const screenshotDir=process.argv[4]?resolve(process.argv[4]):join(root,'tests-r13','ui-capture');
await mkdir(screenshotDir,{recursive:true});
try{os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
console.log('launching Chromium');
const browser=await pw.chromium.launch({timeout:35000,executablePath:release,headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check','--disable-features=OptimizationHints']});
console.log('Chromium launched');
const errors=[], outside=[], hostFilter=[], checks=[];
async function makeContext(options={},prefs={}){
  const c=await browser.newContext({viewport:{width:1280,height:800},permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block',...options});
  c.setDefaultTimeout(20000);
  await c.addInitScript(installFixture);
  await c.addInitScript(prefs=>{for(const [k,v] of Object.entries(prefs))localStorage.setItem(k,v);},{'relay.language':'ru',...prefs});
  await c.route('**/*',r=>{
    const url=r.request().url();
    if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();
    const parsed=new URL(url);
    if(parsed.origin==='http://local.adguard.org'&&parsed.pathname==='/'&&['content-script','user-script'].includes(parsed.searchParams.get('type')))hostFilter.push(url);
    else outside.push(url);
    return r.abort();
  });
  return c;
}
async function open(c,expected=null){
  const page=await c.newPage();
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(/Content Security Policy|Refused to/.test(msg.text()))errors.push(msg.text());});
  await page.goto(base+'/',{timeout:35000,waitUntil:'domcontentloaded'});
  console.log('renderer page loaded');
  if(expected)await page.getByText(expected,{exact:true}).waitFor();
  else {await page.waitForFunction(()=>window.__fixture.state.dsh.ready===true);await page.locator('#engine-status').waitFor({state:'hidden'});}
  if(await page.locator('#wb-panel-chat').isVisible())await page.locator('#wb-panel-chat').click();
  await page.locator('#welcome-title').waitFor();
  return page;
}
const shot=(p,name,motion='disabled')=>p.screenshot({path:join(screenshotDir,'relay-r13-'+name+'.png'),animations:motion});
const click=async(p,id)=>{
  if(id==='settings'&&await p.locator('#wb-activity-settings').isVisible())return p.locator('#wb-activity-settings').click();
  if(id==='new-session'&&await p.locator('#wb-chat-new').isVisible())return p.locator('#wb-chat-new').click();
  if(id==='rail-toggle'&&!await p.locator('#rail-toggle').isVisible()){
    const kind=await p.locator('#shell').getAttribute('data-workspace-rail');
    return p.locator(kind==='agents'?'#wb-activity-conversations':'#wb-activity-files').click();
  }
  if(['workspace','open-deskmate','open-history','new-session'].includes(id)&&!await p.locator('#'+id).isVisible()){
    if(await p.locator('#wb-activity-conversations').isVisible())await p.locator('#wb-activity-conversations').click();
    else {if(!await p.locator('#rail').isVisible())await p.locator('#rail-toggle').click();await p.locator('#wb-rail-agents').click();}
  }
  return p.locator('#'+id).click();
};
const fill=(p,id,t)=>p.locator('#'+id).fill(t);
const role=(p,n)=>p.getByRole('button',{name:n,exact:true});
const run=async(p,t)=>{await fill(p,'prompt',t);await p.locator('#prompt').press('Enter');};
const last=(p,method)=>p.evaluate(m=>window.__fixture.calls.filter(([,a])=>a?.method===m).at(-1)?.[1],method);
const check=(n)=>{checks.push(n);console.log('PASS '+n);};
// Product-level theme contract: legible, centered, inverse-neutral action in either mode.
async function assertDesktopTheme(page, theme) {
  const visual = await page.evaluate(() => {
    const css = (selector) => getComputedStyle(document.querySelector(selector));
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const compose=box('#composer'), lane=box('.welcome');
    return {body:css('#wb-editor').backgroundColor,text:css('#wb-editor').color,
      rail:css('.rail').backgroundColor,composer:css('#composer').backgroundColor,
      radius:css('#composer').borderTopLeftRadius,sendRadius:css('#send').borderTopLeftRadius,
      title:css('.welcome').textAlign,delta:Math.abs(compose.x+compose.width/2-lane.x-lane.width/2),
      width:compose.width,height:compose.height,shadow:css('#composer').boxShadow,
      topBorder:css('.topbar').borderBottomWidth};
  });
  assert.equal(visual.body, theme==='dark'?'rgb(5, 7, 10)':'rgb(255, 255, 255)');
  assert.equal(visual.rail, theme==='dark'?'rgb(7, 10, 15)':'rgb(246, 246, 246)');
  assert.equal(visual.composer, theme==='dark'?'rgb(17, 21, 27)':'rgb(243, 243, 243)');
  assert.equal(visual.title,'center');
  assert.equal(visual.radius,'10px');
  assert.equal(visual.sendRadius,'50%');
  assert.equal(visual.topBorder,'1px');
  assert(visual.delta<2 && visual.width<=600.5 && visual.height>=56 && visual.height<=100, JSON.stringify(visual));
  assert.equal(visual.shadow,'none');
  const linear = rgb => rgb.match(/\d+/g).slice(0,3).map(v=>Number(v)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  const luminance = rgb => linear(rgb).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  const contrast = (a,b) => (Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
  assert(contrast(visual.body,visual.text)>=7);
  await page.locator('#prompt').focus();
  await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
  const focus = await page.locator('#composer').evaluate(el=>{
    const css=getComputedStyle(el);return {style:css.outlineStyle,width:css.outlineWidth,ring:css.outlineColor,focused:document.activeElement?.id};
  });
  assert.equal(focus.focused,'prompt');
  assert.equal(focus.style,'solid');
  assert.equal(focus.width,'2px');
  assert(contrast(focus.ring,visual.composer)>=3,JSON.stringify(focus));
  await page.locator('#prompt').fill('theme check');
  await page.waitForFunction(()=>!document.querySelector('#send').disabled);
  await page.waitForFunction(()=>document.querySelector('#send').getAnimations().every(a=>a.playState!=='running'));
  const send = await page.locator('#send').evaluate(el=>({bg:getComputedStyle(el).backgroundColor,fg:getComputedStyle(el).color}));
  assert(contrast(send.bg,send.fg)>=7, JSON.stringify(send));
  assert.equal(send.bg,theme==='dark'?'rgb(23, 38, 58)':'rgb(223, 223, 223)');
  await page.locator('#prompt').fill('');
}

const reply=async p=>{await p.getByText('черновик заметки',{exact:true}).waitFor();await p.locator('#abort').waitFor({state:'hidden'});};
try{
  const c=await makeContext({colorScheme:'dark'}),p=await open(c);
  await p.getByText('DeepSeek V4.1 Flash',{exact:true}).waitFor();
  assert.equal(await p.locator('#engine-label').getAttribute('title'),'DeepSeek');
  assert.equal(await p.locator('#welcome-title').textContent(),'Чем займёмся?');
  const start=await p.evaluate(()=>window.__fixture.calls.map(([cmd,a])=>[cmd,a?.engine,a?.method]));
  assert(start.findIndex(r=>r[0]==='ui_ready') < start.findIndex(r=>r[1]==='dsh'&&r[2]==='start'));
  assert.equal(start.filter(r=>r[1]==='dsh'&&r[2]==='start').length,1);
  assert(!start.some(r=>['authorize','prompt'].includes(r[2])));
  assert.equal(await p.locator('.glyph').count()>12,true);
  assert(await p.locator('#usage-line').isHidden());
  const resizing=await p.locator('#prompt').evaluate(el=>{
    const start=el.getBoundingClientRect().height;
    el.value=['Строка 1','Строка 2','Строка 3','Строка 4'].join('\n');
    el.dispatchEvent(new Event('input',{bubbles:true}));
    const animation=el.getAnimations().find(a=>a.effect.getKeyframes().some(frame=>frame.height));
    return {start,duration:animation?.effect.getTiming().duration,frames:animation?.effect.getKeyframes()};
  });
  assert.equal(resizing.duration,165);
  assert(parseFloat(resizing.frames[1].height)>resizing.start);
  await fill(p,'prompt','');
  await p.waitForFunction(()=>document.querySelector('#prompt').getAnimations().length===0);
  const geom=await p.evaluate(()=>({
    rail:document.getElementById('rail').getBoundingClientRect().width,
    composer:document.getElementById('composer').getBoundingClientRect().width,
    noHorizontalOverflow:document.documentElement.scrollWidth===window.innerWidth,
    uiFont:getComputedStyle(document.getElementById('prompt')).fontFamily
  }));
  assert(geom.rail===192&&geom.composer>=250&&geom.composer<=370&&geom.noHorizontalOverflow);
  assert.match(geom.uiFont,/^"?Relay Sans"?,/);
  await assertDesktopTheme(p,'dark');
  await shot(p,'home-1280');
  check('Home: Relay identity, prewarm request after readiness, model catalog, 165ms composer growth, no auth/prompt');

  await click(p,'compose-more');await p.getByRole('menuitem',{name:'Рабочая папка'}).waitFor();
  await p.keyboard.press('Escape');
  assert(await p.locator('#compose-menu').isHidden());
  assert.equal(await p.evaluate(()=>document.activeElement.id),'compose-more');
  await run(p,'Составь короткую заметку по структуре проекта.');
  await reply(p);
  assert.equal(await p.locator('.msg.assistant .markdown-body strong').count()>=2,true);
  assert.equal(await p.locator('.msg.assistant .md-table').count(),1);
  assert.equal(await p.locator('.msg.assistant .codeblock pre').count(),1);
  assert.equal(await p.locator('.msg.assistant script').count(),0);
  assert(await p.locator('#permission-mode').isHidden());
  await p.getByRole('button',{name:'Скопировать ответ',exact:true}).click();
  assert((await p.evaluate(()=>navigator.clipboard.readText())).includes('**Файл:**'));
  await p.locator('#log').evaluate(log=>log.scrollTop=0);
  await shot(p,'chat-1280');
  check('Chat: user/assistant hierarchy, Markdown, code, copy, no project access in normal chat');

  await p.keyboard.press('Control+k');
  await fill(p,'history-search','заметка');
  assert.equal(await p.locator('.history-row').count(),1);
  await p.locator('#history-search').press('Enter');
  assert(await p.locator('#history-box').isHidden());
  await p.keyboard.press('Control+Shift+p');
  await fill(p,'palette-search','Режим DeepSeek');
  assert.equal(await p.locator('.palette-row').count(),1);
  await p.keyboard.press('Escape');
  await click(p,'rail-close');
  assert(await p.locator('#rail').isHidden());
  await click(p,'rail-toggle');assert(await p.locator('#rail').isVisible());
  check('History, command palette, collapsed/sidebar keyboard interaction');

  await click(p,'model');await p.getByRole('heading',{name:'DeepSeek',exact:true}).waitFor();
  await p.getByRole('searchbox',{name:'Поиск модели'}).fill('V4.1');
  assert.equal(await p.locator('.model-option').count(),1);
  await shot(p,'models-dark-1280');
  await p.getByRole('searchbox',{name:'Поиск модели'}).press('Enter');
  await p.locator('#catalog').waitFor({state:'hidden'});
  check('Model chooser search and keyboard selection');

  await click(p,'mode-select');
  await p.locator('#mode-options .mode-row').nth(1).click();
  assert.equal(await p.locator('#mode-select-text').textContent(),'Проект');
  assert(await p.locator('#permission-mode').isEnabled());
  await click(p,'permission-mode');
  await p.locator('#permission-mode-options .mode-row').nth(1).click();
  assert(await p.locator('#permission-mode-box').isHidden());
  await run(p,'Подготовь файл в папке проекта.');
  await p.locator('.permission').waitFor();
  assert(await p.locator('#permission-mode').isDisabled());
  assert.equal(await p.locator('#tool-state').getAttribute('data-active'),'true');
  await p.getByText('Жду подтверждения',{exact:true}).waitFor();
  await p.locator('.msg.stream').waitFor();
  const live=await p.evaluate(async()=>{
    const article=document.querySelector('.msg.stream');
    const req=window.__fixture.calls.filter(([,a])=>a?.method==='prompt').at(-1)?.[1];
    window.__fixture.emit(req.engine,'text',{sessionID:req.params.sessionID,messageID:'reply-0',delta:' Полезная строка пришла от модели.'});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const same=article===document.querySelector('.msg.stream');
    const transition=article.querySelector('[data-live-fragment]')?.getAnimations().some(a=>a.animationName==='stream-text-in');
    const shimmer=document.querySelector('#tool-state .active-label').getAnimations().find(a=>a.animationName==='active-light-band');
    if(shimmer){shimmer.pause();shimmer.currentTime=900;}
    return {same,transition,shimmer:!!shimmer,text:article.textContent};
  });
  assert(live.same&&live.transition&&live.shimmer&&live.text.includes('Полезная строка пришла от модели.'));
  await shot(p,'workflow-active-1280','allow');
  await shot(p,'approval-1280');
  await role(p,'Проверить и разрешить').click();
  await reply(p);
  await p.waitForFunction(()=>document.getAnimations().every(a=>a.animationName!=='active-light-band'));
  const allow=await last(p,'permission');
  assert.deepEqual(Object.keys(allow.params).sort(),['decision','requestID','sessionID']);
  assert.equal(allow.params.decision,'once');
  await click(p,'permission-mode');
  await shot(p,'permissions-1280');
  await p.evaluate(()=>window.__fixture.prefs.denyModeChange=true);
  await p.locator('#permission-mode-options .mode-row').nth(2).click();
  await p.getByText('Доступ не изменён.',{exact:true}).waitFor();
  assert.equal(await p.locator('#permission-mode-text').textContent(),'С подтверждением');
  await p.locator('#permission-mode-options .mode-row').nth(2).click();
  await p.locator('#permission-mode-box').waitFor({state:'hidden'});
  assert.equal(await p.locator('#permission-mode-text').textContent(),'Запись в папке');
  const mode=await last(p,'setPermissionMode');
  assert.equal(mode.engine,'dsh');
  assert.deepEqual(Object.keys(mode.params).sort(),['mode','sessionID']);
  await click(p,'permission-mode');
  await p.locator('#permission-mode-options .mode-row').nth(0).click();
  await p.locator('#permission-mode-text').filter({hasText:'Только чтение'}).waitFor();
  check('DSH project: authorization routing/cancel, per-session modes, active shimmer + true stem deltas, no shimmer after completion');

  await click(p,'model');
  await p.locator('.model-option[data-engine=opencode]').filter({hasText:'GPT · тестовая модель'}).click();
  await p.getByText('OpenCode готов',{exact:true}).waitFor();
  assert(await p.locator('#permission-mode').isHidden());
  await click(p,'workspace');
  await p.getByText('OpenCode готов',{exact:true}).waitFor();
  await click(p,'model');
  await p.locator('.model-option[data-engine=opencode]').filter({hasText:'GPT · тестовая модель'}).click();
  await run(p,'Проверь рабочую папку.');
  await p.locator('.permission').waitFor();
  await role(p,'Отклонить').click();await reply(p);
  await click(p,'permission-mode');
  await p.locator('#permission-mode-options .mode-row').nth(2).click();
  assert.equal((await last(p,'setPermissionMode')).engine,'opencode');
  assert.equal(await p.locator('#permission-mode-text').textContent(),'Запись в папке');
  assert((await p.locator('#usage-line').textContent()).includes('$0.0041'));
  // Project controls must share the composer without overlapping, even at the
  // lower desktop breakpoint with both mode and permission visible.
  for(const viewportWidth of [551,640]){
    await p.setViewportSize({width:viewportWidth,height:580});
    if(await p.locator('#main').evaluate(el=>el.inert))await p.keyboard.press('Escape');
    await p.locator('#wb-panel-chat').click();
    const flow=await p.evaluate(()=>{
      const box=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width}};
      const els=['#compose-more','#mode-select','#permission-mode','#model','#send','#abort'].map(s=>document.querySelector(s)).filter(el=>el&&!el.hidden&&el.getBoundingClientRect().width>0);
      const b=box(document.querySelector('#composer'));
      const r=els.map(el=>({id:el.id,...box(el)})).sort((a,b)=>a.left-b.left);
      return {b,r,scrollWidth:document.documentElement.scrollWidth};
    });
    assert.equal(flow.scrollWidth,viewportWidth);
    assert(flow.r.some(x=>x.id==='permission-mode'));
    assert(flow.r.every((x,i)=>x.left>=flow.b.left-.5&&x.right<=flow.b.right+.5&&x.top>=flow.b.top-.5&&x.bottom<=flow.b.bottom+.5&&flow.r.slice(0,i).every(y=>x.top>=y.bottom-.5||y.top>=x.bottom-.5||x.left>=y.right-.5)),JSON.stringify(flow));
    await shot(p,`project-${viewportWidth}`);
  }
  await p.setViewportSize({width:1280,height:800});
  await p.waitForFunction(()=>window.innerWidth===1280&&(
    document.querySelector('#rail').getBoundingClientRect().width>0||
    document.querySelector('#wb-activity-files').getBoundingClientRect().width>0));
  if(!await p.locator('#shell').evaluate(el=>el.classList.contains('rail-open')))await click(p,'rail-toggle');
  await p.locator('#rail').waitFor({state:'visible'});
  check('OpenCode project: workspace grant, permission routing, reported usage');

  await click(p,'settings');
  await shot(p,'settings-dark-1280');
  await p.locator('[data-settings-tab=appearance]').click();await p.locator('#theme').selectOption('light');
  assert.equal(await p.locator('html').getAttribute('data-theme'),'light');
  await shot(p,'settings-light-1280');
  await p.keyboard.press('Escape');
  await click(p,'new-session');await assertDesktopTheme(p,'light');await shot(p,'home-light-1280');
  check('IDE pitch-black/light workbench, compact composer and send contrast >= 7:1');
  await p.locator('[data-route=local]').click();
  await p.getByText('Локальный чат',{exact:true}).waitFor();
  await click(p,'local-setup');await click(p,'local-exe');await click(p,'local-gguf');
  assert(await p.locator('#local-start').isEnabled());
  await click(p,'local-start');await p.locator('#engine-status').filter({hasText:/GGUF · модель загружена/i}).waitFor();
  check('Light theme and local model file picker/start');

  assert.equal(await p.locator('nav [data-route=freefall]').count(),0);
  await click(p,'open-deskmate');
  assert.equal(await p.evaluate(()=>window.__fixture.calls.some(([k])=>k==='deskmate_open')),true);
  check('One DeskMate rail entry, visual flow is tested in the same companion');

  await c.close();
  const wide=await makeContext({viewport:{width:1920,height:1080}}),wp=await open(wide);
  await wp.getByText('DeepSeek V4.1 Flash',{exact:true}).waitFor();
  await shot(wp,'home-1920');
  await run(wp,'Составь краткий план проверки форматирования.');await reply(wp);
  await shot(wp,'chat-1920');
  await wide.close();
  const dpi=await makeContext({viewport:{width:1024,height:640},deviceScaleFactor:1.25}),dp=await open(dpi);
  await dp.getByText('DeepSeek V4.1 Flash',{exact:true}).waitFor();
  await shot(dp,'home-125dpi');assert.equal(await dp.evaluate(()=>window.devicePixelRatio),1.25);
  await run(dp,'Запиши заметку с табличкой в ответе.');await reply(dp);
  await shot(dp,'chat-125dpi');
  check('1920×1080 desktop and 125% DPI home/chat');

  await dpi.close();
  const reduced=await makeContext({viewport:{width:640,height:540},reducedMotion:'reduce'}),np=await open(reduced);
  assert(await np.locator('#rail').isHidden());assert(await np.locator('#rail-toggle').isVisible());
  await click(np,'rail-toggle');assert(await np.locator('#rail').isVisible());assert(await np.locator('#main').evaluate(el=>el.inert));
  await np.keyboard.press('Escape');assert(await np.locator('#rail').isHidden());
  await click(np,'open-palette');
  assert.equal(await np.evaluate(()=>document.getAnimations().length),0);
  await np.keyboard.press('Escape');
  await np.getByText('DeepSeek V4.1 Flash',{exact:true}).waitFor();
  assert(await np.locator('#model-text').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Default model name should fit at 640px');
  await shot(np,'home-narrow');
  const noHeightAnimation=await np.locator('#prompt').evaluate(el=>{
    el.value='Первая строка\nВторая строка\nТретья строка';
    el.dispatchEvent(new Event('input',{bubbles:true}));
    return el.getAnimations().length;
  });
  assert.equal(noHeightAnimation,0);
  assert.equal(await np.evaluate(()=>document.documentElement.scrollWidth),640);
  check('Narrow responsive rail, focus/inert, no motion with system preference');

  await reduced.close();
  const persisted=await makeContext({}, {'relay-r12-engine':'opencode'}),pp=await open(persisted,'OpenCode не запущен');
  await pp.waitForFunction(()=>window.__fixture.state.dsh.ready===true);
  assert.equal(await pp.locator('#engine-text').textContent(),'OpenCode');
  const persistedCalls=await pp.evaluate(()=>window.__fixture.calls.map(([,a])=>[a?.engine,a?.method]));
  assert.equal(persistedCalls.filter(([engine,method])=>engine==='dsh'&&method==='start').length,1);
  assert(!persistedCalls.some(([engine,method])=>engine==='opencode'&&method==='start'));
  await persisted.close();
  check('Persisted OpenCode does not block automatic DeepSeek engine startup');
  const stopped=await makeContext(),sp=await open(stopped);
  await sp.getByText('DeepSeek V4.1 Flash',{exact:true}).waitFor();
  await run(sp,'Проверка остановки ответа.');await sp.locator('#abort').waitFor();
  await click(sp,'abort');await sp.locator('#abort').waitFor({state:'hidden'});
  await sp.waitForFunction(()=>document.getAnimations().every(a=>a.animationName!=='active-light-band'));
  await click(sp,'settings');await click(sp,'state-engine');
  await sp.waitForFunction(()=>!window.__fixture.state.dsh.ready);await sp.locator('#engine-status').waitFor({state:'hidden'});
  await sp.waitForTimeout(450);
  assert.equal(await sp.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.method==='start'&&a?.engine==='dsh').length),1);
  await click(sp,'settings');await click(sp,'autostart');await sp.keyboard.press('Escape');
  await sp.reload();await sp.waitForFunction(()=>!window.__fixture.state.dsh.ready);await sp.locator('#engine-status').waitFor({state:'hidden'});
  await sp.waitForTimeout(350);
  assert.equal(await sp.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.method==='start'&&a?.engine==='dsh').length),0);
  check('Stop clears motion; no auto-restart after manual stop; saved startup toggle on reload');
  assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
  check('No app egress, JavaScript errors or CSP violations');
  await writeFile(process.argv[4]?join(screenshotDir,'ui-result.json'):join(root,'tests-r13','ui-result.json'),JSON.stringify({pass:checks.length,checks,fixture:'Chromium renderer with mock IPC; no accounts or paid actions',hostFilterRequests:hostFilter.length},null,2));
} catch(e) {
  console.error(JSON.stringify({checks,errors,outside,problem:String(e),stack:e.stack},null,2));
  process.exitCode=1;
} finally {
  await browser.close();
  await new Promise(r=>server.close(r));
}
