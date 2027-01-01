// Actual offline workbench, synthetic directory listings and exact native call log.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {dirname,resolve,join,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';
import {editorText,fillCode,waitEditorText} from './editor-ui-utils.mjs';
const source=resolve(dirname(fileURLToPath(import.meta.url)),'../ui-r13'),capture=resolve(process.argv[4]);await mkdir(capture,{recursive:true});
const types={'.woff2':'font/woff2','.html':'text/html;charset=utf-8','.css':'text/css;charset=utf-8','.js':'text/javascript;charset=utf-8','.mjs':'text/javascript;charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
const files=new Set((await readdir(source)).filter(f=>/^[a-z0-9._-]+\.(mjs|js|css|html|png|svg)$/iu.test(f)));
for(const f of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(f))files.add('fonts/'+f);
const server=createServer(async(req,res)=>{const f=req.url==='/'?'index.html':req.url.slice(1);if(req.method!=='GET'||!files.has(f)){res.writeHead(404).end();return;}res.writeHead(200,{'content-type':types[extname(f)],'cache-control':'no-store'});res.end(await readFile(join(source,f)));});
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port,{chromium}=await import(pathToFileURL(process.argv[2]).href),browser=await chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
const errors=[],egress=[];
function fixture(theme){
 localStorage.setItem('relay.language','en');localStorage.setItem('relay-theme',theme);
 const dir=(name)=>({name,directory:true}),file=(name)=>({name,directory:false});
 const listings={'.':[dir('src'),dir('docs'),file('README.md'),file('package.json'),file('appsettings.json'),file('config.toml'),file('Dockerfile')],src:[dir('deep'),file('Main.cs'),file('main.ts'),file('main.js'),file('main.rs'),file('main.py'),file('style.css')],'src/deep':[file('Note.md')],docs:[file('guide.md')]};
 const text={'src/Main.cs':'public class Main {}\n','src/main.ts':'const example = 1;\n','src/main.js':'const example = 2;\n','src/main.rs':'fn main() {}\n','src/main.py':'print(1)\n','src/style.css':'body {}\n','src/deep/Note.md':'original note\n','docs/guide.md':'# Guide\n','README.md':'# Readme\n','package.json':'{}\n','appsettings.json':'{}\n','config.toml':'port = 8\n',Dockerfile:'FROM scratch\n'};
 const state={listings,text,token:null,calls:[],clipboard:'',creation:'ok'};window.__explorerFixture=state;window.__fixture.state.dsh.ready=true;
 Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{state.clipboard=value;}}});
 const core=window.__TAURI__.core,old=core.invoke;
 core.invoke=async(cmd,args)=>{
  if(!cmd.startsWith('workspace_'))return old(cmd,args);
  state.calls.push([cmd,args]);
  if(cmd==='workspace_open'){state.token='00000000-0000-0000-0000-000000000001';return {mode:'folder',token:state.token,root:'C:\\fixtures\\relay-explorer',label:'relay-explorer'};}
  if(args.token!==state.token||!state.token)throw Error('Missing fixture grant');
  if(cmd==='workspace_list'&&Object.hasOwn(listings,args.path))return {entries:listings[args.path],truncated:false};
  if(cmd==='workspace_read'&&Object.hasOwn(text,args.path))return {path:args.path,name:args.path.split('/').at(-1),text:text[args.path],stamp:'fixture'};
  if(cmd==='workspace_save_as'){
   if(state.creation==='cancel')return null;if(state.creation==='collision'||Object.hasOwn(text,'src/new.cs'))throw Error('File exists');
   if(args.text!=='')throw Error('Only fresh empty file in this fixture');text['src/new.cs']='';listings.src.push(file('new.cs'));return {path:'src/new.cs',name:'new.cs',bytes:0};
  }
  if(cmd==='workspace_close'){state.token=null;return {closed:true};}
  throw Error('Unsupported request');
 };
}
try{
 for(const theme of ['dark','light']){
  const ctx=await browser.newContext({viewport:{width:1280,height:800},colorScheme:theme,serviceWorkers:'block'});ctx.setDefaultTimeout(7500);
  await ctx.addInitScript({content:'('+installFixture.toString()+')();('+fixture.toString()+')('+JSON.stringify(theme)+');'});
  await ctx.route('**/*',r=>{if(r.request().url().startsWith(base+'/')||r.request().url().startsWith('data:'))return r.continue();egress.push(r.request().url());return r.abort();});
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text());});
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>window.__fixture.calls.some(([cmd])=>cmd==='ui_ready'));
  const row=path=>p.locator('.wb-row[data-path="'+path+'"]'),menu=p.locator('#wb-explorer-menu'),quick=p.locator('#wb-quick-open'),search=p.locator('#wb-quick-input');
  const calls=()=>p.evaluate(()=>window.__explorerFixture.calls.map(([cmd,args])=>[cmd,args.path??null]));
  const option=path=>p.locator('#wb-quick-results [data-path="'+path+'"]');
  await p.locator('#wb-empty-folder').click();await row('src').waitFor();
  assert.deepEqual(await calls(),[['workspace_open',null],['workspace_list','.']]);
  await p.locator('#wb-scope').click();await menu.waitFor();assert.equal(await menu.getByRole('menuitem',{name:'Open folder…'}).isVisible(),true);assert.equal(await menu.getByRole('menuitem',{name:'Open file…'}).isVisible(),true);await p.keyboard.press('Escape');assert.equal(await p.locator('.wb-open-actions').isVisible(),false);
  let before=(await calls()).length;await p.locator('#wb-find-files').click();await quick.waitFor();await search.fill('Main.cs');assert.equal(await option('src/Main.cs').count(),0);assert.equal((await calls()).length,before);await p.keyboard.press('Escape');await quick.waitFor({state:'hidden'});
  await row('docs').focus();await p.keyboard.press('End');assert.equal(await p.evaluate(()=>document.activeElement?.dataset.path),'README.md');await p.keyboard.press('Home');assert.equal(await p.evaluate(()=>document.activeElement?.dataset.path),'docs');
  await p.keyboard.press('ArrowDown');assert.equal(await p.evaluate(()=>document.activeElement?.dataset.path),'src');
  await p.keyboard.press('ArrowRight');await row('src/Main.cs').waitFor();await p.waitForFunction(()=>document.querySelector('.wb-row[data-path="src"]').getAttribute('aria-expanded')==='true');
  assert.equal((await calls()).filter(([k])=>k==='workspace_read').length,0);
  await p.keyboard.press('ArrowRight');assert.equal(await p.evaluate(()=>document.activeElement?.dataset.path),'src/deep');
  await p.keyboard.press('ArrowRight');await row('src/deep/Note.md').waitFor();await p.keyboard.press('ArrowRight');assert.equal(await p.evaluate(()=>document.activeElement?.dataset.path),'src/deep/Note.md');
  await p.keyboard.press('ArrowLeft');assert.equal(await p.evaluate(()=>document.activeElement?.dataset.path),'src/deep');
  await p.keyboard.press('ArrowLeft');await row('src/deep/Note.md').waitFor({state:'hidden'});
  assert.equal(await p.locator('.wb-row[tabindex="0"]').count(),1);
  const kinds=await p.locator('.wb-row>.wb-format-icon').evaluateAll(nodes=>nodes.map(el=>[el.dataset.format,el.querySelector('path').getAttribute('d')]));
  for(const kind of ['csharp','ts','js','rust','python','config','markdown','folder','folder-open','package'])assert.ok(kinds.some(([k])=>k===kind),kind);
  assert.equal(new Set(kinds.map(([k])=>k)).size,new Set(kinds.map(([,d])=>d)).size);
  await p.screenshot({path:join(capture,`explorer-tree-${theme}.png`),animations:'disabled'});
  before=(await calls()).length;await row('src/Main.cs').click({button:'right'});await menu.waitFor();assert.equal((await calls()).length,before);
  await menu.getByRole('menuitem',{name:'Copy relative path'}).click();assert.equal(await p.evaluate(()=>window.__explorerFixture.clipboard),'src/Main.cs');assert.equal((await calls()).length,before);
  await row('src/Main.cs').click({button:'right'});await menu.getByRole('menuitem',{name:'Copy absolute path'}).click();assert.equal(await p.evaluate(()=>window.__explorerFixture.clipboard),'C:\\fixtures\\relay-explorer\\src\\Main.cs');assert.equal((await calls()).length,before);
  await row('src/Main.cs').focus();await p.keyboard.press('Shift+F10');await menu.waitFor();await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>document.activeElement?.dataset.path),'src/Main.cs');
  await p.locator('#wb-collapse-all').click();await row('src/Main.cs').waitFor({state:'hidden'});assert.equal((await calls()).length,before);
  await p.locator('#wb-find-files').click();await search.fill('src Main.cs');await option('src/Main.cs').waitFor();assert.equal((await calls()).length,before);
  await p.screenshot({path:join(capture,`explorer-quick-${theme}.png`),animations:'disabled'});
  await search.press('Enter');await waitEditorText(p,'public class Main');assert.deepEqual((await calls()).at(-1),['workspace_read','src/Main.cs']);await row('src/Main.cs').waitFor();
  // Previously listed collapsed names appear in Quick Open; unlisted docs never do.
  before=(await calls()).length;await p.locator('#wb-find-files').click();await search.fill('guide');assert.equal(await option('docs/guide.md').count(),0);await search.fill('Note.md');await option('src/deep/Note.md').waitFor();assert.equal((await calls()).length,before);await search.press('Enter');await waitEditorText(p,'original note');
  await fillCode(p,'keep unsaved note');await p.locator('.wb-tab-wrap').filter({has:p.locator('.wb-tab[data-tab="src/deep/Note.md"]')}).locator('.wb-tab-close').click();
  await p.evaluate(()=>{window.__explorerFixture.listings['src/deep']=[];delete window.__explorerFixture.text['src/deep/Note.md'];});
  await row('src/deep').click({button:'right'});await menu.getByRole('menuitem',{name:'Refresh file names'}).click();await p.locator('.wb-row[data-path="src/deep/Note.md"][data-snapshot="true"]').waitFor();
  before=(await calls()).length;await row('src/deep/Note.md').click();await waitEditorText(p,'keep unsaved note');assert.equal((await calls()).length,before);
  // Empty-file workflow uses the exact existing fresh Save As action and refreshes the parent.
  await p.locator('#wb-new-file').click();await row('src/new.cs').waitFor();assert.deepEqual((await calls()).slice(-2),[['workspace_save_as',null],['workspace_list','src']]);assert.equal(await p.evaluate(()=>window.__explorerFixture.calls.filter(([cmd])=>cmd==='workspace_save_as').at(-1)[1].text),'');
  assert.equal(await editorText(p),'keep unsaved note');before=(await calls()).length;await p.locator('#wb-new-file').click();await p.locator('#wb-explorer-status').filter({hasText:'Could not confirm'}).waitFor();assert.equal((await calls()).length,before+1);
  await p.evaluate(()=>window.__explorerFixture.creation='cancel');await p.locator('#wb-new-file').click();await p.locator('#wb-explorer-status').filter({hasText:'cancelled'}).waitFor();
  assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([cmd,a])=>cmd==='engine_call'&&a?.method==='prompt').length),0);
  assert.equal(await p.evaluate(()=>window.__explorerFixture.text['src/Main.cs']),'public class Main {}\n');
  assert.equal(await p.locator('.wb-row').count()>0,true);console.log('PASS',theme,'lazy index, nested roving navigation, icons, contextual copy/refresh, retained dirty snapshot, fresh create/cancel/collision');await ctx.close();
 }
 const narrow=await browser.newContext({viewport:{width:640,height:550},serviceWorkers:'block'});narrow.setDefaultTimeout(7500);
 await narrow.addInitScript({content:'('+installFixture.toString()+')();('+fixture.toString()+')('+JSON.stringify('dark')+');'});
 await narrow.route('**/*',r=>{if(r.request().url().startsWith(base+'/')||r.request().url().startsWith('data:'))return r.continue();egress.push(r.request().url());return r.abort();});
 const n=await narrow.newPage();n.on('pageerror',e=>errors.push(e.message));await n.goto(base+'/',{waitUntil:'domcontentloaded'});await n.waitForFunction(()=>window.__fixture.calls.some(([cmd])=>cmd==='ui_ready'));
 await n.locator('#wb-empty-folder').click();await n.locator('#rail-toggle').click();await n.locator('#wb-scope').click();await n.locator('#wb-explorer-menu').waitFor();
 const fits=async sel=>{const box=await n.locator(sel).boundingBox();assert(box.x>=0&&box.y>=0&&box.x+box.width<=640.5&&box.y+box.height<=550.5,JSON.stringify(box));};
 await fits('#wb-explorer-menu');await n.keyboard.press('Escape');await n.locator('#wb-find-files').click();await n.locator('#wb-quick-open').waitFor();await fits('#wb-quick-open');
 await n.locator('#wb-quick-input').fill('readme');await n.locator('#wb-quick-results [data-path="README.md"]').waitFor();await n.mouse.click(5,545);await n.locator('#wb-quick-open').waitFor({state:'hidden'});
 await n.locator('#wb-find-files').click();await n.locator('#wb-quick-input').fill('readme');await n.locator('#wb-quick-input').press('Enter');await waitEditorText(n,'# Readme');
 assert.equal(await n.evaluate(()=>window.__fixture.calls.filter(([cmd,a])=>cmd==='engine_call'&&a?.method==='prompt').length),0);await narrow.close();
 assert.deepEqual(errors,[]);assert.deepEqual(egress,[]);console.log('PASS narrow context/menu geometry, outside-click close, no model calls or external egress');
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
