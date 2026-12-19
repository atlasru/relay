const { app, BrowserWindow } = require('electron')
const { mkdir, writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const output = process.env.RELAY_SMOKE_OUTPUT
app.setAppPath(__dirname)
// Only this isolated Linux integration test substitutes its unavailable AF_UNIX lock.
app.requestSingleInstanceLock = () => true
let ran = false
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(description, probe) {
  for (let i=0; i<100; i++) {
    try { const v = await probe(); if (v) return v } catch {}
    await pause(120)
  }
  throw Error('Timed out: '+description)
}
const timer = setTimeout(() => { console.error('SMOKE_TIMEOUT'); app.exit(1) }, 100_000)
function point(owner, selector, text) {
  return owner.webContents.executeJavaScript(`(() => {
    const matches = [...document.querySelectorAll(${JSON.stringify(selector)})]
    const b = matches.find(item => {
      const r = item.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && (${JSON.stringify(text ?? null)}===null || item.textContent.trim()===${JSON.stringify(text ?? null)})
    })
    if (!b) return null
    const r = b.getBoundingClientRect()
    return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}
  })()`)
}
async function click(owner, selector, text) {
  clickAt(owner, await until('UI '+selector, () => point(owner,selector,text)))
}
function clickAt(owner,p) {
  owner.webContents.sendInputEvent({ ...p, type:'mouseMove' })
  owner.webContents.sendInputEvent({ ...p, button:'left', type:'mouseDown',clickCount:1 })
  owner.webContents.sendInputEvent({ ...p, button:'left', type:'mouseUp',clickCount:1 })
}
async function selected(owner,route) {
  return owner.webContents.executeJavaScript(`Boolean(document.querySelector('[data-relay-frame][data-relay-route="${route}"]')||document.querySelector('button[data-relay-route="${route}"][aria-current="page"]'))`)
}
function occupied(owner, tool) {
  return owner.contentView.children.find(v => v.webContents?.getURL()===`dsh-app://relay-${tool}/index.html`)
}
function key(view,code) {
  const mod = process.platform==='darwin' ? 'meta' : 'control'
  view.webContents.sendInputEvent({type:'keyDown',keyCode:code,modifiers:[mod]})
  view.webContents.sendInputEvent({type:'keyUp',keyCode:code,modifiers:[mod]})
}
function escape(owner) {
  owner.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'})
  owner.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'})
}
async function capture(owner, name, view) {
  if (name.startsWith('workspace')) {
    await until('ready chat composer with model selector', () => owner.webContents.executeJavaScript(`(() => {
      const picker = document.querySelector('[data-relay-model-picker]')
      const placeholder = document.querySelector('[data-composer-placeholder]')
      return !!picker?.getClientRects().length && placeholder?.textContent.trim()==='Ask Relay' && !!placeholder.getClientRects().length
    })()`))
  }
  await pause(350)
  if (process.env.DISPLAY && process.platform==='linux') {
    // Capture the real complete native surface, not a reconstruction of its embedded view.
    const xid = '0x'+owner.getNativeWindowHandle().readUInt32LE().toString(16)
    execFileSync('import',['-silent','-window',xid,join(output,name+'.png')],{timeout:5_000})
    return
  }
  await writeFile(join(output,name+'-surface.png'),(await owner.webContents.capturePage()).toPNG())
  if (view) {
    await writeFile(join(output,name+'-child.png'),(await view.webContents.capturePage()).toPNG())
    await writeFile(join(output,name+'-bounds.json'),JSON.stringify(view.getBounds()))
  }
}
async function checkGeometry(owner, view) {
  const zoom = owner.webContents.getZoomFactor()
  const size = owner.getContentBounds()
  const rect = await owner.webContents.executeJavaScript(`(() => {
    const node = document.querySelector('[data-relay-tool-mount]')
    if (!node) return null
    const {x,y,width,height} = node.getBoundingClientRect()
    const rail = document.querySelector('[data-relay-sidebar]')
    return {x,y,width,height,railRight: rail?.getBoundingClientRect().right ?? 0}
  })()`)
  if (rect===null || !view.getVisible()) return false
  const b = view.getBounds()
  return rect.railRight >= 50 && b.x >= 56*zoom && b.x >= Math.floor(rect.railRight*zoom)-1
    && b.y >= 40*zoom && Math.abs(b.x-Math.ceil(rect.x*zoom))<=2
    && Math.abs(b.y-Math.ceil(rect.y*zoom))<=2 && Math.abs(b.width-rect.width*zoom)<=2
    && b.x+b.width<=size.width && b.y+b.height<=size.height && b.width>250
}
app.on('browser-window-created', (_event, owner) => {
  owner.webContents.on('console-message', d => { if (d.level==='error') console.error('RENDERER',d.message.slice(0,200)) })
  owner.webContents.on('did-finish-load', async () => {
    if(ran || !owner.webContents.getURL().startsWith('dsh-app://app/')) return
    ran=true
    try {
      await until('real DSH workspace and persistent nav', async () => owner.isVisible() && await point(owner,'button[data-relay-route="opencode"]'))
      await until('Relay window title', async () => await owner.webContents.executeJavaScript(`document.title.includes('Relay Desktop')`))
      owner.setPosition(0,0)
      owner.setSize(1280,720)
      await mkdir(output,{recursive:true})
      await capture(owner,'workspace-1280')
      const typography = await owner.webContents.executeJavaScript(`(() => {
        const font = el => el ? parseFloat(getComputedStyle(el).fontSize) : NaN
        const tool = document.querySelector('button[data-relay-route="opencode"]')
        const placeholder = document.querySelector('[data-composer-placeholder]')
        const content = parseFloat(getComputedStyle(document.body).getPropertyValue('--dsh-content-font-size'))
        return { sidebar:font(tool), placeholder:font(placeholder), content }
      })()`)
      assert.ok(typography.sidebar >= 15 && typography.sidebar <= 16, JSON.stringify(typography))
      assert.ok(typography.placeholder >= 15 && typography.placeholder <= 17, JSON.stringify(typography))
      assert.ok(typography.content >= 15 && typography.content <= 16, JSON.stringify(typography))
      await writeFile(join(output,'typography.json'),JSON.stringify(typography))
      assert.equal(BrowserWindow.getAllWindows().length,1)
      console.log('READY: one DSH workspace with sidebar routes')
      await click(owner,'button[data-relay-route="opencode"]')
      const opencode=await until('OpenCode native view', async () => await selected(owner,'opencode') && occupied(owner,'opencode'))
      const open=opencode.webContents
      const root=await open.executeJavaScript(`({head:document.querySelector('h1')?.textContent.trim(),theme:document.documentElement.dataset.theme, bridge:typeof window.relayOpenCode?.invoke, local:typeof window.dshDesktop, node:typeof window.require})`)
      assert.equal(root.head,'OpenCode')
      assert.equal(root.bridge,'function')
      assert.equal(root.local,'undefined')
      assert.equal(root.node,'undefined')
      assert.equal(root.theme,'dark')
      assert.equal(BrowserWindow.getAllWindows().length,1)
      await until('OpenCode content excludes sidebar', () => checkGeometry(owner,opencode))
      const expandedX = opencode.getBounds().x
      assert.ok(expandedX >= 230)
      await capture(owner,'opencode-1280',opencode)
      await click(owner,'[data-relay-sidebar] button[aria-label="More"]')
      await until('sidebar More appears above the detached native view', async () => await selected(owner,'opencode') && !occupied(owner,'opencode') && await owner.webContents.executeJavaScript(`[...document.querySelectorAll('[role=menu]')].some(menu=>menu.getClientRects().length>0)`))
      escape(owner)
      await until('closing More restores the same OpenCode view', async () => occupied(owner,'opencode')===opencode && await checkGeometry(owner,opencode))
      console.log('READY: sidebar More suspends native child only until its menu closes')
      await click(owner,'[data-relay-sidebar-toggle]')
      await until('collapsed sidebar with native child preserved', async () => occupied(owner,'opencode')===opencode && opencode.getBounds().x === 56 && await checkGeometry(owner,opencode))
      assert.equal(opencode.getBounds().x,56)
      const toggle = await point(owner,'[data-relay-sidebar-toggle]')
      assert.ok(toggle && toggle.x >= 24 && toggle.x <= 32 && toggle.y >= 57, JSON.stringify(toggle))
      await capture(owner,'opencode-collapsed-1280',opencode)
      await click(owner,'[data-relay-sidebar-toggle]')
      await until('sidebar expansion without reloading the same child', async () => occupied(owner,'opencode')===opencode && opencode.getBounds().x===expandedX && await checkGeometry(owner,opencode))
      console.log('READY: click and collapse persistent sidebar from OpenCode, child kept alive')
      key(opencode,'3')
      const freefall=await until('Ctrl+3 from OpenCode', async () => await selected(owner,'freefall') && occupied(owner,'freefall'))
      assert.equal(occupied(owner,'opencode'),undefined)
      assert.equal(BrowserWindow.getAllWindows().length,1)
      assert.equal(await freefall.webContents.executeJavaScript(`typeof window.relayFreefall?.invoke`),'function')
      await until('Freefall content excludes sidebar', () => checkGeometry(owner,freefall))
      await capture(owner,'freefall-1280',freefall)
      owner.setPosition(0,0)
      owner.setSize(1920,1032)
      await until('wide tool fit', async () => owner.getContentBounds().width===1920 && freefall.getBounds().width >= 1580 && await checkGeometry(owner,freefall))
      await capture(owner,'freefall-1920',freefall)
      key(freefall,'2')
      const old=await until('Ctrl+2 restores OpenCode identity and state', async () => await selected(owner,'opencode') && occupied(owner,'opencode'))
      assert.equal(old.webContents.id,open.id)
      await capture(owner,'opencode-1920',old)
      const search = await point(owner,'[data-relay-search]')
      if (search!==null) {
        clickAt(owner,search)
        await until('sidebar Search returns to Workspace without native child', async () => await selected(owner,'workspace') && !occupied(owner,'opencode'))
        escape(owner)
        await pause(250)
        await click(owner,'button[data-relay-route="openCode"],button[data-relay-route="opencode"]')
        await until('tool returns after Search', async () => await selected(owner,'opencode') && occupied(owner,'opencode')===opencode)
        console.log('READY: Search is not covered by native OpenCode')
      }
      const newChat = await point(owner,'[data-relay-new-chat]')
      if(newChat!==null) {
        clickAt(owner,newChat)
        await until('New chat from active tool returns to visible Workspace', async () => await selected(owner,'workspace') && !occupied(owner,'opencode'))
        await click(owner,'button[data-relay-route="opencode"]')
        await until('OpenCode session kept after New chat', async () => await selected(owner,'opencode') && occupied(owner,'opencode')===opencode)
        console.log('READY: New chat remains available while tool is active')
      }
      await click(owner,'button[data-relay-route="workspace"]')
      await until('dark wide chat workspace', async () => await selected(owner,'workspace') && !occupied(owner,'opencode'))
      await capture(owner,'workspace-1920')
      await click(owner,'button[data-relay-route="opencode"]')
      await until('OpenCode active before shared Settings', async () => await selected(owner,'opencode') && occupied(owner,'opencode')===opencode)
      owner.setSize(1280,720)
      await click(owner,'[data-relay-settings]')
      await until('Settings can be opened from active sidecar without overlap', async () => !occupied(owner,'opencode') && !occupied(owner,'freefall') && await owner.webContents.executeJavaScript(`Boolean(document.querySelector('[data-shortcut-modal=settings]'))`))
      assert.equal(BrowserWindow.getAllWindows().length,1)
      await capture(owner,'settings-1280')
      await click(owner,'[data-shortcut-modal=settings] button[aria-pressed]','Light')
      await until('actual Settings Light switch', async () => await owner.webContents.executeJavaScript(`document.documentElement.getAttribute('data-ds-theme-source')==='light' && document.documentElement.style.colorScheme==='light'`))
      escape(owner)
      await until('settings dismissed', async () => await owner.webContents.executeJavaScript(`!document.querySelector('[data-shortcut-modal=settings]')`))
      await click(owner,'button[data-relay-route="freefall"]')
      const light=await until('both normal and native surfaces use Light', async () => {
        const view=occupied(owner,'freefall')
        return view && await selected(owner,'freefall') && await view.webContents.executeJavaScript(`document.documentElement.dataset.theme==='light'`) && view
      })
      await until('light viewport beside sidebar measured correctly', () => checkGeometry(owner,light))
      await capture(owner,'freefall-light-1280',light)
      await click(owner,'button[data-relay-route="workspace"]')
      await until('light workspace restored', async()=> await selected(owner,'workspace') && !occupied(owner,'freefall'))
      owner.setPosition(0,0); owner.setSize(1920,1032)
      await capture(owner,'workspace-light-1920')
      await click(owner,'[data-relay-model-picker]')
      await until('real integrated model selector opens', async () => await owner.webContents.executeJavaScript(`
        (() => {
          const button=document.querySelector('[data-relay-model-picker]')
          return button?.getAttribute('aria-expanded')==='true' ||
            [...document.querySelectorAll('[role=dialog],[role=listbox],[role=menu]')].some(el=>el.getClientRects().length>0)
        })()`))
      await capture(owner,'model-picker-1920')
      escape(owner)
      console.log('PASS: persistent sidebar, layout/bounds 1280 and 1920, true theme, one window, authenticated native bridges and route retention')
      clearTimeout(timer)
      const quitDeadline = setTimeout(() => { console.error('SMOKE_QUIT_TIMEOUT'); process.exit(1) }, 12_000)
      app.once('will-quit',()=>{clearTimeout(quitDeadline);console.log('READY: clean real quit reached will-quit')})
      app.quit()
    } catch (error) { console.error(error); clearTimeout(timer); app.exit(1) }
  })
})
import('./lib/main.js').catch(e => { console.error(e); app.exit(1) })
