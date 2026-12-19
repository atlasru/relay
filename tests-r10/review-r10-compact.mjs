// Independent browser review of actual R10 compact renderer. All native calls are inert fixtures.
// node tests-r10/review-r10-desk-unified.mjs <r4-native root> <Playwright index.mjs>
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=process.argv[2],pw=process.argv[3];
const types={mjs:'text/javascript',js:'text/javascript',css:'text/css',html:'text/html',png:'image/png',svg:'image/svg+xml'};
const files=new Set((await readdir(join(root,'ui-r10'))).filter(x=>/^[a-z0-9._-]+\.(?:mjs|js|css|html|png|svg)$/iu.test(x)));
const srv=createServer(async(req,res)=>{
 const path=req.url==='/'?'deskmate.html':req.url?.slice(1);
 if(req.method!=='GET'||!files.has(path)){res.writeHead(404);return res.end();}
 try{res.writeHead(200,{'content-type':types[path.split('.').at(-1)],'cache-control':'no-store'});res.end(await readFile(join(root,'ui-r10',path)));}
 catch{res.destroy();}
});
srv.listen(0,'127.0.0.1');await once(srv,'listening');
const origin='http://127.0.0.1:'+srv.address().port;
const out=join(root,'tests-r10','review-r10-screens');await mkdir(out,{recursive:true});
const {chromium}=await import(pathToFileURL(pw).href);
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
 args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const checks=[],errors=[],outside=[];
