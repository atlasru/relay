// Optional local Electron UI regression. Uses the built preload, the actual OpenCode controller
// with a loopback SSE fixture, and a fixture for Freefall IPC. No real app capture.
const { app,protocol,BrowserWindow,ipcMain,nativeTheme } = require('electron');
const { createServer }=require('node:http');
const { pathToFileURL }=require('node:url');
const { readFile,writeFile,mkdir }=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=process.env.RELAY_QA_ROOT;
const output=process.env.RELAY_QA_OUT;
assert(root && path.isAbsolute(root) && output && path.isAbsolute(output), 'Set absolute, isolated RELAY_QA_ROOT and RELAY_QA_OUT.');
const base=path.join(root,'apps/desktop');
const panels=path.join(base,'renderer/relay');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const checkpoint=async(f,p,n=50)=>{for(let i=0;i<n;i++){const v=await f();if(v)return v;await wait(30);}throw new Error('Timed out: '+p);};
const rules=[{permission:'*',pattern:'*',action:'ask'}];
let sse, latestMessage, promptCount=0, abortCount=0, streamTimer;
const json=(res,v,status=200)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(v));
const emit=(type,properties={})=>sse?.write('data: '+JSON.stringify({type,properties})+'\n\n');
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1').pathname;
  if(url==='/global/health')return json(res,{healthy:true,version:'1.19.4'});
  if(url==='/session'){if(req.method==='GET')return json(res,[{id:'ses_old',title:'Existing workspace'}]);
    let raw='';for await(const c of req)raw+=c;assert.deepEqual(JSON.parse(raw).permission,rules);
    return json(res,{id:'ses_owned',title:'Relay Desktop',permission:rules});}
  if(url==='/session/ses_old/message')return json(res,[{info:{role:'assistant'},parts:[{type:'text',text:'Existing transcript.'}]}]);
  if(url==='/session/ses_owned/message')return json(res,latestMessage ? [
    {info:{role:'user'},parts:[{type:'text',text:latestMessage}]},
    {info:{role:'assistant'},parts:[{type:'text',text:'Fixture response after a verified stream.'}]},
  ]:[]);
  if(url==='/event'){
    sse=res;res.writeHead(200,{'content-type':'text/event-stream'});emit('server.connected');return;
  }
  if(url==='/session/ses_owned/prompt_async'){
    let raw='';for await(const c of req)raw+=c;const value=JSON.parse(raw);promptCount++;
    latestMessage=value.parts[0].text;
    assert.deepEqual(value.model,{providerID:'local',modelID:'test-model'});
    res.writeHead(204).end();
    const p={sessionID:'ses_owned', messageID:'msg_answer',field:'text'};
    emit('message.updated',{info:{id:'msg_answer',sessionID:p.sessionID,role:'assistant',parentID:value.messageID}});
    emit('message.part.delta',{...p,delta:'Fixture response'});
    if(promptCount===1)streamTimer=setTimeout(()=>{
      emit('message.part.delta',{...p,delta:' after a verified stream.'});
      emit('session.idle',{sessionID:p.sessionID});
    },500);
    return;
  }
  if(url==='/session/ses_owned/abort'){abortCount++; return json(res,true);}
  return json(res,{},404);
});
protocol.registerSchemesAsPrivileged([{scheme:'dsh-app',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
app.setPath('userData',path.join(output,'userData'));
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  await mkdir(output,{recursive:true});
  nativeTheme.themeSource='dark';
  protocol.handle('dsh-app',async req=>{
    const u=new URL(req.url);
    const mime={'/index.html':'text/html','/panel.css':'text/css','/panel.mjs':'text/javascript'};
    if(!['relay-freefall','relay-opencode'].includes(u.hostname)||!mime[u.pathname])
      return new Response(null,{status:404});
    return new Response(new Uint8Array(await readFile(path.join(panels,u.hostname,u.pathname))),{
      headers:{'content-type':mime[u.pathname],'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'"}});
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  async function open(route) {
    const win=new BrowserWindow({width:1024,height:700,backgroundColor:'#11100f',show:true,webPreferences:{
      preload:path.join(base,'lib/preload-relay.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
    const target='dsh-app://relay-'+route+'/index.html';
    const invoke=fn=>ipcMain.handle('relay:'+route+':invoke',(event,method,payload)=>{
      assert.equal(event.sender,win.webContents);assert.equal(event.senderFrame,win.webContents.mainFrame);
      assert.equal(event.senderFrame.url,target);
      return fn(method,payload);
    });
    const js=code=>win.webContents.executeJavaScript(code,true);
    const click=id=>js(`document.getElementById(${JSON.stringify(id)}).click()`);
    const input=(id,value)=>js(`(()=>{const e=document.getElementById(${JSON.stringify(id)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event("input",{bubbles:true}));})()`);
    const q=selector=>js(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    const resize=async (width,height)=>win.setSize(width,height);
    const png=async name=>{
      await wait(130);
      try{
        const im=await win.capturePage();
        if(im.getSize().width>1)await writeFile(path.join(output,name+'.png'),im.toPNG());
      }catch{}
    };
    const visible=selector=>js(`(()=>{const d=document.querySelector(${JSON.stringify(selector)});const r=d?.getBoundingClientRect();return !!(r&&r.width>0&&r.height>0&&r.top>=-1&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1)})()`);
    const fit=()=>js(`innerWidth>=440 && document.documentElement.scrollWidth===innerWidth`);
    const errors=[];
    win.webContents.on('console-message',d=>{if(d.level==='error') errors.push(d.message);});
    const selectedTheme=()=>nativeTheme.shouldUseDarkColors?'dark':'light';
    const handleTheme=event=>{
      assert.equal(event.sender,win.webContents);
      assert.equal(event.senderFrame.url,target);
      return selectedTheme();
    };
    const themeChanged=()=>win.webContents.send('relay:'+route+':theme:changed',selectedTheme());
    ipcMain.handle('relay:'+route+':theme:get',handleTheme);
    nativeTheme.on('updated',themeChanged);
    win.once('closed',()=>{
      nativeTheme.off('updated',themeChanged);
      ipcMain.removeHandler('relay:'+route+':theme:get');
    });
    await win.loadURL(target);
    await resize(1600,992);
    await checkpoint(async()=> (await js('innerWidth'))>=440,'paint viewport');
    await checkpoint(async()=> (await js('document.documentElement.dataset.theme'))===selectedTheme(),'initial theme');
    return {win,invoke,js,click,input,q,png,visible,fit,errors,resize};
  }
  async function compactComposer(panel,inputID,buttonID) {
    const height=()=>panel.js("document.querySelector('.composer').getBoundingClientRect().height");
    const original=await panel.js(`document.getElementById(${JSON.stringify(inputID)}).value`);
    await panel.input(inputID,'Verify the compact composer.');
    const single=await height();
    assert(single>=52&&single<=63,'One-line composer has a comfortable compact height: '+single);
    await panel.input(inputID,'First line.\nSecond line.\nThird line.');
    const multi=await height();
    assert(multi>=single+35,'Composer grows to fit multiple lines: '+multi);
    assert(await panel.visible('#'+buttonID));
    await panel.input(inputID,original);
    return [single,multi];
  }
  const {createController}=await import(pathToFileURL(path.join(base,'src/relay-opencode/controller.mjs')).href);
  const oc=await open('opencode');
  const controller=createController(event=>oc.win.webContents.send('relay:opencode:event',event));
  oc.invoke((method,payload)=>controller.invoke(method,payload));
  assert(await oc.q('#empty:not([hidden])'));
  assert(await oc.fit());await oc.png('OpenCode-start-dark');
  await oc.click('emptyAction');assert(await oc.visible('dialog[open]'));
  await oc.input('endpoint',`http://127.0.0.1:${server.address().port}`);
  await oc.click('connectButton');await checkpoint(()=>oc.q('#connection[data-tone=ok]'),'connect');
  await oc.click('sessionPicker');assert(await oc.visible('#sessionDialog[open]'));
  await oc.js("document.querySelector('.session-link').click()");await checkpoint(()=>oc.q('#readOnly:not([hidden])'),'old read-only');
  assert(await oc.q('#compose[hidden]'));
  await oc.click('sessionPicker');assert(await oc.visible('#sessionDialog[open]'));
  await oc.click('create');await checkpoint(()=>oc.q('#compose:not([hidden])'),'managed composer');
  await oc.click('model');
  await oc.input('providerID','local');await oc.input('modelID','test-model');
  await oc.js("document.querySelector('#modelForm').requestSubmit()");
  assert(await oc.js("document.getElementById('modelLabel').textContent==='test-model'"));
  await oc.input('prompt','Summarize the unit test in one sentence.');
  await oc.click('send');
  await checkpoint(async()=>String(await oc.js("document.querySelector('#history').innerText")).includes('Fixture response'),'stream');
  await checkpoint(()=>oc.q('#runBadge[hidden]'),'finish');
  assert.equal(promptCount,1);assert(await oc.visible('#send'));
  console.log('OpenCode compact height:',await compactComposer(oc,'prompt','send'));
  await oc.png('OpenCode-session-dark');
  await oc.input('prompt','Second run for Stop');
  await oc.click('send');await checkpoint(()=>promptCount===2,'second run');
  assert(await oc.visible('#stop'));
  await oc.click('stop');await checkpoint(()=>oc.q('#runBadge[hidden]'),'stop');
  assert.equal(abortCount,1);
  await oc.resize(1040,680);assert(await oc.fit());assert(await oc.visible('#send'));
  nativeTheme.themeSource='light';await oc.resize(570,535);
  await checkpoint(async()=> (await oc.js('document.documentElement.dataset.theme'))==='light','live OpenCode theme');
  assert(await oc.fit());assert(await oc.visible('#send'));
  await compactComposer(oc,'prompt','send');
  await oc.png('OpenCode-session-light-narrow');
  await oc.click('server');await oc.click('disconnect');await checkpoint(()=>oc.q('#connect:not([hidden])'),'disconnect');
  assert.equal(await oc.js("document.getElementById('password').value"),'');
  assert.deepEqual(oc.errors,[]);
  controller.dispose();oc.win.destroy();

  nativeTheme.themeSource='dark';
  const ff=await open('freefall');
  let resolveRun, started=0, stopped=0;
  // Only the Freefall runtime is simulated here; IPC and packaged renderer are real.
  ff.invoke((method,payload)=>{
    if(method==='pick')return {accepted:true,label:'Freefall 0.3.0'};
    if(method==='stop'){stopped++;resolveRun({status:'stopped',detail:'Freefall stopped.',output:''});return {accepted:true};}
    assert.equal(method,'run');assert.deepEqual(payload,{fixture:true,prompt:'Preview formatting this paragraph.'});
    started++;
    ff.win.webContents.send('relay:freefall:event','Running the offline demo…');
    if(started===1)return {status:'done',detail:'Dry run finished. No actions were executed.',output:'Sample output from test fixture.'};
    return new Promise(resolve=>{resolveRun=resolve;});
  });
  assert(await ff.q('#real:disabled'));assert(await ff.q('#run:disabled'));await ff.png('Freefall-start-dark');
  await ff.click('emptyPick');assert(await ff.visible('#settings[open]'));
  await ff.click('pick');await checkpoint(async()=> (await ff.js("document.getElementById('runtime').textContent"))==='Freefall 0.3.0','runtime');
  await ff.click('saveSetup');assert(await ff.q('#settings:not([open])'));
  await ff.input('task','Preview formatting this paragraph.');
  await ff.click('run');
  await checkpoint(()=>ff.q('#runOutput[open]'),'preview result');
  assert.equal(await ff.js("document.getElementById('result').textContent"),'Sample output from test fixture.');
  assert(await ff.fit());
  console.log('Freefall compact height:',await compactComposer(ff,'task','run'));
  await ff.png('Freefall-result-dark');
  await ff.click('run');await checkpoint(()=>started===2,'second preview');
  await ff.click('stop');await checkpoint(()=>ff.q('#stop[hidden]'),'stop result');assert.equal(stopped,1);
  await ff.resize(1040,680);assert(await ff.fit());assert(await ff.visible('#run'));
  await ff.resize(570,535);nativeTheme.themeSource='light';
  await checkpoint(async()=> (await ff.js('document.documentElement.dataset.theme'))==='light','live Freefall theme');
  assert(await ff.fit());assert(await ff.visible('#run'));
  await compactComposer(ff,'task','run');
  await ff.png('Freefall-result-light-narrow');
  assert.deepEqual(ff.errors,[]);
  ff.win.destroy();
  server.closeAllConnections();server.close();
  clearTimeout(streamTimer);
  console.log('PASS: packaged OpenCode connect/list/history/create/model/stream/stop/disconnect; Freefall renderer setup/preview/stop; dark and light, 1600px, 1040px and 570px; no clipping.');
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
setTimeout(()=>{console.error('Timeout');app.exit(1);},25000).unref();
