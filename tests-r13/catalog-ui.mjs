import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile,mkdir,readdir } from 'node:fs/promises';
import { join,dirname,resolve,extname } from 'node:path';
import { pathToFileURL,fileURLToPath } from 'node:url';
import { installFixture } from './ui-fixture.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const source=join(root,'ui-r13');
const capture=process.argv[4]?resolve(process.argv[4]):join(root,'tests-r13','ui-capture');await mkdir(capture,{recursive:true});
const types={'.woff2':'font/woff2','.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript'};
const files=new Set((await readdir(source)).filter(x=>/^[a-z0-9._-]+\.(?:mjs|js|css|html|png|svg)$/iu.test(x)));
for(const name of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(name))files.add('fonts/'+name);
const server=createServer(async(req,res)=>{
  const f=req.url==='/'?'index.html':req.url.slice(1);
  if(req.method!=='GET'||!files.has(f)){res.writeHead(404).end();return;}
  try{const data=await readFile(join(source,f));res.writeHead(200,{'content-type':types[extname(f)],'cache-control':'no-store'}).end(data);}
  catch{res.writeHead(404).end();}
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const pw=await import(pathToFileURL(process.argv[2]).href);
const browser=await pw.chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
function augment(prefs){
  for(const [k,v] of Object.entries(prefs))localStorage.setItem(k,v);
  const fixture=window.__fixture, core=window.__TAURI__.core;
  const original=core.invoke;
  Object.assign(fixture,{
    connection:{github:false}, gates:{}, providerErrors:{}, hangNewSession:false,
    release(name){
      for(const done of fixture.gates[name]??[])done();
      delete fixture.gates[name];
    },
    gate(name){fixture.gates[name]=[];}
  });
  fixture.prefs.delayStart=40;
  core.invoke=async(command,args)=>{
    if(command==='deskmate_publish')return true;
    if(command!=='engine_call')return original(command,args);
    const {engine,method,params}=args;
    if(method==='providers'){
      fixture.calls.push([command,args]);
      if(Object.hasOwn(fixture.gates,engine))await new Promise(r=>fixture.gates[engine].push(r));
      if(fixture.providerErrors[engine])throw Error(fixture.providerErrors[engine]);
      const model=(id,name)=>({id,name});
      const provider=(id,name,models,connected=true)=>({id,name,models,connected});
      if(engine==='dsh')return [
        provider('deepseek-account','DeepSeek',[model('flash','DeepSeek V4.1 Flash'),model('pro','DeepSeek V4.1 Pro')]),
        provider('private-api','Свой API',[model('a/b','Внутренняя модель')]),
        provider('openai','OpenAI',[model('overlap','Совпадающее имя')]),
        provider('dsh-new','Новый провайдер',[model('not-for-select','Неподключённая модель')],false)
      ];
      if(engine==='opencode')return [
        provider('openai','OpenAI',[model('sample-model','GPT · тестовая модель'),model('overlap','Совпадающее имя')]),
        provider('github-copilot','GitHub Copilot',[model('copilot/fixture','Copilot · тестовая модель')],fixture.connection.github)
      ];
      if(engine==='local')return fixture.state.local.ready?[{id:'local',name:'GGUF',models:[model('local-a','Qwen2.5 0.5B')]}]:[];
    }
    if(method==='completeAuth'&&engine==='opencode')fixture.connection.github=true;
    if(method==='newSession'&&fixture.hangNewSession)
      await new Promise(r=>{fixture.gates.newSession=[r];});
    return original(command,args);
  };
}
const errors=[],egress=[],hostFilter=[],done=[];
async function launch(prefs={},options={}){
  const c=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block',...options});
  c.setDefaultTimeout(8000);
  await c.addInitScript({content:'('+installFixture.toString()+')();('+augment.toString()+')('+JSON.stringify({'relay.language':'ru',...prefs})+');'});
  await c.route('**/*',r=>{
    const url=r.request().url();
    if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();
    const parsed=new URL(url);
    if(parsed.origin==='http://local.adguard.org'&&parsed.pathname==='/'&&['content-script','user-script'].includes(parsed.searchParams.get('type')))hostFilter.push(url);
    else egress.push(url);
    return r.abort();
  });
  const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text());});
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__fixture.calls.some(([name])=>name==='ui_ready'));
  await p.locator('#wb-activity-conversations').click();
  return [c,p];
}
const sel=(p,s)=>p.locator('#'+s),click=(p,s)=>sel(p,s==='settings'?'wb-activity-settings':s).click();
const name=(p,s)=>p.getByRole('button',{name:s,exact:true});
const model=(p,r,s)=>p.locator('.model-option[data-engine='+r+']').filter({hasText:s});
const prompt=async(p,s)=>{if(await sel(p,'settings-box').isVisible())await click(p,'settings-back');await sel(p,'prompt').fill(s);await sel(p,'prompt').press('Enter');};
const last=(p,method)=>p.evaluate(m=>window.__fixture.calls.filter(([,a])=>a?.method===m).at(-1)?.[1],method);
const calls=(p,method)=>p.evaluate(m=>window.__fixture.calls.filter(([,a])=>a?.method===m).length,method);
const open=async p=>{await click(p,'model');await sel(p,'catalog').waitFor();};
const close=async p=>{await p.keyboard.press('Escape');await sel(p,'catalog').waitFor({state:'hidden'});};
const pass=t=>{done.push(t);console.log('PASS '+t);};
const noPrompt=(p,before)=>calls(p,'prompt').then(n=>assert.equal(n,before));
try{
  const [c,p]=await launch();
  await p.waitForFunction(()=>window.__fixture.state.dsh.ready===true);await sel(p,'engine-status').waitFor({state:'hidden'});
  await open(p);
  await model(p,'opencode','GPT · тестовая модель').waitFor();
  assert.equal(await p.locator('#catalog h3.picker-label').allTextContents().then(xs=>xs.filter(s=>s==='OpenAI').length),1);
  assert.equal(await p.locator('.model-option .model-source').allTextContents().then(x=>x.sort().join(',')),'DeepSeek,OpenCode');
  assert.equal(await p.locator('.model-option').filter({hasText:/Copilot|Неподключённая модель/}).count(),0);
  assert.equal(await p.locator('.model-option[aria-current=true]').textContent(),'DeepSeek V4.1 Flash');
  assert.equal(await p.locator('#engine-picker,#providers-tab').count(),0);
  assert.equal(await calls(p,'authorize'),0);assert.equal(await calls(p,'prompt'),0);
  pass('One grouped catalog, actual provider names, 2 same-name routes, disconnected models hidden');

  await name(p,'Загрузить GGUF').click();
  await click(p,'local-exe');await click(p,'local-gguf');
  assert(await sel(p,'local-mmproj-clear').isHidden());
  await click(p,'local-mmproj');
  assert.equal(await sel(p,'local-mmproj-name').textContent(),'sample.gguf');
  await click(p,'local-mmproj-clear');
  assert(await sel(p,'local-mmproj-clear').isHidden());
  await click(p,'local-mmproj');
  await click(p,'local-start');
  const localStart=await p.evaluate(()=>window.__fixture.calls.find(([,a])=>a?.method==='start'&&a.engine==='local')?.[1]);
  assert.equal(localStart.params.mmprojPath,localStart.params.modelPath);
  assert.match(localStart.params.mmprojPath,/sample\.gguf$/u);
  await model(p,'local','Qwen2.5 0.5B').waitFor();
  await p.screenshot({path:join(capture,'relay-r12-models-unified-1280.png'),animations:'disabled'});
  await close(p);
  const work=await p.evaluate(()=>window.__fixture.state.local.ready);
  assert.equal(work,true);assert.equal(await sel(p,'engine-label').getAttribute('title'),'DeepSeek');
  await p.keyboard.press('Control+m');
  const search=p.getByRole('searchbox',{name:'Поиск модели'});
  await search.fill('Qwen');
  assert.equal(await p.locator('.model-option').count(),1);
  await search.press('ArrowDown');await search.press('Enter');
  await sel(p,'catalog').waitFor({state:'hidden'});
  assert.equal(await sel(p,'model-text').textContent(),'Qwen2.5 0.5B');
  await prompt(p,'Локальный тест');
  await p.waitForFunction(()=>window.__fixture.calls.some(([,a])=>a?.method==='prompt'&&a.engine==='local'));
  const local=await last(p,'prompt');
  assert.equal(local.engine,'local');assert.equal(local.params.model,undefined);assert.ok(local.params.sessionId);
  pass('GGUF manual load with optional projector, key search/select, local prompt route');

  await open(p);
  await model(p,'opencode','GPT · тестовая модель').click();await sel(p,'catalog').waitFor({state:'hidden'});
  await prompt(p,'Модель OpenAI по маршруту OpenCode');
  const oc=await last(p,'prompt');
  assert.equal(oc.engine,'opencode');
  assert.deepEqual(oc.params.model,{providerID:'openai',modelID:'sample-model'});
  await sel(p,'abort').waitFor({state:'hidden'});
  assert.equal(await sel(p,'permission-mode').isHidden(),true);
  pass('Cross-engine selection sends the exact OpenCode model, no inherited workspace');

  await click(p,'settings');await p.locator('[data-settings-tab=providers]').click();await click(p,'settings-provider');
  await name(p,'GitHub Copilot Не подключён').click();
  await name(p,'Вход через браузер Через браузер').click();
  await name(p,'Открыть браузер').waitFor();
  assert.equal(await last(p,'authorize').then(x=>x.engine),'opencode');
  assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([c])=>c==='open_authorization').length),0);
  await name(p,'Открыть браузер').click();
  await name(p,'Проверить вход').click();
  await model(p,'opencode','Copilot · тестовая модель').waitFor();
  await model(p,'opencode','Copilot · тестовая модель').click();
  await sel(p,'catalog').waitFor({state:'hidden'});
  assert.equal(await sel(p,'trail').isHidden(),true);
  await prompt(p,'Новый провайдер, новая сессия');
  await p.waitForFunction(()=>window.__fixture.calls.filter(([,a])=>a?.method==='prompt').length===3);
  const copilot=await last(p,'prompt');
  assert.equal(copilot.engine,'opencode');
  assert.deepEqual(copilot.params.model,{providerID:'github-copilot',modelID:'copilot/fixture'});
  assert.notEqual(copilot.params.sessionID,oc.params.sessionID);
  await sel(p,'abort').waitFor({state:'hidden'});
  pass('Provider sign-in explicit, account appears only after success, exact same-engine provider routing in fresh conversation');

  await open(p);await model(p,'dsh','DeepSeek V4.1 Pro').click();await sel(p,'catalog').waitFor({state:'hidden'});
  await click(p,'mode-select');await p.locator('#mode-options .mode-row').nth(1).click();
  await sel(p,'mode-select-text').filter({hasText:'Проект'}).waitFor();
  await prompt(p,'Задача в проекте DeepSeek');
  await p.locator('.permission').waitFor();
  const pending=await calls(p,'prompt');
  await open(p);await model(p,'opencode','GPT · тестовая модель').click();
  await sel(p,'catalog-status').filter({hasText:'Дождись текущего ответа'}).waitFor();
  await noPrompt(p,pending);await close(p);
  await name(p,'Отклонить').click();await sel(p,'abort').waitFor({state:'hidden'});
  const dsh=await last(p,'prompt');
  assert.equal(dsh.engine,'dsh');assert.deepEqual(dsh.params.model,{providerID:'deepseek-account',modelID:'pro'});
  await sel(p,'prompt').fill('Личный черновик старой сессии');
  await open(p);await model(p,'dsh','Внутренняя модель').click();
  await sel(p,'catalog').waitFor({state:'hidden'});
  assert.equal(await sel(p,'mode-select-text').textContent(),'Вопрос');
  assert.equal(await sel(p,'prompt').inputValue(),'');
  assert.equal(await sel(p,'permission-mode').isHidden(),true);
  await p.locator('.session-row[title*="DeepSeek"][title*="relay-project"]').first().click();
  assert.equal(await sel(p,'mode-select-text').textContent(),'Проект');
  assert.equal(await sel(p,'prompt').inputValue(),'Личный черновик старой сессии');
  assert.equal(await sel(p,'permission-mode').isVisible(),true);
  assert.equal(await sel(p,'model-text').textContent(),'DeepSeek V4.1 Pro');
  assert.equal(await p.evaluate(id=>JSON.parse(localStorage.getItem('relay-r12-session-models-dsh')).find(r=>r[0]===id)?.slice(1).join('/'),dsh.params.sessionID),'deepseek-account/pro');
  await noPrompt(p,pending);
  pass('Pending project permission stays live; provider change opens private chat and preserves old workspace/draft/provider');

  await click(p,'new-session');
  await p.evaluate(()=>{window.__fixture.hangNewSession=true;});
  const before=await calls(p,'prompt');
  await prompt(p,'Не переслать в другой контекст');
  await p.waitForFunction(()=>Object.hasOwn(window.__fixture.gates,'newSession'));
  await p.locator('.session-row[title*="DeepSeek"][title*="relay-project"]').first().click();
  await p.evaluate(()=>window.__fixture.release('newSession'));
  await p.waitForFunction(()=>!document.getElementById('new-session').disabled);
  await noPrompt(p,before);assert.equal(await sel(p,'prompt').inputValue(),'Личный черновик старой сессии');
  pass('A delayed session creation cannot redirect an unsent prompt to a project');

  await c.close();

  const [r,old]=await launch({'relay-r7-engine':'opencode','relay-r7-autostart':'off','relay-r7-model-opencode':'openai/sample-model'});
  assert.equal(await old.locator('#engine-label').getAttribute('title'),'OpenCode');
  await open(old);await model(old,'opencode','GPT · тестовая модель').waitFor();
  assert.equal(await old.locator('.model-option[aria-current=true]').textContent(),'GPT · тестовая модель');
  await name(old,'Показать модели DeepSeek').waitFor();
  assert.equal(await old.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.engine==='dsh'&&a?.method==='start').length),0);
  await close(old);
  await click(old,'settings');await click(old,'state-engine');
  await old.getByText('OpenCode не запущен',{exact:true}).waitFor();
  await open(old);await name(old,'Показать модели OpenCode').waitFor();
  assert.equal(await old.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.engine==='opencode'&&a?.method==='start').length),1);
  assert.equal(await old.locator('.model-option').count(),0);
  await name(old,'Показать модели OpenCode').click();await model(old,'opencode','GPT · тестовая модель').waitFor();
  pass('R7 engine/model preferences and disable-autostart reused; manual Stop does not auto-restart');
  await r.close();

  const [s,late]=await launch();
  await late.waitForFunction(()=>window.__fixture.state.dsh.ready===true);await sel(late,'engine-status').waitFor({state:'hidden'});
  await late.evaluate(()=>window.__fixture.gate('opencode'));
  await open(late);await model(late,'dsh','DeepSeek V4.1 Flash').waitFor();
  await late.getByRole('searchbox',{name:'Поиск модели'}).fill('DeepSeek');
  await close(late);
  await click(late,'settings');
  await late.evaluate(()=>window.__fixture.release('opencode'));
  await late.waitForTimeout(150);
  assert.equal(await late.locator('#catalog').isHidden(),true);
  assert.equal(await late.locator('#settings-box').isVisible(),true);
  await late.keyboard.press('Escape');
  await late.evaluate(()=>{window.__fixture.providerErrors.opencode='fixture catalog offline';});
  await open(late);await name(late,'Повторить: OpenCode').waitFor();
  assert.equal(await late.locator('.model-option[data-engine=opencode]').count(),0);
  assert.equal(await late.getByRole('searchbox',{name:'Поиск модели'}).inputValue(),'');
  await late.evaluate(()=>{delete window.__fixture.providerErrors.opencode;});
  await name(late,'Повторить: OpenCode').click();await model(late,'opencode','GPT · тестовая модель').waitFor();
  pass('Late catalog results don’t reopen expired dialog; failure hides stale rows, explicit retry recovers');
  await s.close();
  assert.deepEqual(errors,[]);assert.deepEqual(egress,[]);
  console.log(JSON.stringify({done,errors,egress,blockedHostFilter:hostFilter.length},null,2));
}catch(e){
  console.error(JSON.stringify({done,errors,egress,error:String(e.stack??e)},null,2));process.exitCode=1;
}finally{
  await browser.close();await new Promise(r=>server.close(r));
}

