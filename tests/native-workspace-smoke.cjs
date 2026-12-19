const E = require('electron')
const { app, BrowserWindow, desktopCapturer } = E
const { writeFile, mkdir } = require('node:fs/promises')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const output = process.env.RELAY_SMOKE_OUTPUT
app.setAppPath(__dirname)
// Cloud test only: the production app uses Electron's real socket-based lock.
app.requestSingleInstanceLock = () => true
let ran = false
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(description, probe) {
  for (let i=0; i<85; i++) {
    try { const v = await probe(); if (v) return v } catch {}
    await pause(120)
  }
  throw Error('Timed out: '+description)
}
const timer = setTimeout(() => { console.error('SMOKE_TIMEOUT'); app.exit(1) }, 65_000)
function byLabel(owner, label) {
  return owner.webContents.executeJavaScript(`(() => {
    const b = document.querySelector('[data-relay-header] button[aria-label="${label}"]')
    if(!b) return false
    const r = b.getBoundingClientRect()
    return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}
  })()`)
}
async function click(owner, label) {
  const pos = await until('nav '+label, () => byLabel(owner,label))
  clickAt(owner,pos)
}
function clickAt(owner,pos) {
  owner.webContents.sendInputEvent({ ...pos, type:'mouseMove' })
  owner.webContents.sendInputEvent({ ...pos, button:'left', type:'mouseDown',clickCount:1 })
  owner.webContents.sendInputEvent({ ...pos, button:'left', type:'mouseUp',clickCount:1 })
}
async function selected(owner,label) {
  return owner.webContents.executeJavaScript(`document.querySelector('[data-relay-header] button[aria-current="page"]')?.getAttribute('aria-label')===${JSON.stringify(label)}`)
}
function occupied(owner, tool) {
  return owner.contentView.children.find(v => v.webContents?.getURL()===`dsh-app://relay-${tool}/index.html`)
}
function key(view,code) {
  const mod = process.platform==='darwin' ? 'meta' : 'control'
  view.webContents.sendInputEvent({type:'keyDown',keyCode:code,modifiers:[mod]})
  view.webContents.sendInputEvent({type:'keyUp',keyCode:code,modifiers:[mod]})
}
async function capture(owner, name, view) {
  await pause(450)
  if (process.env.DISPLAY && process.platform==='linux') {
    // Read the actual X11 surface, including embedded WebContentsViews.
    const xid = '0x'+owner.getNativeWindowHandle().readUInt32LE().toString(16)
    execFileSync('import',['-silent','-window',xid,join(output,name+'.png')],{timeout:5_000})
    return
  }
  // BrowserWindow.capturePage covers its DSH renderer. Capture the native child
  // separately so verification can reconstruct the exact in-window rectangle only if needed.
  const frame=(await owner.webContents.capturePage()).toPNG()
  await writeFile(join(output,name+'-surface.png'),frame)
  if (view) {
    await writeFile(join(output,name+'-child.png'),(await view.webContents.capturePage()).toPNG())
    await writeFile(join(output,name+'-bounds.json'),JSON.stringify(view.getBounds()))
  }
}
app.on('browser-window-created', (_event, owner) => {
  owner.webContents.on('console-message', d => { if (d.level==='error') console.error('RENDERER',d.message.slice(0,200)) })
  owner.webContents.on('did-finish-load', async () => {
    if(ran || !owner.webContents.getURL().startsWith('dsh-app://app/')) return
    ran=true
    try {
      await until('DSH default workspace + Relay navigation', async () => owner.isVisible() && await owner.webContents.executeJavaScript(`Boolean(document.querySelector('[data-relay-header]')&&document.body.innerText.includes('Default workspace'))`))
      owner.setSize(1280,720)
      await mkdir(output,{recursive:true})
      await capture(owner,'workspace')
      assert.equal(BrowserWindow.getAllWindows().length,1)
      console.log('READY: one DSH workspace')
      await click(owner,'OpenCode')
      const opencode=await until('OpenCode native view', async () => await selected(owner,'OpenCode') && occupied(owner,'opencode'))
      const open=opencode.webContents
      const root=await open.executeJavaScript(`({head:document.querySelector('h1')?.textContent,theme:document.documentElement.dataset.theme, bridge:typeof window.relayOpenCode?.invoke, local:typeof window.dshDesktop, node:typeof window.require})`)
      assert.equal(root.head,'OpenCode')
      assert.equal(root.bridge,'function')
      assert.equal(root.local,'undefined')
      assert.equal(root.node,'undefined')
      assert.equal(root.theme,'dark')
      assert.equal(BrowserWindow.getAllWindows().length,1)
      assert.ok(opencode.getBounds().y >= 40)
      await capture(owner,'opencode',opencode)
      console.log('READY: OpenCode mounted below same header')
      key(opencode,'3')
      const freefall=await until('Ctrl+3 from OpenCode', async () => await selected(owner,'Freefall') && occupied(owner,'freefall'))
      assert.equal(occupied(owner,'opencode'),undefined)
      assert.equal(BrowserWindow.getAllWindows().length,1)
      assert.equal(await freefall.webContents.executeJavaScript(`typeof window.relayFreefall?.invoke`),'function')
      await capture(owner,'freefall',freefall)
      console.log('READY: Freefall -> same BrowserWindow with exclusive native child')
      owner.setPosition(0,0)
      owner.setSize(1560,840)
      await until('wide tool fit', () => freefall.getBounds().width >= 1480 && freefall.getBounds().width <= owner.getContentBounds().width)
      await capture(owner,'freefall-wide',freefall)
      owner.setSize(900,700)
      await until('compact tool fit', () => freefall.getBounds().width <= owner.getContentBounds().width)
      key(freefall,'2')
      const old=await until('Ctrl+2 restores OpenCode', async () => await selected(owner,'OpenCode') && occupied(owner,'opencode'))
      assert.equal(old.webContents.id,open.id)
      await click(owner,'Settings')
      await until('settings removes native view', async () => await selected(owner,'Workspace') && !occupied(owner,'opencode') && !occupied(owner,'freefall') && await owner.webContents.executeJavaScript(`Boolean(document.querySelector('[data-shortcut-modal=settings]'))`))
      assert.equal(BrowserWindow.getAllWindows().length,1)
      await capture(owner,'settings')
      const lightPos = await until('Light setting', async () => await owner.webContents.executeJavaScript(`(() => {
        const button = [...document.querySelectorAll('[data-shortcut-modal=settings] button[aria-pressed]')].find(x => x.textContent.trim()==='Light')
        if(!button) return null
        const rect=button.getBoundingClientRect()
        return {x:Math.round(rect.x+rect.width/2),y:Math.round(rect.y+rect.height/2)}
      })()`))
      clickAt(owner,lightPos)
      await until('actual shared Light setting', async () => await owner.webContents.executeJavaScript(`document.documentElement.getAttribute('data-ds-theme-source')==='light' && document.documentElement.style.colorScheme==='light'`))
      owner.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'})
      owner.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'})
      await until('settings dismissed', async () => await owner.webContents.executeJavaScript(`!document.querySelector('[data-shortcut-modal=settings]')`))
      await click(owner,'Freefall')
      const light=await until('both native panes switched to Light', async () => {
        const found=occupied(owner,'freefall')
        return found && await selected(owner,'Freefall') && await found.webContents.executeJavaScript(`document.documentElement.dataset.theme==='light'`) && found
      })
      owner.setSize(1280,720)
      await until('light viewport width', () => light.getBounds().width >= 1250)
      await capture(owner,'freefall-light',light)
      await click(owner,'Models')
      await until('real Models section with GGUF', async () => await owner.webContents.executeJavaScript(`Boolean(document.querySelector('[data-shortcut-modal=settings]')?.innerText.includes('Choose GGUF'))`))
      await capture(owner,'models-light')
      console.log('PASS: user routes, native window count, isolated bridges, shared palette, resize, keyboard focus, retained tool and settings')
      clearTimeout(timer)
      // Exercise the real Host cleanup and normal no-active-work quit path.
      const quitDeadline = setTimeout(() => { console.error('SMOKE_QUIT_TIMEOUT'); process.exit(1) }, 12_000)
      app.once('will-quit', () => { clearTimeout(quitDeadline); console.log('READY: clean real quit reached will-quit') })
      app.quit()
    } catch (error) { console.error(error); clearTimeout(timer); app.exit(1) }
  })
})
import('./lib/main.js').catch(e => { console.error(e); app.exit(1) })
