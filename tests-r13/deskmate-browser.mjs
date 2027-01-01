import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {installFixture} from './ui-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const target=process.argv[4]?path.resolve(process.argv[4]):path.join(root,'tests-r13','ui-capture');
const allowed=new Set(['fonts.css','fonts/GoogleSans.woff2','fonts/GoogleSans-Italic.woff2','index.html','deskmate.html','styles.css','desktop-theme.css','workspace.css','workspace-explorer.css','workspace-chrome.css','workspace-explorer.mjs','workspace.mjs','workspace-core.mjs','workspace-editor.mjs','workspace-editor.css','workspace-codemirror.vendor.mjs','workspace-panes.mjs','effort.css','effort.mjs','settings.css','settings.mjs','deskmate.css','desk-voice.css','deskmate-freefall.css','app.js','projects.mjs','project.css','deskmate.mjs',
  'desk-copy.mjs','i18n.mjs','desk-workflow.mjs','desk-intent.mjs','desk-screen.mjs','desk-voice.mjs','catalog.mjs','dom.mjs','icons.mjs',
  'orca-shape.mjs','orca-art.mjs','orca-intro.mjs','live.mjs','model.mjs','freefall.mjs','markdown.mjs',
  'markdown-marked.vendor.mjs','markdown-entities.vendor.mjs']);
const mime={'.woff2':'font/woff2','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8'};
const server=createServer(async(req,res)=>{
  const name=req.url==='/'?'index.html':req.url.slice(1);
  if(!allowed.has(name)){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'content-type':mime[path.extname(name)],'cache-control':'no-store'});
  try{res.end(await readFile(path.join(root,'ui-r13',name)));}
  catch{res.end();}
});
await new Promise((ok,error)=>{server.listen(0,'127.0.0.1',ok);server.once('error',error);});
const base='http://127.0.0.1:'+server.address().port;
const {chromium}=await import(pathToFileURL(path.resolve(process.argv[2])).href);
let browser;
const errors=[],outside=[],groups=[];
const pass=name=>{groups.push(name);console.log('PASS '+name);};

