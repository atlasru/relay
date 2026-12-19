import {once} from 'node:events';
import {createServer} from 'node:http';
import {readFile,mkdir,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {installFixture} from './ui-fixture.mjs';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const pw=process.argv[2]||join(root,'..','source','node_modules','.pnpm','playwright-core@1.61.1','node_modules','playwright-core','index.mjs');
const files=new Set((await readdir(join(root,'ui-r12'))).filter(x=>/^[a-z0-9._-]+\.(?:mjs|js|css|html|png|svg)$/iu.test(x)));
for(const name of await readdir(join(root,'ui-r12','fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(name))files.add('fonts/'+name);
const types={mjs:'text/javascript',js:'text/javascript',css:'text/css',html:'text/html',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
const srv=createServer(async(req,res)=>{
 const p=req.url==='/'?'index.html':req.url.slice(1);
 if(req.method!=='GET'||!files.has(p)){res.writeHead(404);return res.end();}
 try{const b=await readFile(join(root,'ui-r12',p));res.writeHead(200,{'content-type':types[p.split('.').at(-1)],'cache-control':'no-store'});res.end(b);}
 catch{res.destroy();}
});
srv.listen(0,'127.0.0.1');await once(srv,'listening');
const origin='http://127.0.0.1:'+srv.address().port;
const out=join(root,'tests-r12','review-r12-project-screens');await mkdir(out,{recursive:true});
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
 await project(p,A).waitFor();
 return {p,ctx};
}
async function scope(p,projectId,wanted,excluded){
 await project(p,projectId).click();
 const list=id(p,'session-list');
 if(wanted)await list.getByText(wanted,{exact:true}).waitFor();
 for(const x of excluded)assert.equal(await list.getByText(x,{exact:true}).count(),0);
}
try{
 const {p,ctx}=await open('dark');
 await id(p,'session-list').getByText('Личный старый чат',{exact:true}).waitFor();
 assert.equal(await id(p,'session-list').getByText('Сессия Альфы',{exact:true}).count(),0);
 await id(p,'prompt').fill('PERSONAL-DRAFT');
 await scope(p,A,'Сессия Альфы',['Сессия Беты','Личный старый чат']);
 assert.equal(await id(p,'prompt').inputValue(),'');
 await id(p,'prompt').fill('ALPHA-DRAFT');
 await scope(p,B,'Сессия Беты',['Сессия Альфы','Личный старый чат']);
 assert.equal(await id(p,'prompt').inputValue(),'');
 await id(p,'prompt').fill('BETA-DRAFT');
 await scope(p,A,'Сессия Альфы',['Сессия Беты']);
 assert.equal(await id(p,'prompt').inputValue(),'ALPHA-DRAFT');
 await scope(p,'','Личный старый чат',['Сессия Альфы','Сессия Беты']);
 assert.equal(await id(p,'prompt').inputValue(),'PERSONAL-DRAFT');
 pass('Personal and same-folder projects: independent histories and unsent drafts');
 await scope(p,B,'Сессия Беты',['Сессия Альфы']);
 await id(p,'session-list').getByText('Сессия Беты',{exact:true}).click();
 await p.getByText('Подготовил два примера для документации.',{exact:true}).waitFor();
 assert.equal(await p.getByText('Черновик руководства готов к проверке.',{exact:true}).count(),0);
 assert.equal((await seen(p,'messages')).at(-1).params.projectId,B);
 await id(p,'project-edit').click();await id(p,'project-dialog').waitFor();
 assert.equal(await id(p,'project-instructions').inputValue(),'Пиши объяснения простыми словами.');
 await id(p,'project-instructions').fill('UPDATED_BETA_SYSTEM');await id(p,'project-context').fill('UPDATED_BETA_CONTEXT');
 await id(p,'project-save').click();await id(p,'project-dialog').waitFor({state:'hidden'});
 assert.equal((await seen(p,'update')).at(-1).params.id,B);
 assert(!Object.hasOwn((await seen(p,'update')).at(-1).params,'workspace'),'Unchanged workspace must not require new native grant');
 pass('Open bound session and edit only its project; scopes include projectId');
 await p.keyboard.press('Control+k');await id(p,'history-box').waitFor();
 await id(p,'history-list').getByText('Сессия Беты',{exact:true}).waitFor();
 await id(p,'history-search').fill('Сессия Альфы');
 assert.equal(await id(p,'history-list').getByText('Сессия Альфы',{exact:true}).count(),0);
 await p.keyboard.press('Control+k');await id(p,'history-box').waitFor({state:'hidden'});
 pass('History search is scoped to the current project');
 await id(p,'project-create').click();await id(p,'project-dialog').waitFor();
 await id(p,'project-name').fill('Проверочный проект');
 await id(p,'project-instructions').fill('Отвечай кратко, не меняй файлы.');
 await id(p,'project-context').fill('Тестовый контекст проекта.');
 await p.screenshot({path:join(out,'relay-r12-project-dialog-dark.png')});
 await id(p,'project-save').click();await project(p,C).waitFor();
 await scope(p,C,null,['Сессия Беты','Сессия Альфы']);
 await id(p,'prompt').fill('First harmless project question');await id(p,'prompt').press('Enter');
 await p.waitForFunction(()=>window.__projectReview.seen.some(x=>x.method==='prompt'&&x.params.text==='First harmless project question'));
 const created=(await seen(p,'newSession')).at(-1).params,prompt=(await seen(p,'prompt')).at(-1).params;
 assert.equal(created.projectId,C);assert.equal(prompt.projectId,C);
 for(const x of [created,prompt]){assert(!Object.hasOwn(x,'projectSystem'));assert(!Object.hasOwn(x,'projectContext'));}
 pass('Created project routes text to bound new session without renderer prompt injection');
 await scope(p,A,'Сессия Альфы',['Сессия Беты']);
 await id(p,'new-session').click();
 await id(p,'prompt').fill('ALPHA-HELD-QUESTION');
 await p.evaluate(()=>{window.__projectReview.hold=true;});
 await id(p,'prompt').press('Enter');await p.waitForFunction(()=>typeof window.__projectReview.release==='function');
 await project(p,B).click();
 const didSwitch=await project(p,B).getAttribute('aria-current')==='page';
 await p.evaluate(()=>window.__projectReview.release());
 await p.waitForFunction(()=>window.__projectReview.hold===false);
 if(!didSwitch)await p.waitForTimeout(325);
 if(!didSwitch)await scope(p,B,'Сессия Беты',['Сессия Альфы']);
 await p.waitForTimeout(360);
 const held=(await seen(p,'prompt')).filter(x=>x.params.text==='ALPHA-HELD-QUESTION');
 assert(held.every(x=>x.params.projectId===A),'in-flight A prompt dispatched under B');
 if(!didSwitch)assert.equal(held.length,1,'pinned A send should complete before switching');
 const cMessages=(await seen(p,'messages')).filter(x=>x.params.sessionID===prompt.sessionID);assert(cMessages.every(x=>x.params.projectId===C));
 assert.equal(await p.getByText('ALPHA-HELD-QUESTION',{exact:true}).count(),0);
 pass('Switch while project newSession is held; cannot dispatch A prompt into B');
 await p.screenshot({path:join(out,'relay-r12-projects-dark.png')});
 await scope(p,A,'Сессия Альфы',['Сессия Беты']);
 await id(p,'new-session').click();
 const nSessions=(await seen(p,'newSession')).length;
 const chooseFiles=async()=>{await id(p,'workspace').click();await id(p,'mode-picker').waitFor();
  await id(p,'mode-options').getByRole('button',{name:/Файлы/}).click();await id(p,'mode-picker').waitFor({state:'hidden'});};
 await p.evaluate(()=>{window.__projectReview.folder='C:\\fixtures\\wrong';});
 await chooseFiles();await id(p,'notice').waitFor();
 assert.equal((await seen(p,'newSession')).length,nSessions);
 assert.equal(await id(p,'mode-select').getAttribute('data-project'),'false');
 await p.evaluate(()=>{window.__projectReview.folder=window.__projectReview.projects[0].workspace;});
 await chooseFiles();
 await p.waitForFunction(()=>document.querySelector('#mode-select').dataset.project==='true');
 await id(p,'prompt').fill('Request file access in Alpha');await id(p,'prompt').press('Enter');
 await id(p,'permissions').locator('.permission button').first().waitFor();
 const toolCreate=(await seen(p,'newSession')).at(-1).params;
 assert.equal(toolCreate.projectId,A);assert.equal(toolCreate.mode,'project');
 assert.equal(toolCreate.workspace,'C:\\fixtures\\relay-project');
 const toolID=(await seen(p,'prompt')).at(-1).params.sessionID;
 await scope(p,B,'Сессия Беты',['Сессия Альфы']);
 assert.equal(await id(p,'permissions').locator('.permission button').count(),0);
 assert.equal(await id(p,'mode-select').getAttribute('data-project'),'false');
 await scope(p,A,'Сессия Альфы',['Сессия Беты']);
 await id(p,'permissions').locator('.danger').click();
 const decision=(await seen(p,'permission')).at(-1).params;
 assert.equal(decision.projectId,A);assert.equal(decision.sessionID,toolID);assert.equal(decision.decision,'reject');
 pass('Wrong folder rejected; exact folder grants A tools only, pending approval survives switching without leaking to B');
 await p.keyboard.press('Control+p');
 await id(p,'palette-search').fill('/opencode');await id(p,'palette-search').press('Enter');
 await p.waitForFunction(()=>document.querySelector('#mode-select').offsetWidth>0);
 const startBefore=(await seen(p,'start')).filter(x=>x.engine==='opencode').length;
 await p.evaluate(()=>{window.__projectReview.folder='C:\\fixtures\\wrong';});
 await chooseFiles();await id(p,'notice').waitFor();
 assert.equal((await seen(p,'start')).filter(x=>x.engine==='opencode').length,startBefore);
 await p.evaluate(()=>{window.__projectReview.folder=window.__projectReview.projects[0].workspace;});
 await chooseFiles();
 await p.waitForFunction(()=>document.querySelector('#mode-select').dataset.project==='true');
 await p.waitForFunction(()=>document.querySelector('#permission-mode').offsetWidth>0);
 await id(p,'prompt').fill('OpenCode issue test in Alpha');await id(p,'prompt').press('Enter');
 await id(p,'catalog').waitFor();
 await id(p,'catalog').getByRole('button',{name:/GPT/}).click();await id(p,'catalog').waitFor({state:'hidden'});
 await id(p,'prompt').fill('OpenCode issue test in Alpha');await id(p,'prompt').press('Enter');
 await id(p,'permissions').locator('.danger').waitFor();
 await id(p,'permissions').locator('.danger').click();
 const ocCreate=(await seen(p,'newSession')).filter(x=>x.engine==='opencode').at(-1).params;
 assert.equal(ocCreate.projectId,A);assert.equal(ocCreate.mode,'project');assert.equal(ocCreate.workspace,toolCreate.workspace);
 await scope(p,B,'Сессия Беты',['Сессия Альфы']);
 assert.equal(await id(p,'mode-select').getAttribute('data-project'),'false');
 assert.equal(await id(p,'permission-mode').isVisible(),false);
 await id(p,'prompt').fill('OpenCode Beta without file grant');await id(p,'prompt').press('Enter');
 await p.waitForFunction(()=>window.__projectReview.seen.some(x=>x.method==='prompt'&&x.params.text==='OpenCode Beta without file grant'));
 const ocBeta=(await seen(p,'newSession')).filter(x=>x.engine==='opencode').at(-1).params;
 assert.deepEqual(ocBeta,{projectId:B,mode:'chat'});
 pass('OpenCode named project must connect exact folder; same-folder Beta starts a private text session, no grant inherited');
 await ctx.close();
 const light=await open('light',{width:1000,height:750},1.25);
 await scope(light.p,A,'Сессия Альфы',['Сессия Беты','Личный старый чат']);
 const looks=await id(light.p,'session-list').evaluate(el=>{
  const blur=(n)=>getComputedStyle(n).backdropFilter;
  for(let n=el;n&&n!==document.body;n=n.parentElement)if(blur(n)!=='none')return blur(n);
  return 'none';
 });
 assert.equal(looks,'none','Session rail uses unnecessary backdrop glass');
 await id(light.p,'project-edit').click();await id(light.p,'project-dialog').waitFor();
 const modal=await id(light.p,'project-dialog').boundingBox();
 assert(modal.width<=1000&&modal.height<=750);
 await light.p.screenshot({path:join(out,'relay-r12-project-dialog-light-125.png')});
 await light.ctx.close();pass('Matte session rail + project editor fit in light theme at 125%');
 assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
 console.log(JSON.stringify({checks,errors,outside,fixture:'actual renderer with project-only inert IPC'}));
}finally{await browser.close();srv.close();}
