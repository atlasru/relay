import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {dirname,resolve,join,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=join(root,'ui-r13');
const capture=resolve(process.argv[4]??join(root,'tests-r13','ui-capture'));await mkdir(capture,{recursive:true});
const types={'.woff2':'font/woff2','.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.svg':'image/svg+xml','.png':'image/png'};
const files=new Set((await readdir(source)).filter(f=>/^[a-z0-9._-]+\.(mjs|js|css|html|png|svg)$/iu.test(f)));
for(const name of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(name))files.add('fonts/'+name);
const server=createServer(async(req,res)=>{
  const f=req.url==='/'?'index.html':req.url.slice(1);
  if(req.method!=='GET'||!files.has(f)){res.writeHead(404).end();return;}
  try{res.writeHead(200,{'content-type':types[extname(f)],'cache-control':'no-store'});res.end(await readFile(join(source,f)));}catch{res.end();}
});
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port,pw=await import(pathToFileURL(process.argv[2]).href);
const browser=await pw.chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
const errors=[],egress=[];
function augment(){
  localStorage.setItem('relay.language','en');
  const fixture=window.__fixture,core=window.__TAURI__.core,original=core.invoke;
  fixture.state.local.ready=true;
  fixture.dropVariant=false;
  core.invoke=async(command,args)=>{
    const {engine,method,params}=args??{};
    if(method==='providers'){
      fixture.calls.push([command,args]);
      if(engine==='dsh')return [{id:'deepseek-account',name:'DeepSeek',connected:true,models:[
        {id:'sample-model',name:'DeepSeek V4.1 Flash',reasoning:{efforts:[{id:'low',name:'Low'},{id:'high',name:'High'},{id:'max',name:'Max'}],defaultEffort:'high'}},
        {id:'plain',name:'Plain model'}
      ]}];
      if(engine==='opencode')return [{id:'openai',name:'OpenAI',connected:true,models:[{id:'sample-model',name:'Fixture GPT',variants:[{id:'low'},{id:'high'},{id:'ultra'},...(!fixture.dropVariant?[{id:'persistent'}]:[])],defaultVariant:'high'}]}];
      if(engine==='local')return [{id:'local',name:'GGUF',connected:true,models:[{id:'local-a',name:'Fixture GGUF',inferenceProfiles:['standard','persistent']}]}];
    }
    if(engine==='local'&&method==='prompt'&&params.inferenceProfile==='persistent'){
      const result=await original(command,args);
      fixture.emit('local','inference-progress',{sessionId:params.sessionId,inference:{profile:'persistent',maxPasses:4,stage:'candidate-b',started:2,completed:1}});
      await new Promise(resolve=>setTimeout(resolve,300));return result;
    }
    return original(command,args);
  };
}
let ctx;
const sel=(p,id)=>p.locator('#'+id),click=(p,id)=>sel(p,id).click();
const promptCount=p=>p.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.method==='prompt').length);
const lastPrompt=p=>p.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.method==='prompt').at(-1)?.[1]);
async function send(p,text){
  const before=await promptCount(p);
  await sel(p,'prompt').fill(text);await sel(p,'prompt').press('Enter');
  await p.waitForFunction(n=>window.__fixture.calls.filter(([,a])=>a?.method==='prompt').length===n+1,before);
  await sel(p,'abort').waitFor({state:'hidden'});return await lastPrompt(p);
}
async function showEffort(p){await click(p,'model');await sel(p,'effort-box').waitFor();}
async function leave(p){await p.keyboard.press('Escape');await sel(p,'effort-box').waitFor({state:'hidden'});}
async function showModels(p){await click(p,'effort-model');await sel(p,'catalog').waitFor();}
try{
  ctx=await browser.newContext({viewport:{width:1280,height:800},colorScheme:'dark',serviceWorkers:'block'});
  ctx.setDefaultTimeout(10000);
  await ctx.addInitScript({content:'('+installFixture.toString()+')();('+augment.toString()+')();'});
  await ctx.route('**/*',r=>{const url=r.request().url();if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();egress.push(url);return r.abort();});
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text());});
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__fixture.calls.some(([name])=>name==='ui_ready'));
  await p.waitForFunction(()=>document.querySelector('#model-text').textContent==='DeepSeek V4.1 Flash');
  await showEffort(p);assert.equal(await sel(p,'effort-title').textContent(),'Default');
  assert.equal(await sel(p,'effort-persistent').isDisabled(),true);
  await sel(p,'effort-range').press('End');assert.equal(await sel(p,'effort-title').textContent(),'Max');
  await p.screenshot({path:join(capture,'relay-effort-max.png'),animations:'disabled'});
  await leave(p);assert.equal((await send(p,'DSH max')).params.model.reasoningEffort,'max');
  await showEffort(p);await click(p,'effort-reset');assert.equal(await sel(p,'effort-title').textContent(),'Default');await leave(p);
  assert.equal((await send(p,'reset DSH')).params.model.reasoningEffort,'high');
  console.log('PASS DSH exact effort, unsupported infinity, provider-default reset');
  await showEffort(p);await showModels(p);
  await p.locator('.model-option[data-engine=opencode]').filter({hasText:'Fixture GPT'}).click();
  await p.waitForFunction(()=>document.querySelector('#model-text').textContent==='Fixture GPT');
  await showEffort(p);assert.equal(await sel(p,'effort-title').textContent(),'Default');
  await sel(p,'effort-range').press('End');assert.equal(await sel(p,'effort-title').textContent(),'Ultra');
  await sel(p,'effort-title').click();await p.screenshot({path:join(capture,'relay-effort-ultra.png'),animations:'disabled'});
  await click(p,'effort-persistent');assert.equal(await sel(p,'effort-title').textContent(),'Persistent');
  assert.equal(await sel(p,'effort-persistent').getAttribute('aria-pressed'),'true');
  await p.screenshot({path:join(capture,'relay-effort-persistent.png'),animations:'disabled'});
  await sel(p,'effort-range').press('End');assert.equal(await sel(p,'effort-title').textContent(),'Ultra');
  await click(p,'effort-persistent');assert.equal(await sel(p,'effort-title').textContent(),'Persistent');
  await leave(p);assert.equal((await send(p,'OC persistent')).params.model.variant,'persistent');
  console.log('PASS OpenCode variant, exact persistent and model-switch default');
  await p.evaluate(()=>{window.__fixture.dropVariant=true;});
  await showEffort(p);await showModels(p);
  await p.waitForFunction(()=>document.querySelector('#model-effort-text').textContent==='Unavailable');
  await p.keyboard.press('Escape');await sel(p,'catalog').waitFor({state:'hidden'});
  const before=await promptCount(p);await sel(p,'prompt').fill('must not send');await sel(p,'prompt').press('Enter');
  await p.waitForTimeout(300);assert.equal(await promptCount(p),before);assert.equal(await sel(p,'prompt').inputValue(),'must not send');
  await showEffort(p);assert.equal(await sel(p,'effort-persistent').isDisabled(),true);await click(p,'effort-reset');await leave(p);
  console.log('PASS disappearing capability refuses send, draft retained, explicit reset');
  await showEffort(p);await showModels(p);
  await p.locator('.model-option[data-engine=local]').filter({hasText:'Fixture GGUF'}).click();
  await p.waitForFunction(()=>document.querySelector('#model-text').textContent==='Fixture GGUF');
  await showEffort(p);await click(p,'effort-persistent');assert.match(await sel(p,'effort-hint').textContent(),/Experimental.*4 requests/);
  await leave(p);const localSend=send(p,'local persistent');
  await p.waitForFunction(()=>document.querySelector('#running-text').textContent.includes('Persistent 1/4'));
  assert.equal((await localSend).params.inferenceProfile,'persistent');
  await showEffort(p);await p.setViewportSize({width:420,height:520});await p.waitForTimeout(200);
  const rect=await sel(p,'effort-box').boundingBox();assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=420&&rect.y+rect.height<=520);
  await p.screenshot({path:join(capture,'relay-effort-narrow.png'),animations:'disabled'});
  await leave(p);
  console.log('PASS local experimental flag, real composer IPC, narrow layout');
  assert.deepEqual(errors,[]);assert.deepEqual(egress.filter(s=>!s.startsWith('http://local.adguard.org/')),[]);
  console.log('4 effort UI flows passed; no app egress or console/CSP errors.');
}finally{await ctx?.close();await browser.close();await new Promise(ok=>server.close(ok));}
