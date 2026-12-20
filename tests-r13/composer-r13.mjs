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
const out=join(root,'tests-r13','review-r13-composer-screens');await mkdir(out,{recursive:true});
const {chromium}=await import(pathToFileURL(pw).href);
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
 args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});

try {
 for(const [width,height,theme,scale] of [[1280,800,'dark',1],[640,520,'light',1.25],[420,440,'dark',1.5]]){
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:scale,reducedMotion:'reduce'});
  await context.addInitScript(installFixture);
  await context.addInitScript(theme=>{localStorage.setItem('relay-theme',theme);localStorage.setItem('relay-r12-autostart','off');},theme);
  const page=await context.newPage();
  await page.goto(origin);
  const editor=page.locator('#prompt');
  await page.waitForFunction(()=>Boolean(document.querySelector('#prompt')?.style.height));
  await editor.fill('short prompt');
  const shortHeight=await editor.evaluate(e=>e.clientHeight);
  const long=Array.from({length:65},(_,i)=>'Line '+(i+1)+': a long prompt with Cyrillic and text to wrap.').join('\n');
  await editor.fill(long); await page.waitForFunction(()=>document.querySelector('#prompt').clientHeight >= Math.min(224,innerHeight*.34)-1);
  const m=await editor.evaluate(e=>{
   const r=e.getBoundingClientRect(),b=document.querySelector('#composer').getBoundingClientRect(),s=document.querySelector('#send').getBoundingClientRect();
   const css=(el,p)=>getComputedStyle(el,p);
   return {w:r.width,bw:b.width,bottom:r.bottom,button:s.top,h:e.clientHeight,scroll:e.scrollHeight,overflow:css(e).overflowY,
    buttonDisplay:css(e,'::-webkit-scrollbar-button').display,scrollbarWidth:css(e,'::-webkit-scrollbar').width,
    project:css(document.querySelector('#project-list'),'::-webkit-scrollbar-button').display,
    sessions:css(document.querySelector('#session-list'),'::-webkit-scrollbar-button').display,body:document.body.scrollWidth};
  });
  assert(m.w>m.bw-44,JSON.stringify(m));
  assert(m.bottom<=m.button&&m.h>shortHeight&&m.h<=Math.min(224,.34*height)+1,JSON.stringify(m));
  assert(m.scroll>m.h&&m.overflow==='auto'&&m.body<=width,JSON.stringify(m));
  assert.equal(m.buttonDisplay,'none');assert.equal(m.scrollbarWidth,'7px');assert.equal(m.project,'none');assert.equal(m.sessions,'none');
  await editor.press('Control+Home');
  await editor.press('x');
  assert.match(await editor.inputValue(),/^xLine 1/);
  assert((await editor.evaluate(e=>e.scrollTop))<20,'editing first line must not jump to the bottom');
  await editor.press('Control+End');
  await editor.press('Shift+Enter');
  await editor.press('Z');
  assert.match(await editor.inputValue(),/\nZ$/i);
  assert(await editor.evaluate(e=>e.scrollTop+e.clientHeight>=e.scrollHeight-4),'tail remains visible');
  await page.screenshot({path:join(out,theme+'-'+width+'.png')});
  await editor.fill('short again');
  await page.waitForFunction(height=>document.querySelector('#prompt').clientHeight===height,shortHeight);
  await context.close();
  console.log('PASS '+[width,height,theme,scale].join(' / '));
 }
}finally{await browser.close();srv.close();}