function check(test){checks.push(test);console.log('PASS '+test)}
function instrument(){
 const calls=[],callbacks=new Map(),grants=new Map();
 const canvas=document.createElement('canvas');
 canvas.width=260;canvas.height=150;
 const g=canvas.getContext('2d');g.fillStyle='#27405c';g.fillRect(0,0,260,150);
 g.fillStyle='#e1f0ff';g.font='14px sans-serif';g.fillText('Synthetic preview only',18,26);
 const preview={mediaType:'image/jpeg',dataUrl:canvas.toDataURL('image/jpeg',.8)};
 const rows=[{id:'fixture-safe',label:'Owned fixture vision',source:'local',destination:'http://127.0.0.1:6001/v1/chat/completions',local:true,ready:true,busy:false},
   {id:'fixture-busy',label:'Busy fixture vision',source:'local',destination:'http://127.0.0.1:6002/v1/chat/completions',local:true,ready:true,busy:true},
   {id:'fixture-off',label:'Stopped fixture',source:'local',destination:'http://127.0.0.1:6003/v1/chat/completions',local:true,ready:false,busy:false},
   {id:'fixture-remote',label:'Forged remote vision',source:'local',destination:'https://example.invalid/v1/chat/completions',local:true,ready:true,busy:false}];

 let count=0,voiceID=0;
 const pendingVoice=new Map();
 const ge=navigator.mediaDevices?.getUserMedia;
 if(ge)navigator.mediaDevices.getUserMedia=()=>{calls.push(['FORBIDDEN_BROWSER_MIC',{}]);throw Error('Browser microphone forbidden in fixture')};
 window.__review={calls,rows,preview,pendingVoice,finishVoice:(id,text)=>{pendingVoice.get(id)?.(text);pendingVoice.delete(id);},
   receive:(name,x)=>callbacks.get(name)?.({payload:x})};
 window.__TAURI__={
  event:{async listen(name,handler){callbacks.set(name,handler);return ()=>callbacks.delete(name);}},
  core:{async invoke(name,a={}){
   calls.push([name,a]);

   if(name==='deskmate_action')return true;
   if(name==='deskmate_layout'){
    if(!['quick','ask','visual'].includes(a.stage))throw Error('Invalid native R10 stage '+a.stage);
    await window.__reviewResize(a);
    return true;
   }
   if(name==='deskmate_image')return 'C:\\fixture\\fake.png';
   if(name==='deskmate_visual'){
    const {method,params}=a;
    if(method==='status')return {ready:true,busy:false};
    if(method==='targets')return {targets:[{app:'selected-window',label:'Synthetic test app only'}]};
    if(method==='visionModels')return {models:rows};
    if(method==='stop'){grants.clear();return {stopping:true};}
    if(method==='prepare'){
      const model=rows.find(x=>x.id===params.localModelID);
      if(!model?.ready||model.busy||params.endpoint||params.model||params.apiKey||params.nativeApproved)
        throw Error('Invalid fixture vision lease');
      if(params.source!=='window'||params.app!=='selected-window')throw Error('Invalid fixture window scope');
      const id='approval-'+(++count);
      grants.set(id,{stage:'prepare',params});
      return {consentId:id,source:'window',target:'Synthetic test app only',model:model.label,destination:model.destination,seconds:60};
    }
   }
   if(name==='review_freefall'){
    const x=grants.get(a.consentId);if(x?.stage!=='prepare')throw Error('No prepared fixture');
    x.stage='review';return {status:'review',expiresInMs:110000,preview};
   }
   if(name==='confirm_freefall'){
    const x=grants.get(a.consentId);if(x?.stage!=='review')throw Error('No reviewed fixture');
    grants.delete(a.consentId);
    return {status:'done',detail:'fixture only',steps:[{title:'Синтетическая кнопка',instruction:'Проверь <script>inert()</script>',target:{x:.31,y:.34}}]};
   }

   if(name==='deskmate_voice_status')return {available:true,recordLimitMs:20000,languages:['auto','ru','en']};
   if(name==='deskmate_voice_start')return {id:++voiceID,recordLimitMs:20000};
   if(name==='deskmate_voice_finish')return await new Promise(r=>pendingVoice.set(a.id,r));
   if(name==='deskmate_voice_cancel')return;

   throw Error('Unexpected command '+name);
  }}
 };
}
async function open(){
 const c=await browser.newContext({viewport:{width:342,height:112},deviceScaleFactor:1.25,reducedMotion:'reduce',serviceWorkers:'block'});
 c.setDefaultTimeout(10000);
 await c.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.origin===origin||u.protocol==='data:')return r.continue();
  if(u.origin!=='http://local.adguard.org')outside.push(u.href);
  return r.abort('blockedbyclient');
 });
 await c.addInitScript(instrument);
 const p=await c.newPage();
 let resize=Promise.resolve();
 await p.exposeFunction('__reviewResize',a=>{
  const next=a.stage==='visual'?{width:574,height:595}:a.stage==='ask'?{width:342,height:Math.max(112,Math.min(332,Number(a.height)||218))}:{width:342,height:112};
  resize=resize.catch(()=>{}).then(async()=>{const old=p.viewportSize();if(old.width!==next.width||old.height!==next.height)await p.setViewportSize(next)});
  return resize;
 });
 p.on('pageerror',e=>errors.push(String(e)));
 p.on('console',m=>{if(/Content Security Policy|Refused to/i.test(m.text()))errors.push(m.text())});
 await p.goto(origin+'/deskmate.html',{waitUntil:'domcontentloaded'});
 await p.waitForFunction(()=>window.__review.calls.some(([k,a])=>k==='deskmate_action'&&a.action==='ready'));
 const receive=d=>p.evaluate(d=>window.__review.receive('deskmate-state',d),d);
 await receive({theme:'dark',context:41,mayAsk:true,phase:'idle',model:'Ready text fixture',currentProvider:'OpenAI'});
 return {c,p,receive};
}
const id=(p,x)=>p.locator('#'+x);
const log=p=>p.evaluate(()=>window.__review.calls);
const asks=l=>l.filter(([k,a])=>k==='deskmate_action'&&a.action==='ask').map(([,a])=>a);
const vis=(l,method)=>l.filter(([k,a])=>k==='deskmate_visual'&&a.method===method).map(([,a])=>a.params);
const submit=async(p,text)=>{await id(p,'desk-input').fill(text);await id(p,'desk-input').press('Enter');};
try{

 const {p,c,receive}=await open();
 const geometry=await p.evaluate(()=>{
   const size=el=>{const r=el.getBoundingClientRect();return {width:r.width,height:r.height,top:r.top,left:r.left,bottom:r.bottom,right:r.right}};
   const root=document.querySelector('#desk-main'), prompt=document.querySelector('#desk-input'), pet=document.querySelector('#pet');
   return {viewport:[innerWidth,innerHeight],root:size(root),prompt:size(prompt),pet:size(pet),
     focused:document.activeElement===prompt,horizontalScroll:document.documentElement.scrollWidth>innerWidth,
     verticalScroll:document.documentElement.scrollHeight>innerHeight+1,background:getComputedStyle(document.body).backgroundColor}
 });
 assert.deepEqual(geometry.viewport,[342,112]);
 assert(geometry.focused);
 assert(!geometry.horizontalScroll&&!geometry.verticalScroll,JSON.stringify(geometry));
 assert.equal(geometry.background,'rgba(0, 0, 0, 0)');
 assert(geometry.pet.width>=30&&geometry.pet.height>=28&&geometry.pet.right<=342,JSON.stringify(geometry));
 assert(geometry.prompt.width>=120&&geometry.prompt.height>=24&&geometry.prompt.right<=342&&geometry.prompt.bottom<=112,JSON.stringify(geometry));
 assert.equal(await id(p,'desk-screen').isVisible(),false);
 assert.equal(await id(p,'desk-result').isVisible(),false);
 assert.equal(await id(p,'desk-choice').isVisible(),false);
 const startup=await log(p);
 assert(!startup.some(([n,a])=>n==='deskmate_layout'&&a.stage!=='quick'));
 assert(!startup.some(([n,a])=>n==='deskmate_action'&&['ask','model','agent','fullscreen'].includes(a.action)));
 assert.equal(vis(startup,'visionModels').length,0);
 // Synthetic wallpaper purely to review contrast; never capture open user windows.
 await p.evaluate(()=>{document.documentElement.style.background='radial-gradient(ellipse at 98% 20%, #407f9b, transparent 66%), linear-gradient(135deg,#172434 8%,#223d58 56%,#3d6e78 99%)'});
 await p.screenshot({path:join(out,'relay-r10-quick-over-test-wallpaper.png'),animations:'disabled'});
 await p.evaluate(()=>{document.documentElement.style.background=''});
 await p.screenshot({path:join(out,'relay-r10-quick-alpha.png'),animations:'disabled',omitBackground:true});
 check('Compact startup footprint 342×112 DIP at 125%, mascot + autofocus one-line composer, no scroll, no unsolicited opens or model/media/private actions.');
 

 // Existing DeskMate mascot is the contextual affordance; advanced actions
 // never occupy the first-open headline, strip, or footer.
 await id(p,'pet').click();
 await id(p,'desk-menu').waitFor({state:'visible'});
 assert.equal(await id(p,'pet').getAttribute('aria-expanded'),'true');
 for(const name of ['desk-model','desk-window','desk-project','desk-close'])
   assert.equal(await id(p,name).isVisible(),true,name);

 await id(p,'desk-model').press('ArrowDown');
 assert.equal(await id(p,'desk-window').evaluate(x=>document.activeElement===x),true);
 await id(p,'desk-window').press('ArrowUp');
 assert.equal(await id(p,'desk-model').evaluate(x=>document.activeElement===x),true);
 const disclosure=await log(p);
 assert(!disclosure.some(([n,a])=>n==='deskmate_action'&&['model','agent','ask'].includes(a.action)));
 assert.equal(vis(disclosure,'targets').length,0);
 await p.keyboard.press('Escape');
 await id(p,'desk-menu').waitFor({state:'hidden'});
 await p.waitForFunction(()=>innerWidth===342&&innerHeight===112);
 assert.equal(await id(p,'pet').getAttribute('aria-expanded'),'false');
 check('Mascot opens keyboard-dismissable contextual controls, not a large startup window or automatic action.');
 assert.equal(vis(await log(p),'targets').length,0);

 await receive({theme:'dark',context:41,phase:'error',mayAsk:false,model:'Ready text fixture',currentProvider:'OpenAI',message:'Тестовая модель сейчас недоступна.'});
 await p.waitForFunction(()=>document.querySelector('#desk-main')?.dataset.stage==='ask');
 assert.equal(await id(p,'desk-notice').innerText(),'Тестовая модель сейчас недоступна.');
 await receive({theme:'dark',context:41,phase:'idle',mayAsk:true,model:'Ready text fixture',currentProvider:'OpenAI'});
 await p.waitForFunction(()=>document.querySelector('#desk-main')?.dataset.stage==='quick');
 assert.equal(await id(p,'desk-notice').isVisible(),false);
 check('Error/voice-style notice uses the uncut ask region, then restores default quick clipping contract.');
 assert.equal(asks(await log(p)).length,0);

 await p.waitForFunction(()=>document.querySelector('#desk-mic')?.dataset.available==='true');
 const initialVoice=await log(p);
 assert.equal(initialVoice.filter(([n])=>n==='deskmate_voice_status').length,1);
 assert(!initialVoice.some(([n])=>n==='deskmate_voice_start'||n==='FORBIDDEN_BROWSER_MIC'));
 await id(p,'desk-input').fill('Черновик:');
 await id(p,'desk-input').evaluate(el=>el.setSelectionRange(el.value.length,el.value.length));
 // DOM .click() is not an explicit trusted activation.
 await id(p,'desk-mic').evaluate(el=>el.click());
 assert(!(await log(p)).some(([n])=>n==='deskmate_voice_start'));
 await id(p,'desk-mic').click();
 await p.waitForFunction(()=>document.querySelector('#desk-mic')?.dataset.phase==='recording');
 assert.equal(await id(p,'desk-mic').getAttribute('aria-pressed'),'true');
 assert.deepEqual((await log(p)).filter(([n])=>n==='deskmate_voice_start').map(([,a])=>a),[{language:'auto'}]);
 assert.equal(await id(p,'desk-send').isEnabled(),false);
 await id(p,'desk-mic').click();
 await p.waitForFunction(()=>window.__review.pendingVoice.has(1));
 await p.evaluate(()=>window.__review.finishVoice(1,'Посмотри на моём экране\u202E'));
 await p.waitForFunction(()=>document.querySelector('#desk-input')?.value==='Черновик: Посмотри на моём экране');
 assert.equal(await id(p,'desk-input').isEnabled(),true);
 const afterVoice=await log(p);
 assert.equal(asks(afterVoice).length,0);
 assert.equal(vis(afterVoice,'targets').length,0);
 assert.equal(vis(afterVoice,'prepare').length,0);
 assert.equal(afterVoice.filter(([n])=>n==='confirm_freefall'||n==='FORBIDDEN_BROWSER_MIC').length,0);
 await id(p,'desk-input').fill('Оставь этот текст');
 await id(p,'desk-mic').click();
 await p.waitForFunction(()=>document.querySelector('#desk-mic')?.dataset.phase==='recording');
 await id(p,'desk-mic').click();
 await p.waitForFunction(()=>window.__review.pendingVoice.has(2));
 await p.keyboard.press('Escape');
 await p.waitForFunction(()=>window.__review.calls.some(([n,a])=>n==='deskmate_voice_cancel'&&a.id===2));
 await p.evaluate(()=>window.__review.finishVoice(2,'Поздний результат отменённой записи'));
 assert.equal(await id(p,'desk-input').inputValue(),'Оставь этот текст');
 assert(!(await log(p)).some(([n,a])=>n==='deskmate_action'&&a.action==='close'));
 check('Voice probes without capture, only trusted explicit mic click; text is editable and never autosent, late cancelled transcript ignored.');
 await id(p,'desk-input').fill('Посмотри на моём экране, где настройки');
 assert.equal(vis(await log(p),'targets').length,0,'typing triggers even scope enumeration');
 await id(p,'desk-input').press('Enter');
 await id(p,'desk-screen').waitFor({state:'visible'});
 await p.waitForFunction(()=>innerWidth===574&&innerHeight===595);
 await id(p,'ds-window').locator('option[value=selected-window]').waitFor({state:'attached'});
 assert.equal(asks(await log(p)).length,0);
 assert.equal(vis(await log(p),'prepare').length,0);
 assert.equal((await log(p)).some(([name])=>name==='review_freefall'||name==='confirm_freefall'),false);
 const names=await id(p,'ds-model').locator('option').allTextContents();
 assert(names.some(x=>x==='Owned fixture vision')&&names.some(x=>x.includes('Busy fixture vision')&&x.includes('занята')));
 assert(!names.some(x=>/Stopped fixture|Forged remote vision/.test(x)));
 assert(names.some(x=>x==='Свой vision API'));
 await id(p,'ds-window').selectOption('selected-window');
 await id(p,'ds-model').selectOption('model:fixture-busy');
 assert.equal(await id(p,'ds-preview').isEnabled(),false);
 await id(p,'ds-model').selectOption('model:fixture-safe');
 await id(p,'ds-preview').click();
 await id(p,'ds-review').waitFor({state:'visible'});
 const first=vis(await log(p),'prepare').at(-1);
 assert.deepEqual(first,{source:'window',app:'selected-window',localModelID:'fixture-safe',prompt:'Посмотри на моём экране, где настройки'});
 assert.equal((await log(p)).some(([name])=>name==='confirm_freefall'),false);
 assert.match(await id(p,'ds-recipient').innerText(),/Owned fixture vision.*127\.0\.0\.1:6001/u);
 await id(p,'ds-discard').click();
 await id(p,'ds-setup').waitFor({state:'visible'});
 assert.equal((await log(p)).some(([name])=>name==='confirm_freefall'),false);
 await id(p,'ds-preview').click();
 await id(p,'ds-review').waitFor({state:'visible'});
 const exactFrame=await id(p,'ds-preview-image').getAttribute('src');
 await id(p,'ds-send').click();
 await id(p,'ds-guide').waitFor({state:'visible'});
 assert.equal(await id(p,'ds-guide-image').getAttribute('src'),exactFrame);
 assert.equal(await id(p,'ds-steps').locator('script').count(),0);
 assert.deepEqual((await log(p)).filter(([name])=>name==='confirm_freefall').map(([,a])=>a),[{consentId:'approval-2'}]);
 await id(p,'ds-steps').getByRole('button',{name:'Показать на кадре'}).click();
 assert.equal(await id(p,'ds-marker').evaluate(x=>[x.style.left,x.style.top].join(';')),'31%;34%');

 const bounds=await p.evaluate(async()=>{
   const img=document.querySelector('#ds-guide-image'),point=document.querySelector('#ds-marker');
   await img.decode();
   const a=img.getBoundingClientRect(),b=point.getBoundingClientRect();
   return {dw:a.width,dx:Math.abs((b.x+b.width/2)-(a.x+a.width*.31)),dy:Math.abs((b.y+b.height/2)-(a.y+a.height*.34))};
 });
 assert(bounds.dw>100&&bounds.dx<2&&bounds.dy<2,JSON.stringify(bounds));

 check('Explicit visual text routes inline with no capture/upload until choice and second approval; only real ready vision rows; frozen image and inert exact marker.');
 await id(p,'ds-back').click();
 await id(p,'desk-screen').waitFor({state:'hidden'});
 await p.waitForFunction(()=>innerWidth===342&&innerHeight===112);
 assert.equal(await id(p,'desk-input').evaluate(x=>document.activeElement===x),true);

 const heldDraft=await id(p,'desk-input').inputValue();
 await id(p,'desk-input').press('Enter');
 await id(p,'desk-screen').waitFor({state:'visible'});
 await p.evaluate(()=>window.__review.receive('deskmate-surface',{stage:'quick'}));
 await id(p,'desk-screen').waitFor({state:'hidden'});
 await p.waitForFunction(()=>innerWidth===342&&innerHeight===112);
 assert.equal(await id(p,'desk-input').inputValue(),heldDraft);
 assert.equal((await log(p)).filter(([n])=>n==='confirm_freefall').length,1);
 check('Native reopen/surface reset closes the expanded visual lane without sending, preserves the draft and returns to compact geometry.');
 const targetCount=vis(await log(p),'targets').length;
 await submit(p,'Куда тут нажать?');
 await id(p,'desk-choice').waitFor({state:'visible'});
 await p.waitForFunction(()=>innerWidth===342&&innerHeight>112&&innerHeight<=332);
 const beforeAmbiguous=await log(p);
 assert.equal(vis(beforeAmbiguous,'targets').length,targetCount);
 assert.equal(asks(beforeAmbiguous).length,0);
 await id(p,'desk-choice-text').click();
 await p.waitForFunction(()=>window.__review.calls.some(([n,a])=>n==='deskmate_action'&&a.action==='ask'));
 assert.deepEqual(asks(await log(p)),[{action:'ask',text:'Куда тут нажать?',context:41}]);
 check('Ambiguous request asks once, with no metadata/model until user picks text or visual.');
 await receive({theme:'light',context:41,phase:'done',mayAsk:true,model:'Ready text fixture',replyModel:'Ready text fixture',response:'Fixture <script>inert()</script>',submitted:true,canOpen:true});
 await id(p,'desk-result').waitFor({state:'visible'});
 await p.waitForFunction(()=>innerWidth===342&&innerHeight>112&&innerHeight<=332);

 assert.equal(await id(p,'desk-response').locator('script').count(),0);
 assert.equal(await p.locator('html').getAttribute('data-theme'),'light');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal(await p.evaluate(()=>document.getAnimations().length),0);

 check('Compact response expands only vertically and on demand; inert response; light mode and system reduced-motion no animation.');
 await receive({theme:'light',context:41,phase:'done',mayAsk:true,model:'Ready text fixture',replyModel:'Пример ответа',response:'Чтобы вернуть обычный масштаб, нажми **Ctrl+0**.',submitted:true,canOpen:true});

 await p.getByText('Ctrl+0',{exact:true}).waitFor();
 await p.waitForFunction(()=>document.querySelector('#desk-capsule').getBoundingClientRect().bottom<=innerHeight-1
    &&document.documentElement.scrollHeight<=innerHeight+1);
 await p.screenshot({path:join(out,'relay-r10-answer-light.png'),animations:'disabled'});
 const resizeCalls=(await log(p)).filter(([n])=>n==='deskmate_layout').map(([,a])=>a);
 assert(resizeCalls.some(x=>x.stage==='visual')&&resizeCalls.some(x=>x.stage==='ask')&&resizeCalls.some(x=>x.stage==='quick'));
 assert(resizeCalls.length<=28,'layout oscillation '+JSON.stringify(resizeCalls));
 await p.keyboard.press('Control+Shift+Space');
 await p.waitForFunction(()=>window.__review.calls.some(([n,a])=>n==='deskmate_action'&&a.action==='close'));
 check('Ctrl+Shift+Space keyboard path closes the compact popup; native global registration not exercised by this browser test.');
 await c.close();
 assert.deepEqual(errors,[]);
 assert.deepEqual(outside,[]);
 console.log(JSON.stringify({checks,errors,outside}));
}finally{await browser.close();srv.closeAllConnections();srv.close();}
