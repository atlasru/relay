import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile,mkdir } from 'node:fs/promises';
import { dirname,join,resolve,extname } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import os from 'node:os';
import { installFixture } from './ui-fixture.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const files=new Set(['index.html','styles.css','app.js','dom.mjs','catalog.mjs','freefall.mjs','model.mjs','markdown.mjs','markdown-marked.vendor.mjs','markdown-entities.vendor.mjs']);
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8'};
const server=createServer(async(req,res)=>{
  const path=req.url==='/'?'index.html':req.url.slice(1);
  if(!files.has(path)){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'content-type':types[extname(path)],'cache-control':'no-store'});
  res.end(await readFile(join(root,'ui-r6',path)));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const pw=await import(pathToFileURL(process.argv[2]).href);
const release=process.argv[3];
const screenshotDir=join(root,'tests-r6','ui-capture');
await mkdir(screenshotDir,{recursive:true});
try{os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
const browser=await pw.chromium.launch({executablePath:release,headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check','--disable-features=OptimizationHints']});
const errors=[], outside=[], hostFilter=[];
async function makeContext(options={}){
  const c=await browser.newContext({viewport:{width:1280,height:800},permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block',...options});
  await c.addInitScript(installFixture);
  await c.route('**/*',r=>{
    const url=r.request().url();
    if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();
    const parsed=new URL(url);
    // The host's system-wide filter can inject pseudo-host requests before app code.
    // Abort those like all non-fixture traffic, but report separately from app egress.
    if(parsed.origin==='http://local.adguard.org'&&parsed.pathname==='/'&&
       ['content-script','user-script'].includes(parsed.searchParams.get('type'))){
      hostFilter.push(parsed.searchParams.get('type'));
    }else{
      outside.push(url);
    }
    return r.abort();
  });
  return c;
}
async function open(c,w=1280,h=800){
  const page=await c.newPage();await page.setViewportSize({width:w,height:h});
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(/Content Security Policy|Refused to/.test(msg.text()))errors.push(msg.text());});
  await page.goto(base+'/');
  await page.getByText('OpenCode не запущен',{exact:true}).waitFor();
  await page.locator('#relay-mark').waitFor();
  return page;
}
const checks=[];
const shot=(page,name)=>page.screenshot({path:join(screenshotDir,'relay-r6-'+name+'.png'),animations:'disabled'});
const click=(page,id)=>page.locator('#'+id).click();
const prompt=(page,t)=>page.locator('#prompt').fill(t);
const role=(p,n)=>p.getByRole('button',{name:n,exact:true});
const run=async(page,t)=>{await prompt(page,t);await page.locator('#prompt').press('Enter');};
const lastCall=(p,method)=>p.evaluate(m=>window.__fixture.calls.filter(([,a])=>a?.method===m).at(-1)?.[1],method);
try{
  const c=await makeContext(), page=await open(c);
  await page.waitForFunction(()=>window.__fixture.animationStarts.includes('relay-scan'));
  await page.waitForFunction(()=>document.getAnimations().filter(x=>x.playState==='running').length===0);
  assert.deepEqual(await page.evaluate(()=>window.__fixture.calls.filter(x=>x[0]==='engine_call').map(x=>x[1].method)),['status']);
  assert.equal(await page.locator('.engines button').count(),3);
  assert.equal(await page.locator('.nav-key').count(),0);
  assert(await page.locator('#usage-line').isHidden());
  assert.equal(await page.locator('[data-route=chat]').getAttribute('aria-current'),'page');
  await shot(page,'home-1280');
  checks.push('home TUI preserved; no eager launch, numeric labels, fake cost or idle animations');

  const wide=await open(c,1920,1032);
  await shot(wide,'home-1920');
  await click(wide,'settings');await shot(wide,'settings-1920');
  await click(wide,'theme');
  assert.equal(await wide.locator('html').getAttribute('data-theme'),'light');
  await wide.keyboard.press('Escape');
  await shot(wide,'light-1920');
  await click(wide,'settings');await click(wide,'theme');await wide.keyboard.press('Escape');await wide.close();
  const reduced=await makeContext({reducedMotion:'reduce'}),quiet=await open(reduced);
  assert.deepEqual(await quiet.evaluate(()=>window.__fixture.animationStarts),[]);
  assert.equal(await quiet.evaluate(()=>document.getAnimations().length),0);
  await quiet.keyboard.press('Control+p');
  await quiet.getByRole('dialog',{name:'Команды'}).waitFor();
  assert.equal(await quiet.evaluate(()=>document.getAnimations().length),0);
  await reduced.close();
  checks.push('themes and settings render; reduced motion is honored in home and command palette');

  await prompt(page,'Черновик OpenCode');
  await page.keyboard.press('Control+p');
  await page.getByRole('textbox',{name:'Поиск команд'}).fill('/deepseek');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.getElementById('engine-select').textContent==='DeepSeek');
  assert.equal(await page.locator('#mode-select').textContent(),'Чат');
  await prompt(page,'Черновик DeepSeek');
  await click(page,'engine-select');
  await page.keyboard.press('ArrowUp');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.getElementById('engine-select').textContent==='OpenCode');
  assert.equal(await page.locator('#prompt').inputValue(),'Черновик OpenCode');
  await click(page,'engine-select');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.getElementById('engine-select').textContent==='DeepSeek');
  assert.equal(await page.locator('#prompt').inputValue(),'Черновик DeepSeek');
  checks.push('unified Chat, separate drafts, keyboard command and engine pickers');

  await click(page,'model');
  await page.getByRole('dialog',{name:/Модели · DeepSeek/}).waitFor();
  await page.getByRole('searchbox',{name:'Поиск модели'}).fill('V4.1');
  await page.keyboard.press('ArrowDown');
  await shot(page,'models-1280');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.getElementById('model-text').textContent==='DeepSeek V4.1 Flash');
  await run(page,'Проверь форматирование заметки');
  await page.locator('.msg.assistant .markdown-body').waitFor();
  await page.waitForFunction(()=>document.querySelector('.markdown-body strong')?.textContent==='Файл:');
  assert.equal((await lastCall(page,'newSession')).params.mode,'chat');
  assert.equal(await page.locator('#engine-status').textContent(),'DeepSeek готов');
  assert(await page.locator('#engine-version').isHidden());
  await page.locator('.markdown-body table').waitFor();
  assert.equal(await page.locator('.markdown-body h3').textContent(),'Что в файле');
  assert.equal(await page.locator('.markdown-body pre').textContent(),'const output = "привет";');
  assert.equal(await page.locator('.messages script').count(),0);
  assert((await page.locator('.markdown-body').textContent()).includes('<script>throw 1</script>'));
  await page.locator('.markdown-body .md-link').filter({hasText:'Документация'}).click();
  assert(await page.evaluate(()=>window.__fixture.calls.some(([k,a])=>k==='open_user_link'&&a.url==='https://example.test/guide')));
  assert.equal(await page.locator('.markdown-body button').filter({hasText:'Небезопасный адрес'}).count(),0);
  await role(page,'Скопировать ответ').click();
  assert((await page.evaluate(()=>navigator.clipboard.readText())).includes('**Файл:**'));
  await page.waitForFunction(()=>document.getElementById('usage-line').textContent.includes('123'));
  assert(!(await page.locator('#usage-line').textContent()).includes('$'));
  await page.locator('#log').evaluate(node=>node.scrollTop=0);
  await shot(page,'chat-1280');
  await page.setViewportSize({width:1920,height:1032});
  await shot(page,'chat-1920');
  await page.setViewportSize({width:1280,height:800});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),1280);
  checks.push('DeepSeek chat is tool-free by default, real Markdown, safe links, copy, truthfully reported tokens and responsive transcript');

  await click(page,'mode-select');
  await page.getByRole('dialog',{name:'Режим работы'}).waitFor();
  await page.getByText(/Прочитанный текст может уйти выбранному провайдеру/).waitFor();
  await page.locator('#mode-options button.mode-row').filter({hasText:/Проект/}).click();
  await page.waitForFunction(()=>document.getElementById('mode-select').textContent==='Проект');
  assert.equal(await page.locator('#workspace-text').textContent(),'relay-project');
  await run(page,'Создай notes.md в выбранной папке');
  await page.getByText(/Запрос доступа: Запись файла/).waitFor();
  assert((await page.locator('#permissions').textContent()).includes('Запись подготовленной заметки'));
  assert((await page.locator('#tool-state').textContent()).includes('notes.md'));
  const dshNew=await lastCall(page,'newSession');
  assert.deepEqual(dshNew.params,{mode:'project',workspace:'C:\\fixtures\\relay-project'});
  await shot(page,'project-approval-1280');
  await page.evaluate(()=>{
    const fx=window.__fixture, sid=fx.state.dsh.sessions.find(s=>s.mode==='project').id;
    const detail='notes.md\n'+Array.from({length:80},(_,i)=>(i+1)+' · строка предпросмотра предложения '+'.'.repeat(65)).join('\n')+'\nКОНЕЦ ПРЕДПРОСМОТРА';
    const request={sessionID:sid,requestID:'permission-1',action:'Create file',detail};
    fx.emit('dsh','permission',request);
    const pre=document.querySelector('#permissions pre');pre.scrollTop=96;
    fx.permissionCheck={request,pre,scrollTop:pre.scrollTop};
  });
  assert((await page.locator('#permissions pre').textContent()).endsWith('КОНЕЦ ПРЕДПРОСМОТРА'));
  await page.locator('#permissions .permission strong').getByText('Запрос доступа: Создание файла').waitFor();
  await role(page,'Проверить и разрешить').focus();
  await page.evaluate(()=>{
    const fx=window.__fixture, check=fx.permissionCheck;
    check.focus=document.activeElement;
    // Open permission callbacks can coexist with further text and retried request events.
    fx.emit('dsh','permission',check.request);
    fx.emit('dsh','delta',{sessionID:check.request.sessionID,messageID:'parallel-stream',delta:'Параллельное обновление ответа'});
  });
  await page.getByText('Параллельное обновление ответа',{exact:true}).waitFor();
  assert(await page.evaluate(()=>{
    const {pre,scrollTop,focus}=window.__fixture.permissionCheck;
    return scrollTop>0&&pre.isConnected&&pre.scrollTop===scrollTop&&document.activeElement===focus;
  }));
  await page.evaluate(()=>window.__fixture.prefs.denyDshApproval=true);
  await role(page,'Проверить и разрешить').click();
  await role(page,'Проверить и разрешить').waitFor();
  assert.equal(await page.locator('#permissions .permission').count(),1);
  await role(page,'Проверить и разрешить').click();
  await page.locator('.markdown-body table').waitFor();
  assert.equal((await lastCall(page,'permission')).params.decision,'once');
  await role(page,'Вставить в поле ввода').click();
  assert.equal(await page.locator('#prompt').inputValue(),'Создай notes.md в выбранной папке');
  checks.push('explicit project folder, separate session, scoped permission preview with stable focus/scroll during parallel text, cancel and approve, real draft reuse');

  await page.evaluate(()=>{window.__fixture.state.dsh.sessions.find(s=>s.mode==='project').workspaceGranted=false;});
  await page.locator('[data-route=local]').click();await page.locator('[data-route=chat]').click();
  await role(page,'Подключить папку').waitFor();
  await role(page,'Подключить папку').click();
  await page.locator('#mode-options button.mode-row').filter({hasText:'Подключить папку проекта'}).click();
  await page.waitForFunction(()=>!document.getElementById('tool-state').textContent.includes('Нужно снова разрешить'));
  const rebound=await lastCall(page,'bindWorkspace');
  assert.equal(rebound.params.workspace,'C:\\fixtures\\relay-project');
  checks.push('reopen project without grant requires explicit rebind to original folder');

  await click(page,'engine-select');await page.keyboard.press('ArrowUp');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.getElementById('engine-select').textContent==='OpenCode');
  await click(page,'accounts');
  await page.locator('#catalog-body button').filter({hasText:'GitHub Copilot'}).click();
  await page.locator('#catalog-body button').filter({hasText:'Вход через браузер'}).click();
  await page.getByText('ABCD-EFGH',{exact:true}).waitFor();
  await page.locator('#catalog [data-dismiss=catalog]').click();
  await page.waitForFunction(()=>window.__fixture.calls.some(([,a])=>a?.method==='cancelAuth'));
  await click(page,'model');
  await page.locator('.model-option').filter({hasText:'GPT'}).click();
  await run(page,'Проверь OpenCode');
  await role(page,'Отклонить').click();
  await page.waitForFunction(()=>document.getElementById('usage-line').textContent.includes('$0.0041'));
  assert.equal((await lastCall(page,'permission')).engine,'opencode');
  checks.push('OpenCode workspace/protocol, OAuth cancellation and actual-shaped cost metadata did not regress');

  await page.locator('[data-route=local]').click();
  assert(await page.locator('#usage-line').isHidden());
  assert.equal(await page.locator('#engine-status').textContent(),'Модель не загружена');
  await click(page,'engine-select');await click(page,'local-exe');await click(page,'local-gguf');
  await shot(page,'local-1280');
  await click(page,'local-start');
  await page.getByText('GGUF · модель загружена',{exact:true}).waitFor();
  assert((await lastCall(page,'start')).params.modelPath.endsWith('.gguf'));
  checks.push('GGUF state is only local after model load; no usage from previous engine');

  await page.locator('[data-route=freefall]').click();
  await page.getByRole('heading',{name:'Freefall',exact:true}).waitFor();
  assert.equal(await page.locator('#ff-source').count(),0);
  await page.locator('#ff-target').selectOption('fixture-hwnd:1');
  await page.locator('#ff-endpoint').fill('https://vision.example.test/v1');
  await page.locator('#ff-key').fill('fixture-not-a-real-key');
  await role(page,'Проверить модели').click();
  await page.getByText(/не возвращает список моделей/).waitFor();
  assert.equal((await lastCall(page,'checkModel')).params.apiKey,'fixture-not-a-real-key');
  await page.locator('#ff-model').fill('vision-fixture');
  await page.locator('#ff-prompt').fill('Помоги поменять шрифт');
  await shot(page,'freefall-before-1280');
  await role(page,'Разобрать окно').click();
  await page.locator('#ff-result-title').waitFor();
  assert((await page.locator('#ff-preview-image').getAttribute('src')).startsWith('data:image/jpeg;base64,'));
  await role(page,'Показать на снимке').click();
  assert(await page.locator('#ff-marker').isVisible());
  assert.equal((await lastCall(page,'prepare')).params.source,'window');
  assert.equal((await lastCall(page,'prepare')).params.endpoint,'https://vision.example.test/v1');
  await shot(page,'freefall-1280');
  await click(page,'ff-next');
  await page.waitForFunction(()=>window.__fixture.calls.filter(([k])=>k==='confirm_freefall').length===2);
  await page.locator('#ff-result-title').waitFor();
  assert.equal(new Set(await page.evaluate(()=>window.__fixture.calls.filter(([k])=>k==='confirm_freefall').map(([,a])=>a.consentId))).size,2);
  assert.equal(await page.evaluate(()=>window.__fixture.calls.some(([,a])=>a?.engine==='freefall'&&a.method==='run')),false);
  await page.evaluate(()=>window.__fixture.ff.cancelPick=true);
  await role(page,'Выбрать снимок вместо окна').click();
  assert(await page.locator('#ff-image-field').isHidden());
  await role(page,'Выбрать снимок вместо окна').click();
  await page.getByText('screenshot-1.png',{exact:true}).waitFor();
  assert(await page.locator('#ff-target').isDisabled());
  assert.equal(await page.locator('#ff-model').inputValue(),'vision-fixture');
  assert.equal(await page.locator('#ff-key').inputValue(),'fixture-not-a-real-key');
  assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(([k])=>k==='confirm_freefall').length),2);
  assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.method==='prepare').length),2);
  assert(!(await page.locator('#ff-image-field').textContent()).includes('C:\\'));
  await page.evaluate(()=>window.__fixture.ff.denyNext=true);
  await role(page,'Разобрать снимок').click();
  await page.getByRole('heading',{name:'Снимок не отправлен'}).waitFor();
  assert.equal(await page.locator('#ff-preview-image').getAttribute('src'),null);
  const photo=await lastCall(page,'prepare');
  assert.equal(photo.params.source,'file');
  assert.equal(photo.params.imagePath,'C:\\fixtures\\screenshot-1.png');
  assert(!Object.hasOwn(photo.params,'app'));
  await role(page,'Разобрать снимок').click();
  await page.getByRole('heading',{name:'Подсказки по снимку'}).waitFor();
  await shot(page,'freefall-file-1280');
  await click(page,'ff-next');
  await page.waitForFunction(()=>window.__fixture.calls.filter(([k])=>k==='confirm_freefall').length===5);
  assert((await lastCall(page,'prepare')).params.imagePath.endsWith('screenshot-2.png'));
  await role(page,'Использовать окно').click();
  assert.equal(await page.locator('#ff-target').inputValue(),'fixture-hwnd:1');
  assert(await page.locator('#ff-image-field').isHidden());
  assert.equal(await page.locator('#ff-preview-image').getAttribute('src'),null);
  checks.push('Freefall native picture fallback: no send on pick or cancel, filename only, exact new consent on each analysis, re-pick for next, retains settings');
  await page.locator('[data-route=chat]').click();
  assert.equal(await page.locator('#ff-key').inputValue(),'');
  assert.equal(await page.locator('#ff-preview-image').getAttribute('src'),null);
  checks.push('Freefall real-shaped HTTPS BYOM, manual ID, fresh native consent each capture, preview and local marker; no sample or generic run; screenshot and key cleared on exit');

  const scaled=await makeContext({deviceScaleFactor:1.25}), p125=await open(scaled,1536,826);
  await shot(p125,'home-125');
  await click(p125,'model');await p125.locator('.model-option').first().click();
  await run(p125,'Посмотри, как читается ответ на ноутбуке');
  await role(p125,'Отклонить').click();
  await p125.locator('.markdown-body table').waitFor();
  await p125.locator('#log').evaluate(el=>el.scrollTop=0);
  await shot(p125,'chat-125');
  assert.equal(await p125.evaluate(()=>document.documentElement.scrollWidth),1536);
  await scaled.close();
  const narrow=await open(c,640,710);
  await click(narrow,'rail-toggle');await narrow.locator('[data-route=freefall]').click();
  await narrow.getByRole('heading',{name:'Freefall',exact:true}).waitFor();
  assert.equal(await narrow.evaluate(()=>document.documentElement.scrollWidth),640);
  assert.equal(await narrow.locator('#rail-toggle').getAttribute('aria-expanded'),'false');
  await shot(narrow,'narrow');
  assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(([k])=>k==='ui_ready').length),1);
  checks.push('125% scale and 640 px narrow window do not overflow, native readiness signal only once');
  assert.deepEqual(errors,[]);
  assert.deepEqual(outside,[]);
  checks.push('strict CSP; no page errors, app browser egress or real account access');
  console.log(JSON.stringify({checks,hostFilterRequestsAborted:hostFilter.length,screenshots:screenshotDir},null,2));
}finally{await browser.close();await new Promise(r=>server.close(r));}