function connectSim(testFixture) {
  const channel=new BroadcastChannel('desk-r12-native-fixture');
  if(location.pathname==='/deskmate.html'){
    const listeners=new Map();
    const ff={calls:[],prepared:null,reviewed:null,sourceChosen:false,denyReview:false,delayReview:0,seq:0,externalAllowed:false,material:'panel-glass'};
    window.__deskFixture=ff;
    ff.reopen=()=>listeners.get('deskmate-surface')?.({payload:{stage:'quick'}});
    function fixtureImage(){
      const canvas=document.createElement('canvas');canvas.width=720;canvas.height=390;
      const c=canvas.getContext('2d');
      c.fillStyle='#f7f8fa';c.fillRect(0,0,720,390);
      c.fillStyle='#e8edf4';c.fillRect(0,0,720,46);
      c.fillStyle='#263347';c.font='bold 17px Segoe UI';c.fillText('Настройки редактора',21,29);
      c.font='15px Segoe UI';c.fillText('Общие',31,91);c.fillText('Расширения',31,180);
      c.fillStyle='#d8e8ff';c.fillRect(18,111,205,45);
      c.fillStyle='#0a4a95';c.fillText('Оформление',31,139);
      c.fillStyle='#fff';c.fillRect(247,65,444,304);
      c.fillStyle='#304057';c.fillText('Текст',271,105);c.fillText('Размер шрифта',271,170);c.fillText('Межстрочный интервал',271,236);
      c.fillStyle='#edf0f5';c.fillRect(490,144,163,42);c.fillRect(490,208,163,42);
      c.fillStyle='#304057';c.fillText('14 px',510,169);c.fillText('1.5',510,235);
      return canvas.toDataURL('image/jpeg',.80);
    }
    channel.onmessage=e=>{if(e.data.direction==='state')listeners.get('deskmate-state')?.({payload:e.data.payload});};
    window.__TAURI__={
      event:{async listen(k,f){listeners.set(k,f);return()=>listeners.delete(k);}},
      core:{async invoke(command,args){
        ff.calls.push([command,args]);
        if(command==='deskmate_action'){
          if(args.action==='close'){channel.postMessage({direction:'action',payload:{action:'closed'}});return;}
          if(args.action!=='painted')channel.postMessage({direction:'action',payload:args});
          return true;
        }
        if(command==='deskmate_layout'){
          if(!['quick','ask','visual'].includes(args.stage))throw Error('Native layout contract refused '+args.stage);
          if(args.stage==='ask'&&(!Number.isFinite(args.height)||args.height<112||args.height>332))throw Error('Invalid requested height');
          ff.geometry=args.stage==='visual'?{width:574,height:595}:args.stage==='quick'?{width:342,height:112}:{width:342,height:args.height};
          ff.stage=args.stage;return {material:ff.material};
        }
        if(command==='deskmate_image'){ff.sourceChosen=true;return 'C:\\relay-qa\\editor.png';}
        if(command==='deskmate_voice_status')return {available:true,recordLimitMs:20000,languages:['auto','ru','en']};
        if(command==='deskmate_voice_start'){ff.voice=19;return {id:ff.voice,recordLimitMs:20000};}
        if(command==='deskmate_voice_finish'){
          if(args.id!==ff.voice)throw Error('Нет этой записи');
          ff.voice=null;return 'Глянь в этом окне, где настройки шрифта?';
        }
        if(command==='deskmate_voice_cancel')return {status:'cancelled'};
        if(command==='deskmate_visual') {
          const {method,params}=args;
          if(method==='status')return {ready:true};
          if(method==='targets')return {targets:[{app:'window-fixture-1',label:'Редактор · тестовое окно'}]};
          if(method==='visionModels')return {models:[
            {id:'fixture-running-gguf',label:'Qwen2.5-VL · GGUF',source:'local',local:true,ready:true,busy:false,destination:'http://127.0.0.1:40982/v1/chat/completions'},
            {id:'never-vision',label:'Не показывать текстовую',source:'remote',local:false,ready:true,destination:'https://example.invalid/v1/chat/completions'}
          ]};
          if(method==='stop'){ff.prepared=null;ff.reviewed=null;return {stopping:true};}
          if(method==='checkModel'){return {connected:true,models:['explicit-vision-fixture']};}
          if(method==='prepare'){
            if(params.source==='window'&&params.app!=='window-fixture-1'||params.source==='file'&&(!ff.sourceChosen||params.imagePath!=='C:\\relay-qa\\editor.png'))
              throw Error('Not a selected source');
            if(!params.prompt)throw Error('Missing prompt');
            const local=params.localModelID==='fixture-running-gguf';
            if(!local&&(!ff.externalAllowed||params.endpoint!=='https://example.test/v1'||params.model!=='explicit-vision-fixture'))
              throw Error('Not an eligible model');
            if(local&&('endpoint' in params||'apiKey' in params||'model' in params))throw Error('Mixed local/remote credentials');
            ff.prepared={id:'exact-'+(++ff.seq),args:params};
            return {consentId:ff.prepared.id,model:local?'Qwen2.5-VL · GGUF':'Explicit vision fixture',
              destination:local?'http://127.0.0.1:40982/v1/chat/completions':params.endpoint+'/chat/completions'};
          }
        }
        if(command==='review_freefall'){
          const grant=ff.prepared;
          if(args.consentId!==grant?.id)throw Error('No exact selected source');
          if(ff.delayReview)await new Promise(r=>setTimeout(r,ff.delayReview));
          if(ff.denyReview||ff.prepared!==grant){
            ff.denyReview=false;return {status:'cancelled'};
          }
          ff.reviewed={id:grant.id,dataUrl:fixtureImage()};
          return {status:'review',preview:{mediaType:'image/jpeg',dataUrl:ff.reviewed.dataUrl},expiresInMs:100_000};
        }
        if(command==='confirm_freefall'){
          const review=ff.reviewed;
          if(args.consentId!==review?.id)throw Error('No reviewed frame');
          ff.prepared=null;ff.reviewed=null;
          return {status:'done',steps:[
            {title:'Открой оформление',instruction:'В боковом меню выбери «Оформление».',target:{x:.204,y:.345}},
            {title:'Измени шрифт',instruction:'В разделе «Текст» выбери размер шрифта.'}
          ]};
        }
        throw Error('Unsupported desk invoke '+command);
      }}
    };return;
  }
  testFixture();
  const previous=window.__TAURI__.core.invoke,originalListen=window.__TAURI__.event.listen;
  let listener;
  window.__TAURI__.event.listen=async(k,f)=>{
    if(k==='deskmate-action'){listener=f;return()=>{listener=undefined;};}
    return originalListen(k,f);
  };
  channel.onmessage=e=>{if(e.data.direction==='action')listener?.({payload:e.data.payload});};
  window.__TAURI__.core.invoke=async(command,args)=>{
    if(command==='deskmate_publish'){channel.postMessage({direction:'state',payload:args.payload});return null;}
    if(command==='engine_call'&&args?.engine==='dsh'&&args.method==='providers'){
      const rows=await previous(command,args);
      return [...rows,{id:'dsh-secondary',name:'Alternate',connected:true,models:[{id:'other-id',name:'Модель B',providerID:'dsh-secondary'}]}];
    }
    if(command==='engine_call'&&args?.engine==='dsh'&&args.method==='prompt'){
      const {sessionID}=args.params;const f=window.__fixture;
      f.calls.push([command,args]);
      const old=f.state.dsh.messages[sessionID]||[];
      f.state.dsh.messages[sessionID]=[...old,{id:'u-'+old.length,role:'user',text:args.params.text}];
      setTimeout(()=>f.emit('dsh','text',{sessionID,messageID:'desk-reply',delta:'Нажми **Ctrl+Shift+Пробел**.'}),130);
      setTimeout(()=>{
        f.state.dsh.messages[sessionID].push({id:'desk-reply',role:'assistant',text:'Нажми **Ctrl+Shift+Пробел**. Если Relay открыт, DeskMate появится поверх текущего окна.'});
        f.emit('dsh','idle',{sessionID});
      },780);
      return {accepted:true};
    }
    return previous(command,args);
  };
}
function errorsFor(page){
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(/Content Security Policy|Refused to/i.test(msg.text()))errors.push(msg.text());});
  page.on('requestfailed',req=>{
    const url=new URL(req.url());
    if(url.origin==='http://local.adguard.org'&&url.pathname==='/'&&['content-script','user-script'].includes(url.searchParams.get('type')))return;
    errors.push(req.failure()?.errorText+' '+url.origin+url.pathname);
  });
}
const click=(p,id)=>p.locator('#'+id).click();
const calls=(p,command,method)=>p.evaluate(([c,m])=>window.__deskFixture.calls.filter(([k,a])=>k===c&&(!m||a?.method===m)),[command,method]);
const shot=(p,name)=>p.screenshot({path:path.join(target,'relay-r12-'+name+'.png'),omitBackground:true,animations:'disabled'});
const fit=async(p,stage)=>{
  const handle=await p.waitForFunction(stage=>window.__deskFixture.stage===stage?window.__deskFixture.geometry:null,stage);
  const rect=await handle.jsonValue();await p.setViewportSize(rect);return rect;
};
const writeInput=(p,t)=>p.locator('#desk-input').fill(t);
async function enter(p,t){await writeInput(p,t);await p.locator('#desk-input').press('Enter');}
try{
  await mkdir(target,{recursive:true});
  browser=await chromium.launch({executablePath:process.argv[3],headless:true,
    args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']});
  const c=await browser.newContext({viewport:{width:1320,height:880},serviceWorkers:'block'});
  await c.route('**/*',r=>{
    const address=r.request().url();
    if(address.startsWith(base+'/')||address.startsWith('data:'))return r.continue();
    const url=new URL(address);
    if(url.hostname!=='local.adguard.org')outside.push(address);
    return r.abort();
  });
  await c.addInitScript({content:"localStorage.setItem('relay.language','ru');("+connectSim.toString()+')('+installFixture.toString()+');'});
  const main=await c.newPage();errorsFor(main);await main.goto(base+'/');
  await main.waitForFunction(()=>window.__fixture?.state.dsh.ready===true);
  await main.locator('#engine-status').waitFor({state:'hidden'});
  assert.equal(await main.locator('nav [data-route=freefall]').count(),0);
  await click(main,'wb-activity-conversations');
  await click(main,'open-deskmate');
  assert(await main.evaluate(()=>window.__fixture.calls.some(([k])=>k==='deskmate_open')));
  const desk=await c.newPage();errorsFor(desk);
  await desk.setViewportSize({width:342,height:112});await desk.goto(base+'/deskmate.html');
  await desk.locator('#desk-model-name').getByText('DeepSeek V4.1 Flash').waitFor({state:'attached'});
  const quick=await fit(desk,'quick');
  assert.deepEqual(quick,{width:342,height:112});
  const shape=await desk.evaluate(()=>{
    const bounds=id=>{const {x,y,width,height}=document.getElementById(id).getBoundingClientRect();return {x,y,width,height};};
    return {page:getComputedStyle(document.body).backgroundColor,pet:bounds('pet'),capsule:bounds('desk-capsule'),
      focus:document.activeElement.id,noninteractive:['desk-result','desk-menu','desk-screen'].every(id=>document.getElementById(id).hidden)};
  });
  assert.equal(shape.page,'rgba(0, 0, 0, 0)');assert.equal(shape.focus,'desk-input');assert.equal(shape.noninteractive,true);
  assert(shape.pet.x>=250&&shape.pet.y<=15&&shape.pet.width<=50);
  assert(shape.capsule.width<=330&&shape.capsule.y>=50&&shape.capsule.y+shape.capsule.height<=106);
  assert.equal((await calls(desk,'deskmate_visual')).length,0);
  assert.equal((await calls(desk,'deskmate_voice_start')).length,0);
  await desk.evaluate(()=>document.fonts.ready);
  const font=await desk.evaluate(async()=>{
    const el=document.getElementById('desk-input');
    const loaded=await document.fonts.load('450 15px "Relay Sans"','Спроси или скажи');
    return {family:getComputedStyle(el).fontFamily,size:getComputedStyle(el).fontSize,loaded:loaded.length};
  });
  assert.match(font.family,/Relay Sans/);assert.equal(font.size,'15px');assert(font.loaded>0);
  await shot(desk,'desk-quick');
  const fixtureBg=await desk.addStyleTag({content:'body{background:linear-gradient(111deg,#132543 5%,#305c91 34%,#596fa6 54%,#883e67 88%,#45283e 100%)!important}'});
  await desk.screenshot({path:path.join(target,'relay-r12-desk-quick-dark-glass.png'),animations:'disabled'});
  await desk.evaluate(()=>document.documentElement.dataset.theme='light');
  await fixtureBg.evaluate(el=>{el.textContent='body{background:linear-gradient(110deg,#afcbe7 0%,#dceeff 30%,#9ddadf 52%,#c4b9db 88%,#eee3fa 100%)!important}';});
  await desk.screenshot({path:path.join(target,'relay-r12-desk-quick-light-glass.png'),animations:'disabled'});
  await fixtureBg.evaluate(el=>el.remove());
  await desk.evaluate(()=>{document.documentElement.dataset.theme='dark';window.__deskFixture.material='solid';});
  await click(desk,'pet');await fit(desk,'ask');
  assert.equal(await desk.locator('html').getAttribute('data-material'),'solid');
  assert.equal(await desk.locator('#desk-capsule').evaluate(el=>getComputedStyle(el).backdropFilter),'none');
  const solidBackground=await desk.locator('#desk-capsule').evaluate(el=>getComputedStyle(el).backgroundImage);
  await desk.evaluate(()=>window.__deskFixture.material='panel-glass');
  await desk.keyboard.press('Escape');await fit(desk,'quick');
  await desk.waitForFunction(()=>document.documentElement.dataset.material==='panel-glass');
  assert.equal(await desk.locator('#desk-capsule').evaluate(el=>getComputedStyle(el).backdropFilter),'none');
  assert.notEqual(await desk.locator('#desk-capsule').evaluate(el=>getComputedStyle(el).backgroundImage),solidBackground);
  pass('local variable Cyrillic font, dark and light glass, native opaque fallback and restoration');
  await click(desk,'pet');await fit(desk,'ask');assert(await desk.locator('#desk-menu').isVisible());
  await desk.keyboard.press('Escape');await fit(desk,'quick');
  pass('initial popup is just native-sized 342×112 transparent mascot + capsule, actions visible only when opened');
  await enter(desk,'Как открыть DeskMate?');
  await desk.locator('#desk-stop').waitFor();
  await desk.locator('#desk-response strong').getByText('Ctrl+Shift+Пробел',{exact:true}).waitFor();
  await desk.locator('#desk-response').getByText(/ DeskMate появится /).waitFor();
  assert.equal(await desk.locator('#pet').getAttribute('data-busy'),'false');
  const quickCall=await main.evaluate(()=>window.__fixture.calls.find(([,p])=>p?.method==='prompt')[1]);
  assert.equal(quickCall.params.model.providerID,'deepseek-account');assert.equal(quickCall.params.workspace,undefined);
  const answerSize=await fit(desk,'ask');
  assert.equal(answerSize.width,342);assert(answerSize.height<255);
  await shot(desk,'desk-text-reply');
  const pin=await main.evaluate(()=>JSON.parse(localStorage.getItem('relay-r12-session-models-dsh')||'[]'));
  assert.deepEqual(pin[0],[quickCall.params.sessionID,'deepseek-account','sample-model']);
  await click(main,'model');await main.getByText('Модель B',{exact:true}).click();
  await main.locator('#model-text').getByText('Модель B',{exact:true}).waitFor();
  await click(desk,'desk-open-chat');await main.getByText('Как открыть DeskMate?',{exact:true}).waitFor();
  await writeInput(desk,'Сохранённый черновик');
  await desk.evaluate(()=>window.__deskFixture.reopen());
  await fit(desk,'quick');assert(await desk.locator('#desk-result').isHidden());
  assert.equal(await desk.locator('#desk-input').inputValue(),'Сохранённый черновик');
  await main.locator('#model-text').getByText('DeepSeek V4.1 Flash',{exact:true}).waitFor();
  await main.locator('#prompt').fill('Продолжи в том же чате');
  await main.locator('#prompt').press('Enter');
  await main.locator('#abort').waitFor({state:'hidden'});
  const sent=await main.evaluate(()=>window.__fixture.calls.filter(([,p])=>p?.method==='prompt').at(-1)[1]);
  assert.equal(sent.params.sessionID,quickCall.params.sessionID);assert.equal(sent.params.model.providerID,'deepseek-account');
  pass('single pane, safe Markdown, exact quick-session provider binding after switching to model B and reopening');
  await enter(desk,'Где кнопка оформления?');
  await desk.locator('#desk-choice').waitFor();
  assert.equal((await calls(desk,'deskmate_visual')).length,0);
  assert.equal(await main.evaluate(()=>window.__fixture.calls.filter(([,p])=>p?.method==='prompt').length),2);
  await fit(desk,'ask');
  await shot(desk,'desk-ambiguous');
  await desk.keyboard.press('Escape');
  assert(await desk.locator('#desk-choice').isHidden());
  await writeInput(desk,'');
  assert.equal((await calls(desk,'deskmate_voice_start')).length,0);
  await click(desk,'desk-mic');
  await desk.getByText('Запись · локально',{exact:true}).waitFor();
  const voiceSize=await fit(desk,'ask');assert.equal(voiceSize.width,342);assert(voiceSize.height<=180);
  const voiceRect=await desk.locator('#desk-voice').boundingBox();
  assert(voiceRect&&voiceRect.y+voiceRect.height<=voiceSize.height);
  // Wait for the compositor to redraw transparency after the viewport resize,
  // rather than capturing a partially painted Windows headless surface.
  await desk.waitForFunction(()=>window.innerHeight>=document.getElementById('desk-main').getBoundingClientRect().height);
  await desk.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await shot(desk,'desk-voice');
  await click(desk,'desk-mic');
  await desk.waitForFunction(()=>document.getElementById('desk-input').value==='Глянь в этом окне, где настройки шрифта?');
  assert.equal((await calls(desk,'deskmate_visual')).length,0);
  assert(await desk.locator('#desk-screen').isHidden());
  await desk.locator('#desk-input').press('Enter');
  await fit(desk,'visual');
  await desk.locator('#ds-window').getByText('Редактор · тестовое окно',{exact:true}).waitFor({state:'attached'});
  assert.equal(await desk.locator('#ds-task').textContent(),'Глянь в этом окне, где настройки шрифта?');
  assert.equal(await desk.locator('#ds-window').inputValue(),'');
  assert.deepEqual((await desk.locator('#ds-model option').allTextContents()),['Выбрать модель','Qwen2.5-VL · GGUF','Свой vision API']);
  assert(await desk.locator('#ds-preview').isDisabled());
  assert.equal((await calls(desk,'deskmate_visual','prepare')).length,0);
  assert.equal((await calls(desk,'review_freefall')).length,0);
  pass('ambiguous asks; explicit local voice fixture transcribes only into draft, then opens visual route on Enter without capture or network');
  await desk.locator('#ds-window').selectOption('window-fixture-1');
  await desk.evaluate(()=>window.__deskFixture.denyReview=true);
  await click(desk,'ds-preview');
  await desk.locator('#ds-note').getByText('Снимок не сделан.',{exact:true}).waitFor();
  assert.equal((await calls(desk,'confirm_freefall')).length,0);
  await click(desk,'ds-preview');
  await desk.locator('#ds-preview-image').waitFor();
  const same=await desk.locator('#ds-preview-image').getAttribute('src');
  assert.equal((await calls(desk,'confirm_freefall')).length,0);
  assert.match(await desk.locator('#ds-recipient').textContent(),/Qwen2.5-VL · GGUF · http:\/\/127.0.0.1:40982/);
  await shot(desk,'desk-window-consent');
  await click(desk,'ds-send');
  await desk.locator('#ds-guide-image').waitFor();
  assert.equal(await desk.locator('#ds-guide-image').getAttribute('src'),same);
  await desk.getByRole('button',{name:'Показать на кадре',exact:true}).click();
  assert(await desk.locator('#ds-marker').isVisible());
  const mark=await desk.evaluate(()=>{
    const image=document.getElementById('ds-guide-image').getBoundingClientRect();
    const cursor=document.getElementById('ds-marker').getBoundingClientRect();
    return [((cursor.x+cursor.width/2)-image.x)/image.width,((cursor.y+cursor.height/2)-image.y)/image.height];
  });
  assert(Math.abs(mark[0]-.204)<.008&&Math.abs(mark[1]-.345)<.008,mark.join(','));
  await shot(desk,'desk-window-guide');
  pass('explicit target + deny/retry + local preview + exact recipient approval + manual guide');
  await click(desk,'ds-next');
  await desk.locator('#ds-model').selectOption('external');
  await desk.locator('#ds-endpoint').fill('https://example.test/v1');
  await desk.locator('#ds-custom-model').fill('explicit-vision-fixture');
  await desk.evaluate(()=>{window.__deskFixture.externalAllowed=true;window.__deskFixture.delayReview=650;});
  await click(desk,'ds-preview');
  await desk.waitForFunction(()=>window.__deskFixture.calls.filter(([k])=>k==='review_freefall').length===3);
  await click(desk,'ds-back');
  await desk.locator('#desk-input').waitFor();
  await desk.waitForFunction(()=>window.__deskFixture.calls.some(([k,a])=>k==='deskmate_visual'&&a.method==='stop'));
  assert(await desk.locator('#ds-review').isHidden());
  assert.equal((await calls(desk,'confirm_freefall')).length,1);
  await main.locator('#prompt').fill('Старый черновик');
  await writeInput(desk,'Новая задача проекта');
  await click(desk,'pet');await fit(desk,'ask');await click(desk,'desk-project');await main.locator('#desk-handoff').waitFor();
  assert.equal(await main.locator('#prompt').inputValue(),'Старый черновик');
  await click(main,'desk-handoff-apply');await main.locator('#mode-picker').waitFor();
  assert.equal(await main.locator('#prompt').inputValue(),'Старый черновик\n\nНовая задача проекта');
  assert.equal(await main.evaluate(()=>window.__fixture.calls.filter(([,p])=>p?.method==='prompt').length),2);
  pass('late review after back cannot populate preview or send; real project handoff protects draft');
  await desk.setViewportSize({width:345,height:270});await desk.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await desk.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await desk.evaluate(()=>document.getAnimations().length),0);
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  pass('minimum width, reduced motion, clean JS/CSP and blocked fixture egress');
  await writeFile(path.join(process.argv[4]?target:path.join(root,'tests-r13'),'deskmate-ui-result.json'),JSON.stringify({checks:groups,errors,outside},null,2));
}finally{
  await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));
}

