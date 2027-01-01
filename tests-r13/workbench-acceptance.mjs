// Product acceptance fixture: all paths and file text are synthetic.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFile,readdir,mkdir} from 'node:fs/promises'
import {dirname,resolve,join,extname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {installFixture} from './ui-fixture.mjs'
const source=resolve(dirname(fileURLToPath(import.meta.url)),'../ui-r13'),out=resolve(process.argv[4])
await mkdir(out,{recursive:true})
const types={'.woff2':'font/woff2','.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.svg':'image/svg+xml','.png':'image/png'}
const allowed=new Set((await readdir(source)).filter(f=>/^[a-z0-9._-]+\.(mjs|js|css|html|png|svg)$/iu.test(f)))
for(const f of await readdir(join(source,'fonts')))if(/^[a-z0-9._-]+\.woff2$/iu.test(f))allowed.add('fonts/'+f)
const server=createServer(async(req,res)=>{const f=req.url==='/'?'index.html':req.url.slice(1);if(req.method!=='GET'||!allowed.has(f)){res.writeHead(404).end();return}
  res.writeHead(200,{'content-type':types[extname(f)],'cache-control':'no-store'});res.end(await readFile(join(source,f)))})
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
const base='http://127.0.0.1:'+server.address().port,{chromium}=await import(pathToFileURL(process.argv[2]).href)
const browser=await chromium.launch({executablePath:process.argv[3],headless:true,args:['--disable-background-networking','--disable-sync','--disable-component-update','--no-default-browser-check']})
function nativeFixture(theme){
  localStorage.setItem('relay.language','en');localStorage.setItem('relay-theme',theme)
  const longCs=[
    'using System;', 'using System.Collections.Generic;', 'using System.Diagnostics;', 'using System.Threading;', '',
    'namespace RelayFixture.Workbench;', '',
    '/// <summary>Local synthetic data for editor acceptance tests.</summary>',
    'internal sealed class TrayState', '{',
    '    private readonly Dictionary<string, bool> _entries = new();',
    '    private readonly object _gate = new();', '',
    '    public event EventHandler<string>? Changed;', '',
    '    public IReadOnlyCollection<string> Enabled',
    '    {',
    '        get', '        {',
    '            lock (_gate)', '            {',
    '                var result = new List<string>();',
    '                foreach (var item in _entries)',
    '                    if (item.Value) result.Add(item.Key);',
    '                return result;', '            }', '        }', '    }', '',
    '    public void Set(string name, bool enabled)', '    {',
    '        ArgumentException.ThrowIfNullOrWhiteSpace(name);',
    '        lock (_gate)', '        {',
    '            if (_entries.TryGetValue(name, out var previous) && previous == enabled)',
    '                return;', '            _entries[name] = enabled;', '        }',
    '        Changed?.Invoke(this, name);', '    }', '',
    '    public string Describe(string name)', '    {',
    '        lock (_gate)', '        {',
    '            return _entries.TryGetValue(name, out var enabled)',
    '                ? $"Entry {name}: {(enabled ? \"enabled\" : \"disabled\")}"',
    '                : "Unknown entry";', '        }', '    }',
    ...Array.from({length:28},(_,i)=>[
      '', '    // Synthetic example method, not executed.', '    public int Sample'+i+'(int value)', '    {',
      '        var result = Math.Clamp(value, 0, 100);','        return result + '+i+';', '    }'
    ]).flat(), '}',''].join('\n')
  const files={
    'src/AudioActivity.cs':'using System;\nnamespace RelayFixture;\ninternal class AudioActivity { public bool Active { get; set; } }\n',
    'src/Bluetooth.cs':'using System;\nnamespace RelayFixture;\ninternal record Bluetooth(bool Connected);\n',
    'src/Program.cs':'using System;\nConsole.WriteLine("Synthetic application");\n',
    'src/Tray.cs':longCs, 'src/config/settings.json':'{"theme":"dark","enabled":true}\n',
    'src/helpers/util.ts':'export const value = 42;\n','src/helpers/bridge.rs':'fn main() { println!("hello"); }\n',
    'src/helpers/check.py':'def ready():\n    return True\n','tests/TrayTests.cs':'// synthetic tests\n',
    'README.md':'# Synthetic fixture\n','package.json':'{"name":"synthetic"}\n','RelayFixture.csproj':'<Project />\n'
  }
  const dirs={'.':[{name:'src',directory:true},{name:'tests',directory:true},{name:'README.md',directory:false},{name:'package.json',directory:false},{name:'RelayFixture.csproj',directory:false}],
    'src':[{name:'config',directory:true},{name:'helpers',directory:true},...['AudioActivity.cs','Bluetooth.cs','Program.cs','Tray.cs'].map(name=>({name,directory:false}))],
    'src/config':[{name:'settings.json',directory:false}], 'src/helpers':[{name:'util.ts',directory:false},{name:'bridge.rs',directory:false},{name:'check.py',directory:false}],
    'tests':[{name:'TrayTests.cs',directory:false}]}
  const state={token:null,calls:[],files,dirs,copies:[]};window.__workbenchFixture=state;window.__fixture.state.dsh.ready=true
  const core=window.__TAURI__.core,old=core.invoke
  core.invoke=async(cmd,args)=>{
    if(!cmd.startsWith('workspace_'))return old(cmd,args)
    state.calls.push([cmd,args])
    if(cmd==='workspace_open'){state.token='00000000-0000-0000-0000-000000000001';return {mode:'folder',token:state.token,root:'C:\\fixtures\\RelayFixture',label:'RelayFixture'}}
    if(args.token!==state.token||!state.token)throw Error('Missing fixture grant')
    if(cmd==='workspace_list'&&Object.hasOwn(dirs,args.path))return {entries:dirs[args.path],truncated:false}
    if(cmd==='workspace_read'&&Object.hasOwn(files,args.path))return {path:args.path,name:args.path.split('/').at(-1),text:files[args.path],stamp:'fixture'}
    if(cmd==='workspace_save_as'){
      state.copies.push(args.text);const name=args.text===''?'NewFile.cs':'Tray-copy.cs',path='src/'+name;
      if(Object.hasOwn(files,path))throw Error('Fixture refuses overwrite');
      files[path]=args.text;dirs.src.push({name,directory:false});
      return {path,name,bytes:new TextEncoder().encode(args.text).length}
    }
    if(cmd==='workspace_close'){state.token=null;return {closed:true}}
    throw Error('Unsupported fixture method')
  }
}
const errors=[],egress=[]
const before=process.argv.includes('--baseline')
async function run(w,h,scale,theme){
  const ctx=await browser.newContext({viewport:{width:w,height:h},deviceScaleFactor:scale,serviceWorkers:'block',colorScheme:theme})
  await ctx.addInitScript({content:'('+installFixture.toString()+')();('+nativeFixture.toString()+')('+JSON.stringify(theme)+');'})
  await ctx.route('**/*',r=>{if(r.request().url().startsWith(base+'/')||r.request().url().startsWith('data:'))return r.continue();egress.push(r.request().url());return r.abort()})
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(/Content Security Policy|Refused to/.test(m.text()))errors.push(m.text())})
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>window.__fixture.calls.some(([cmd])=>cmd==='ui_ready'));await p.evaluate(()=>document.fonts.ready)
  await p.locator('#wb-empty-folder').click();await p.locator('.wb-row[data-path="src"]').waitFor()
  assert.equal(await p.evaluate(()=>window.__workbenchFixture.calls.filter(([cmd])=>cmd==='workspace_read').length),0)
  await p.locator('.wb-row[data-path="src"]').click()
  for(const name of ['AudioActivity.cs','Bluetooth.cs','Program.cs','Tray.cs']){
    await p.locator('.wb-row[data-path="src/'+name+'"]').click()
    await p.locator('.wb-tab[data-tab="src/'+name+'"][aria-selected="true"]').waitFor()
  }
  const host=p.locator('#wb-code');assert.equal(await host.getAttribute('data-editor'),'codemirror6');assert.equal(await host.getAttribute('data-language'),'C#')
  await p.locator('#wb-code .relay-hl-keyword').first().waitFor()
  assert.equal(await p.evaluate(()=>window.__workbenchFixture.calls.filter(([cmd])=>cmd==='workspace_read').length),4)
  const layout=await p.evaluate(()=>{
    const box=id=>document.getElementById(id).getBoundingClientRect()
    const editor=document.querySelector('#wb-code').shadowRoot.querySelector('.cm-scroller')
    return {tabsHeight:box('wb-tabs').height,tabToCode:box('wb-code-panel').top-box('wb-tabs').bottom,codeHeight:box('wb-code-panel').height,
      width:innerWidth,scrollWidth:document.documentElement.scrollWidth,lineHeight:getComputedStyle(editor).lineHeight,
      toolbar:document.getElementById('wb-toolbar')?getComputedStyle(document.getElementById('wb-toolbar')).display:'none',editorCanScroll:editor.scrollHeight>editor.clientHeight}
  })
  assert(layout.scrollWidth<=w+1&&layout.editorCanScroll&&layout.codeHeight>200,JSON.stringify(layout))
  if(!before){assert(layout.tabToCode<=2&&layout.toolbar==='none',JSON.stringify(layout));assert(layout.tabsHeight<=32,JSON.stringify(layout))}
  await p.screenshot({path:join(out,`${before?'before':'after'}-workbench-${w}-${theme}.png`),animations:'disabled'})
  if(!before&&w===1440){
    // True type icons: different vector geometry, not one generic icon tinted.
    const icons=await p.evaluate(()=>['src/Tray.cs','package.json','README.md','RelayFixture.csproj'].map(path=>{
      const icon=document.querySelector('.wb-row[data-path="'+path+'"] .wb-format-icon')
      return {format:icon?.dataset.format,shape:icon?.querySelector('path')?.getAttribute('d')}
    }))
    assert(icons.every(x=>x.format&&x.shape));assert.equal(new Set(icons.map(x=>x.shape)).size,4)
    await p.locator('.wb-row[data-path="RelayFixture.csproj"]').click()
    await p.locator('#wb-code[data-language="XML"]').waitFor()
    await p.locator('.wb-row[data-path="src/Tray.cs"]').click()
    await p.locator('#wb-code[data-language="C#"]').waitFor()
    // Use real keyboard commands against the currently focused pane. No search
    // should read unseen file contents or request additional native listing.
    const counts=()=>p.evaluate(()=>window.__workbenchFixture.calls.map(([cmd])=>cmd))
    await p.locator('#wb-code .cm-content').focus()
    const beforeQuick=await counts()
    await p.keyboard.press('Control+p')
    await p.locator('#wb-quick-open').waitFor({state:'visible'})
    await p.locator('#wb-quick-input').fill('Bluetooth')
    await p.locator('#wb-quick-results [role=option][data-path="src/Bluetooth.cs"]').waitFor()
    assert.deepEqual(await counts(),beforeQuick)
    await p.locator('#wb-quick-input').press('Enter')
    await p.locator('.wb-tab[data-tab="src/Bluetooth.cs"][aria-selected="true"]').waitFor()
    assert.deepEqual(await counts(),beforeQuick)
    // An unlisted directory is explicitly expanded, then its names are findable.
    await p.locator('.wb-row[data-path="src/helpers"]').click()
    await p.locator('.wb-row[data-path="src/helpers/util.ts"]').waitFor()
    const afterExpand=await counts()
    await p.keyboard.press('Control+p')
    await p.locator('#wb-quick-input').fill('util.ts')
    await p.locator('#wb-quick-results [role=option][data-path="src/helpers/util.ts"]').waitFor()
    assert.deepEqual(await counts(),afterExpand)
    await p.screenshot({path:join(out,'after-quick-open-dark.png'),animations:'disabled'})
    await p.locator('#wb-quick-input').press('Enter')
    await p.locator('.wb-tab[data-tab="src/helpers/util.ts"][aria-selected="true"]').waitFor()
    assert.equal((await counts()).filter(x=>x==='workspace_read').length,afterExpand.filter(x=>x==='workspace_read').length+1)
    // The local file-tree menu must be bounded and close on Escape.
    await p.locator('.wb-row[data-path="src/Tray.cs"]').click({button:'right'})
    await p.locator('#wb-explorer-menu').waitFor({state:'visible'})
    const menu=await p.locator('#wb-explorer-menu').boundingBox()
    assert(menu&&menu.x>=0&&menu.y>=0&&menu.x+menu.width<=w+1&&menu.y+menu.height<=h+1)
    await p.screenshot({path:join(out,'after-explorer-context-dark.png'),animations:'disabled'})
    await p.keyboard.press('Escape');assert(await p.locator('#wb-explorer-menu').isHidden())
    // Command palette is distinct from filename search.
    await p.keyboard.press('Control+Shift+p');await p.locator('#palette-search').waitFor()
    assert(await p.locator('#wb-quick-open').isHidden())
    await p.keyboard.press('Escape')
    // Save As is explicit, never modifies the original; new file picker can
    // create a fresh empty file via the same exclusive native operation.
    await p.locator('.wb-row[data-path="src/Tray.cs"]').click()
    const original=await p.evaluate(()=>window.__workbenchFixture.files['src/Tray.cs'])
    const editor=p.locator('#wb-code .cm-content')
    await editor.focus();await p.keyboard.press('Control+End');await p.keyboard.insertText('// integration draft')
    await p.locator('#wb-dirty').filter({hasText:'Draft'}).waitFor()
    await p.keyboard.press('Control+s')
    await p.waitForFunction(()=>window.__workbenchFixture.copies.length===1)
    assert.equal(await p.evaluate(()=>window.__workbenchFixture.files['src/Tray.cs']),original)
    assert((await p.evaluate(()=>window.__workbenchFixture.copies[0])).endsWith('// integration draft'))
    // Actual app native adapter is still mocked: no file was overwritten.
    await p.locator('#wb-editor-message').filter({hasText:'Copy created'}).waitFor()
    if(await p.locator('#wb-new-file').isVisible()){
      await p.locator('#wb-new-file').click()
      await p.waitForFunction(()=>window.__workbenchFixture.copies.length===2)
      assert.equal(await p.evaluate(()=>window.__workbenchFixture.files['src/NewFile.cs']),'')
      await p.locator('.wb-row[data-path="src/NewFile.cs"]').waitFor()
    }
    assert.equal(await p.evaluate(()=>window.__fixture.calls.filter(([cmd,args])=>cmd==='engine_call'&&args?.method==='prompt').length),0)
    console.log('PASS joint quick open, menu, commands, explicit Save As/new file, no model prompt')
  }
  console.log('PASS workbench',w,h,scale,theme,layout)
  await ctx.close()
}
try{
  await run(1440,900,1.25,'dark');await run(1920,1080,1.5,'dark');await run(1280,800,1,'light')
  assert.deepEqual(errors,[]);assert.deepEqual(egress,[])
}finally{await browser.close();await new Promise(r=>server.close(r))}
