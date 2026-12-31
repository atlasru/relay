import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readdir,readFile} from 'node:fs/promises';
import {dirname,extname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../ui-r13');
const allowed=new Set((await readdir(root)).filter(x=>/^[\w.-]+\.(?:html|css|m?js)$/u.test(x)));
for(const name of await readdir(join(root,'fonts')))if(name.endsWith('.woff2'))allowed.add('fonts/'+name);
const types={'.html':'text/html;charset=utf-8','.css':'text/css;charset=utf-8','.js':'text/javascript;charset=utf-8','.mjs':'text/javascript;charset=utf-8','.woff2':'font/woff2'};
const server=createServer(async (req,res)=>{
  const path=req.url==='/'?'index.html':req.url.slice(1);
  if(!allowed.has(path)){res.writeHead(404).end();return;}
  res.writeHead(200,{'content-type':types[extname(path)]}).end(await readFile(join(root,path)));
});
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
const base='http://127.0.0.1:'+server.address().port;
const {chromium}=await import(pathToFileURL(process.argv[2]).href);
const browser=await chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update']});
try {
 const context=await browser.newContext({locale:'ru-RU',viewport:{width:1200,height:800}});
 await context.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
 await context.addInitScript({content:'('+installFixture.toString()+')();window.__fixture.prefs.delayStart=1800;'});
 const page=await context.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base);
 await page.locator('#wb-activity-conversations').click();
 await page.waitForFunction(()=>document.querySelector('#engine-status').textContent==='Starting DeepSeek…');
 assert.equal(await page.locator('html').getAttribute('lang'),'en');
 assert(await page.evaluate(()=>window.__fixture.calls.some(([m,p])=>m==='ui_language'&&p.language==='en')));
 assert.equal(await page.locator('#prompt').getAttribute('placeholder'),'Message Relay');
 assert.equal((await page.locator('#new-session').textContent()).trim(),'New chat');
 await page.waitForFunction(()=>window.__fixture.state.dsh.ready&&document.querySelector('#engine-status').textContent==='');
 assert.equal(await page.locator('#engine-status').isVisible(),false);
 await page.locator('#wb-activity-settings').click();
 await Promise.all([page.waitForNavigation(),page.locator('#settings-language').selectOption('ru')]);
 await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('#prompt').placeholder==='Напиши сообщение');
 assert.equal(await page.evaluate(()=>localStorage.getItem('relay.language')),'ru');
 assert(await page.evaluate(()=>window.__fixture.calls.some(([m,p])=>m==='ui_language'&&p.language==='ru')));
 await page.reload();
 await page.waitForFunction(()=>document.documentElement.lang==='ru'&&document.querySelector('#new-session').textContent.trim()==='Новый чат');
 await page.locator('#wb-activity-conversations').click();
 await page.locator('#project-create').click();
 assert.equal(await page.locator('#project-dialog-title').textContent(),'Новый проект');
 await page.locator('#project-cancel').click();
 await page.waitForFunction(()=>window.__fixture.state.dsh.ready&&document.querySelector('#engine-status').textContent==='');
 await page.locator('#wb-activity-settings').click();
 await Promise.all([page.waitForNavigation(),page.locator('#settings-language').selectOption('en')]);
 await page.waitForFunction(()=>document.documentElement.lang==='en'&&document.querySelector('#prompt').placeholder==='Message Relay');
 assert.deepEqual(errors,[]);
 console.log('EN default despite ru-RU system locale; RU and EN switches persist; static + dynamic localization; DeepSeek startup-only badge');
} finally {await browser.close();await new Promise(ok=>server.close(ok));}

