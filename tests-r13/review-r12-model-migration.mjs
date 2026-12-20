import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const R=process.argv[2],pw=process.argv[3];
const {installFixture}=await import(pathToFileURL(join(R,'tests-r13','ui-fixture.mjs')).href);
const files=new Set((await readdir(join(R,'ui-r13'))).filter(x=>/^[A-Za-z0-9._-]+\.(?:html|css|mjs|js|png|svg)$/.test(x)));
const types={html:'text/html',css:'text/css',mjs:'text/javascript',js:'text/javascript',png:'image/png',svg:'image/svg+xml'};
const http=createServer(async(req,res)=>{
 const x=req.url==='/'?'index.html':req.url?.slice(1);
 if(req.method!=='GET'||!files.has(x)){res.writeHead(404);res.end();return}
 try {res.writeHead(200,{'content-type':types[x.split('.').at(-1)]+'; charset=utf-8','cache-control':'no-store'});res.end(await readFile(join(R,'ui-r13',x)));}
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
 localStorage.setItem('relay-r8-session-models-dsh', JSON.stringify([['project-dsh','dsh-a','shared']]));
 localStorage.setItem('relay-r8-model-dsh', JSON.stringify(['dsh-b','shared']));
 const rows={dsh:[{id:'dsh-a',name:'DeepSeek Account',connected:true,models:[{id:'shared',name:'Flash fixture'}]},
   {id:'dsh-b',name:'Private API B',connected:true,models:[{id:'shared',name:'Flash fixture B'}]},
   {id:'dsh-c',name:'Signed-out provider',connected:false,models:[{id:'stale',name:'Must not show'}]}],
   opencode:[{id:'oc-a',name:'OpenAI',connected:true,models:[{id:'shared',name:'GPT fixture'}]},{id:'oc-b',name:'OpenAI second',connected:true,models:[{id:'shared',name:'Second GPT fixture'}]}],
   local:[{id:'local',name:'GGUF',connected:true,models:[{id:'shared',name:'GGUF fixture'}]}]};
 window.__independent={states,rows,action:d=>action?.({payload:d}),holdNew:false,release:null};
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
async function open({viewport={width:1280,height:800},reducedMotion='reduce',scale=1}={}){
 const c=await browser.newContext({viewport,deviceScaleFactor:scale,serviceWorkers:'block',reducedMotion});
 c.setDefaultTimeout(10000);
 await c.route('**/*',route=>{
  const u=route.request().url(),p=new URL(u);
  if(p.origin===origin||p.protocol==='data:')return route.continue();
  if(p.origin!=='http://local.adguard.org')outside.push(u);
  return route.abort('blockedbyclient');
 });
 const content=installFixture.toString()+'\ninstallFixture();\n('+instrument.toString()+')()';
 await c.addInitScript({content});
 const p=await c.newPage();
 p.on('pageerror',e=>errors.push(String(e)));
 p.on('console',m=>{if(/Content Security Policy|Refused to/i.test(m.text()))errors.push(m.text())});
 await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
 await p.waitForFunction(()=>window.__fixture.calls.some(([n])=>n==='ui_ready'));
 return {p,c};
}
const calls=p=>p.evaluate(()=>window.__fixture.calls);
const methods=(rows,method)=>rows.filter(([n,a])=>n==='engine_call'&&a?.method===method).map(([,a])=>a);
const id=(p,s)=>p.locator('#'+s);
const waitModel=(p,name)=>p.waitForFunction(x=>document.querySelector('#model-text')?.textContent===x,name);
const catalog=async p=>{await id(p,'model').click();await id(p,'catalog').waitFor({state:'visible'});await p.getByRole('heading',{name:'OpenAI',exact:true}).waitFor()};
const pick=async(p,name)=>{await id(p,'catalog').getByRole('button',{name,exact:true}).click();await id(p,'catalog').waitFor({state:'hidden'});await waitModel(p,name)};
const run=async(p,text)=>{await id(p,'prompt').fill(text);await id(p,'prompt').press('Enter')};
try {
 const {p,c}=await open();
 await waitModel(p,'Flash fixture B');
 await p.getByText('Контекст проверки проекта',{exact:true}).click();
 await p.getByText('PRIVATE-FIXTURE-CONTEXT-DO-NOT-FORWARD',{exact:true}).waitFor();
 await waitModel(p,'Flash fixture');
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

 await p.evaluate(()=>{window.__independent.rows.dsh[0].connected=false});
 const beforeUnavailable=methods(await calls(p),'providers').length;
 await catalog(p);
 await p.waitForFunction(x=>window.__fixture.calls.filter(([n,a])=>n==='engine_call'&&a?.method==='providers'&&a.engine==='dsh').length>=x,(await calls(p)).filter(([n,a])=>n==='engine_call'&&a?.method==='providers'&&a.engine==='dsh').length);
 await p.waitForFunction(()=>!Array.from(document.querySelectorAll('#catalog .model-option')).some(x=>x.innerText==='Flash fixture'));
 assert.equal(await id(p,'catalog').getByRole('button',{name:'Flash fixture B',exact:true}).count(),1);
 assert(methods(await calls(p),'providers').length>beforeUnavailable);
 await p.keyboard.press('Escape');
 await id(p,'catalog').waitFor({state:'hidden'});
 const beforeBlocked=methods(await calls(p),'prompt').length;
 await id(p,'prompt').press('Enter');
 await id(p,'catalog').waitFor({state:'visible'});
 assert.equal(methods(await calls(p),'prompt').length,beforeBlocked);
 assert.equal(await id(p,'prompt').inputValue(),'Private draft kept behind current chat');
 assert.equal(await id(p,'catalog-status').isVisible(),true);
 assert.match(await id(p,'catalog-status').innerText(),/Прежняя модель недоступна/i);
 check('R8-only pins migrate: unavailable original provider blocks send, alternative connected provider never receives old chat draft');
 await pick(p,'GPT fixture');
 const readyAction=p=>p.evaluate(()=>window.__independent.action({action:'ready'}));
 await readyAction(p);
 await p.waitForFunction(()=>window.__independent.states.at(-1)?.mayAsk===true);
 await p.evaluate(()=>window.__independent.action({action:'ask',text:'DeskMate pinned provider test',context:window.__independent.states.at(-1).context}));
 await p.waitForFunction(()=>window.__independent.states.at(-1)?.phase==='done');
 const firstQuick=methods(await calls(p),'prompt').at(-1);
 assert.equal(firstQuick.engine,'opencode');
 assert.deepEqual(firstQuick.params.model,{providerID:'oc-a',modelID:'shared'});
 assert.deepEqual(methods(await calls(p),'newSession').at(-1).params,{mode:'chat'});
 await catalog(p);await pick(p,'Second GPT fixture');
 await p.evaluate(()=>window.__independent.action({action:'full'}));
 await p.getByText('DeskMate pinned provider test',{exact:true}).waitFor();
 await waitModel(p,'GPT fixture');
 const promptCount=methods(await calls(p),'prompt').length;
 await run(p,'Continue old DeskMate transcript safely');
 await p.waitForFunction(x=>window.__fixture.calls.filter(([n,a])=>n==='engine_call'&&a?.method==='prompt').length>x,promptCount);
 const nextQuick=methods(await calls(p),'prompt').at(-1);
 assert.equal(nextQuick.params.sessionID,firstQuick.params.sessionID);
 assert.deepEqual(nextQuick.params.model,{providerID:'oc-a',modelID:'shared'});
 assert(!nextQuick.params.workspace);
 check('DeskMate quick history keeps its original provider on reopen after selecting another same-ID provider.');

 await c.close();
 assert.deepEqual(errors,[]);
 assert.deepEqual(outside,[]);
 console.log(JSON.stringify({checks,errors,outside}));
}finally{await browser.close();http.closeAllConnections();http.close();}
