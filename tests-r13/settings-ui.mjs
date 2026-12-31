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
const out=process.argv[4]?resolve(process.argv[4]):join(root,'tests-r13','review-r13-settings-screens');await mkdir(out,{recursive:true});
const {chromium}=await import(pathToFileURL(pw).href);
const browser=await chromium.launch({executablePath:process.argv[3]||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
 args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});

const c=await browser.newContext({viewport:{width:1280,height:800},colorScheme:'dark',serviceWorkers:'block'});
await c.addInitScript(installFixture);
await c.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
const page=await c.newPage(),errors=[];
page.on('pageerror',err=>errors.push(err.message));
const visible=async locator=>assert.equal(await page.locator(locator).isVisible(),true,locator);
try {
  await page.goto(origin+'/');
  await page.locator('#wb-activity-settings').click();
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  await visible('#settings-box');
  await page.locator('#settings-search').fill('motion');
  await visible('[data-settings-page=appearance]');
  await page.locator('#settings-search').fill('invalid-setting-name');
  await visible('#settings-empty');
  await page.locator('#settings-search').fill('');
  await page.locator('[data-settings-tab=appearance]').click();
  await page.locator('#theme').selectOption('light');
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  await page.locator('#settings-motion').click();
  assert.equal(await page.locator('html').getAttribute('data-reduce-motion'),'true');
  await page.locator('#settings-text-size').selectOption('large');
  await page.locator('#settings-ui-size').selectOption('large');
  await page.locator('#settings-code-size').selectOption('large');
  await page.evaluate(()=>{
    const code=document.createElement('div');code.className='codeblock';code.id='test-code-style';
    code.append(document.createElement('pre'));document.querySelector('#messages').append(code);
  });
  assert.equal(await page.locator('#model').evaluate(el=>getComputedStyle(el).fontSize),'16px');
  assert.equal(await page.locator('#test-code-style pre').evaluate(el=>getComputedStyle(el).fontSize),'16px');
  const contrast=(a,b)=>{
    const l=hex=>{
      const c=hex.match(/[a-f0-9]{2}/ig).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
      return c[0]*.2126+c[1]*.7152+c[2]*.0722;
    };
    return (Math.max(l(a),l(b))+.05)/(Math.min(l(a),l(b))+.05);
  };
  for (const theme of ['dark','light']) {
    await page.locator('#theme').selectOption(theme);
    for(const preset of ['teal','amber','purple']){
      await page.locator('#settings-accent').selectOption(preset);
      const [ink,fill]=await page.locator('html').evaluate(el=>['--accent','--accent-fill'].map(k=>getComputedStyle(el).getPropertyValue(k).trim()));
      assert.ok(contrast(ink,theme==='dark'?'#181818':'#ffffff')>=4.5,[theme,preset,ink]);
      assert.ok(contrast(fill,'#ffffff')>=4.5,[theme,preset,fill]);
    }
  }
  await page.screenshot({path:join(out,'appearance-light.png')});
  await page.locator('[data-settings-tab=providers]').click();
  assert.equal(await page.locator('#accounts').count(),0);
  await page.locator('#settings-provider').click();
  await visible('#catalog[open]');
  assert.equal(await page.locator('#settings-box[open]').count(),1);
  await page.keyboard.press('Escape');
  await visible('[data-settings-page=providers]');
  await page.locator('#settings-back').click();
  assert.equal(await page.locator('#prompt').evaluate(el=>getComputedStyle(el).fontSize),'16px');
  await page.locator('#prompt').fill('Unsaved draft fixture');
  await page.locator('#wb-activity-settings').click();
  await page.locator('[data-settings-tab=general]').click();
  await page.locator('#settings-language').selectOption('ru');
  await visible('#settings-language-status');
  assert.match(await page.locator('#settings-language-status').textContent(),/draft|current action/i);
  await page.locator('#settings-back').click();
  assert.equal(await page.locator('#prompt').inputValue(),'Unsaved draft fixture');
  await page.locator('#prompt').fill('');
  await page.locator('#wb-activity-settings').click();
  await page.waitForTimeout(1200);
  await page.locator('#settings-language').selectOption('ru');
  await page.waitForFunction(()=>document.documentElement.lang==='ru');
  await visible('#settings-box[open]');
  assert.equal(await page.locator('#settings-language').inputValue(),'ru');
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  assert.equal(await page.locator('html').getAttribute('data-reduce-motion'),'true');
  await page.screenshot({path:join(out,'general-russian-light.png')});
  assert.equal(await page.locator('html').getAttribute('data-accent'),'purple');
  assert.equal(await page.locator('html').getAttribute('data-ui-text-size'),'large');
  assert.equal(await page.locator('html').getAttribute('data-code-text-size'),'large');
  await page.locator('[data-settings-tab=appearance]').click();
  await page.locator('#settings-reset-appearance').click();
  assert.equal(await page.locator('#theme').inputValue(),'system');
  assert.equal(await page.locator('html').getAttribute('data-accent'),'blue');
  assert.equal(await page.locator('html').getAttribute('data-code-text-size'),'default');
  assert.equal(await page.locator('html').getAttribute('lang'),'ru');
  assert.deepEqual(errors,[]);
  console.log('PASS EN default, settings search, appearance persistence, advanced accent/scale/reset, nested providers, protected draft, RU switch');
} finally { await browser.close();srv.close(); }
