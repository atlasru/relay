import {once} from 'node:events';
import {createServer} from 'node:http';
import {readFile,mkdir,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {installFixture} from './ui-fixture.mjs';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const pw=process.argv[2]||join(root,'..','source','node_modules','.pnpm','playwright-core@1.61.1','node_modules','playwright-core','index.mjs');
const files=new Set((await readdir(join(root,'ui-r13'))).filter(x=>/^[a-z0-9._-]+\.(?:mjs|js|css|html|png|svg)$/iu.test(x)));
for(const name of await readdir(join(root,'ui-r13','fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(name))files.add('fonts/'+name);
const types={mjs:'text/javascript',js:'text/javascript',css:'text/css',html:'text/html',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
const srv=createServer(async(req,res)=>{
 const p=req.url==='/'?'index.html':req.url.slice(1);
 if(req.method!=='GET'||!files.has(p)){res.writeHead(404);return res.end();}
 try{const b=await readFile(join(root,'ui-r13',p));res.writeHead(200,{'content-type':types[p.split('.').at(-1)],'cache-control':'no-store'});res.end(b);}
 catch{res.destroy();}
});
srv.listen(0,'127.0.0.1');await once(srv,'listening');
const origin='http://127.0.0.1:'+srv.address().port;
const out=join(root,'tests-r13','review-r13-integration-screens');await mkdir(out,{recursive:true});
const {chromium}=await import(pathToFileURL(pw).href);
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
 args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const checks=[],errors=[],outside=[];
const pass=name=>{checks.push(name);console.log('PASS '+name)};
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333';
function instrument(a,b,c,theme){
 const f=window.__fixture,t=window.__TAURI__,run=t.core.invoke.bind(t.core);
 const scope='C:\\fixtures\\relay-project';
 localStorage.setItem('relay-theme',theme);
 localStorage.setItem('relay-r12-autostart','off');
 f.state.dsh.ready=true; f.state.dsh.workspace=scope;
 f.state.dsh.sessions=[
  {id:'private-old',title:'Личный старый чат',mode:'chat',updatedAt:Date.now()},
  {id:'in-a',title:'Сессия Альфы',mode:'chat',updatedAt:Date.now()-1},
  {id:'in-b',title:'Сессия Беты',mode:'chat',updatedAt:Date.now()-2},
 ];
 for(const [id,x] of [['private-old','Это личный тестовый чат.'],['in-a','Черновик руководства готов к проверке.'],['in-b','Подготовил два примера для документации.']]){
  f.state.dsh.messages[id]=[{role:'assistant',id:'m-'+id,text:x}];
 }
 const projects=[
  {id:a,name:'Альфа',workspace:scope,instructions:'Отвечай кратко. Перед изменениями сформулируй план.',context:'Здесь собираем заметки для технического руководства.'},
  {id:b,name:'Бета',workspace:scope,instructions:'Пиши объяснения простыми словами.',context:'Здесь готовим примеры для документации.'},
 ];
 const bindings=[{projectId:a,engine:'dsh',sessionId:'in-a'},{projectId:b,engine:'dsh',sessionId:'in-b'}];
 const state={projects,bindings,hold:false,release:null,seen:[],folder:scope,picked:[]};
 window.__projectReview=state;
 t.core.invoke=async (name,args={})=>{
  if(name==='pick_path'&&args.kind==='workspace'){state.picked.push(state.folder);return state.folder;}
  if(name==='engine_call'){
   const {engine,method,params}=args;state.seen.push({engine,method,params:structuredClone(params)});
   if(engine==='projects'){
    if(method==='list')return structuredClone({projects,bindings});
    if(method==='create'){const p={id:c,...params};projects.push(p);return structuredClone(p);}
    if(method==='update'){
     const idx=projects.findIndex(p=>p.id===params.id);if(idx<0)throw Error('Missing fixture project');
     projects[idx]={...projects[idx],...params};return structuredClone(projects[idx]);
    }
   }
   if(method==='newSession'){
    if(state.hold)await new Promise(r=>state.release=()=>{state.hold=false;r()});
    const callArgs=engine==='opencode'&&params.projectId&&params.mode==='chat'?{...args,params:{...params,noProjectTools:true}}:args;
    const result=await run(name,callArgs);
    if(params.projectId)bindings.push({projectId:params.projectId,engine,sessionId:result.id});
    return result;
   }
   if(['prompt','messages','usage','abort','bindWorkspace','permission','permissionContext','setPermissionMode','replyQuestion'].includes(method)){
    const row=bindings.find(x=>x.engine===engine&&x.sessionId===params.sessionID);
    if((row?.projectId??null)!==(params.projectId??null))throw Error('Wrong project transmitted to '+method);
   }
  }
  return run(name,args);
 };
}
const id=(p,s)=>p.locator('#'+s);
const project=(p,s)=>id(p,'project-list').locator('[data-project-id="'+s+'"]');
const seen=(p,method)=>p.evaluate(m=>window.__projectReview.seen.filter(x=>x.method===m),method);
async function open(theme,viewport={width:1280,height:800},scale=1){
 const ctx=await browser.newContext({viewport,deviceScaleFactor:scale,serviceWorkers:'block',reducedMotion:'reduce'});ctx.setDefaultTimeout(7500);
 await ctx.route('**/*',r=>{
  const u=new URL(r.request().url());if(u.origin===origin||u.protocol==='data:')return r.continue();
  if(u.origin!=='http://local.adguard.org')outside.push(u.href);return r.abort('blockedbyclient');
 });
 await ctx.addInitScript({content:installFixture.toString()+'\ninstallFixture();\n('+instrument.toString()+')('+[A,B,C,theme].map(x=>JSON.stringify(x)).join(',')+')'});
 const p=await ctx.newPage();p.on('pageerror',e=>errors.push(String(e)));
 p.on('console',m=>{if(/Content Security Policy|Refused to/i.test(m.text()))errors.push(m.text())});
 await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
 await project(p,A).waitFor({state:"attached"});
 return {p,ctx};
}
async function scope(p,projectId,wanted,excluded){
 await project(p,projectId).click();
 const list=id(p,'session-list');
 if(wanted)await list.getByText(wanted,{exact:true}).waitFor();
 for(const x of excluded)assert.equal(await list.getByText(x,{exact:true}).count(),0);
}
async function switchLanguage(p,code){
 const deadline=Date.now()+13000;
 do{
  if(await p.locator('html').getAttribute('lang')===code)return;
  await id(p,'settings-language').selectOption(code);
  if(!await id(p,'settings-language-status').isVisible())return;
  await new Promise(r=>setTimeout(r,200));
 }while(Date.now()<deadline);
 assert.fail(await id(p,'settings-language-status').textContent());
}
const longerSample=()=>('Long paragraph with Unicode: “café”, № и тест. '.repeat(5)+'\n').repeat(45);
try{
 let {p,ctx}=await open('dark');
 assert.equal(await p.locator('html').getAttribute('lang'),'en');
 assert.equal(await id(p,'accounts').isVisible(),false);
 await p.waitForFunction(()=>{const n=document.querySelector('#engine-status');return !n.getClientRects().length || !n.textContent.trim();});
 pass('Fresh English UI; no provider button or ready status');
 await id(p,'prompt').fill('PERSONAL-DRAFT');
 await project(p,A).click();
 assert.equal(await id(p,'prompt').inputValue(),'');
 const lengthy=('A draft with line wrapping without stretching the controls beyond the display. '.repeat(5)+'\n').repeat(45);
 await id(p,'prompt').fill(lengthy);
 await p.waitForFunction(()=>{const n=document.querySelector('#prompt');return n.scrollHeight>n.clientHeight});
 const geom=await p.evaluate(()=>{
  const prompt=document.querySelector('#prompt'), box=document.querySelector('#composer'), tools=document.querySelector('.send-line');
  return {input:prompt.getBoundingClientRect().toJSON(),box:box.getBoundingClientRect().toJSON(),tools:tools.getBoundingClientRect().toJSON(),
   overflow:getComputedStyle(prompt).overflowY, control:getComputedStyle(prompt,'::-webkit-scrollbar-button').display};
 });
 assert.ok(geom.input.width>=geom.box.width*.8,JSON.stringify(geom));
 assert.ok(geom.input.bottom<=geom.tools.top+1,JSON.stringify(geom));
 assert.ok(geom.box.bottom<=800,JSON.stringify(geom));
 assert.ok(['scroll','auto'].includes(geom.overflow));
 pass('Long multiline draft is capped, full width, and preserves controls');
 await p.screenshot({path:join(out,'composer.png')});
 await project(p,B).click();
 assert.equal(await id(p,'prompt').inputValue(),'');
 await id(p,'prompt').fill('SECOND-PROJECT-DRAFT');
 await project(p,A).click();
 assert.equal(await id(p,'prompt').inputValue(),lengthy);
 await project(p,B).click();
 assert.equal(await id(p,'prompt').inputValue(),'SECOND-PROJECT-DRAFT');
 await project(p,'').click();
 assert.equal(await id(p,'prompt').inputValue(),'PERSONAL-DRAFT');
 pass('Personal and project drafts stay separate while routing');
 await ctx.close();
 ({p,ctx}=await open('dark'));
 await id(p,'settings').click();
 await id(p,'settings-box').waitFor();
 await p.locator("[data-settings-tab='providers']").click();
 await id(p,'settings-provider').click();
 await id(p,'catalog').waitFor();
 await p.keyboard.press('Escape');
 if(!await id(p,'settings-box').isVisible())await id(p,'settings').click();
 await p.locator("[data-settings-tab='general']").click();
 await switchLanguage(p,'ru');
 await p.waitForFunction(()=>document.documentElement.lang==='ru');
 await p.reload();
 await p.waitForFunction(()=>document.documentElement.lang==='ru');
 if(!await id(p,'settings-box').isVisible())await id(p,'settings').click();
 await p.locator("[data-settings-tab='general']").click();
 await switchLanguage(p,'en');
 await p.waitForFunction(()=>document.documentElement.lang==='en');
 pass('Providers in Settings and RU/EN persisted across application reload');
 await ctx.close();
 const narrow=await open('light',{width:640,height:520},1.25);
 const n=narrow.p;
 await id(n,'prompt').fill(longerSample());
 const metrics=await n.evaluate(()=>{
  const a=document.querySelector('#prompt'), b=document.querySelector('#composer'), c=document.querySelector('.send-line');
  return {width:window.innerWidth,doc:document.documentElement.scrollWidth,
          a:a.getBoundingClientRect().toJSON(),b:b.getBoundingClientRect().toJSON(),c:c.getBoundingClientRect().toJSON()};
 });
 assert.ok(metrics.doc<=metrics.width && metrics.a.width>=metrics.b.width*.75 &&
  metrics.a.bottom<=metrics.c.top+1 && metrics.b.bottom<=520,JSON.stringify(metrics));
 pass('Narrow 640×520 window at 125% keeps chat usable');
 await narrow.ctx.close();
 assert.deepEqual(errors,[]);
 assert.deepEqual(outside,[]);
}finally{
 await browser.close();
 srv.close();
}
