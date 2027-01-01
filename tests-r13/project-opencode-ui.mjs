import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {dirname,join,resolve,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const files=new Set(['index.html','i18n.mjs','settings.mjs','settings.css','desktop-theme.css','workspace.css','workspace-explorer.css','workspace-chrome.css','workspace-explorer.mjs','workspace.mjs','workspace-core.mjs','workspace-editor.mjs','workspace-editor.css','workspace-codemirror.vendor.mjs','workspace-panes.mjs','effort.css','effort.mjs','styles.css','project.css','projects.mjs','app.js','dom.mjs','live.mjs','catalog.mjs','desk-workflow.mjs','freefall.mjs','model.mjs','icons.mjs','orca-shape.mjs','orca-intro.mjs','orca-art.mjs','markdown.mjs','markdown-marked.vendor.mjs','markdown-entities.vendor.mjs','deskmate-freefall.css','fonts.css','fonts/GoogleSans.woff2','fonts/GoogleSans-Italic.woff2']);
const types={'.woff2':'font/woff2','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8'};
const server=createServer(async(req,res)=>{
  const p=req.url==='/'?'index.html':req.url.slice(1);
  if(!files.has(p))return res.writeHead(404).end();
  res.writeHead(200,{'content-type':types[extname(p)],'cache-control':'no-store'});
  res.end(await readFile(join(root,'ui-r13',p)));
});
await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});
const base='http://127.0.0.1:'+server.address().port;
const {chromium}=await import(pathToFileURL(process.argv[2]).href);
const browser=await chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update']});
const errors=[],checks=[];
function fakeProjects(){
  const existing=window.__TAURI__.core.invoke;
  const paths=['C:\\fixtures\\workspace-a','C:\\fixtures\\workspace-b'];
  const projects=[{id:'workspace-project-a',name:'Альфа',workspace:paths[0],instructions:'Instructions A',context:'Facts A'},
    {id:'workspace-project-b',name:'Бета',workspace:paths[1],instructions:'Instructions B',context:'Facts B'}];
  const fixtures=window.__fixture;
  fixtures.state.opencode.ready=true;
  const bindings=[], scopedCalls=[];
  let seq=0,activeFolder='',chosen=paths[0];
  window.__ocProjectFixture={paths,projects,bindings, scopedCalls,pick(p){chosen=p}};
  window.__TAURI__.core.invoke=async (cmd,args)=>{
    const {engine,method,params={}}=args??{};
    if(cmd==='pick_path'&&args.kind==='workspace'){scopedCalls.push(['picker',chosen]);return chosen;}
    if(cmd==='engine_call'&&engine==='projects'&&method==='list')return {projects,bindings};
    if(cmd==='engine_call'&&engine==='opencode'){
      scopedCalls.push([method,params]);
      const state=fixtures.state.opencode;
      if(method==='status')return {status:state.ready?'ready':'stopped',workspace:activeFolder,version:'fixture'};
      if(method==='stop'){state.ready=false;return {status:'stopped'};}
      if(method==='start'){state.ready=true;activeFolder=params.workspace||'';return {status:'ready',workspace:activeFolder,version:'fixture'};}
      if(method==='sessions')return state.sessions.filter(s=>s.mode==='chat'||s.workspace===activeFolder);
      if(method==='newSession'){
        const mode=params.mode??'chat',p=projects.find(x=>x.id===params.projectId);
        if(mode==='project'&&(!p||params.workspace!==p.workspace||activeFolder!==p.workspace))throw Error('wrong workspace');
        const id='oc-project-fixture-'+(++seq);
        const row={id,title:'Чат '+seq,updatedAt:Date.now(),mode,workspace:mode==='project'?activeFolder:'',
          workspaceGranted:mode==='project',permissionMode:mode==='project'?'ask':'read-only'};
        state.sessions.push(row);state.messages[id]=[];
        if(p)bindings.push({projectId:p.id,engine,sessionId:id,workspaceMode:mode});
        return row;
      }
      if(method==='prompt'){
        const b=bindings.find(x=>x.sessionId===params.sessionID);
        if(b?.projectId!==params.projectId)throw Error('wrong project');
        const p=projects.find(x=>x.id===b?.projectId);
        if(b?.workspaceMode==='project'&&p.workspace!==activeFolder)throw Error('wrong live folder');
        state.messages[params.sessionID]=[{id:'u-'+seq,role:'user',text:params.text}];
        window.setTimeout(()=>{
          const text='Готово '+seq;
          state.messages[params.sessionID].push({id:'a-'+seq,role:'assistant',text});
          fixtures.emit('opencode','idle',{sessionID:params.sessionID});
        },30);
        return {accepted:true};
      }
    }
    return existing(cmd,args);
  };
}
const context=await browser.newContext({viewport:{width:1250,height:850}});
try{
  await context.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
  await context.addInitScript(()=>{localStorage.setItem('relay-r12-engine','opencode');localStorage.setItem('relay-r12-autostart','off');});
  await context.addInitScript('('+installFixture.toString()+')();('+fakeProjects.toString()+')();');
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  const unknown=page.locator('#project-load-status'), row=id=>page.locator('[data-project-id="'+id+'"]');
  const A='workspace-project-a', B='workspace-project-b', actions=()=>page.evaluate(()=>window.__ocProjectFixture.scopedCalls);
  const model=page.locator('#model');
  await page.goto(base);await page.locator('#wb-activity-conversations').click();await row(A).waitFor();await row(A).click();
  assert.equal(await row(A).getAttribute('aria-current'),'page');
  assert.equal(await page.locator('#project-label').innerText(),'Альфа');
  await model.click();await page.getByText('GPT · тестовая модель',{exact:true}).click();
  async function send(text){
    const prompt=page.locator('#prompt');await prompt.fill(text);await prompt.press('Enter');
    await page.waitForFunction(t=>window.__ocProjectFixture.scopedCalls.some(([m,p])=>m==='prompt'&&p.text===t),text);
    await page.waitForTimeout(140);
    return (await actions()).find(([m,p])=>m==='prompt'&&p.text===text)?.[1];
  }
  const ordinary=await send('A personal text turn');
  const ordinarySession=(await actions()).find(([m,p])=>m==='newSession'&&p.projectId===A)?.[1];
  assert.equal(ordinary.projectId,A);assert.deepEqual(ordinarySession,{mode:'chat',projectId:A});
  assert.equal((await actions()).filter(([k])=>k==='picker').length,0);
  checks.push('Named OpenCode chat is text-only by default even though it has a folder');
  async function files(path){
    await page.evaluate(p=>window.__ocProjectFixture.pick(p),path);
    await page.locator('#workspace').click();
    await page.locator('#mode-options .mode-row').nth(1).click();
  }
  await files('C:\\wrong');await page.locator('#notice').waitFor();
  assert.equal((await actions()).filter(([k])=>k==='start').length,0);
  await files('C:\\fixtures\\workspace-a');
  await page.waitForFunction(()=>window.__ocProjectFixture.scopedCalls.some(([m,p])=>m==='start'&&p.workspace.endsWith('-a')));
  await page.waitForTimeout(180);
  const apart=await send('A file turn');
  const aFile=(await actions()).filter(([m,p])=>m==='newSession'&&p.projectId===A).at(-1)?.[1];
  assert.deepEqual(aFile,{mode:'project',workspace:'C:\\fixtures\\workspace-a',projectId:A});
  assert.equal(apart.projectId,A);
  checks.push('Wrong folder stays denied; exact picker starts named OpenCode Files mode');
  await row(B).click();
  const bText=await send('B text turn while A files are live');
  assert.equal(bText.projectId,B);
  const bChat=(await actions()).find(([m,p])=>m==='newSession'&&p.projectId===B)?.[1];
  assert.deepEqual(bChat,{mode:'chat',projectId:B});
  await files('C:\\fixtures\\workspace-b');
  await page.waitForFunction(()=>window.__ocProjectFixture.scopedCalls.some(([m,p])=>m==='start'&&p.workspace.endsWith('-b')));
  await page.waitForTimeout(180);
  const bFile=await send('B file turn');
  assert.equal(bFile.projectId,B);
  assert.equal((await actions()).filter(([k])=>k==='stop').length,2);
  checks.push('B chat does not reuse A file workspace; explicit B picker restarts OpenCode');
  await row(A).click();
  await page.getByRole('button',{name:'Connect OpenCode folder'}).waitFor();
  await page.evaluate(()=>window.__ocProjectFixture.pick('C:\\fixtures\\workspace-a'));
  await page.getByRole('button',{name:'Connect OpenCode folder'}).click();
  await page.locator('#session-list .session-row').nth(1).waitFor();
  assert.equal(await page.getByRole('button',{name:'Connect OpenCode folder'}).count(),0);
  assert.deepEqual(errors,[]);
  checks.push('Unavailable OC file chats offer explicit folder reconnect and reappear');
  console.log(JSON.stringify({checks,errors}));
}finally{await context.close();await browser.close();server.close();}

