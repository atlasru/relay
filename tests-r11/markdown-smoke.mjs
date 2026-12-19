import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const base=resolve(root,'..');
const pwPath=process.argv[2]||join(base,'source','node_modules','.pnpm','playwright-core@1.61.1','node_modules','playwright-core','index.mjs');
const chrome=process.argv[3]||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const {chromium}=await import(pathToFileURL(pwPath).href);
const files=new Set(['markdown.mjs','markdown-marked.vendor.mjs','markdown-entities.vendor.mjs']);
const csp="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'none'; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'";
const server=createServer(async (req,res)=>{
  const path=req.url==='/'?'':req.url.slice(1);
  res.setHeader('Content-Security-Policy',csp);
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(!path) {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end('<!doctype html><meta charset="utf-8"><title>Relay R6 markdown fixture</title><article id="output"></article>');
  }else if(files.has(path)){
    res.setHeader('Content-Type','text/javascript; charset=utf-8');
    try{res.end(await readFile(join(root,'ui-r11',path)));}
    catch{res.statusCode=404;res.end();}
  }else{
    res.statusCode=404;
    res.end();
  }
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);}catch{}
const origin='http://127.0.0.1:'+server.address().port;
const allErrors=[], external=[], results=[];
let browser;
try{
  browser=await chromium.launch({executablePath:chrome,headless:true,
    args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check','--disable-features=OptimizationHints']});
  const context=await browser.newContext({viewport:{width:1280,height:800}});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin)return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror',err=>allErrors.push(err.message));
  page.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))allErrors.push(m.text());});
  await page.goto(origin+'/');
  await page.evaluate(async ()=>{window.fixture={md:await import('/markdown.mjs'),copies:[],opens:[]};});
  const tick=String.fromCharCode(96), fence=tick.repeat(3);
  const scope=page.locator('#output');
  async function render(input,opt={}) {
    return await page.evaluate(({input,opt})=>{
      const fixture=window.fixture;
      const before=performance.now();
      const f=fixture.md.renderMarkdown(input,{
        streaming:opt.streaming===true,
        ...(opt.inert?{}:{onCopy:async text=>{if(opt.copyFailure)throw Error('fixture clipboard unavailable');fixture.copies.push(text);}}),
        ...(opt.open?{onLink:async url=>{fixture.opens.push(url);}}:{}),
      });
      if(f.nodeType!==11)throw Error('Expected DocumentFragment');
      document.getElementById('output').replaceChildren(f);
      return performance.now()-before;
    },{input,opt});
  }

  // The actual user's regression: formatting outside, literal Markdown inside.
  const mdFile=['# Warsaw: 5-hour weather forecast','','**Location:** Warsaw, Poland','',
    '| Hour | Temp |','| --- | ---: |','| 1 | нет данных |'].join('\n');
  await render(['I can prepare a template for the file.','','**File:** '+tick+'warsaw-5-hour-weather.md'+tick,'',
    fence+'markdown',mdFile,fence,'','Ничего не выдумано.'].join('\n'));
  assert.equal(await scope.locator('strong').textContent(),'File:');
  assert.equal(await scope.locator('code.inline').textContent(),'warsaw-5-hour-weather.md');
  assert.equal(await scope.locator('.codehead span').textContent(),'markdown');
  assert.equal(await scope.locator('.codeblock pre').textContent(),mdFile);
  assert.equal(await scope.locator('table').count(),0,'fenced markdown remains code');
  await scope.getByRole('button',{name:'копировать',exact:true}).click();
  await scope.getByRole('button',{name:'скопировано',exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.fixture.copies),[mdFile]);
  results.push('Warsaw screenshot formatting + exact code copy');

  const rich=['# Заголовок','','**Жирный** и *курсив*, ~~старое~~, '+tick+'**буквально**'+tick+' &copy; &amp; &#x411;.','',
    '3. третий','   - вложенный _список_','   - второй пункт','4. четвёртый','',
    '- [x] готово','- [ ] дальше','','> Цитата','>','> > Вложенная **цитата**','',
    '| Название | Сумма |','| :--- | ---: |','| **строка** | 7 |','','---','',
    '12:00  ','смена строки'].join('\n');
  await render(rich);
  assert.equal(await scope.locator('h1').textContent(),'Заголовок');
  assert.equal(await scope.locator('p strong').first().textContent(),'Жирный');
  assert.equal(await scope.locator('p em').first().textContent(),'курсив');
  assert.equal(await scope.locator('del').textContent(),'старое');
  assert.equal(await scope.locator('code.inline').textContent(),'**буквально**');
  assert.match(await scope.textContent(),/© & Б\./);
  assert.equal(await scope.locator('ol').getAttribute('start'),'3');
  assert.equal(await scope.locator('ol li ul li').count(),2);
  assert.deepEqual(await scope.locator('.md-task-marker').allTextContents(),['☑','☐']);
  assert.equal(await scope.locator('blockquote blockquote strong').textContent(),'цитата');
  assert.equal(await scope.locator('table thead th').count(),2);
  assert.equal(await scope.locator('table tbody .md-align-right').textContent(),'7');
  assert.equal(await scope.locator('.md-table-scroll').getAttribute('tabindex'),'0');
  assert.equal(await scope.locator('hr').count(),1);
  assert.equal(await scope.locator('br').count(),1);
  results.push('GFM rich text, nested lists/quotes, tasks, aligned table, breaks & entities');

  const legit='[инструкция](https://Docs.Example.test/a?x=1&amp;y=2)';
  await render(legit);
  assert.equal(await scope.locator('a[href]').count(),0);
  assert.deepEqual(await page.evaluate(()=>window.fixture.copies),[mdFile]);
  await scope.getByRole('button',{name:'инструкция'}).click();
  assert.deepEqual(await page.evaluate(()=>window.fixture.copies),
    [mdFile,'https://docs.example.test/a?x=1&y=2']);
  await render(legit,{open:true});
  assert.deepEqual(await page.evaluate(()=>window.fixture.opens),[]);
  await scope.getByRole('button',{name:'инструкция'}).click();
  assert.deepEqual(await page.evaluate(()=>window.fixture.opens),['https://docs.example.test/a?x=1&y=2']);
  assert.equal(page.url(),origin+'/');
  await render(legit,{inert:true});
  assert.equal(await scope.locator('button').count(),0);
  assert.equal(await scope.locator('.md-link-inert').textContent(),'инструкция');
  results.push('link actions are click-only, canonical, copy-only by default');

  const rejected=['javascript:0','java&#x73;cript:0','data:text/plain,fixture','file:///C:/fixture',
    '//relative.example.test','https:opaque.example.test','https://user@docs.example.test',
    'https://user:pass@docs.example.test/a','https://@docs.example.test/a',
    'https:\\\\docs.example.test','http://docs.example.test/\u202e','http://docs.example.test/\u200b',
    'https://docs.example.test/a\u0009b','https://docs.example.test/&Tab;x'];
  assert.equal(await page.evaluate(x=>x.every(s=>window.fixture.md.markdownHttpUrl(s)===null),rejected),true);
  const unsafe=['[unsafe](javascript:0) [entity](java&#115;cript:0) [file](file:///C:/fixture) [scheme-less](//outside.example.test)',
    '',
    '![external image](https://images.example.test/pixel)',
    '',
    '<img src="https://images.example.test/x"> <script type="application/json">{"fixture":true}</script>',
    '',
    '<a href="https://anchors.example.test/a">HTML label</a>',
    '',
    fence+'html','<iframe src="https://frames.example.test/"></iframe>',fence].join('\n');
  await render(unsafe,{open:true});
  assert.equal(await scope.locator('img,iframe,script,style,a,object,form,input').count(),0);
  assert.equal(await scope.locator('button.md-link').count(),0);
  assert.match(await scope.textContent(),/\[изображение: external image\]/);
  assert.match(await scope.textContent(),/<img src=/);
  assert.deepEqual(external,[]);
  results.push('raw HTML/images/rejected URLs remain inert under CSP');

  const code='const k = "тест"; // marker\nconst n = 5;';
  await render(['**Файл:**','',fence+'js',code].join('\n'),{streaming:true});
  assert.equal(await scope.locator('strong').textContent(),'Файл:');
  assert.equal(await scope.locator('.md-code-pending pre').textContent(),code);
  assert.equal(await scope.locator('.md-code-pending button').isDisabled(),true);
  assert.equal(await scope.locator('.syntax-keyword').count(),0);
  await render(['**Файл:**','',fence+'js',code,fence].join('\n'));
  assert.equal(await scope.locator('.md-code-pending').count(),0);
  assert.equal(await scope.locator('.codeblock pre').textContent(),code);
  assert.equal(await scope.locator('.syntax-keyword').first().textContent(),'const');
  assert.equal(await scope.locator('.syntax-string').textContent(),'"тест"');
  assert.equal(await scope.locator('.syntax-number').textContent(),'5');
  assert.equal(await scope.locator('.syntax-comment').textContent(),'// marker');
  await render('**Фа',{streaming:true});
  assert.equal(await scope.textContent(),'**Фа');
  await render('**Файл:**',{streaming:true});
  assert.equal(await scope.locator('strong').textContent(),'Файл:');
  await render(['~~~bash','echo hello','~~~~',''].join('\n'),{streaming:true});
  assert.equal(await scope.locator('.md-code-pending').count(),0);
  results.push('unfinished formatting/fences survive streaming; stable code gets syntax');

  await render([fence,'тест',fence].join('\n'),{copyFailure:true});
  await scope.getByRole('button',{name:'копировать'}).click();
  await scope.getByRole('button',{name:'выдели код для копирования'}).waitFor();
  assert.equal(await scope.locator('pre').textContent(),'тест');
  results.push('clipboard failure feedback, selectable source retained');

  const fields=Array.from({length:8},(_,i)=>'Колонка '+i);
  const rows=Array.from({length:240},(_,i)=>'| '+fields.map((_,j)=>i+':'+j).join(' | ')+' |');
  const tableMs=await render(['| '+fields.join(' | ')+' |','| '+fields.map(()=>'---').join(' | ')+' |',...rows].join('\n'));
  assert.equal(await scope.locator('tbody tr').count(),240);
  assert.equal(await scope.locator('tbody tr:last-child td:last-child').textContent(),'239:7');
  const large='*'.repeat(241_000);
  await render(large);
  assert.equal(await scope.locator('p.md-plain').textContent(),large);
  assert.equal(await scope.locator('strong').count(),0);
  assert.deepEqual(external,[]);
  assert.deepEqual(allErrors,[]);
  results.push('240×8 table and oversized text fallback; no CSP/runtime/network errors');
  console.log(JSON.stringify({passed:results.length,tableMs:Math.round(tableMs),results},null,2));
}finally{
  await browser?.close();
  await new Promise(r=>server.close(r));
}
