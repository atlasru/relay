// Exercise actual local editor syntax modes; no real user files or provider calls.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {dirname,resolve,join,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';
import {waitEditorText,editorText} from './editor-ui-utils.mjs';
import {localTextFile} from '../ui-r13/workspace-core.mjs';

const source=resolve(dirname(fileURLToPath(import.meta.url)),'../ui-r13');
const capture=resolve(process.argv[4]);await mkdir(capture,{recursive:true});
const cases=[
  ['Demo.csproj','XML','<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup><TargetFramework>net9.0</TargetFramework></PropertyGroup>\n</Project>\n','heading','Project'],
  ['MainWindow.xaml','XML','<Grid xmlns="urn:test">\n  <TextBlock Text="Hello" />\n</Grid>\n','property','Text'],
  ['data.xml','XML','<?xml version="1.0"?>\n<thing value="example" />\n','string','"example"'],
  ['icon.svg','XML','<svg xmlns="http://www.w3.org/2000/svg">\n  <script>window.__syntaxExecuted = true</script>\n  <image href="https://inert.invalid/example.png" />\n</svg>\n','heading','image'],
  ['main.go','Go','package main\nfunc test() { return }\n','keyword','package'],
  ['query.sql','SQL','SELECT id FROM widgets WHERE active = 1;\n','keyword','SELECT'],
  ['example.lua','Lua','local greeting = "hello"\nreturn greeting\n','keyword','local'],
  ['Dockerfile','Dockerfile','FROM scratch\nCOPY data /data\n','keyword','FROM'],
  ['Containerfile','Dockerfile','FROM scratch\nCOPY data /data\n','keyword','COPY'],
  ['main.rb','Ruby','def greet\n  return "hello"\nend\n','keyword','def'],
  ['Gemfile','Ruby','if true\n  gem "example"\nend\n','keyword','if'],
  ['Rakefile','Ruby','def test\n  puts "hello"\nend\n','keyword','def'],
  ['Main.swift','Swift','let greeting = "hello"\nprint(greeting)\n','keyword','let'],
  ['main.cxx','C++','int main() { return 0; }\n','keyword','return'],
  ['README.md','Markdown','```go\npackage main\n```\n\n```xml\n<thing value="example" />\n```\n','keyword','package'],
  ['solution.sln','Plain text','Microsoft Visual Studio Solution File, Format Version 12.00\n','', ''],
];
const types={'.woff2':'font/woff2','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
const files=new Set((await readdir(source)).filter(f=>/^[a-z0-9._-]+\.(mjs|js|css|html|png|svg)$/iu.test(f)));
for(const f of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(f))files.add('fonts/'+f);
const server=createServer(async(req,res)=>{const path=req.url==='/'?'index.html':req.url.slice(1);if(req.method!=='GET'||!files.has(path)){res.writeHead(404).end();return;}res.writeHead(200,{'content-type':types[extname(path)],'cache-control':'no-store'});res.end(await readFile(join(source,path)));});
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port;
const {chromium}=await import(pathToFileURL(process.argv[2]).href);
const browser=await chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
const errors=[],egress=[];
function fixture(theme,files,fallback){
  localStorage.setItem('relay.language','en');localStorage.setItem('relay-theme',theme);
  const state={files,token:null,calls:[]};window.__modeFixture=state;window.__fixture.state.dsh.ready=true;
  const core=window.__TAURI__.core,old=core.invoke;
  core.invoke=async(cmd,args)=>{
    if(!cmd.startsWith('workspace_'))return old(cmd,args);
    state.calls.push([cmd,args]);
    if(cmd==='workspace_open'){
      if(fallback)throw Error('Command workspace_open not found');
      state.token='00000000-0000-0000-0000-000000000001';return {mode:'folder',token:state.token,root:'C:\\fixtures\\syntax-modes',label:'syntax-modes'};
    }
    if(args.token!==state.token||!state.token)throw Error('Missing fixture grant');
    if(cmd==='workspace_list')return {entries:Object.keys(files).map(name=>({name,directory:false})),truncated:false};
    if(cmd==='workspace_read'&&Object.hasOwn(files,args.path))return {path:args.path,name:args.path,text:files[args.path],stamp:'fixture'};
    if(cmd==='workspace_close'){state.token=null;return {closed:true};}
    throw Error('Unsupported fixture method');
  };
}
async function open(theme,fallback=false){
  const ctx=await browser.newContext({viewport:{width:1280,height:800},colorScheme:theme,serviceWorkers:'block'});
  ctx.setDefaultTimeout(10000);await ctx.addInitScript({content:'('+installFixture.toString()+')();('+fixture.toString()+')('+JSON.stringify(theme)+','+JSON.stringify(Object.fromEntries(cases.map(([name,,text])=>[name,text])))+','+fallback+');'});
  await ctx.route('**/*',r=>{const url=r.request().url();if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();egress.push(url);return r.abort();});
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text());});
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>window.__fixture.calls.some(([cmd])=>cmd==='ui_ready'));
  return {ctx,p};
}
async function check(p,[name,lang,text,kind,token]){
  await p.locator('.wb-row[title="'+name+'"]').click();await waitEditorText(p,text,true);
  assert.equal(await p.locator('#wb-code').getAttribute('data-editor'),'codemirror6',name);
  assert.equal(await p.locator('#wb-code').getAttribute('data-language'),lang,name);
  assert.equal(await p.locator('#wb-language').textContent(),lang,name);
  if(kind){
    const el=p.locator('#wb-code .relay-hl-'+kind).filter({hasText:token}).first();await el.waitFor();
    const colors=await el.evaluate(e=>[getComputedStyle(e).color,getComputedStyle(e.closest('.cm-content')).color]);assert.notEqual(...colors,`${name}: ${token} should have a distinct token color`);
  } else assert.equal(await p.locator('#wb-code [class*="relay-hl-"]').count(),0,name);
}
try{
  for(const theme of ['dark','light']){
    const {ctx,p}=await open(theme);await p.locator('#wb-empty-folder').click();
    for(const entry of cases){await check(p,entry);if(entry[0]==='Demo.csproj'||entry[0]==='main.go')await p.screenshot({path:join(capture,`syntax-${entry[0]}-${theme}.png`),animations:'disabled'});}
    assert.equal(await p.evaluate(()=>window.__syntaxExecuted),undefined);
    assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([cmd,args])=>cmd==='engine_call'&&args?.method==='prompt').length),0);
    assert.deepEqual(await p.locator('#wb-code').evaluate(host=>({styles:host.shadowRoot.querySelectorAll('style').length,sheets:host.shadowRoot.adoptedStyleSheets.length>0})),{styles:0,sheets:true});
    await ctx.close();console.log(`PASS ${theme}: ${cases.length} files, actual syntax token classes and contrast; SVG source inert; local-only`);
  }
  // Check fallback through individually selected synthetic browser files, only
  // after the native picker reports unavailable. No native read or grant exists.
  const {ctx,p}=await open('dark',true);await p.locator('#wb-empty-file').click();await p.locator('#wb-import').waitFor();
  const wanted=[cases[0],cases[1],cases[8],cases[13]];
  for(const [name] of wanted)assert.equal(localTextFile(name),true,name);
  for(const name of ['api-keys.csproj','credential.xaml','private-key.svg','binary.exe','.env'])assert.equal(localTextFile(name),false,name);
  await p.locator('#wb-picker').setInputFiles([
    ...wanted.map(([name,,text])=>({name,mimeType:'text/plain',buffer:Buffer.from(text)})),
    ...['api-keys.csproj','credential.xaml','private-key.svg','binary.exe','.env'].map(name=>({name,mimeType:'text/plain',buffer:Buffer.from('inert')})),
    {name:'large.xaml',mimeType:'text/plain',buffer:Buffer.alloc(128*1024+1,65)}
  ]);
  await waitEditorText(p,wanted[0][2],true);assert.equal(await p.locator('.wb-row').count(),wanted.length);
  for(const entry of wanted)await check(p,entry);
  assert.equal(await p.locator('#wb-save-as').isVisible(),false);
  assert.deepEqual(await p.evaluate(()=>window.__modeFixture.calls.map(([cmd])=>cmd)),['workspace_open']);
  assert.equal(await editorText(p),wanted.at(-1)[2]);
  await ctx.close();console.log('PASS explicit picker fallback: new native-matching names, denied secrets, binary and oversized inputs, no native reads/writes');
  assert.deepEqual(errors,[]);assert.deepEqual(egress,[]);console.log('PASS zero application egress, CSP or renderer errors');
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
