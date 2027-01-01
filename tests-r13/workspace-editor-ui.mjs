// Synthetic local browser test for the actual Relay workspace editor surface.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {dirname,resolve,join,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';
import {code,editorText,waitEditorText,fillCode,editorSelection} from './editor-ui-utils.mjs';
const source=resolve(dirname(fileURLToPath(import.meta.url)),'../ui-r13');
const capture=resolve(process.argv[4]);await mkdir(capture,{recursive:true});
const types={'.woff2':'font/woff2','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
const files=new Set((await readdir(source)).filter(f=>/^[a-z0-9._-]+\.(mjs|js|css|html|png|svg)$/iu.test(f)));
for(const f of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(f))files.add('fonts/'+f);
const server=createServer(async(req,res)=>{const path=req.url==='/'?'index.html':req.url.slice(1);if(req.method!=='GET'||!files.has(path)){res.writeHead(404).end();return;}res.writeHead(200,{'content-type':types[extname(path)],'cache-control':'no-store'});res.end(await readFile(join(source,path)));});
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port;
const {chromium}=await import(pathToFileURL(process.argv[2]).href);
const browser=await chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
const errors=[],egress=[];
function fixture(theme){
  localStorage.setItem('relay.language','en');localStorage.setItem('relay-theme',theme);
  const files={
    'main.ts':'\ufeffexport function greet(needle: string): string {\r\n  const answer = 42;\r\n  return `${needle}: ${answer}`;\r\n}\r\n// needle\r\n',
    'main.js':'function test() { return "hello"; }\n',
    'main.cs':'public class Demo {\n  private int count = 42;\n  public string Greeting() { return "hello"; }\n}\n',
    'main.rs':'fn main() {\n    let answer: u32 = 42;\n    println!("hello");\n}\n',
    'main.py':'def greet(name: str):\n    return "hello"\n',
    'main.json':'{"label":"hello","count":42,"ready":true}\n',
    'main.html':'<section class="example"><img src="https://inert.invalid/image.png" onerror="window.__draftExecuted=true"><h1>Hello</h1></section>\n',
    'main.css':'.example { color: red; margin: 12px; }\n',
    'README.md':'# Example title\n\n**bold** and `literal`\n\n```js\nconst answer = 42;\n```\n',
    'notes.txt':'A plain note, no parser.\n',
  };
  const state={files,token:null,calls:[],copies:[]};window.__editorFixture=state;window.__fixture.state.dsh.ready=true;
  const core=window.__TAURI__.core,old=core.invoke;
  core.invoke=async(cmd,args)=>{
    if(!cmd.startsWith('workspace_'))return old(cmd,args);
    state.calls.push([cmd,args]);
    if(cmd==='workspace_open'){state.token='00000000-0000-0000-0000-000000000001';return {mode:'folder',token:state.token,root:'C:\\fixtures\\editor-demo',label:'editor-demo'};}
    if(args.token!==state.token||!state.token)throw Error('Missing fixture grant');
    if(cmd==='workspace_list')return {entries:Object.keys(files).map(name=>({name,directory:false})),truncated:false};
    if(cmd==='workspace_read'&&Object.hasOwn(files,args.path))return {path:args.path,name:args.path,text:files[args.path],stamp:'fixture'};
    if(cmd==='workspace_save_as'){state.copies.push(args.text);return {path:'copy.ts',name:'copy.ts',bytes:new TextEncoder().encode(args.text).length};}
    if(cmd==='workspace_close'){state.token=null;return {closed:true};}
    throw Error('Unsupported fixture method');
  };
}
const cases=[['main.ts','TypeScript'],['main.js','JavaScript'],['main.cs','C#'],['main.rs','Rust'],['main.py','Python'],['main.json','JSON'],['main.html','HTML'],['main.css','CSS'],['README.md','Markdown'],['notes.txt','Plain text']];
try{
 for(const theme of ['dark','light']){
  const ctx=await browser.newContext({viewport:{width:1280,height:800},colorScheme:theme,serviceWorkers:'block'});
  ctx.setDefaultTimeout(10000);await ctx.addInitScript({content:'('+installFixture.toString()+')();('+fixture.toString()+')('+JSON.stringify(theme)+');'});
  await ctx.route('**/*',r=>{const url=r.request().url();if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();egress.push(url);return r.abort();});
  let stage='start';const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text())){console.log('CSP at',stage,m.location());errors.push(m.text());}});
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>window.__fixture.calls.some(([cmd])=>cmd==='ui_ready'));
  await p.locator('#wb-empty-folder').click();
  async function open(name){await p.locator('.wb-row[data-path="'+name+'"]').click();const raw=await p.evaluate(n=>window.__editorFixture.files[n],name);await waitEditorText(p,raw.replace(/^\ufeff/,'').replace(/\r\n/g,'\n'),true);}
  for(const [name,lang] of cases){
    stage='open '+name;await open(name);assert.equal(await p.locator('#wb-code').getAttribute('data-editor'),'codemirror6');assert.equal(await p.locator('#wb-code').getAttribute('data-language'),lang);
    assert.equal(await p.locator('#wb-language').textContent(),lang);
    assert.ok(await p.locator('#wb-code .cm-lineNumbers .cm-gutterElement').count()>0);
    if(lang!=='Plain text')await p.waitForFunction(()=>!!document.querySelector('#wb-code').shadowRoot.querySelector('[class*="relay-hl-"]'));
    else assert.equal(await p.locator('#wb-code [class*="relay-hl-"]').count(),0);
    if(name==='main.cs'){
      const token=p.locator('#wb-code .relay-hl-keyword').filter({hasText:'public'}).first();await token.waitFor();
      const colors=await token.evaluate(el=>({keyword:getComputedStyle(el).color,body:getComputedStyle(el.closest('.cm-content')).color,font:getComputedStyle(el.closest('.cm-content')).fontWeight}));
      assert.notEqual(colors.keyword,colors.body);assert.ok(Number(colors.font)<=500);await p.screenshot({path:join(capture,`editor-csharp-${theme}.png`),animations:'disabled'});
    }
  }
  assert.equal(await p.evaluate(()=>window.__draftExecuted),undefined);
  stage='reopen TS';await open('main.ts'); // genuine TS parser, line folding and local edit.
  const csp=await p.locator('#wb-code').evaluate(host=>({sheets:host.shadowRoot.adoptedStyleSheets.length,inlineStyles:host.shadowRoot.querySelectorAll('style').length,scroller:getComputedStyle(host.shadowRoot.querySelector('.cm-scroller')).overflowY,lines:getComputedStyle(host.shadowRoot.querySelector('.cm-content')).lineHeight}));
  assert.ok(csp.sheets>0&&csp.inlineStyles===0&&csp.scroller==='auto'&&csp.lines==='19px',JSON.stringify(csp));
  stage='fold';const folds=p.locator('#wb-code .cm-foldGutter .cm-gutterElement').filter({has:p.locator('[title="Fold line"]')});
  if(await folds.count()){await folds.first().click();await p.locator('#wb-code .cm-foldPlaceholder').waitFor();await p.locator('#wb-code .cm-foldPlaceholder').click();}
  else throw Error('No foldable function gutter');
  const original=await editorText(p),changed=original.replace('42','99');
  stage='fill edit';await fillCode(p,changed);await waitEditorText(p,changed,true);assert.equal(await p.locator('#wb-dirty').textContent(),'Draft');
  stage='undo redo';await code(p).press('Control+z');await waitEditorText(p,original,true);await code(p).press('Control+y');await waitEditorText(p,changed,true);
  stage='indent';await code(p).press('Control+Home');await code(p).press('Tab');assert.ok((await editorText(p)).startsWith('  export'));await code(p).press('Control+z');await waitEditorText(p,changed,true);
  stage='search';await code(p).press('Control+f');const search=p.locator('#wb-code .cm-search input[name="search"]');await search.waitFor();await search.fill('needle');await search.press('Enter');
  await p.waitForFunction(()=>!!document.querySelector('#wb-code').shadowRoot.querySelector('.cm-searchMatch-selected'));
  assert.equal((await editorSelection(p)).text,'needle');await p.screenshot({path:join(capture,`editor-search-${theme}.png`),animations:'disabled'});
  await search.press('Escape');await search.waitFor({state:'hidden'});
  stage='file drop';const beforeDrop=await p.evaluate(()=>window.__editorFixture.calls.length);
  const dropped=await code(p).evaluate(async el=>{
    const dt=new DataTransfer();dt.items.add(new File(['forbidden file body'],'local-secret.txt',{type:'text/plain'}));
    let reads=0;const original=FileReader.prototype.readAsText;
    FileReader.prototype.readAsText=function(){reads++;};
    try{
      const over=new DragEvent('dragover',{bubbles:true,cancelable:true,composed:true,dataTransfer:dt});el.dispatchEvent(over);
      const event=new DragEvent('drop',{bubbles:true,cancelable:true,composed:true,dataTransfer:dt});el.dispatchEvent(event);
      const paste=new ClipboardEvent('paste',{bubbles:true,cancelable:true,composed:true,clipboardData:dt});el.dispatchEvent(paste);
      await new Promise(r=>setTimeout(r,20));return {reads,prevented:event.defaultPrevented,dragover:over.defaultPrevented,paste:paste.defaultPrevented};
    }
    finally{FileReader.prototype.readAsText=original;}
  });
  assert.deepEqual(dropped,{reads:0,prevented:true,dragover:true,paste:true});await p.locator('#wb-editor-message').filter({hasText:'Open files with the picker'}).waitFor();await waitEditorText(p,changed,true);
  assert.equal(await p.evaluate(()=>window.__editorFixture.calls.length),beforeDrop);
  stage='save';await code(p).press('Control+s');await p.locator('#wb-editor-message').filter({hasText:'Copy created: copy.ts'}).waitFor();
  assert.equal(await p.evaluate(()=>window.__editorFixture.copies[0]),'\ufeff'+changed.replaceAll('\n','\r\n'));
  assert.equal(await p.evaluate(()=>window.__editorFixture.files['main.ts']),'\ufeff'+original.replaceAll('\n','\r\n'));
  assert.equal(await p.locator('#wb-dirty').textContent(),'Draft');
  stage='oversize paste';const overPaste=await code(p).evaluate(el=>{
    const dt=new DataTransfer();dt.setData('text/plain','x'.repeat(128*1024+1));
    const event=new ClipboardEvent('paste',{bubbles:true,cancelable:true,composed:true,clipboardData:dt});el.dispatchEvent(event);return event.defaultPrevented;
  });
  assert.equal(overPaste,true);await p.locator('#wb-editor-message').filter({hasText:'Draft exceeds'}).waitFor();await waitEditorText(p,changed,true);
  // Exercise the state-level guard independently: even a non-DOM editor transaction
  // cannot create 10,001 lines or exceed the original CRLF-expanded byte budget.
  stage='oversize transaction';await p.evaluate(async()=>{
    const {EditorView}=await import('/workspace-codemirror.vendor.mjs');
    const view=EditorView.findFromDOM(document.querySelector('#wb-code').shadowRoot.querySelector('.cm-editor'));
    view.dispatch({changes:{from:0,to:view.state.doc.length,insert:'\n'.repeat(10000)},userEvent:'input.paste'});
  });await waitEditorText(p,changed,true);
  await open('main.cs');await p.locator('.wb-tab[data-tab="main.ts"]').click();await waitEditorText(p,changed,true);
  stage='undo redo';await code(p).press('Control+z');await waitEditorText(p,original,true);await code(p).press('Control+y');await waitEditorText(p,changed,true);
  const calls=await p.evaluate(()=>window.__editorFixture.calls.map(([cmd,args])=>[cmd,args.path]));
  assert.equal(calls.filter(([cmd])=>cmd==='workspace_save_as').length,1);
  assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([cmd,args])=>cmd==='engine_call'&&args?.method==='prompt').length),0);
  await p.screenshot({path:join(capture,`editor-typescript-${theme}.png`),animations:'disabled'});
  await ctx.close();console.log(`PASS ${theme}: 10 language modes, CSP/line gutter/fold, search, draft undo/redo/Tab, bounded edits, BOM+CRLF Save As, no prompt or external requests`);
 }
 assert.deepEqual(errors,[]);assert.deepEqual(egress,[]);console.log('PASS real offline editor entry point');
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
