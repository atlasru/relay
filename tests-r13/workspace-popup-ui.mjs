import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFile,readdir,mkdir} from 'node:fs/promises'
import {dirname,resolve,join,extname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {installFixture} from './ui-fixture.mjs'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),source=join(root,'ui-r13')
const output=resolve(process.argv[4]);await mkdir(output,{recursive:true})
const types={'.woff2':'font/woff2','.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.svg':'image/svg+xml','.png':'image/png'}
const files=new Set((await readdir(source)).filter(f=>/^[a-z0-9._-]+\.(mjs|js|css|html|png|svg)$/iu.test(f)))
for(const f of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(f))files.add('fonts/'+f)
const server=createServer(async(req,res)=>{
  const f=req.url==='/'?'index.html':req.url.slice(1)
  if(req.method!=='GET'||!files.has(f)){res.writeHead(404).end();return}
  res.writeHead(200,{'content-type':types[extname(f)],'cache-control':'no-store'})
  res.end(await readFile(join(source,f)))
})
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
const base='http://127.0.0.1:'+server.address().port,pw=await import(pathToFileURL(process.argv[2]).href)
const browser=await pw.chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']})
const issues=[],outside=[]
async function open(p){
  await p.locator('#compose-more').click()
  await p.locator('#compose-menu').waitFor({state:'visible'})
}
async function fit(p){
  const r=await p.evaluate(()=>{
    let a=document.querySelector('#compose-more').getBoundingClientRect(),m=document.querySelector('#compose-menu').getBoundingClientRect()
    const rows=[...document.querySelectorAll('#compose-menu [role=menuitem]')].map(e=>{
      const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
      return e.contains(hit)
    })
    return {a:{top:a.top,bottom:a.bottom,left:a.left},m:{top:m.top,bottom:m.bottom,left:m.left,right:m.right,width:m.width,height:m.height},w:innerWidth,h:innerHeight,rows,position:getComputedStyle(document.querySelector('#compose-menu')).position}
  })
  assert.equal(r.position,'fixed')
  assert(r.m.top>=0&&r.m.left>=0&&r.m.right<=r.w+.5&&r.m.bottom<=r.h+.5,JSON.stringify(r))
  assert(r.m.height>0&&r.m.width>0)
  assert(r.m.bottom<=r.a.top+1||r.m.top>=r.a.bottom-1,JSON.stringify(r))
  assert(r.rows[0],'first action must receive pointer events')
  return r
}
try{
  for(const [w,h,scale,lang,theme] of [[1920,1080,1.25,'en','dark'],[1280,720,1,'en','dark'],[640,480,1.25,'ru','light'],[551,420,1,'ru','dark']]){
    const ctx=await browser.newContext({viewport:{width:w,height:h},deviceScaleFactor:scale,serviceWorkers:'block',colorScheme:theme})
    await ctx.addInitScript(installFixture)
    await ctx.addInitScript(({lang,theme})=>{localStorage.setItem('relay.language',lang);localStorage.setItem('relay-theme',theme)},{lang,theme})
    await ctx.route('**/*',r=>{if(r.request().url().startsWith(base+'/')||r.request().url().startsWith('data:'))return r.continue();outside.push(r.request().url());return r.abort()})
    const p=await ctx.newPage()
    p.on('pageerror',e=>issues.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))issues.push(m.text())})
    await p.goto(base+'/',{waitUntil:'domcontentloaded'})
    await p.waitForFunction(()=>window.__fixture.calls.some(([cmd])=>cmd==='ui_ready'))
    if(await p.locator('#wb-panel-chat').isVisible())await p.locator('#wb-panel-chat').click()
    await p.locator('#compose-more').waitFor()
    // Standard desktop split view: pointer drag, keyboard adjustment and reset.
    if(w>=1051){
      for(const [kind,id,sign] of [['rail','wb-resize-rail',1],['agent','wb-resize-agent',-1]]){
        const handle=p.locator('#'+id),panel=p.locator(kind==='rail'?'#rail':'#chat')
        const before=(await panel.boundingBox()).width,box=await handle.boundingBox()
        await p.mouse.move(box.x+box.width/2,box.y+box.height/2)
        await p.mouse.down();await p.mouse.move(box.x+box.width/2+sign*44,box.y+box.height/2,{steps:5});await p.mouse.up()
        const after=(await panel.boundingBox()).width
        assert(after>=before+30,`${kind}: ${before} → ${after}`)
        assert(Number(await p.evaluate(k=>localStorage.getItem('relay.wb.width.'+k),kind))>=before+30)
        await handle.focus();await p.keyboard.press(sign===1?'ArrowLeft':'ArrowRight')
        assert((await panel.boundingBox()).width<after)
        await p.keyboard.press('Enter')
        assert(Math.abs((await panel.boundingBox()).width-before)<2)
        assert.equal(await p.evaluate(k=>localStorage.getItem('relay.wb.width.'+k),kind),null)
      }
    }else{
      assert(await p.locator('#wb-resize-agent').isHidden())
      assert(await p.locator('#wb-resize-rail').isHidden())
    }
    await open(p);const geom=await fit(p)
    assert.equal(await p.locator('#compose-more').getAttribute('aria-expanded'),'true')
    assert.equal(await p.evaluate(()=>document.activeElement?.getAttribute('role')),'menuitem')
    await p.keyboard.press('End');assert.equal(await p.evaluate(()=>document.activeElement===document.querySelector('#compose-menu [role=menuitem]:last-child')),true)
    await p.keyboard.press('Home');assert.equal(await p.evaluate(()=>document.activeElement===document.querySelector('#compose-menu [role=menuitem]:first-child')),true)
    await p.keyboard.press('Escape');assert(await p.locator('#compose-menu').isHidden())
    assert.equal(await p.evaluate(()=>document.activeElement?.id),'compose-more')
    await p.locator('#prompt').fill('line\n'.repeat(8))
    await open(p);await fit(p)
    await p.screenshot({path:join(output,`popup-${w}-${h}-${theme}.png`),animations:'disabled'})
    await p.locator('#wb-chat-head').click();assert(await p.locator('#compose-menu').isHidden())
    await open(p);await p.locator('#compose-menu [role=menuitem]').last().click()
    assert(await p.locator('#compose-menu').isHidden());assert(await p.locator('#palette-search').isVisible())
    const chrome=await p.evaluate(()=>({
      title:getComputedStyle(document.querySelector('#wb-window-title')).visibility,
      root:getComputedStyle(document.querySelector('#wb-scope-path')).display,
      duplicate:getComputedStyle(document.querySelector('#wb-file-path')).display,
      notes:['wb-local-note','wb-chat-note'].map(id=>document.getElementById(id).getBoundingClientRect().width),
      descriptions:[document.getElementById('composer').getAttribute('aria-describedby'),document.getElementById('wb-save-as').getAttribute('aria-describedby')]
    }))
    assert.deepEqual(chrome.descriptions,['wb-chat-note','wb-local-note'])
    assert.equal(chrome.title,'hidden');assert.equal(chrome.root,'none');assert.equal(chrome.duplicate,'none')
    assert(chrome.notes.every(x=>x<=1),JSON.stringify(chrome))
    // This same geometry must work after a conversation starts (fixture only).
    if(w===1280){
      await p.keyboard.press('Escape')
      await p.locator('#prompt').fill('Synthetic menu regression.')
      await p.locator('#prompt').press('Enter')
      await p.locator('.msg.assistant').waitFor({timeout:15000})
      await open(p);await fit(p)
      await p.setViewportSize({width:1150,height:540})
      await p.waitForFunction(()=>{const r=document.getElementById('compose-menu').getBoundingClientRect();return r.right<=innerWidth&&r.bottom<=innerHeight})
      await fit(p)
      await p.keyboard.press('Escape');assert(await p.locator('#compose-menu').isHidden())
    }
    console.log('PASS',w,h,scale,lang,theme,geom.m)
    await ctx.close()
  }
  assert.deepEqual(issues,[]);assert.deepEqual(outside,[])
}finally{await browser.close();await new Promise(r=>server.close(r))}
