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
const id='direct-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
function historyFixture(){
 localStorage.setItem('relay.language','en')
 const f=window.__fixture, core=window.__TAURI__.core,old=core.invoke
 const id='direct-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
 const row={id,title:'Release checklist',mode:'chat',workspaceGranted:false,permissionMode:'read-only',updatedAt:1700000000000,archived:false}
 f.state.dsh.ready=true
 f.state.dsh.sessions=[row]
 f.state.dsh.messages[id]=[{id:'u1',role:'user',text:'Write the release checklist.',createdAt:1700000000000},{id:'a1',role:'assistant',text:'1. Build\n2. Test\n3. Ship',createdAt:1700000000001,state:'complete'}]
 const status=()=>({status:'ready',mode:'direct-api',capabilities:{credentialPersistence:true},connected:true,busy:false})
 core.invoke=async(command,args)=>{
  const {engine,method,params}=args??{}
  if(command==='export_direct_chat'){
    f.calls.push([command,args]);if(args.sessionId!==id||!['text','json'].includes(args.format))throw Error('wrong export')
    return args.format==='json'?{cancelled:true}:{saved:true,filename:'release-checklist.txt'}
  }
  if(engine==='dsh'&&['status','start','providers','sessions','renameSession','archiveSession'].includes(method)){
    f.calls.push([command,args])
    if(method==='status'||method==='start')return status()
    if(method==='providers')return [{id:'deepseek-direct',name:'DeepSeek API',connected:true,models:[{id:'deepseek-flash',name:'DeepSeek Flash',reasoning:{efforts:[{id:'high',name:'High'}],defaultEffort:'high'}}]}]
    if(method==='sessions')return row.archived===(params?.archived===true)?[{...row}]:[]
    if(params.sessionID!==id)throw Error('wrong chat')
    if(method==='renameSession')row.title=params.title
    if(method==='archiveSession')row.archived=params.archived
    return {...row}
  }
  return old(command,args)
 }
}
const sel=(p,id)=>p.locator('#'+id)
try{
 const ctx=await browser.newContext({viewport:{width:1280,height:800},colorScheme:'dark',serviceWorkers:'block'})
 ctx.setDefaultTimeout(10000)
 await ctx.addInitScript({content:'('+installFixture.toString()+')();('+historyFixture.toString()+')();'})
 await ctx.route('**/*',r=>{const url=r.request().url();if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();egress.push(url);return r.abort()})
 const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text())})
 await p.goto(base+'/',{waitUntil:'domcontentloaded'})
 await sel(p,'wb-activity-conversations').click()
 const open=()=>p.locator('#session-list .session-row').filter({hasText:'Release checklist'})
 await open().click()
 await p.getByRole('button',{name:'Chat actions: Release checklist',exact:true}).click()
 await sel(p,'chat-management-name').fill('Release plan')
 await sel(p,'chat-management-rename').click()
 await sel(p,'chat-management-status').filter({hasText:'Title saved.'}).waitFor()
 await p.screenshot({path:join(capture,'history-manage-dark.png'),animations:'disabled'})
 await sel(p,'chat-management-text').click()
 await sel(p,'chat-management-status').filter({hasText:'Export saved: release-checklist.txt'}).waitFor()
 await sel(p,'chat-management-json').click()
 await p.waitForFunction(()=>window.__fixture.calls.some(([name,a])=>name==='export_direct_chat'&&a.format==='json'))
 await p.waitForFunction(()=>!document.querySelector('#chat-management-json').disabled)
 await p.keyboard.press('Escape')
 await sel(p,'prompt').fill('Unsent fixture draft')
 await p.getByRole('button',{name:'Chat actions: Release plan',exact:true}).click()
 await sel(p,'chat-management-archive').click()
 await sel(p,'chat-management-status').filter({hasText:'Send or clear the draft before archiving.'}).waitFor()
 assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.method==='archiveSession').length),0)
 await p.keyboard.press('Escape')
 assert.equal(await sel(p,'prompt').inputValue(),'Unsent fixture draft')
 await sel(p,'prompt').fill('')
 await p.getByRole('button',{name:'Chat actions: Release plan',exact:true}).click()
 await sel(p,'chat-management-archive').click()
 await sel(p,'chat-management-status').filter({hasText:'Chat archived.'}).waitFor()
 assert.equal(await p.locator('#session-list .session-row').count(),0)
 await p.keyboard.press('Escape')
 await sel(p,'open-history').click()
 await sel(p,'history-archived').click()
 const filter=await sel(p,'history-archived').evaluate(el=>({bg:getComputedStyle(el).backgroundColor,unselected:getComputedStyle(document.getElementById('history-active')).backgroundColor,pressed:el.getAttribute('aria-pressed')}))
 assert.equal(filter.pressed,'true')
 assert.notEqual(filter.bg,filter.unselected)
 assert.equal(filter.bg,'rgb(57, 57, 57)')
 await p.locator('#history-list .history-row').filter({hasText:'Release plan'}).waitFor()
 await p.screenshot({path:join(capture,'history-archived-dark.png'),animations:'disabled'})
 await p.locator('#history-list .history-row').filter({hasText:'Release plan'}).click()
 await sel(p,'chat-management-archive').click()
 await sel(p,'chat-management-status').filter({hasText:'Chat restored.'}).waitFor()
 await p.keyboard.press('Escape')
 await sel(p,'history-box').waitFor({state:'visible'})
 await sel(p,'history-active').click()
 await p.locator('#history-list .history-row').filter({hasText:'Release plan'}).click()
 await p.locator('#messages').waitFor({state:'visible'})
 assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.method==='prompt').length),0)
 assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([name])=>name==='export_direct_chat').length),2)
 assert.equal(errors.length,0,errors.join('\n'))
 assert.equal(egress.length,0)
 console.log('PASS rename, native export/cancel, draft-safe archive, archived discovery, restore/open; zero model calls and egress')
 await ctx.close()
 const narrow=await browser.newContext({viewport:{width:640,height:520},colorScheme:'light',reducedMotion:'reduce',serviceWorkers:'block'})
 narrow.setDefaultTimeout(10000)
 await narrow.addInitScript({content:'('+installFixture.toString()+')();('+historyFixture.toString()+')();'})
 await narrow.route('**/*',r=>{const url=r.request().url();if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();egress.push(url);return r.abort()})
 const n=await narrow.newPage();n.on('pageerror',e=>errors.push(e.message))
 await n.goto(base+'/',{waitUntil:'domcontentloaded'})
 await sel(n,'open-history').waitFor({state:'attached'})
 await n.keyboard.press('Control+h')
 if(!await sel(n,'history-box').isVisible()){await sel(n,'rail-toggle').click();await sel(n,'wb-rail-agents').click();await sel(n,'open-history').click()}
 await n.locator('#history-list .history-row').filter({hasText:'Release checklist'}).waitFor()
 const keyAction=n.getByRole('button',{name:'Chat actions: Release checklist',exact:true})
 // Use the visible button in the search dialog, not the hidden or covered rail.
 const action=sel(n,'history-list').getByRole('button',{name:'Chat actions: Release checklist',exact:true})
 await action.focus();await action.press('Enter')
 await sel(n,'chat-management').waitFor()
 assert.equal(await n.evaluate(()=>document.documentElement.scrollWidth),640)
 const box=await sel(n,'chat-management').boundingBox()
 assert(box.x>=0&&box.y>=0&&box.x+box.width<=640&&box.y+box.height<=520)
 await n.screenshot({path:join(capture,'history-manage-light-narrow.png'),animations:'disabled'})
 await n.keyboard.press('Escape')
 await sel(n,'history-box').waitFor()
 assert.equal(errors.length,0,errors.join('\n'));assert.equal(egress.length,0)
 console.log('PASS narrow light layout and keyboard history actions')
 await narrow.close()
}finally{await browser.close();await new Promise(r=>server.close(r))}
