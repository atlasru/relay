import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const target=path.resolve(root,'tests-r8/ui-capture');
const allowed=new Set(['index.html','deskmate.html','styles.css','deskmate.css','deskmate-freefall.css','app.js','deskmate.mjs',
  'desk-workflow.mjs','catalog.mjs','dom.mjs','icons.mjs','live.mjs','model.mjs','freefall.mjs','markdown.mjs',
  'markdown-marked.vendor.mjs','markdown-entities.vendor.mjs']);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8'};
const server=createServer(async(req,res)=>{
  const name=req.url==='/'?'index.html':req.url.slice(1);
  if(!allowed.has(name)){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'content-type':mime[path.extname(name)],'cache-control':'no-store'});
  res.end(await readFile(path.join(root,'ui-r8',name)));
});
await new Promise((ok,error)=>{server.listen(0,'127.0.0.1',ok);server.once('error',error);});
const base='http://127.0.0.1:'+server.address().port;
const {chromium}=await import(pathToFileURL(path.resolve(process.argv[2])).href);
let browser;
const errors=[],outside=[],groups=[];
const pass=name=>{groups.push(name);console.log('PASS '+name);};
function connectSim(testFixture) {
  const channel=new BroadcastChannel('desk-r8-native-fixture');
  if (location.pathname==='/deskmate.html') {
    const m=new Map();
    channel.onmessage=e=>{if(e.data.direction==='state')m.get('deskmate-state')?.({payload:e.data.payload});};
    window.__TAURI__={
      event:{async listen(k,f){m.set(k,f);return()=>m.delete(k);}},
      core:{async invoke(command,args){
        if(command!=='deskmate_action')throw Error('Unsupported desk invoke '+command);
        if(args.action==='close'){channel.postMessage({direction:'action',payload:{action:'closed'}});return;}
        if(args.action!=='painted')channel.postMessage({direction:'action',payload:args});
      }}
    };return;
  }
  testFixture();
  const previous=window.__TAURI__.core.invoke,originalListen=window.__TAURI__.event.listen;
  let listener;
  window.__TAURI__.event.listen=async(k,f)=>{
    if(k==='deskmate-action'){listener=f;return()=>{listener=undefined;};}
    return originalListen(k,f);
  };
  channel.onmessage=e=>{if(e.data.direction==='action')listener?.({payload:e.data.payload});};
  window.__TAURI__.core.invoke=async(command,args)=>{
    if(command==='deskmate_publish'){
      channel.postMessage({direction:'state',payload:args.payload});return null;
    }
    if(command==='engine_call'&&args?.engine==='dsh'&&args.method==='prompt'&&args.params.text==='Как открыть DeskMate?'){
      const {sessionID}=args.params;
      const f=window.__fixture;
      f.calls.push([command,args]);
      f.state.dsh.messages[sessionID]=[{id:'u',role:'user',text:args.params.text}];
      setTimeout(()=>f.emit('dsh','text',{sessionID,messageID:'desk-reply',delta:'Нажми Ctrl+Shift+Пробел…'}),160);
      setTimeout(()=>{
        f.state.dsh.messages[sessionID].push({id:'desk-reply',role:'assistant',text:'Нажми Ctrl+Shift+Пробел. Из других приложений сочетание работает, если включить его в настройках Relay.'});
        f.emit('dsh','idle',{sessionID});
      },910);
      return {accepted:true};
    }
    return previous(command,args);
  };
}
async function errorsFor(page){
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(/Content Security Policy|Refused to/.test(msg.text()))errors.push(msg.text());});
}
const run=async(p,id)=>p.locator('#'+id).click();
const shot=(page,name)=>page.screenshot({path:path.join(target,'relay-r8-'+name+'.png'),animations:'disabled'});
try {
  await mkdir(target,{recursive:true});
  browser=await chromium.launch({executablePath:process.argv[3],headless:true,
    args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
  const c=await browser.newContext({viewport:{width:1320,height:880},serviceWorkers:'block'});
  await c.route('**/*',r=>{
    const address=r.request().url();
    if(address.startsWith(base+'/')||address.startsWith('data:'))return r.continue();
    const url=new URL(address);
    if(url.hostname!=='local.adguard.org')outside.push(address);
    return r.abort();
  });
  await c.addInitScript({content:'('+connectSim.toString()+')('+installFixture.toString()+');'});
  const main=await c.newPage();await errorsFor(main);
  await main.goto(base+'/');
  await main.getByText('DeepSeek готов',{exact:true}).waitFor();
  await run(main,'open-deskmate');
  assert(await main.evaluate(()=>window.__fixture.calls.some(([k])=>k==='deskmate_open')));
  const desk=await c.newPage();await errorsFor(desk);
  await desk.setViewportSize({width:448,height:360});await desk.goto(base+'/deskmate.html');
  await desk.locator('#desk-model-name').getByText('DeepSeek V4.1 Flash').waitFor();
  await desk.locator('#desk-input').fill('Как открыть DeskMate?');
  await shot(desk,'deskmate-ready-448');
  await desk.locator('#desk-input').press('Enter');
  await desk.locator('#desk-stop').waitFor();
  await desk.locator('#desk-response').getByText('Нажми Ctrl+Shift+Пробел…',{exact:true}).waitFor();
  assert.equal(await desk.locator('#pet').getAttribute('data-busy'),'true');
  await desk.locator('#desk-response').getByText(/из других приложений/i).waitFor();
  assert.equal(await desk.locator('#pet').getAttribute('data-busy'),'false');
  const quickCall=await main.evaluate(()=>window.__fixture.calls.find(([,p])=>p?.method==='prompt')[1]);
  assert.equal(quickCall.engine,'dsh');
  assert.equal(quickCall.params.model.providerID,'deepseek-account');
  assert.equal(quickCall.params.workspace,undefined);
  await shot(desk,'deskmate-reply-448');pass('compact renderer → same Relay engine/model → fresh no-tools chat and real deltas');
  await run(desk,'desk-full');
  await main.getByText('Как открыть DeskMate?',{exact:true}).waitFor();
  await desk.locator('[data-mode=agent]').click();
  await main.locator('#prompt').fill('Старый черновик');
  await desk.locator('#desk-input').fill('Новый запрос проекта');
  await run(desk,'desk-send');await main.locator('#desk-handoff').waitFor();
  assert.equal(await main.locator('#prompt').inputValue(),'Старый черновик');
  await run(main,'desk-handoff-apply');await main.locator('#mode-picker').waitFor();
  assert.equal(await main.locator('#prompt').inputValue(),'Старый черновик\n\nНовый запрос проекта');
  await main.locator('#mode-picker').press('Escape');
  assert.equal(await main.evaluate(()=>window.__fixture.calls.filter(([,p])=>p?.method==='prompt').length),1);
  pass('open same history, explicit project handoff, existing draft protected');
  await desk.locator('[data-mode=freefall]').click();
  await desk.locator('#desk-input').fill('Где настройки шрифта?');
  await run(desk,'desk-send');
  await main.locator('#ff-prompt').waitFor();
  assert.equal(await main.locator('#ff-prompt').inputValue(),'Где настройки шрифта?');
  await run(main,'ff-pick-image');
  await main.locator('#ff-preset').selectOption('openrouter');
  assert.equal(await main.locator('#ff-endpoint').inputValue(),'https://openrouter.ai/api/v1');
  await main.locator('#ff-model').fill('vision-fixture');
  await run(main,'ff-run');
  await main.locator('#ff-review-image').waitFor();
  assert.equal(await main.evaluate(()=>window.__fixture.calls.some(([k])=>k==='confirm_freefall')),false);
  const preview=await main.locator('#ff-review-image').getAttribute('src');
  await shot(main,'deskmate-freefall-review');
  await run(main,'ff-send-reviewed');
  await main.locator('#ff-preview-image').waitFor();
  assert.equal(await main.locator('#ff-review-image').getAttribute('src'),null);
  assert.equal(await main.locator('#ff-preview-image').getAttribute('src'),preview);
  await main.getByRole('button',{name:'Показать на снимке',exact:true}).click();
  assert(await main.locator('#ff-marker').isVisible());
  await shot(main,'deskmate-freefall-guide');
  await run(main,'ff-run');await main.locator('#ff-review-image').waitFor();
  await run(main,'ff-discard-review');
  assert.equal(await main.locator('#ff-review-image').getAttribute('src'),null);
  assert.equal(await main.evaluate(()=>window.__fixture.calls.filter(([k])=>k==='confirm_freefall').length),1);
  pass('DeskMate → Freefall → exact local review → explicit send or discard → visible guide');
  await desk.setViewportSize({width:345,height:270});
  await desk.emulateMedia({reducedMotion:'reduce'});
  await desk.locator('[data-mode=ask]').click();
  await desk.evaluate(()=>window.dispatchEvent(new Event('focus')));
  assert.equal(await desk.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await desk.evaluate(()=>document.getAnimations().length),0);
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  pass('minimum window, reduced motion, clean console and zero browser egress');
  await writeFile(path.join(root,'tests-r8','deskmate-ui-result.json'),JSON.stringify({checks:groups,errors,outside},null,2));
}finally {
  await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));
}

