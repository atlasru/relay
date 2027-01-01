// Actual Relay entry point; all files, picker actions, copies and chat state are synthetic.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {dirname,resolve,join,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';
import {code,editorText,waitEditorText,fillCode,editorSelection} from './editor-ui-utils.mjs';
const source=resolve(dirname(fileURLToPath(import.meta.url)),'../ui-r13'),capture=resolve(process.argv[4]);await mkdir(capture,{recursive:true});
const types={'.woff2':'font/woff2','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
const files=new Set((await readdir(source)).filter(f=>/^[a-z0-9._-]+\.(mjs|js|css|html|png|svg)$/iu.test(f)));
for(const f of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(f))files.add('fonts/'+f);
const server=createServer(async(req,res)=>{const path=req.url==='/'?'index.html':req.url.slice(1);if(req.method!=='GET'||!files.has(path)){res.writeHead(404).end();return;}res.writeHead(200,{'content-type':types[extname(path)],'cache-control':'no-store'});res.end(await readFile(join(source,path)));});
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));const base='http://127.0.0.1:'+server.address().port;
const {chromium}=await import(pathToFileURL(process.argv[2]).href),browser=await chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
function fixture(theme){
  localStorage.setItem('relay.language','en');localStorage.setItem('relay-theme',theme);
  const files={'alpha.ts':'\ufeffexport const answer = 42;\r\nexport const word = "hello";\r\n','beta.rs':'fn main() {\n    println!("beta");\n}\n','gamma.txt':'Gamma local snapshot\n'};
  const state={files,token:null,calls:[],copies:[],readFailure:null,saveDelay:0};window.__navFixture=state;window.__fixture.state.dsh.ready=true;
  const core=window.__TAURI__.core,old=core.invoke;
  core.invoke=async(cmd,args)=>{
    if(!cmd.startsWith('workspace_'))return old(cmd,args);
    state.calls.push([cmd,args]);
    if(cmd==='workspace_open'){state.token='00000000-0000-0000-0000-000000000001';return {mode:'folder',token:state.token,root:'C:\\fixtures\\editor-nav',label:'editor-nav'};}
    if(!state.token||args.token!==state.token)throw Error('Missing fixture grant');
    if(cmd==='workspace_list')return {entries:Object.keys(files).map(name=>({name,directory:false})),truncated:false};
    if(cmd==='workspace_read'&&Object.hasOwn(files,args.path)){if(state.readFailure===args.path)throw Error('Synthetic read failure');return {path:args.path,name:args.path,text:files[args.path],stamp:'fixture'};}
    if(cmd==='workspace_save_as'){state.copies.push(args.text);if(state.saveDelay)await new Promise(r=>setTimeout(r,state.saveDelay));return {path:'copy.txt',name:'copy.txt',bytes:new TextEncoder().encode(args.text).length};}
    if(cmd==='workspace_close'){state.token=null;return {closed:true};}
    throw Error('Unsupported fixture method');
  };
}
const errors=[],egress=[];
const normalized=raw=>raw.replace(/^\ufeff/,'').replace(/\r\n/g,'\n');
try{
 for(const theme of ['dark','light']){
  const ctx=await browser.newContext({viewport:{width:1280,height:800},colorScheme:theme,serviceWorkers:'block'});
  await ctx.grantPermissions(['clipboard-read','clipboard-write'],{origin:base});
  ctx.setDefaultTimeout(10000);await ctx.addInitScript({content:'('+installFixture.toString()+')();('+fixture.toString()+')('+JSON.stringify(theme)+');'});
  await ctx.route('**/*',r=>{const url=r.request().url();if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();egress.push(url);return r.abort();});
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text());});
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>window.__fixture.calls.some(([cmd])=>cmd==='ui_ready'));
  const row=name=>p.locator('.wb-row[data-path="'+name+'"]'),tab=name=>p.locator('.wb-tab[data-tab="'+name+'"]'),menu=p.locator('#wb-tab-menu');
  const confirm=p.locator('#wb-confirm'),palette=p.locator('#palette'),calls=cmd=>p.evaluate(c=>window.__navFixture.calls.filter(([name])=>name===c).length,cmd);
  const clipboard=()=>p.evaluate(()=>navigator.clipboard.readText());
  const load=async(name)=>{await row(name).click();await tab(name).waitFor();await p.waitForFunction(n=>document.querySelector('.wb-tab[aria-selected="true"]')?.dataset.tab===n,name);};
  const choose=async(alias)=>{await p.keyboard.press('Control+Shift+p');await palette.waitFor();await p.locator('#palette-search').fill(alias);const matches=p.locator('.palette-row');assert.equal(await matches.count(),1,alias);await matches.first().click();};
  const ctxCmd=async(name,command)=>{await tab(name).click({button:'right'});await menu.waitFor();await menu.locator('[data-editor-command="'+command+'"]').click();};
  await p.locator('#wb-empty-folder').click();await load('alpha.ts');
  const original=normalized(await p.evaluate(()=>window.__navFixture.files['alpha.ts'])),changed=original.replace('42','99');await waitEditorText(p,original,true);
  assert.equal(await p.locator('#wb-toolbar,#wb-save-as,#wb-reload,#wb-revert,#wb-copy,#wb-diff-toggle').count(),0);
  const chrome=await p.evaluate(()=>{const tabs=document.querySelector('.wb-editor-top').getBoundingClientRect(),editor=document.querySelector('#wb-code-panel').getBoundingClientRect();return {gap:editor.top-tabs.bottom,height:editor.height};});
  assert.ok(Math.abs(chrome.gap)<1&&chrome.height>500,JSON.stringify(chrome));assert.equal(await menu.isHidden(),true);
  await fillCode(p,changed);await waitEditorText(p,changed,true);
  await code(p).press('Control+Home');await code(p).press('Shift+End');const selected=(await editorSelection(p)).text;assert.ok(selected&&selected.length<changed.length);
  await code(p).press('Control+c');assert.equal(await clipboard(),selected);
  await code(p).press('Control+Alt+c');await p.locator('#wb-editor-message').filter({hasText:'Draft copied'}).waitFor();assert.equal((await clipboard()).replace(/^\ufeff/,'').replace(/\r\n/g,'\n'),changed);
  await code(p).press('Control+Shift+d');await p.locator('#wb-diff').waitFor();assert.match(await p.locator('#wb-diff-summary').textContent(),/\+1\s+[-−]1/);
  await p.keyboard.press('Escape');await code(p).waitFor();await waitEditorText(p,changed,true);
  await choose('/editor-changes');await p.locator('#wb-diff').waitFor();await p.keyboard.press('Control+Shift+d');await code(p).waitFor();
  await p.evaluate(()=>window.__navFixture.saveDelay=150);await code(p).press('Control+s');await p.keyboard.press('Control+s');await p.locator('#wb-editor-message').filter({hasText:'Copy created'}).waitFor();
  assert.equal(await calls('workspace_save_as'),1);assert.equal(await p.evaluate(()=>window.__navFixture.copies[0]),'\ufeff'+changed.replaceAll('\n','\r\n'));assert.equal(await p.locator('#wb-dirty').textContent(),'Draft');
  // Revert and reload remain separately confirmed. Failed reload retains the draft.
  await code(p).press('Control+Alt+z');await confirm.waitFor();
  await p.keyboard.press('Control+Shift+p');assert.equal(await palette.isHidden(),true);assert.equal(await confirm.isVisible(),true);
  await p.keyboard.press('Control+p');assert.equal(await palette.isHidden(),true);assert.equal(await confirm.isVisible(),true);
  await p.locator('#wb-confirm-cancel').click();await waitEditorText(p,changed,true);
  const reads=await calls('workspace_read');await code(p).press('Control+Alt+r');await confirm.waitFor();await p.locator('#wb-confirm-cancel').click();assert.equal(await calls('workspace_read'),reads);
  await p.evaluate(()=>window.__navFixture.readFailure='alpha.ts');await choose('/editor-reload');await confirm.waitFor();await p.locator('#wb-confirm-apply').click();await p.locator('#wb-editor-message').filter({hasText:'Reload failed'}).waitFor();await waitEditorText(p,changed,true);
  await p.evaluate(()=>window.__navFixture.readFailure=null);
  await load('beta.rs');await waitEditorText(p,'println!("beta")');await tab('alpha.ts').click();await waitEditorText(p,changed,true);
  // Context applies to the clicked tab, not the current editor; save doesn't discard anything.
  await ctxCmd('beta.rs','save');await p.waitForFunction(()=>window.__navFixture.copies.length===2);await p.locator('#wb-editor-message').filter({hasText:'Copy created'}).waitFor();
  assert.equal(await p.evaluate(()=>window.__navFixture.copies[1]),await p.evaluate(()=>window.__navFixture.files['beta.rs']));
  assert.equal(await tab('alpha.ts').getAttribute('aria-selected'),'true');await waitEditorText(p,changed,true);
  await tab('beta.rs').focus();await p.keyboard.press('Shift+F10');await menu.waitFor();
  const geom=await menu.evaluate(el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight};});
  assert.ok(geom.left>=0&&geom.top>=0&&geom.right<=geom.width&&geom.bottom<=geom.height,JSON.stringify(geom));
  await p.screenshot({path:join(capture,`tab-context-${theme}.png`),animations:'disabled'});
  await p.keyboard.press('Escape');assert.equal(await menu.isHidden(),true);assert.equal(await tab('beta.rs').evaluate(el=>document.activeElement===el),true);
  await tab('alpha.ts').click();await code(p).press('Control+Tab');await waitEditorText(p,'println!("beta")');await code(p).press('Control+Shift+Tab');await waitEditorText(p,changed,true);
  await code(p).press('Control+w');await tab('alpha.ts').waitFor({state:'detached'});await waitEditorText(p,'println!("beta")');assert.match(await p.locator('#wb-editor-message').textContent(),/Draft retained/);
  await load('alpha.ts');await waitEditorText(p,changed,true);assert.equal(await p.locator('#wb-dirty').textContent(),'Draft');
  // Context reload selects the requested clean tab and sees its changed fixture source.
  await p.evaluate(()=>window.__navFixture.files['beta.rs']='fn main() { /* updated */ }\n');await ctxCmd('beta.rs','reload');await waitEditorText(p,'/* updated */');assert.equal(await tab('beta.rs').getAttribute('aria-selected'),'true');
  await tab('alpha.ts').click();await choose('/editor-discard');await confirm.waitFor();await p.locator('#wb-confirm-apply').click();await waitEditorText(p,original,true);assert.equal(await p.locator('#wb-dirty').textContent(),'File snapshot');
  await choose('/editor-save');await p.waitForFunction(()=>window.__navFixture.copies.length===3);await p.locator('#wb-editor-message').filter({hasText:'Copy created'}).waitFor();
  assert.equal(await p.evaluate(()=>window.__navFixture.copies[2]),await p.evaluate(()=>window.__navFixture.files['alpha.ts']));
  // Editor-only accelerators must not execute from the agent composer.
  const saveCount=await calls('workspace_save_as'),tabCount=await p.locator('.wb-tab').count();await p.locator('#prompt').fill('Synthetic unsent agent draft');
  await p.locator('#prompt').press('Control+Shift+s');await p.locator('#prompt').press('Control+Alt+r');await p.locator('#prompt').press('Control+Shift+d');
  assert.equal(await calls('workspace_save_as'),saveCount);assert.equal(await p.locator('.wb-tab').count(),tabCount);assert.equal(await p.locator('#wb-diff').isHidden(),true);assert.equal(await p.locator('#prompt').inputValue(),'Synthetic unsent agent draft');
  await p.locator('#prompt').press('Control+k');await p.locator('#history-box').waitFor();await p.keyboard.press('Escape');await p.locator('#history-box').waitFor({state:'hidden'});
  await p.keyboard.press('Control+,');await p.locator('#settings-box').waitFor();await p.keyboard.press('Control+Shift+p');assert.equal(await palette.isHidden(),true);
  await p.keyboard.press('Control+p');assert.equal(await palette.isHidden(),true);assert.equal(await p.locator('#settings-box').isVisible(),true);
  await p.locator('[data-settings-tab="shortcuts"]').click();
  const shortcuts=await p.locator('[data-settings-page="shortcuts"] .settings-row').allTextContents();
  for(const entry of ['Ctrl + Shift + P','Ctrl + P','Ctrl + S','Ctrl + Shift + S','Ctrl + Alt + R','Ctrl + Alt + Z','Ctrl + Shift + D','Ctrl + Alt + C','Ctrl + W','Ctrl + Tab','Ctrl + Shift + Tab','Shift + F10'])assert.ok(shortcuts.some(row=>row.includes(entry)),entry);
  assert.equal(await p.locator('#open-palette').getAttribute('title'),'Command palette (Ctrl+Shift+P)');await p.keyboard.press('Escape');await p.locator('#settings-box').waitFor({state:'hidden'});
  assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([cmd,args])=>cmd==='engine_call'&&args?.method==='prompt').length),0);
  assert.equal(await p.evaluate(()=>window.__navFixture.files['alpha.ts']),'\ufeff'+original.replaceAll('\n','\r\n'));
  await p.screenshot({path:join(capture,`toolbarless-${theme}.png`),animations:'disabled'});
  // Popup remains bounded near the edge of a narrow viewport.
  await p.setViewportSize({width:551,height:740});await p.locator('#wb-panel-editor').click();await tab('alpha.ts').click({button:'right'});await menu.waitFor();
  const narrow=await menu.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;});assert.equal(narrow,true);await p.keyboard.press('Escape');
  await ctx.close();console.log(`PASS ${theme}: no toolbar row, editor-only shortcuts, palette and tab context, actual copy/save, confirmation/cancel/reload, tab cycle/retained draft, agent focus, narrow popup; no model egress`);
 }
 assert.deepEqual(errors,[]);assert.deepEqual(egress,[]);console.log('PASS editor navigation commands');
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
