import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFile,readdir,mkdir} from 'node:fs/promises'
import {dirname,resolve,join,extname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {installFixture} from './ui-fixture.mjs'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=join(root,'ui-r13')
const capture=resolve(process.argv[4]);await mkdir(capture,{recursive:true})
const types={'.woff2':'font/woff2','.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.svg':'image/svg+xml','.png':'image/png'}
const files=new Set((await readdir(source)).filter(f=>/^[a-z0-9._-]+\.(mjs|js|css|html|png|svg)$/iu.test(f)))
for(const name of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(name))files.add('fonts/'+name)
const server=createServer(async(req,res)=>{
  const f=req.url==='/'?'index.html':req.url.slice(1)
  if(req.method!=='GET'||!files.has(f)){res.writeHead(404).end();return}
  try{res.writeHead(200,{'content-type':types[extname(f)],'cache-control':'no-store'});res.end(await readFile(join(source,f)))}catch{res.end()}
})
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
const base='http://127.0.0.1:'+server.address().port,pw=await import(pathToFileURL(process.argv[2]).href)
const browser=await pw.chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']})
const errors=[],egress=[]
function workspaceFixture(options){
  localStorage.setItem('relay.language',options.language??'en')
  localStorage.setItem('relay-theme',options.theme??'dark')
  const core=window.__TAURI__.core,old=core.invoke,f=window.__fixture
  const files={
    'src/main.ts':['import { readConfig } from "./config";','import { createApp } from "./app";','','type Options = {','  port: number;','  host: string;','  debug: boolean;','};','','const defaults: Options = {','  port: 8080,','  host: "127.0.0.1",','  debug: false,','};','','async function start() {','  const config = await readConfig(defaults);','  const app = createApp(config);','','  await app.listen(config.port, config.host);','  console.info("Ready on", config.port);','}','','start().catch((error) => {','  console.error(error);','  process.exitCode = 1;','});',''].join('\r\n'),
    'src/config.ts':'export const version = "1.0.0";\n',
    'README.md':'# Local fixture\n\nEdit this draft without changing the original.\n',
    'package.json':'{\n  "type": "module"\n}\n'
  }
  const state={token:null,serial:0,openBehavior:'normal',saveBehavior:'normal',closeBehavior:'normal',files,copies:[],calls:[]}
  window.__workspaceFixture=state
  f.state.dsh.ready=true
  core.invoke=async(command,args)=>{
    if(!command.startsWith('workspace_')){
      const result=await old(command,args)
      if(args?.engine==='dsh'&&args.method==='providers'){
        const model=result[0].models[0]
        model.reasoning={efforts:[{id:'low',name:'Low'},{id:'high',name:'High'},{id:'max',name:'Max'}],defaultEffort:'high'}
      }
      return result
    }
    state.calls.push([command,args])
    if(command==='workspace_open'){
      if(state.openBehavior==='policy')throw Error('Choose a visible, local file or folder.')
      if(state.openBehavior==='missing')throw Error('Command workspace_open not found')
      if(state.openBehavior==='cancel')return null
      const token='00000000-0000-0000-0000-'+String(++state.serial).padStart(12,'0')
      state.token=token
      const grant={mode:args.kind,token,root:'C:\\fixtures\\workspace-demo',label:'workspace-demo'}
      if(args.kind==='file'){
        const invalid=state.openBehavior==='invalid'
        grant.file={path:'README.md',name:'README.md',text:invalid?'\n'.repeat(10001):files['README.md'],stamp:'original'}
      }
      return grant
    }
    if(args.token!==state.token||!state.token)throw Error('Workspace access is no longer granted. Open it again.')
    if(command==='workspace_close'){
      if(state.closeBehavior==='fail')throw Error('Workspace close stopped.')
      state.token=null;return {closed:true}
    }
    if(command==='workspace_list')return {entries:args.path==='.'?[{name:'src',directory:true},{name:'README.md',directory:false},{name:'package.json',directory:false}]:[{name:'main.ts',directory:false},{name:'config.ts',directory:false}],truncated:false}
    if(command==='workspace_read')return {path:args.path,name:args.path.split('/').at(-1),text:files[args.path],stamp:'original'}
    if(command==='workspace_save_as'){
      if(state.saveBehavior==='fail')throw Error('File already exists.')
      if(state.saveBehavior==='cancel')return null
      state.copies.push(args.text)
      return {path:'src/main-copy.ts',name:'main-copy.ts',bytes:new TextEncoder().encode(args.text).length}
    }
    throw Error('Unsupported workspace operation.')
  }
}
const sel=(p,id)=>p.locator('#'+id)
async function page(options,viewport,scale=1){
  const ctx=await browser.newContext({viewport,deviceScaleFactor:scale,colorScheme:options.theme??'dark',serviceWorkers:'block'})
  ctx.setDefaultTimeout(8500)
  await ctx.addInitScript({content:'('+installFixture.toString()+')();('+workspaceFixture.toString()+')('+JSON.stringify(options)+');'})
  await ctx.route('**/*',r=>{const url=r.request().url();if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();egress.push(url);return r.abort()})
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text())})
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});await p.evaluate(()=>document.fonts.ready)
  await p.waitForFunction(()=>window.__fixture.calls.some(([cmd])=>cmd==='ui_ready'))
  return {ctx,p}
}
const calls=p=>p.evaluate(()=>window.__workspaceFixture.calls)
const openFolder=async p=>{await sel(p,'wb-empty-folder').click();await p.locator('.wb-row[data-path="src"]').waitFor();await p.locator('.wb-row[data-path="src"]').click();await p.locator('.wb-row[data-path="src/main.ts"]').click();await p.waitForFunction(()=>document.querySelector('#wb-code').value.includes('createApp'));};
async function fit(p){
  const result=await p.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,
    shell:document.querySelector('#shell').scrollWidth,main:document.querySelector('#main').scrollWidth,
    body:document.body.scrollWidth,editor:document.querySelector('#wb-editor').clientWidth,chat:document.querySelector('#chat').clientWidth}))
  assert.ok(result.scroll<=result.width+1&&result.shell<=result.width+1&&result.body<=result.width+1,JSON.stringify(result))
  if(result.chat>0){
    const geometry=await p.evaluate(()=>{const q=s=>document.querySelector(s).getBoundingClientRect(),c=q('#composer'),input=q('#prompt'),model=q('#model'),send=q('#send'),tools=q('.composer-tools');return {composer:c.width,input:input.width,inputHeight:input.height,model:model.width,modelRight:model.right,sendLeft:send.left,sendRight:send.right,toolsRight:tools.right,composerRight:c.right}})
    assert.ok(geometry.input>=geometry.composer-36&&geometry.inputHeight<60&&geometry.model>=75&&geometry.modelRight<=geometry.sendLeft+1&&geometry.sendRight<=geometry.composerRight+1&&geometry.toolsRight<=geometry.composerRight+1,JSON.stringify(geometry))
  }
  return result
}
try{
  const {ctx,p}=await page({theme:'dark'},{width:1280,height:800})
  assert.equal((await calls(p)).length,0)
  assert.equal(await sel(p,'shell').getAttribute('data-layout'),'workspace')
  assert.equal(await p.locator('#wb-mode-chat,#wb-mode-workspace').count(),0)
  assert.equal((await calls(p)).length,0)
  await sel(p,'wb-editor').waitFor()
  await sel(p,'wb-activity').waitFor()
  assert.equal(await sel(p,'wb-activity-files').getAttribute('aria-pressed'),'true')
  assert.equal(await sel(p,'wb-agent-toggle').getAttribute('aria-pressed'),'true')
  assert.equal(await sel(p,'wb-editor').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(5, 7, 10)')
  assert.equal(await sel(p,'chat').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(7, 10, 15)')
  await p.waitForFunction(()=>getComputedStyle(document.querySelector('#composer')).backgroundColor==='rgb(17, 21, 27)')
  const chrome=await p.evaluate(()=>{const q=s=>document.querySelector(s).getBoundingClientRect();return {activity:q('#wb-activity').width,rail:q('#rail').width,title:q('.topbar').height,tab:q('.wb-editor-top').height,status:q('.statusline').height}})
  assert.deepEqual(chrome,{activity:36,rail:192,title:31,tab:27,status:20})
  const readable=await p.evaluate(()=>{
    const rgb=s=>(s.match(/\d+/g)||[]).slice(0,3).map(v=>{const x=Number(v)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4})
    const lum=s=>rgb(s).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0)
    const contrast=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
    const css=s=>getComputedStyle(document.querySelector(s))
    return {text:contrast(css('#wb-code').color,css('#wb-editor').backgroundColor),note:contrast(css('#wb-chat-note').color,css('#chat').backgroundColor),codeSize:css('#wb-code').fontSize,codeLine:css('#wb-code').lineHeight,uiFont:css('#prompt').fontFamily,ready:document.fonts.check('13px "Relay Sans"')}
  })
  assert.ok(readable.text>=7&&readable.note>=4.5&&readable.codeSize==='12.5px'&&readable.codeLine==='19px'&&readable.ready&&/^"?Relay Sans"?,/.test(readable.uiFont),JSON.stringify(readable))
  await sel(p,'wb-activity-history').click();await sel(p,'history-box').waitFor();await p.keyboard.press('Escape')
  await sel(p,'wb-activity-settings').click();await sel(p,'settings-box').waitFor();await sel(p,'settings-back').click()
  await p.screenshot({path:join(capture,'workspace-empty-dark.png'),animations:'disabled'})
  await sel(p,'wb-empty-folder').click()
  await p.locator('.wb-row[data-path="src"]').waitFor()
  assert.deepEqual((await calls(p)).map(([cmd,args])=>[cmd,args.path]),[['workspace_open',undefined],['workspace_list','.']])
  await p.locator('.wb-row[data-path="src"]').click()
  await p.locator('.wb-row[data-path="src/main.ts"]').click()
  await p.waitForFunction(()=>document.querySelector('#wb-code').value.includes('createApp'))
  const original=await sel(p,'wb-code').inputValue(),changed=original.replace('8080','9090')
  await sel(p,'wb-code').fill(changed)
  assert.equal(await sel(p,'wb-dirty').textContent(),'Draft')
  await sel(p,'wb-activity-diff').click()
  assert.match(await sel(p,'wb-diff-summary').textContent(),/\+1\s+[-−]1/)
  assert.match(await p.locator('.wb-diff-line[data-kind=add]').textContent(),/9090/)
  assert.match(await p.locator('.wb-diff-line[data-kind=remove]').textContent(),/8080/)
  await p.screenshot({path:join(capture,'workspace-diff-dark.png'),animations:'disabled'})
  await sel(p,'wb-diff-toggle').click()
  await sel(p,'wb-code').press('Control+z')
  assert.equal(await sel(p,'wb-code').inputValue(),original)
  await sel(p,'wb-code').press('Control+y')
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  await p.locator('.wb-row[data-path="README.md"]').click()
  await p.waitForFunction(()=>document.querySelector('#wb-code').value.includes('Local fixture'))
  await p.locator('.wb-tab[data-tab="src/main.ts"]').click()
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  await sel(p,'wb-code').evaluate(el=>el.setSelectionRange(0,0))
  await sel(p,'wb-code').press('Tab')
  assert.ok((await sel(p,'wb-code').inputValue()).startsWith('  import'))
  await sel(p,'wb-code').press('Control+z')
  await sel(p,'wb-save-as').click()
  await sel(p,'wb-editor-message').filter({hasText:'Copy created: main-copy.ts'}).waitFor()
  const copie=await p.evaluate(()=>window.__workspaceFixture.copies[0])
  assert.equal(copie,changed.replaceAll('\n','\r\n'))
  assert.equal(await sel(p,'wb-dirty').textContent(),'Draft')
  await p.evaluate(()=>window.__workspaceFixture.saveBehavior='fail')
  await sel(p,'wb-save-as').click()
  await sel(p,'wb-editor-message').filter({hasText:'Could not create'}).waitFor()
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  await p.evaluate(()=>window.__workspaceFixture.saveBehavior='cancel')
  await sel(p,'wb-save-as').click()
  await sel(p,'wb-editor-message').filter({hasText:'Save cancelled'}).waitFor()
  await sel(p,'prompt').fill('Review the architecture.')
  await sel(p,'wb-activity-conversations').click()
  await sel(p,'session-section').waitFor();await sel(p,'new-session').waitFor();await sel(p,'project-create').waitFor()
  assert.equal(await sel(p,'wb-explorer').isVisible(),false)
  assert.equal(await sel(p,'shell').getAttribute('data-layout'),'workspace')
  assert.equal(await sel(p,'prompt').inputValue(),'Review the architecture.')
  await p.screenshot({path:join(capture,'ide-agent-conversations-dark.png'),animations:'disabled'})
  await sel(p,'wb-activity-files').click();await sel(p,'wb-explorer').waitFor()
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  const split=await fit(p)
  assert.ok(split.chat>=299&&split.chat<=Math.round(split.width*.25)&&split.editor>=750,JSON.stringify(split))
  assert.match(await sel(p,'wb-window-title').textContent(),/workspace-demo.*Relay IDE.*main.ts/)
  assert.equal(await sel(p,'wb-editor-bottom').evaluate(el=>el.parentElement.classList.contains('statusline')),true)
  await sel(p,'wb-activity-files').click()
  assert.equal(await sel(p,'rail').isVisible(),false)
  assert.ok((await fit(p)).editor>split.editor)
  await sel(p,'wb-activity-files').click();await sel(p,'rail').waitFor()
  await sel(p,'wb-agent-close').click();assert.equal(await sel(p,'chat').isVisible(),false)
  assert.equal(await sel(p,'wb-agent-toggle').getAttribute('aria-pressed'),'false')
  assert.ok((await fit(p)).editor>split.editor)
  await p.screenshot({path:join(capture,'workspace-editor-focused-dark.png'),animations:'disabled'})
  await sel(p,'wb-activity-agent').click();await sel(p,'chat').waitFor()
  assert.equal(await sel(p,'wb-agent-toggle').getAttribute('aria-pressed'),'true')
  assert.equal(await sel(p,'prompt').inputValue(),'Review the architecture.')
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  const defaultLabel=await p.evaluate(()=>{const model=document.querySelector('#model-text'),effort=document.querySelector('#model-effort-text');return {model:model.clientWidth,modelScroll:model.scrollWidth,effort:effort.clientWidth,effortScroll:effort.scrollWidth}})
  assert.ok(defaultLabel.model>=defaultLabel.modelScroll-1&&defaultLabel.effort>=defaultLabel.effortScroll-1,JSON.stringify(defaultLabel))
  await p.screenshot({path:join(capture,'workspace-editor-dark.png'),animations:'disabled'})
  await sel(p,'model').click();await sel(p,'effort-box').waitFor()
  assert.equal(await sel(p,'effort-title').textContent(),'Default')
  await sel(p,'effort-range').press('End')
  assert.equal(await sel(p,'effort-title').textContent(),'Max')
  await p.screenshot({path:join(capture,'workspace-effort-dark.png'),animations:'disabled'})
  await p.keyboard.press('Escape');await sel(p,'effort-box').waitFor({state:'hidden'})
  await fit(p)
  assert.equal(await sel(p,'model-effort-text').textContent(),'Max')
  const labelFit=await sel(p,'model-text').evaluate(el=>el.clientWidth>=el.scrollWidth-1)
  assert.equal(labelFit,true)
  await sel(p,'prompt').press('Enter')
  await p.locator('.msg.assistant .md-table').waitFor()
  const sent=await p.evaluate(()=>window.__fixture.calls.filter(([_,a])=>a?.method==='prompt').map(([_,a])=>a.params))
  assert.equal(sent.length,1);assert.equal(sent[0].text,'Review the architecture.');assert.equal(sent[0].model.reasoningEffort,'max')
  assert.equal(JSON.stringify(sent).includes('const defaults: Options'),false)
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  await p.screenshot({path:join(capture,'workspace-conversation-dark.png'),animations:'disabled'})
  await sel(p,'wb-agent-close').click();assert.equal(await sel(p,'chat').isVisible(),false)
  await p.keyboard.press('Control+n');await sel(p,'prompt').waitFor()
  assert.equal(await sel(p,'prompt').inputValue(),'')
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  await sel(p,'wb-agent-close').click()
  await sel(p,'wb-activity-history').click();await p.locator('.history-row').first().click()
  await sel(p,'chat').waitFor();await p.locator('.msg.assistant .md-table').waitFor()
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  const beforeToolCalls=(await calls(p)).length
  await sel(p,'open-palette').click();await sel(p,'palette-search').fill('Freefall')
  await p.locator('.palette-row').filter({hasText:'Freefall: visual help'}).click()
  await sel(p,'freefall').waitFor()
  assert.equal(await sel(p,'wb-editor').isVisible(),true)
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  assert.equal((await calls(p)).length,beforeToolCalls)
  assert.equal(await p.evaluate(()=>window.__fixture.calls.some(([cmd,a])=>cmd==='engine_call'&&a?.engine==='freefall'&&['prepare','confirm'].includes(a?.method))),false)
  await p.screenshot({path:join(capture,'ide-freefall-tool-dark.png'),animations:'disabled'})
  await sel(p,'wb-freefall-back').click();await sel(p,'chat').waitFor()
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  const explorerCalls=(await calls(p)).length
  await sel(p,'mode-select').click()
  await p.locator('#mode-options .mode-row').nth(1).click()
  await sel(p,'permission-mode').waitFor()
  await fit(p)
  assert.equal((await calls(p)).length,explorerCalls)
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  const projectControlFit=await p.evaluate(()=>{const c=document.querySelector('#composer').getBoundingClientRect(),perm=document.querySelector('#permission-mode').getBoundingClientRect();return perm.left>=c.left&&perm.right<=c.right&&perm.width>30})
  assert.equal(projectControlFit,true)
  await p.screenshot({path:join(capture,'workspace-project-permissions-dark.png'),animations:'disabled'})
  await sel(p,'mode-select').click();await p.locator('#mode-options .mode-row').first().click()
  await sel(p,'permission-mode').waitFor({state:'hidden'})
  await p.evaluate(()=>window.__workspaceFixture.closeBehavior='fail')
  await sel(p,'wb-close-scope').click();await sel(p,'wb-confirm-apply').click()
  await sel(p,'wb-explorer-status').filter({hasText:'Could not revoke'}).waitFor()
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  await p.evaluate(()=>window.__workspaceFixture.closeBehavior='normal')
  await sel(p,'wb-close-scope').click();await sel(p,'wb-confirm-cancel').click()
  assert.equal(await sel(p,'wb-code').inputValue(),changed)
  await sel(p,'wb-close-scope').click();await sel(p,'wb-confirm-apply').click()
  await sel(p,'wb-empty').waitFor()
  assert.equal(await p.evaluate(()=>window.__workspaceFixture.token),null)
  await p.evaluate(()=>window.__workspaceFixture.openBehavior='policy')
  await sel(p,'wb-empty-file').click()
  await sel(p,'wb-explorer-status').filter({hasText:'Access was not granted'}).waitFor()
  assert.equal(await sel(p,'wb-import').isVisible(),false)
  await p.evaluate(()=>window.__workspaceFixture.openBehavior='invalid')
  await sel(p,'wb-empty-file').click()
  await sel(p,'wb-explorer-status').filter({hasText:'New access revoked'}).waitFor()
  assert.equal(await p.evaluate(()=>window.__workspaceFixture.token),null)
  await p.evaluate(()=>window.__workspaceFixture.openBehavior='missing')
  await sel(p,'wb-empty-file').click()
  await sel(p,'wb-import').waitFor()
  await sel(p,'wb-picker').setInputFiles([
    {name:'fixture.ts',mimeType:'text/plain',buffer:Buffer.from('export const answer = 42;\n')},
    {name:'api-keys.json',mimeType:'application/json',buffer:Buffer.from('{}')},
    {name:'image.png',mimeType:'image/png',buffer:Buffer.from([1,2,3])}
  ])
  await p.waitForFunction(()=>document.querySelector('#wb-code').value.includes('answer'))
  assert.equal(await p.locator('.wb-row').count(),1)
  assert.equal(await sel(p,'wb-save-as').isVisible(),false)
  await ctx.close()
  for(const [name,opts,viewport,dpi] of [
    ['light',{theme:'light'},{width:1920,height:1080},1.25],
    ['wide-dark',{theme:'dark'},{width:1920,height:1080},1],
    ['desktop-compact',{theme:'dark'},{width:1000,height:800},1],
    ['ru-narrow',{theme:'dark',language:'ru'},{width:640,height:800},1],
    ['tight',{theme:'dark'},{width:551,height:740},1]
  ]){
    const {ctx,p}=await page(opts,viewport,dpi)
    assert.equal(await sel(p,'shell').getAttribute('data-layout'),'workspace')
    if(viewport.width<861){
      await sel(p,'wb-empty-folder').click();await sel(p,'rail-toggle').click()
      await sel(p,'wb-rail-agents').click();await sel(p,'session-section').waitFor()
      await sel(p,'wb-rail-files').click();await sel(p,'wb-explorer').waitFor()
      await p.locator('.wb-row[data-path="src"]').click()
      await p.locator('.wb-row[data-path="src/main.ts"]').click()
    }else{
      await sel(p,'wb-empty-folder').click();await p.locator('.wb-row[data-path="src"]').click()
      await p.locator('.wb-row[data-path="src/main.ts"]').click()
    }
    await p.waitForFunction(()=>document.querySelector('#wb-code').value.includes('createApp'))
    const layoutMetrics=await fit(p)
    if(name==='wide-dark')assert.ok(layoutMetrics.editor>=1320&&layoutMetrics.chat<=368,JSON.stringify(layoutMetrics))
    if(opts.theme==='light')assert.equal(await sel(p,'wb-editor').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)')
    await p.screenshot({path:join(capture,'workspace-'+name+'.png'),animations:'disabled'})
    if(viewport.width<1051){
      await sel(p,'wb-panel-chat').click();await sel(p,'prompt').waitFor()
      assert.equal(await sel(p,'wb-editor').isVisible(),false)
      await sel(p,'prompt').fill('Local synthetic chat')
      await fit(p)
      await p.screenshot({path:join(capture,'workspace-'+name+'-assistant.png'),animations:'disabled'})
      await sel(p,'wb-panel-editor').click();assert.match(await sel(p,'wb-code').inputValue(),/createApp/)
      await p.keyboard.press('Control+n');await sel(p,'prompt').waitFor()
      assert.equal(await sel(p,'wb-editor').isVisible(),false)
      await sel(p,'wb-panel-editor').click();assert.match(await sel(p,'wb-code').inputValue(),/createApp/)
    }
    await ctx.close()
  }
  assert.deepEqual(errors,[]);assert.deepEqual(egress,[])
  console.log('Workspace renderer: 6 contexts passed; IDE-only default, files/agent conversation sidebar, new/history reveals assistant, compact composer incl project permission/real effort selection, native picker, lazy explorer, real draft/undo/redo/diff, copy, failure/cancellation/revocation, guarded fallback, no editor data in chat, pitch-black palette/contrast/compact geometry, dark/light and responsive layout; no egress, CSP or page errors.')
}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
