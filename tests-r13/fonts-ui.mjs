import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,extname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const ui=join(root,'ui-r13');
const assets={
  'fonts/GoogleSans.woff2':'c16442410e76972a65c2e0b783bd9c87a78b3ca35e44fff5ea9d3f9d50d03653',
  'fonts/GoogleSans-Italic.woff2':'c713409ea0e74ee2377761dc4105181d725cc541a7deb07e3442139d1aaa9f87'
};
for(const [asset,sha] of Object.entries(assets)){
  const body=await readFile(join(ui,asset));
  assert.equal(body.toString('ascii',0,4),'wOF2');
  assert.equal(createHash('sha256').update(body).digest('hex'),sha);
}
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
  const asset=req.url?.slice(1);
  if(!asset||(!Object.hasOwn(assets,asset)&& !/^[a-z0-9_.-]+\.(?:html|mjs|js|css)$/i.test(asset))){
    res.writeHead(404).end();return;
  }
  try{
    const bytes=await readFile(join(ui,asset));
    const type=types[extname(asset)];
    res.writeHead(200,{'content-type':type.includes('text/')?type+'; charset=utf-8':type,'cache-control':'no-store','x-content-type-options':'nosniff'}).end(bytes);
  }catch{res.writeHead(404).end();}
});
await new Promise((ok,bad)=>server.once('error',bad).listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const [pw=join(root,'..','source','node_modules','.pnpm','playwright-core@1.61.1','node_modules','playwright-core','index.mjs'),chrome='C:/Program Files/Google/Chrome/Application/chrome.exe']=process.argv.slice(2);
let browser;
const results=[];
try{
  const {chromium}=await import(pathToFileURL(pw).href);
  browser=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking','--disable-component-update','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  for(const pageName of ['index.html','deskmate.html']){
    const context=await browser.newContext({viewport:{width:1160,height:700},deviceScaleFactor:1.25,serviceWorkers:'block'});
    const blocked=[],errors=[],fontPaths=[];
    await context.route('**/*',route=>{
      const requestUrl=new URL(route.request().url());
      if(requestUrl.origin!==origin){
        // The machine's browser filter may inject these into the HTTP loopback
        // document independently of Relay; block them but keep app egress strict.
        const unrelatedAdGuard=requestUrl.hostname==='local.adguard.org'
          && ['content-script','user-script'].includes(requestUrl.searchParams.get('type'));
        if(!unrelatedAdGuard)blocked.push(requestUrl.href);
        return route.abort();
      }
      return route.continue();
    });
    const page=await context.newPage();
    page.on('console',msg=>{if(/CSP|content security policy|failed to decode downloaded font|OTS parsing/i.test(msg.text()))errors.push(msg.text());});
    page.on('response',res=>{const p=new URL(res.url()).pathname.slice(1);if(Object.hasOwn(assets,p)&&res.ok())fontPaths.push(p);});
    await page.goto(origin+'/'+pageName);
    const probes=await page.evaluate(async()=>{
      const family=getComputedStyle(document.body).fontFamily;
      const samples=[
        ['ru','normal','450','Съешь ещё этих мягких французских булок. Ёж: 123, ёлка́.'],
        ['latin','normal','600','The quick brown fox jumps over the lazy dog. 123!'],
        ['ru-italic','italic','430','Примечание: Ё/ё, русский и кириллица.'],
        ['latin-italic','italic','500','Variable italic and punctuation: 0123456789, — «».'],
      ];
      for(const [id,style,weight,value] of samples){
        const node=document.createElement('span');
        node.id='font-probe-'+id;
        Object.assign(node.style,{fontFamily:'"Relay Sans", sans-serif',fontSize:'12px',fontStyle:style,fontWeight:weight,fontOpticalSizing:'auto',position:'absolute',top:'0',left:'0',zIndex:'10000'});
        node.textContent=value;
        document.body.append(node);
        await document.fonts.load(style+' '+weight+' 12px "Relay Sans"',value);
      }
      await document.fonts.ready;
      return {family,ids:samples.map(x=>x[0]),faces:[...document.fonts].filter(x=>x.family.replaceAll('"','')==='Relay Sans').map(x=>[x.style,x.status])};
    });
    assert.match(probes.family,/Relay Sans/,pageName+' body should use the bundled face');
    assert.equal(probes.faces.length,2);
    assert.ok(probes.faces.every(x=>x[1]==='loaded'));
    const cdp=await context.newCDPSession(page);
    await cdp.send('DOM.enable');await cdp.send('CSS.enable');
    const {root:document}=await cdp.send('DOM.getDocument');
    for(const id of probes.ids){
      const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:document.nodeId,selector:'#font-probe-'+id});
      const {fonts}=await cdp.send('CSS.getPlatformFontsForNode',{nodeId});
      assert.ok(fonts.length>0&&fonts.every(x=>x.isCustomFont&&/^Google Sans(?:$| )/.test(x.familyName)&&x.glyphCount>0),JSON.stringify({pageName,id,fonts}));
      results.push({page:pageName,probe:id,fonts});
    }
    assert.deepEqual([...new Set(fontPaths)].sort(),Object.keys(assets).sort(),pageName+' should load both files locally');
    assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    await context.close();
  }
  // Force the local asset to fail on a fresh context. The app must remain
  // usable and select Windows' installed Segoe UI family, not a remote font.
  const fallback=[];
  for(const pageName of ['index.html','deskmate.html']){
    const context=await browser.newContext({viewport:{width:640,height:540},serviceWorkers:'block',reducedMotion:'reduce'});
    try{
      const intentionallyBlocked=[],outside=[],errors=[];
      await context.route('**/*',route=>{
        const url=new URL(route.request().url()), asset=url.pathname.slice(1);
        if(url.origin===origin){
          if(Object.hasOwn(assets,asset)){intentionallyBlocked.push(asset);return route.abort('failed');}
          return route.continue();
        }
        if(!(url.hostname==='local.adguard.org'&&['content-script','user-script'].includes(url.searchParams.get('type'))))outside.push(url.href);
        return route.abort();
      });
      if(pageName==='index.html')await context.addInitScript(installFixture);
      const page=await context.newPage();
      page.on('pageerror',err=>errors.push(err.message));
      page.on('console',msg=>{if(/content security policy|CSP/i.test(msg.text()))errors.push(msg.text());});
      await page.goto(origin+'/'+pageName,{waitUntil:'domcontentloaded'});
      if(pageName==='index.html'){
        await page.locator('#wb-panel-chat').click();
        await page.locator('#welcome-title').waitFor();
        await page.waitForFunction(()=>window.__fixture.state.dsh.ready===true);
      }
      const input=page.locator(pageName==='index.html'?'#prompt':'#desk-input');
      const text='Fallback ёлка Ёж English 123';
      await input.fill(text);
      assert.equal(await input.inputValue(),text);
      await page.evaluate(async({text,inputId})=>{
        const family=getComputedStyle(document.getElementById(inputId)).fontFamily;
        for(const style of ['normal','italic']){
          const span=document.createElement('span');
          span.id='fallback-font-'+style;
          Object.assign(span.style,{fontFamily:family,fontSize:'14px',fontWeight:'400',fontStyle:style,position:'fixed',top:'0',left:'0',zIndex:'10000'});
          span.textContent=text;
          document.body.append(span);
          await document.fonts.load(style+' 400 14px "Relay Sans"',text).catch(()=>[]);
        }
        await document.fonts.ready;
      },{text,inputId:pageName==='index.html'?'prompt':'desk-input'});
      const cdp=await context.newCDPSession(page);
      await cdp.send('DOM.enable');await cdp.send('CSS.enable');
      const {root:document}=await cdp.send('DOM.getDocument');
      for(const style of ['normal','italic']){
        const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:document.nodeId,selector:'#fallback-font-'+style});
        const {fonts}=await cdp.send('CSS.getPlatformFontsForNode',{nodeId});
        assert(fonts.length>0&&fonts.every(f=>!f.isCustomFont&&/^Segoe UI(?:$| )/i.test(f.familyName)&&f.glyphCount>0),JSON.stringify({pageName,style,fonts}));
        fallback.push({page:pageName,style,fonts});
      }
      assert.deepEqual([...new Set(intentionallyBlocked)].sort(),Object.keys(assets).sort());
      assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
    }finally{await context.close();}
  }
  console.log(JSON.stringify({passed:results.length,results,fallbackPassed:fallback.length,fallback},null,2));
}finally{
  await browser?.close();
  server.close();server.closeAllConnections();
}
