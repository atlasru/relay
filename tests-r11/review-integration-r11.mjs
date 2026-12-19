import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const R=process.argv[2],pw=process.argv[3];
const {installFixture}=await import(pathToFileURL(join(R,'tests-r11','ui-fixture.mjs')).href);
const files=new Set((await readdir(join(R,'ui-r11'))).filter(x=>/^[A-Za-z0-9._-]+\.(?:html|css|mjs|js|png|svg)$/.test(x)));
const types={html:'text/html',css:'text/css',mjs:'text/javascript',js:'text/javascript',png:'image/png',svg:'image/svg+xml'};
const http=createServer(async(req,res)=>{
 const x=req.url==='/'?'index.html':req.url?.slice(1);
 if(req.method!=='GET'||!files.has(x)){res.writeHead(404);res.end();return}
 try {res.writeHead(200,{'content-type':types[x.split('.').at(-1)]+'; charset=utf-8','cache-control':'no-store'});res.end(await readFile(join(R,'ui-r11',x)));}
 catch {res.destroy();}
});
http.listen(0,'127.0.0.1');await once(http,'listening');
const origin='http://127.0.0.1:'+http.address().port;
const {chromium}=await import(pathToFileURL(pw).href);
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const outside=[],errors=[],checks=[];
function check(v){checks.push(v);console.log('PASS '+v)}
function instrument(){
 const f=window.__fixture, tauri=window.__TAURI__,invoke=tauri.core.invoke.bind(tauri.core),listen=tauri.event.listen.bind(tauri.event);
 const states=[]; let action;
 const project='C:\\fixture\\project';
 localStorage.setItem('relay-r11-session-models-dsh', JSON.stringify([['project-dsh','dsh-a','shared']]));
 const rows={dsh:[{id:'dsh-a',name:'DeepSeek Account',connected:true,models:[{id:'shared',name:'Flash fixture'}]},
   {id:'dsh-b',name:'Private API B',connected:true,models:[{id:'shared',name:'Flash fixture B'}]},
   {id:'dsh-c',name:'Signed-out provider',connected:false,models:[{id:'stale',name:'Must not show'}]}],
   opencode:[{id:'oc-a',name:'OpenAI',connected:true,models:[{id:'shared',name:'GPT fixture'}]}],
   local:[{id:'local',name:'GGUF',connected:true,models:[{id:'shared',name:'GGUF fixture'}]}]};
 window.__independent={states,action:d=>action?.({payload:d}),holdNew:false,release:null};
 for(const x of Object.values(f.state))x.ready=true;
 f.state.dsh.sessions=[{id:'project-dsh',title:'Контекст проверки проекта',mode:'project',workspace:project,workspaceGranted:true,permissionMode:'ask',updatedAt:Date.now()}];
 f.state.dsh.messages['project-dsh']=[{id:'seed',role:'assistant',text:'PRIVATE-FIXTURE-CONTEXT-DO-NOT-FORWARD'}];
 tauri.event.listen=(e,h)=>{if(e==='deskmate-action')action=h;return listen(e,h);};
 tauri.core.invoke=async (name,a)=>{
  if(name==='deskmate_open'||name==='deskmate_shortcut'){f.calls.push([name,a]);return true;}
  if(name==='deskmate_publish'){f.calls.push([name,a]);states.push(a.payload);return;}
  if(name==='engine_call'&&a.method==='providers'){f.calls.push([name,a]);return rows[a.engine]??[];}
  if(name==='engine_call'&&a.method==='newSession'&&window.__independent.holdNew){
    await new Promise(r=>window.__independent.release=()=>{window.__independent.holdNew=false;r()});
  }
  return invoke(name,a);
 };
}
function compactFixture(){
 const log=[], callbacks=new Map();
 window.__compact={log,receive:x=>callbacks.get('deskmate-state')?.({payload:x})};
 window.__TAURI__={core:{async invoke(n,a){log.push([n,a]);return true;}},event:{async listen(n,h){callbacks.set(n,h);return ()=>callbacks.delete(n);}}};
}
async function open({compact=false,viewport={width:1280,height:800},reducedMotion='reduce',scale=1}={}){
 const c=await browser.newContext({viewport,deviceScaleFactor:scale,serviceWorkers:'block',reducedMotion});
 c.setDefaultTimeout(10000);
 await c.route('**/*',route=>{
  const u=route.request().url(),p=new URL(u);
  if(p.origin===origin||p.protocol==='data:')return route.continue();
  if(p.origin!=='http://local.adguard.org')outside.push(u);
  return route.abort('blockedbyclient');
 });
 const content=compact?'('+compactFixture.toString()+')()':installFixture.toString()+'\ninstallFixture();\n('+instrument.toString()+')()';
 await c.addInitScript({content});
 const p=await c.newPage();
 p.on('pageerror',e=>errors.push(String(e)));
 p.on('console',m=>{if(/Content Security Policy|Refused to/i.test(m.text()))errors.push(m.text())});
 await p.goto(origin+(compact?'/deskmate.html':'/'),{waitUntil:'domcontentloaded'});
 if(!compact)await p.waitForFunction(()=>window.__fixture.calls.some(([n])=>n==='ui_ready'));
 return {p,c};
}
const calls=p=>p.evaluate(()=>window.__fixture.calls);
const methods=(rows,method)=>rows.filter(([n,a])=>n==='engine_call'&&a?.method===method).map(([,a])=>a);
const id=(p,s)=>p.locator('#'+s);
const waitModel=(p,name)=>p.waitForFunction(x=>document.querySelector('#model-text')?.textContent===x,name);
const catalog=async p=>{await id(p,'model').click();await id(p,'catalog').waitFor({state:'visible'});await p.getByRole('heading',{name:'OpenAI',exact:true}).waitFor()};
const pick=async(p,name)=>{await id(p,'catalog').getByRole('button',{name,exact:true}).click();await id(p,'catalog').waitFor({state:'hidden'});await waitModel(p,name)};
const run=async(p,text)=>{await id(p,'prompt').fill(text);await id(p,'prompt').press('Enter')};
const action=(p,payload)=>p.evaluate(x=>window.__independent.action(x),payload);
const stats=p=>p.evaluate(()=>window.__independent.states.at(-1));
try {
 const {p,c}=await open();
 await waitModel(p,'Flash fixture');
 await p.getByText('Контекст проверки проекта',{exact:true}).click();
 await p.getByText('PRIVATE-FIXTURE-CONTEXT-DO-NOT-FORWARD',{exact:true}).waitFor();
 await id(p,'prompt').fill('Private draft kept behind current chat');
 await catalog(p);
 const headings=await id(p,'catalog').locator('section h3').allTextContents();
 assert(headings.includes('DeepSeek Account')&&headings.includes('OpenAI')&&headings.includes('Локальные модели'));
 assert.equal(await p.getByText('Must not show',{exact:true}).count(),0);
 assert.equal(methods(await calls(p),'authorize').length,0);
 assert.equal(methods(await calls(p),'start').length,0);
 await pick(p,'Flash fixture B');
 await p.locator('#welcome').waitFor({state:'visible'});
 assert.equal(await id(p,'prompt').inputValue(),'');
 assert.equal(await id(p,'permission-mode').isVisible(),false);
 assert.equal(await p.getByText('PRIVATE-FIXTURE-CONTEXT-DO-NOT-FORWARD',{exact:true}).count(),0);
 await run(p,'Question goes only to provider B');
 await p.waitForFunction(()=>window.__fixture.calls.some(([n,a])=>n==='engine_call'&&a.method==='prompt'));
 let q=methods(await calls(p),'prompt').at(-1);
 assert.equal(q.engine,'dsh');assert.deepEqual(q.params.model,{providerID:'dsh-b',modelID:'shared'});
 assert.notEqual(q.params.sessionID,'project-dsh');
 assert(!JSON.stringify(q).includes('PRIVATE-FIXTURE-CONTEXT-DO-NOT-FORWARD'));
 assert.deepEqual(methods(await calls(p),'newSession').at(-1).params,{mode:'chat'});
 await p.locator('#abort').waitFor({state:'hidden'});
 await p.getByText('Контекст проверки проекта',{exact:true}).click();
 await p.getByText('PRIVATE-FIXTURE-CONTEXT-DO-NOT-FORWARD',{exact:true}).waitFor();
 assert.equal(await id(p,'prompt').inputValue(),'Private draft kept behind current chat');
 await waitModel(p,'Flash fixture');
 check('one live grouped catalog, auth-free/no unsolicited startup, same-ID providers distinct, fresh provider context and old draft preserved');
 await catalog(p);await pick(p,'GPT fixture');
 await p.locator('#welcome').waitFor({state:'visible'});
 assert.equal(await id(p,'prompt').inputValue(),'');
 await action(p,{action:'ready'});
 await p.waitForFunction(()=>window.__independent.states.at(-1)?.mayAsk===true);
 const snapshot=await stats(p);
 const before=methods(await calls(p),'newSession').length;
 await action(p,{action:'ask',context:snapshot.context+999,text:'STALE FIXTURE'});
 assert.equal(methods(await calls(p),'newSession').length,before);
 await action(p,{action:'ask',context:snapshot.context,text:'Синтетический быстрый вопрос'});
 await p.waitForFunction(()=>window.__independent.states.at(-1)?.phase==='done');
 const sent=methods(await calls(p),'prompt').at(-1);
 assert.equal(sent.engine,'opencode');
 assert.equal(sent.params.text,'Синтетический быстрый вопрос');
 assert.deepEqual(sent.params.model,{providerID:'oc-a',modelID:'shared'});
 assert(!sent.params.workspace&&!sent.params.nativeApproved);
 assert.deepEqual(methods(await calls(p),'newSession').at(-1).params,{mode:'chat'});
 await action(p,{action:'full'});
 await p.getByText('Синтетический быстрый вопрос',{exact:true}).waitFor();
 assert.equal(await id(p,'permission-mode').isVisible(),false);
 check('DeskMate stale picks blocked, actual renderer starts separate private OC session and opens matching history');
 const count=methods(await calls(p),'prompt').length;
 await action(p,{action:'freefall',text:'Проверь выбранное тестовое окно'});
 await p.waitForFunction(()=>document.querySelector('#ff-prompt')?.value==='Проверь выбранное тестовое окно');
 const after=await calls(p);
 assert.equal(methods(after,'prompt').length,count);
 assert.equal(methods(after,'prepare').length,0);
 assert.equal(methods(after,'run').length,0);
 assert.equal(after.filter(([n])=>n==='confirm_freefall').length,0);
 check('Freefall handoff is draft only, no capture/send/approval');
 await id(p,'ff-target').selectOption('fixture-hwnd:1');
 await id(p,'ff-endpoint').fill('http://127.0.0.1:8888/v1');
 await id(p,'ff-model').fill('vision-fixture');
 await id(p,'ff-run').click();
 await id(p,'ff-review').waitFor({state:'visible'});
 let first=await calls(p);
 const firstReview=first.find(([n])=>n==='review_freefall')[1].consentId;
 assert.equal(first.filter(([n])=>n==='confirm_freefall').length,0);
 assert.match(await id(p,'ff-review-recipient').innerText(),/vision-fixture.*127\.0\.0\.1:8888/u);
 await id(p,'ff-discard-review').click();
 await id(p,'ff-review').waitFor({state:'hidden'});
 assert.equal((await calls(p)).filter(([n])=>n==='confirm_freefall').length,0);
 await id(p,'ff-run').click();
 await id(p,'ff-review').waitFor({state:'visible'});
 const preview=await id(p,'ff-review-image').getAttribute('src');
 assert.match(preview,/^data:image\/jpeg;base64,/);
 await id(p,'ff-send-reviewed').click();
 await id(p,'ff-result').waitFor({state:'visible'});
 assert.equal(await id(p,'ff-preview-image').getAttribute('src'),preview);
 const done=await calls(p);
 const secondReview=done.filter(([n])=>n==='review_freefall').at(-1)[1].consentId;
 assert.notEqual(firstReview,secondReview);
 assert.deepEqual(done.filter(([n])=>n==='confirm_freefall').map(([,a])=>a),[{consentId:secondReview}]);
 check('Freefall separates local preview from explicit send, discards first frame, and uses only reviewed ID/bytes');
 await c.close();
 const small=await open({compact:true,viewport:{width:448,height:360},scale:1.25});
 const d=small.p;
 await d.waitForFunction(()=>window.__compact.log.some(([n,a])=>n==='deskmate_action'&&a.action==='ready'));
 await id(d,'desk-input').fill('Простой вопрос');
 assert.equal(await id(d,'desk-send').isEnabled(),false);
 await d.evaluate(()=>window.__compact.receive({theme:'dark',context:8,phase:'idle',mayAsk:true,model:'GPT fixture',currentProvider:'OpenAI'}));
 await id(d,'desk-send').click();
 const log=await d.evaluate(()=>window.__compact.log);
 assert.deepEqual(log.at(-1),['deskmate_action',{action:'ask',text:'Простой вопрос',context:8}]);
 await d.evaluate(()=>window.__compact.receive({theme:'light',context:8,phase:'done',mayAsk:true,model:'GPT fixture',replyModel:'GPT fixture',response:'Ответ <script>raw</script>',canOpen:true,submitted:true}));
 assert.equal(await id(d,'desk-response').textContent(),'Ответ <script>raw</script>');
 assert.equal(await id(d,'desk-response').locator('script').count(),0);
 assert.equal(await d.locator('html').getAttribute('data-theme'),'light');
 assert.equal(await d.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal(await d.evaluate(()=>document.getAnimations().length),0);
 check('Compact renderer truthful enablement, keyboard-ready, inert reply, narrow 125% DPI/light/reduced motion');
 await small.c.close();
 assert.deepEqual(errors,[]);
 assert.deepEqual(outside,[]);
 console.log(JSON.stringify({checks,errors,outside}));
} finally {await browser.close();http.closeAllConnections();http.close();}
