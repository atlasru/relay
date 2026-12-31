// 35-file synthetic folder fixture. No real filesystem, project grants, or model calls.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import {dirname,resolve,join,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';

const source=resolve(dirname(fileURLToPath(import.meta.url)),'../ui-r13');
const types={'.woff2':'font/woff2','.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.svg':'image/svg+xml','.png':'image/png'};
const files=new Set((await readdir(source)).filter(f=>/^[a-z0-9._-]+\.(mjs|js|css|html|png|svg)$/iu.test(f)));
for(const name of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(name))files.add('fonts/'+name);
const server=createServer(async(req,res)=>{
  const path=req.url==='/'?'index.html':req.url.slice(1);
  if(req.method!=='GET'||!files.has(path)){res.writeHead(404).end();return;}
  try{res.writeHead(200,{'content-type':types[extname(path)],'cache-control':'no-store'});res.end(await readFile(join(source,path)));}catch{res.end();}
});
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port;
const pw=await import(pathToFileURL(process.argv[2]).href);
const browser=await pw.chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
const errors=[],egress=[];
function cacheFixture(){
  localStorage.setItem('relay.language','en');
  const files=Object.fromEntries(Array.from({length:35},(_,i)=>{
    const name='file-'+String(i+1).padStart(2,'0')+'.ts';return [name,'synthetic '+name];
  }));
  const state={files,token:null,fail:null,calls:[]};
  window.__cacheFixture=state;
  window.__fixture.state.dsh.ready=true;
  const core=window.__TAURI__.core,old=core.invoke;
  core.invoke=async(command,args)=>{
    if(!command.startsWith('workspace_'))return old(command,args);
    state.calls.push([command,args]);
    if(command==='workspace_open'){
      if(args.kind!=='folder')throw Error('Fixture accepts only folder picker');
      state.token='00000000-0000-0000-0000-000000000001';
      return {mode:'folder',token:state.token,root:'C:\\fixtures\\cache-demo',label:'cache-demo'};
    }
    if(!state.token||args.token!==state.token)throw Error('Workspace access is no longer granted. Open it again.');
    if(command==='workspace_list'&&args.path==='.')return {entries:Object.keys(files).map(name=>({name,directory:false})),truncated:false};
    if(command==='workspace_read'&&Object.hasOwn(files,args.path)){
      if(state.fail===args.path)throw Error('Synthetic read failure');
      return {path:args.path,name:args.path,text:files[args.path],stamp:'synthetic'};
    }
    if(command==='workspace_close'){state.token=null;return {closed:true};}
    throw Error('Unsupported fixture operation');
  };
}
try{
  const ctx=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});
  ctx.setDefaultTimeout(5000);
  await ctx.addInitScript({content:'('+installFixture.toString()+')();('+cacheFixture.toString()+')();'});
  await ctx.route('**/*',r=>{const url=r.request().url();if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();egress.push(url);return r.abort();});
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__fixture.calls.some(([cmd])=>cmd==='ui_ready'));
  // Baseline can run the exact same test: IDE-only starts in the workspace.
  const oldMode=p.locator('#wb-mode-workspace');if(await oldMode.isVisible())await oldMode.click();
  await p.locator('#wb-empty-folder').click();
  const name=i=>'file-'+String(i).padStart(2,'0')+'.ts';
  const row=i=>p.locator('.wb-row[data-path="'+name(i)+'"]');
  const code=p.locator('#wb-code');
  const checkText=async value=>p.waitForFunction(v=>document.querySelector('#wb-code').value===v,value);
  const close=async i=>{
    await p.locator('.wb-tab-wrap').filter({has:p.locator('.wb-tab[data-tab="'+name(i)+'"]')}).locator('.wb-tab-close').click();
    await p.locator('#wb-empty').waitFor();
  };
  const open=async(i,value='synthetic '+name(i))=>{await row(i).click();await checkText(value);};
  const reads=()=>p.evaluate(()=>window.__cacheFixture.calls.filter(([cmd])=>cmd==='workspace_read').length);
  await row(35).waitFor();
  for(let i=1;i<=32;i++){
    await open(i);if(i===1)await code.fill('keep this dirty draft');await close(i);
  }
  assert.equal(await reads(),32);
  // An unsuccessful 33rd read must not evict before the new snapshot exists.
  await p.evaluate(()=>{window.__cacheFixture.fail='file-33.ts';window.__cacheFixture.files['file-02.ts']='updated after close';});
  await row(33).click();
  await p.waitForFunction(()=>document.querySelector('#wb-explorer-status').textContent.includes('File is unavailable')||document.querySelector('#wb-editor-message').textContent.includes('limit reached'));
  assert.doesNotMatch(await p.locator('#wb-editor-message').textContent(),/limit reached/i,'Closed clean files should not block an explicit 33rd read');
  assert.equal(await reads(),33);
  await open(2);assert.equal(await reads(),33);await close(2);
  await p.evaluate(()=>window.__cacheFixture.fail=null);
  for(let i=33;i<=35;i++){await open(i);await close(i);}
  assert.equal(await reads(),36);
  await open(1,'keep this dirty draft');assert.equal(await reads(),36);await close(1);
  // Oldest clean closed document was reloaded only when explicitly selected.
  await open(2,'updated after close');assert.equal(await reads(),37);await close(2);
  assert.equal(await p.evaluate(()=>window.__cacheFixture.files['file-01.ts']),'synthetic file-01.ts');
  assert.deepEqual(await p.evaluate(()=>window.__fixture.calls.filter(([cmd,a])=>cmd==='engine_call'&&a.method==='prompt')),[]);
  assert.deepEqual(await p.evaluate(()=>window.__cacheFixture.calls.filter(([cmd])=>cmd==='workspace_save_as')),[]);
  await p.locator('#wb-close-scope').click();await p.locator('#wb-confirm-apply').click();
  await p.waitForFunction(()=>window.__cacheFixture.token===null);
  assert.deepEqual(errors,[]);assert.deepEqual(egress,[]);
  await ctx.close();
  console.log('35-file cache: failed read retains cache, 33rd–35th sequential tabs open, dirty closed draft survives, evicted file reloads on click, original unchanged, zero model prompts and egress.');
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
