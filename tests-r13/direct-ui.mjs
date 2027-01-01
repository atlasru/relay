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
function directFixture(){
 localStorage.setItem('relay.language','en')
 const f=window.__fixture, core=window.__TAURI__.core,old=core.invoke
 let connected=false
 const status=()=>({status:'ready',mode:'direct-api',capabilities:{credentialPersistence:true},connected,busy:false})
 f.state.dsh.ready=true
 core.invoke=async(command,args)=>{
  const {engine,method,params}=args??{}
  if(engine==='dsh'){
   if(['status','start','providers','authorize','authMethods','signOut'].includes(method)){
    f.calls.push([command,args])
    if(method==='status'||method==='start')return status()
    if(method==='providers')return [{id:'deepseek-direct',name:'DeepSeek API',connected,models:[{id:'deepseek-flash',name:'DeepSeek Flash',reasoning:{efforts:[{id:'low',name:'Low'},{id:'high',name:'High'},{id:'max',name:'Max'}],defaultEffort:'high'}}]}]
    if(method==='authMethods')return [{id:'api-key',type:'api',label:'DeepSeek API key',inputs:[{id:'apiKey',label:'API key',secret:true}]}]
    if(method==='authorize'){connected=true;f.emit('dsh','status',status());return {connected:true,status:'connected'}}
    if(method==='signOut'){connected=false;f.emit('dsh','status',status());return {connected:false}}
   }
  }
  return old(command,args)
 }
}
const sel=(p,id)=>p.locator('#'+id)
try{
 const ctx=await browser.newContext({viewport:{width:1280,height:800},colorScheme:'dark',serviceWorkers:'block'})
 ctx.setDefaultTimeout(10000)
 await ctx.addInitScript({content:'('+installFixture.toString()+')();('+directFixture.toString()+')();'})
 await ctx.route('**/*',r=>{const url=r.request().url();if(url.startsWith(base+'/')||url.startsWith('data:'))return r.continue();egress.push(url);return r.abort()})
 const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text())})
 await p.goto(base+'/',{waitUntil:'domcontentloaded'})
 await sel(p,'welcome-connect').waitFor({state:'visible'})
 assert.equal(await sel(p,'mode-select').isHidden(),true)
 assert.equal(await sel(p,'permission-mode').isHidden(),true)
 await p.screenshot({path:join(capture,'direct-first-run-dark.png'),animations:'disabled'})
 await sel(p,'welcome-connect').click()
 await p.getByRole('button',{name:'DeepSeek API Not connected'}).click()
 await p.getByRole('button',{name:'DeepSeek API key API key',exact:true}).click()
 await p.locator('#catalog input[type=password]').fill('synthetic-key-for-fixture')
 assert.equal(await p.locator('.remember-key input').isChecked(),false)
 await p.locator('.remember-key input').check()
 await p.screenshot({path:join(capture,'direct-add-key-dark.png'),animations:'disabled'})
 await p.getByRole('button',{name:'Connect',exact:true}).click()
 await p.locator('.model-option').filter({hasText:'DeepSeek Flash'}).click()
 await p.waitForFunction(()=>document.querySelector('#model-text').textContent==='DeepSeek Flash')
 assert(await sel(p,'welcome-connect').isHidden())
 const saved=await p.evaluate(()=>window.__fixture.calls.find(([,a])=>a?.method==='authorize')?.[1]?.params)
 assert.equal(saved.rememberKey,true)
 assert.equal(saved.providerID,'deepseek-direct')
 await sel(p,'model').click()
 await sel(p,'effort-range').press('End')
 assert.equal(await sel(p,'effort-title').textContent(),'Max')
 assert(await sel(p,'effort-persistent').isDisabled())
 await p.keyboard.press('Escape')
 await sel(p,'prompt').fill('Synthetic product acceptance question')
 await sel(p,'send').click()
 await p.waitForFunction(()=>window.__fixture.calls.some(([,a])=>a?.method==='prompt'))
 await sel(p,'abort').waitFor({state:'hidden'})
 const prompt=await p.evaluate(()=>window.__fixture.calls.find(([,a])=>a?.method==='prompt')?.[1])
 assert.equal(prompt.params.model.providerID,'deepseek-direct')
 assert.equal(prompt.params.model.reasoningEffort,'max')
 assert(!prompt.params.projectId)
 await p.screenshot({path:join(capture,'direct-chat-dark.png'),animations:'disabled'})
 assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([,a])=>a?.engine==='opencode'&&a?.method==='start').length),0)
 assert.equal(errors.length,0,errors.join('\n'))
 assert.equal(egress.length,0)
 console.log('PASS direct first-run, capability hiding, key entry with opt-in, model/effort, chat, no optional startup or egress')
 await ctx.close()
}finally{await browser.close();await new Promise(r=>server.close(r))}
