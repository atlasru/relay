import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const server=createServer(async(req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><link rel="stylesheet" href="/styles.css"><div id="body"></div>');return;}
  if(!['/styles.css','/live.mjs'].includes(req.url)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(join(root,'ui-r10',req.url.slice(1))));
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const {chromium}=await import(pathToFileURL(process.argv[2]).href);
const b=await chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update']});
try{
 const ctx=await b.newContext({reducedMotion:'no-preference'});const page=await ctx.newPage();
 const base='http://127.0.0.1:'+server.address().port;
 await ctx.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
 await page.goto(base);
 const values=await page.evaluate(async()=>{
  const {patchStreamBody,firstStreamReveal}=await import('/live.mjs');
  const el=document.querySelector('#body');
  const fragment=(s)=>{const t=document.createDocumentFragment(),div=document.createElement('div');div.className='markdown-body';const stable=document.createElement('p');stable.textContent='Settled paragraph';const p=document.createElement('p');p.textContent=s;div.append(stable,p);t.append(div);return t;};
  el.append(fragment('hello'));firstStreamReveal(el);
  const stable=el.querySelector('p');
  await new Promise(resolve=>setTimeout(resolve,50));
  patchStreamBody(el,fragment('hello world'));
  const fades=[...el.querySelectorAll('p:nth-child(2) [data-live-fragment]')].map(x=>({text:x.textContent,delay:parseFloat(x.style.animationDelay)}));
  return {fades,stable:stable===el.querySelector('p')};
 });
 assert(values.stable,'unchanged Markdown block replaced');
 assert(values.fades.some(x=>x.text==='hello'&&x.delay<=-35),'old fragment animation restarted');
 assert(values.fades.some(x=>x.text===' world'&&x.delay>=-5),'new fragment not animated');
 await page.waitForFunction(()=>!document.querySelector('[data-live-fragment]'));
 assert.equal(await page.locator('#body p').last().textContent(),'hello world');
 await page.emulateMedia({reducedMotion:'reduce'});
 const count=await page.evaluate(async()=>{
 const {patchStreamBody}=await import('/live.mjs');const el=document.querySelector('#body');const t=document.createDocumentFragment(),div=document.createElement('div');div.className='markdown-body';const p=document.createElement('p');p.textContent='Settled paragraph';const n=document.createElement('p');n.textContent='hello world!';div.append(p,n);t.append(div);patchStreamBody(el,t);return document.getAnimations().length;
 });
 assert.equal(count,0);console.log(JSON.stringify({passed:['unchanged block retained','older token retains fade elapsed time','new token fades immediately','finished fragments cleaned up','reduced motion'],values}));
}finally{await b.close();server.close();}