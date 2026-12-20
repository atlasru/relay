// Independent Chromium test of the actual Relay R12 renderer, synthetic local RPC only.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile,readdir,mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '../../source/node_modules/.pnpm/playwright-core@1.61.1/node_modules/playwright-core/index.mjs'

const ui=fileURLToPath(new URL('../ui-r13/',import.meta.url))
const captures=join(import.meta.dirname,'review-captures')
await mkdir(captures,{recursive:true})
const staticFiles=new Set((await readdir(ui)).filter(name=>/^[a-z0-9._-]+\.(mjs|js|html|css|svg|png)$/iu.test(name)))
for (const font of ['fonts/InterVariable.woff2','fonts/InterVariable-Italic.woff2']) staticFiles.add(font)
const types={woff2:'font/woff2',html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',mjs:'application/javascript; charset=utf-8',js:'application/javascript; charset=utf-8',svg:'image/svg+xml',png:'image/png'}
const website=createServer(async(req,res)=>{
  const raw=req.url==='/'?'index.html':req.url?.slice(1)
  if(req.method!=='GET'||!staticFiles.has(raw)){res.writeHead(404);res.end();return}
  try {
    const body=await readFile(join(ui,raw))
    res.writeHead(200,{'content-type':types[raw.split('.').at(-1)],'cache-control':'no-store','x-content-type-options':'nosniff'})
    res.end(body)
  }catch{res.writeHead(500);res.end()}
})
website.listen(0,'127.0.0.1')
await once(website,'listening')
const origin='http://127.0.0.1:'+website.address().port
const browser=await chromium.launch({
  executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,
  args:['--disable-background-networking','--disable-sync','--no-default-browser-check','--disable-extensions',
    '--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
})
const errors=[], network=[], blocked=[]
function instrument(opts) {
  if(opts.off)localStorage.setItem('relay-r12-autostart','off')
  if(opts.engine)localStorage.setItem('relay-r12-engine',opts.engine)
  const rows=[]
  let listen, release
  let ready=false, permissionMode='ask', decision='cancel'
  const gate=new Promise(resolve=>{release=resolve})
  const path='C:\\review-fixture\\Relay project'
  window.__review={rows,path,release,modeDecision(x){decision=x}}
  window.__TAURI__={
    event:{async listen(k,f){rows.push(['listen',k]);listen=f;return ()=>{}}},
    core:{async invoke(name,args={}){
      rows.push([name,args])
      if(name==='window_theme'||name==='ui_ready')return true
      if(name==='pick_path')return path
      if(name!=='engine_call')throw Error('Unexpected local method '+name)
      const {engine,method,params}=args
      if(engine==='dsh'){
        if(method==='status')return {status:ready?'ready':'stopped'}
        if(method==='start'){
          if(opts.hold)await gate
          ready=true
          const data={status:'ready',version:'0.3.0',workspace:'C:\\review-fixture\\engine-private'}
          listen?.({payload:{engine,type:'status',data}})
          return data
        }
        if(method==='sessions')return [{id:'test-dsh',title:'Проект проверки',mode:'project',workspace:path,workspaceGranted:true,permissionMode,updatedAt:Date.now()}]
        if(method==='providers')return [{id:'deepseek',name:'DeepSeek',connected:true,models:[{id:'review-m',name:'DeepSeek Flash',providerID:'deepseek'}]}]
        if(method==='usage')return {scope:'session',state:'unavailable'}
        if(method==='setPermissionMode'){
          if(decision==='cancel')return {cancelled:true}
          permissionMode=params.mode
          return {permissionMode}
        }
        if(method==='messages')return [
          {id:'q',role:'user',text:'разложи заметки по папкам'},
          {id:'a',role:'assistant',text:'**Готово.** Сохранил заметку в notes/README.md.\n\n| Папка | Содержимое |\n|---|---|\n| notes | Записи |'},
        ]
      }
      if(method==='status')return {status:'stopped'}
      if(method==='sessions'||method==='providers')return []
      if(method==='usage')return {scope:'session',state:'unavailable'}
      throw Error('Unexpected engine operation '+engine+'.'+method)
    }},
  }
}
async function page(options,viewport,scale=1) {
  const ctx=await browser.newContext({viewport,deviceScaleFactor:scale,serviceWorkers:'block',reducedMotion:'reduce'})
  await ctx.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin||url.protocol==='data:')return route.continue()
    if(url.origin==='http://local.adguard.org')blocked.push(url.origin)
    else network.push(url.origin)
    return route.abort('blockedbyclient')
  })
  await ctx.addInitScript(instrument,options)
  const p=await ctx.newPage()
  p.on('pageerror',e=>errors.push(String(e)))
  await p.goto(origin+'/',{waitUntil:'domcontentloaded'})
  await p.waitForFunction(()=>window.__review.rows.some(row=>row[0]==='ui_ready'))
  return {p,ctx}
}
function starts(rows){return rows.filter(([cmd,arg])=>cmd==='engine_call'&&arg.method==='start').map(([,arg])=>arg.engine)}
const calls=p=>p.evaluate(()=>window.__review.rows)
const isOpen=(p,id)=>p.locator(id).evaluate(el=>el.open)
async function noOverflow(p){assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true)}
try {
  const {p,ctx}=await page({hold:true},{width:1280,height:800})
  await p.waitForFunction(()=>window.__review.rows.some(([,arg])=>arg?.engine==='dsh'&&arg.method==='start'))
  await p.locator('#settings').click()
  assert.equal(await isOpen(p,'#settings-box'),true)
  assert.equal(await p.locator('#autostart').getAttribute('aria-checked'),'true')
  await p.keyboard.press('Escape')
  const prewarm=await calls(p)
  assert.equal(prewarm.find(([k])=>k==='listen')?.[1],'relay-event')
  assert.ok(prewarm.findIndex(([k])=>k==='ui_ready') < prewarm.findIndex(([,a])=>a?.engine==='dsh'&&a.method==='start'))
  assert.deepEqual(starts(prewarm),['dsh'])
  assert.ok(!prewarm.some(([,a])=>['prompt','authorize','newSession'].includes(a?.method)))
  await noOverflow(p)
  await p.evaluate(()=>window.__review.release())
  await p.getByRole('button',{name:/Проект проверки/u}).click()
  await p.locator('#messages strong').filter({hasText:'Готово.'}).waitFor()
  await p.locator('#messages table').waitFor()
  assert.equal(await p.locator('#usage-line').isVisible(),false)
  const access=p.locator('#permission-mode')
  assert.match(await access.getAttribute('aria-label'),/С подтверждением/u)
  await access.click()
  await p.locator('#permission-mode-options').getByRole('button',{name:/Запись в папке/u}).click()
  assert.match(await p.locator('#permission-mode-status').innerText(),/Доступ не изменён/u)
  assert.match(await access.getAttribute('aria-label'),/С подтверждением/u)
  await p.evaluate(()=>window.__review.modeDecision('accept'))
  await p.locator('#permission-mode-options').getByRole('button',{name:/Запись в папке/u}).click()
  await p.locator('#permission-mode-box:not([open])').waitFor({state:'attached'})
  assert.match(await access.getAttribute('aria-label'),/Запись в папке/u)
  for(const [,arg] of (await calls(p)).filter(([,a])=>a?.method==='setPermissionMode'))
    assert.deepEqual(arg.params,{sessionID:'test-dsh',mode:'workspace'})
  assert.deepEqual(starts(await calls(p)),['dsh'])
  await p.screenshot({path:join(captures,'relay-r12-review-chat.png'),animations:'disabled'})
  await ctx.close()

  const small=await page({off:true,engine:'opencode'},{width:680,height:610},1.25)
  await noOverflow(small.p)
  assert.equal(await small.p.locator('#rail-toggle').getAttribute('aria-expanded'),'false')
  await small.p.locator('#rail-toggle').click()
  assert.equal(await small.p.locator('#rail-toggle').getAttribute('aria-expanded'),'true')
  await small.p.keyboard.press('Escape')
  assert.equal(await small.p.locator('#rail-toggle').getAttribute('aria-expanded'),'false')
  assert.equal(await small.p.locator('#rail-toggle').evaluate(x=>document.activeElement===x),true)
  await small.p.locator('#top-settings').click()
  assert.equal(await small.p.locator('#autostart').getAttribute('aria-checked'),'false')
  await small.p.locator('#theme').click()
  assert.equal(await small.p.locator('html').getAttribute('data-theme'),'light')
  await small.p.keyboard.press('Escape')
  await small.p.locator('#prompt').fill('длинное сообщение '.repeat(30))
  await noOverflow(small.p)
  await small.p.screenshot({path:join(captures,'relay-r12-review-compact.png'),animations:'disabled'})
  assert.deepEqual(starts(await calls(small.p)),[])
  await small.ctx.close()
  assert.deepEqual(network,[])
  assert.deepEqual(errors,[])
  console.log('PASS renderer: listeners and native readiness precede one DSH prewarm; settings usable while starting; no unsolicited generation/auth; opt-out; native permission cancel/commit without renderer proof; markdown; narrow 125% layout/reduced motion; no external app resource requests')
} finally {
  await browser.close()
  website.closeAllConnections()
  website.close()
}
