// Independent synthetic UI QA for Relay R6. No desktop capture, secrets, or live provider.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../source/node_modules/.pnpm/playwright-core@1.61.1/node_modules/playwright-core/index.mjs';
import { installReviewFixture } from './review-fixture.mjs';

const uiDir=fileURLToPath(new URL('../ui-r6/',import.meta.url));
const fileNames=new Set([
  'index.html','styles.css','app.js','dom.mjs','catalog.mjs','model.mjs','freefall.mjs','markdown.mjs',
  'markdown-entities.vendor.mjs','markdown-marked.vendor.mjs',
]);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.mjs':'application/javascript; charset=utf-8'};
const server=createServer(async (req,res)=>{
  const raw=req.url??'/';
  const file=raw==='/'?'index.html':raw.replace(/^\//u,'');
  if(req.method!=='GET'||!fileNames.has(file)){res.writeHead(404);res.end();return;}
  try{
    const body=await readFile(path.join(uiDir,file));
    res.writeHead(200,{'content-type':mime[path.extname(file)]??'text/plain','cache-control':'no-store','x-content-type-options':'nosniff',
      'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'"});
    res.end(body);
  }catch{res.writeHead(404);res.end();}
});
const checks=[];
function ok(name){checks.push(name);console.log('PASS '+name);}
function expectText(locator, target, timeout=8000){
  return locator.filter({hasText:target}).waitFor({state:'visible',timeout});
}
try{os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({
  executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
  args:['--disable-background-networking','--disable-sync','--no-default-browser-check','--disable-extensions',
    '--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  handleSIGHUP:false,handleSIGTERM:false,handleSIGINT:false,
});
const errors=[], outside=[], hostFilter=[];
async function newPage(options={}){
  const context=await browser.newContext({viewport:{width:1512,height:960},serviceWorkers:'block',...options});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin||url.protocol==='data:')return route.continue();
    // The host's system-wide filter can inject its own pseudo-host before
    // the app's HTML runs. Observe/abort but distinguish from app egress.
    if(url.origin==='http://local.adguard.org'&&url.pathname==='/'&&
       ['content-script','user-script'].includes(url.searchParams.get('type'))){
      hostFilter.push(url.searchParams.get('type'));
    }else{
      outside.push(url.toString());
    }
    return route.abort('blockedbyclient');
  });
  await context.addInitScript(installReviewFixture);
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(origin+'/', {waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__r6Review.navCalls.some(([cmd])=>cmd==='ui_ready'));
  return {context,page};
}
let ctx;
try {
  const x=await newPage();ctx=x.context;
  const p=x.page, status=p.locator('#engine-status'), calls=()=>p.evaluate(()=>window.__r6Review.navCalls);
  const verifyNoCost=async()=>{await p.locator('#usage-line').waitFor({state:'hidden',timeout:3000});assert.equal(await p.locator('#usage-line').textContent(),'');};
  await expectText(status,/OpenCode.*не запущен/i);
  assert(!((await p.locator('#rail nav').innerText()).match(/(?:^|\s)[123](?:$|\s)/u)));
  await verifyNoCost();
  ok('no numbered nav / no false usage on clean start');

  await p.locator('#engine-select').click();
  await p.locator('#engine-options button').filter({hasText:'DeepSeek'}).click();
  await expectText(status,/DeepSeek.*не запущен/i);
  await expectText(p.locator('#mode-select'),/^Чат$/u);
  await p.locator('#model').click();
  await p.getByRole('button',{name:/Review model/i}).click();
  await expectText(status,/DeepSeek готов/u);
  assert(!((await status.textContent()).includes('локально')));
  await verifyNoCost();
  ok('DeepSeek status is provider/engine specific, not local GGUF');

  await p.locator('#mode-select').click();
  await expectText(p.locator('#mode-options'),/прочитанный текст может уйти/i);
  await p.locator('#mode-options button').filter({hasText:/Модель может читать файлы/i}).click();
  await expectText(p.locator('#mode-select'),/^Проект$/u);
  await expectText(p.locator('#workspace-text'),/^Warsaw$/u);
  const q='create a .md file with Weather 5-hour cast in Warsaw';
  await p.locator('#prompt').fill(q);
  await p.locator('#prompt').press('Enter');
  const perm=p.locator('#permissions .permission');
  await expectText(perm,/Запрос доступа/u);
  assert.match(await perm.textContent(),/warsaw-5-hour-weather\.md/u);
  assert.match(await perm.textContent(),/# Warsaw/u,'application request should display the proposed content before native confirmation');
  assert.match(await perm.textContent(),/\[end of proposed contents\]/u,'do not cap the DSH preview below the backend approval limit');
  const approval=perm.getByRole('button',{name:'Проверить и разрешить'});
  await approval.focus();
  await p.evaluate(async()=>{
    const r=window.__r6Review, id=r.state.dsh.sessions[0].id;
    r.emit('dsh','text',{sessionID:id,messageID:'review-reply-1',delta:'** parallel stream'});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  assert.equal(await approval.evaluate(el=>el===document.activeElement),true,'stream updates must not steal approval keyboard focus');
  assert.equal((await calls()).filter(([,a])=>a?.engine==='dsh'&&a.method==='permission').length,0);
  const a=await calls();
  const newSession=a.findIndex(([c,v])=>c==='engine_call'&&v?.engine==='dsh'&&v?.method==='newSession');
  const picked=a.findIndex(([c,v])=>c==='pick_path'&&v?.kind==='workspace');
  assert(picked>=0&&newSession>picked);
  assert.deepEqual(a[newSession][1].params,{mode:'project',workspace:'C:\\review-fixture\\Warsaw'});
  ok('native-shaped project folder choice and actual event-shaped preview, no eager approval');

  await approval.click();
  await perm.waitFor({state:'hidden'});
  const request=(await calls()).find(([,v])=>v?.engine==='dsh'&&v?.method==='permission')?.[1]?.params;
  assert.equal(request.decision,'once');
  assert.equal(typeof request.sessionID,'string');
  assert.match(request.requestID,/review-permission-/u);
  assert(!Object.hasOwn(request,'nativeApproved'));
  const assistant=p.locator('#messages article.assistant .markdown-body').last();
  await expectText(assistant.locator('strong').first(),/^File:$/u);
  await expectText(assistant.locator('p code').first(),/^warsaw-5-hour-weather\.md$/u);
  await expectText(assistant.locator('h2'),/^Проверка отчёта$/u);
  await expectText(assistant.locator('blockquote strong'),/^Наблюдения:$/u);
  await expectText(assistant.locator('ol li').first(),/^Пункт один$/u);
  assert.equal(await assistant.locator('table').count(),1);
  assert.equal(await assistant.locator('table th').count(),3);
  assert.equal(await assistant.locator('table tbody tr').count(),2);
  assert.match(await assistant.locator('pre').textContent(),/\*\*Location:\*\* Warsaw, Poland/u);
  assert.match(await assistant.locator('pre').textContent(),/\| Hour \| Time \| Temp/u);
  assert.equal(await assistant.locator('script,img').count(),0);
  assert.equal(await p.evaluate(()=>window.__r6Xss),undefined);
  assert.equal(await assistant.getByRole('button',{name:'опасная схема',exact:true}).count(),0);
  assert.equal(await assistant.getByRole('button',{name:'путь',exact:true}).count(),0);
  assert.equal(await assistant.getByRole('link',{name:'опасная схема',exact:true}).count(),0);
  const safe=assistant.getByText('Документация',{exact:true});
  await safe.click();
  const linkCall=(await calls()).filter(([k])=>k==='open_user_link');
  assert.deepEqual(linkCall,[['open_user_link',{url:'https://docs.example.invalid/help'}]]);
  assert.equal(p.url(),origin+'/');
  await expectText(p.locator('#usage-line'),/\$0\.0181.*707 вход.*143 выход/u);
  ok('actual-shaped completed Markdown, literal file code, narrow link bridge and measured usage');

  const issued=(await calls()).length;
  await p.evaluate(()=>{window.__r6Review.denyProjectOnce=true;});
  await p.locator('#prompt').fill('обнови файл, перед подтверждением остановлю');
  await p.locator('#prompt').press('Enter');
  await expectText(perm,/# Warsaw/u);
  await perm.getByRole('button',{name:'Проверить и разрешить'}).click();
  await expectText(p.locator('#messages .assistant strong').last(),/^Запись отклонена\.$/u);
  assert.equal((await calls()).slice(issued).filter(([,v])=>v?.engine==='dsh'&&v?.method==='permission').length,1);
  ok('cancelled approval reconciles exactly once, no optimistic write in UI');

  await p.locator('[data-route=local]').click();
  await expectText(status,/Модель не загружена/u);
  await verifyNoCost();
  await p.locator('[data-route=freefall]').click();
  await expectText(status,/Freefall готов/u);
  await verifyNoCost();
  assert.equal(await p.locator('[value="sample"],[name="source"][value="synthetic"]').count(),0);
  assert(!/демонстрационн|учебный\s+пример/iu.test(await p.locator('#freefall').innerText()));
  const ff=await p.evaluate(()=>{const {win,endpoint,key}=window.__r6Review;return{win,endpoint,key};});
  await p.locator('#ff-target').selectOption(ff.win);
  await p.locator('#ff-endpoint').fill(ff.endpoint);
  await p.locator('#ff-prompt').fill('покажи тестовую настройку');
  assert.equal(await p.locator('#ff-run').isEnabled(),false);
  await p.locator('#ff-check').click();
  await p.waitForFunction(()=>document.querySelector('#ff-model').value==='review-vision-2026');
  await p.locator('#ff-run').click();
  await expectText(p.locator('#ff-result-title'),/^Снимок не отправлен$/u);
  assert.equal(await p.locator('#ff-preview-image').getAttribute('src'),null);
  await p.locator('#ff-run').click();
  await expectText(p.locator('#ff-result-steps'),/Открой настройки шрифта/u);
  const before=await p.evaluate(()=>window.__r6Review.counts.consent);
  await p.locator('#ff-next').click();
  await p.waitForFunction(n=>window.__r6Review.counts.consent===n+1,before);
  await expectText(p.locator('#ff-result-steps'),/Открой настройки шрифта/u);
  await p.locator('#ff-key').fill(ff.key);
  assert(!((await p.locator('#freefall').innerText()).includes(ff.key)));
  const flow=(await calls()).filter(([cmd,a])=>cmd==='confirm_freefall'||(a?.engine==='freefall'&&['prepare','run'].includes(a?.method)));
  assert.equal(flow.length,6);
  for(let i=0;i<flow.length;i+=2){
    assert.equal(flow[i][1].method,'prepare');
    assert.equal(flow[i+1][0],'confirm_freefall');
    assert.equal(flow[i][1].params.endpoint,ff.endpoint);
    assert.equal(flow[i][1].params.app,ff.win);
    assert.equal(flow[i][1].params.source,'window');
    assert.equal(flow[i+1][1].consentId,'fixture-consent-'+(i/2+1));
  }
  ok('remote vision selected-window consent only, cancel and repeat, no exposure of entry key or fake costs');

  const startFile=await p.evaluate(()=>{
    const r=window.__r6Review;
    r.imagePicks=[r.shots[0],null,r.shots[1]];
    r.nextFreefall='cancelled';
    return r.navCalls.length;
  });
  await p.locator('#ff-pick-image').click();
  await expectText(p.locator('#ff-file-name'),/^relay-screenshot-a\.png$/u);
  assert.equal(await p.locator('#ff-target').isVisible(),false);
  assert.equal(await p.locator('#ff-preview-image').getAttribute('src'),null);
  assert.deepEqual((await calls()).slice(startFile).filter(([c,v])=>c==='pick_path'||v?.method==='prepare'||c==='confirm_freefall'),
    [['pick_path',{kind:'image'}]]);
  await p.locator('#ff-run').click();
  await expectText(p.locator('#ff-result-title'),/^Снимок не отправлен$/u);
  assert.equal(await p.locator('#ff-preview-image').getAttribute('src'),null);
  await p.locator('#ff-run').click();
  await expectText(p.locator('#ff-result-title'),/^Подсказки по снимку$/u);
  await p.locator('#ff-next').click(); // canceled native re-pick; no resubmission
  await p.waitForFunction(()=>window.__r6Review.imagePicks.length===1 && !document.querySelector('#ff-next').disabled);
  assert.equal(await p.evaluate(()=>window.__r6Review.counts.consent),before+3);
  await p.locator('#ff-next').click();
  await expectText(p.locator('#ff-file-name'),/^relay-screenshot-b\.jpeg$/u);
  await expectText(p.locator('#ff-result-title'),/^Подсказки по снимку$/u);
  const fileFlows=(await calls()).slice(startFile).filter(([c,v])=>c==='pick_path'||c==='confirm_freefall'||v?.method==='prepare'||v?.method==='run');
  assert.deepEqual(fileFlows.map(([c,v])=>c==='engine_call'?v.method:c),
    ['pick_path','prepare','confirm_freefall','prepare','confirm_freefall','pick_path','pick_path','prepare','confirm_freefall']);
  const filePreps=fileFlows.filter(([,v])=>v?.method==='prepare').map(([,v])=>v.params);
  const [aShot,bShot]=await p.evaluate(()=>window.__r6Review.shots);
  assert.deepEqual(filePreps.map(v=>v.imagePath),[aShot,aShot,bShot]);
  assert(filePreps.every(v=>v.source==='file'&&v.endpoint===ff.endpoint&&!Object.hasOwn(v,'app')));
  await p.locator('[data-route=chat]').click();
  assert.equal(await p.locator('#ff-key').inputValue(),'');
  assert.equal(await p.locator('#ff-preview-image').getAttribute('src'),null);
  assert.equal(await p.locator('#ff-file-name').textContent(),'');
  await expectText(status,/DeepSeek готов/u);
  await expectText(p.locator('#usage-line'),/\$0\.0181/u);
  assert.equal(await p.evaluate(()=>window.__r6Review.badCalls.length),0);
  ok('native screenshot-picking flow: no eager upload, cancel, repeat requires fresh picker, leave purges path');

  await p.keyboard.press('Control+p');
  await p.locator('#palette[open]').waitFor({state:'visible'});
  assert.equal(await p.locator('#palette-search').evaluate(el=>el===document.activeElement),true);
  await p.keyboard.press('Escape');
  await p.locator('#palette').waitFor({state:'hidden'});
  ok('desktop command palette keyboard focus and Escape');

  const small=await newPage({viewport:{width:760,height:620},reducedMotion:'reduce'});
  try{
    const sizes=await small.page.evaluate(()=>({
      full:document.documentElement.scrollWidth,
      client:document.documentElement.clientWidth,
      animations:window.__r6Review.animations.filter(x=>/relay-glyph|sweep/u.test(x)),
      motion:getComputedStyle(document.querySelector('.relay-mark .g0')).animationDuration,
    }));
    assert(sizes.full<=sizes.client+1,JSON.stringify(sizes));
    assert.equal(sizes.animations.length,0);
    ok('760×620 layout has no horizontal overflow with reduced motion');
  }finally{await small.context.close();}
  assert.deepEqual(outside,[],'no outside requests, including model-supplied assets');
  assert.deepEqual(errors,[],'no browser exceptions');
  ok('synthetic app stays loopback-only, browser clean'+(hostFilter.length?' (blocked '+hostFilter.length+' host-filter injection requests)':''));
}finally{
  await ctx?.close();
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
console.log(checks.length+' independent passed checks');

