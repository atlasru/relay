import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname,join,resolve } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { installFixture } from './ui-fixture.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const { JSDOM }=await import(pathToFileURL(process.argv[2]).href);
const dom=new JSDOM(await readFile(join(root,'ui','index.html'),'utf8'),{url:'http://127.0.0.1:39101/',pretendToBeVisual:true});
const w=dom.window;
for(const name of ['window','document','localStorage','navigator','Option','requestAnimationFrame','cancelAnimationFrame'])
  Object.defineProperty(globalThis,name,{value:name==='window'?w : ['requestAnimationFrame','cancelAnimationFrame'].includes(name)?w[name].bind(w):w[name],configurable:true});
for(const box of w.document.querySelectorAll('dialog')){
  if(typeof box.showModal!=='function')box.showModal=()=>box.setAttribute('open','');
  if(typeof box.close!=='function')box.close=()=>{box.removeAttribute('open');box.dispatchEvent(new w.Event('close'));};
}
w.HTMLElement.prototype.scrollIntoView??=()=>{};
installFixture();
const $=id=>w.document.getElementById(id);
const click=id=>$(id).click();
const key=(key,ctrlKey=false,where=w.document)=>where.dispatchEvent(new w.KeyboardEvent('keydown',{key,ctrlKey,bubbles:true,cancelable:true}));
const input=(id,value)=>{const a=$(id);a.value=value;a.dispatchEvent(new w.Event('input',{bubbles:true}));};
async function until(fn,message){
  for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}
  throw Error('timeout '+message);
}
function buttonBy(parent,text){return [...parent.querySelectorAll('button')].find(x=>x.textContent.includes(text));}
await import(pathToFileURL(join(root,'ui','app.js')).href);
assert.equal($('engine-status').textContent,'движок не запущен');
assert.deepEqual(w.__fixture.calls.filter(x=>x[0]==='engine_call').map(x=>x[1].method),['status']);
key('p',true);
assert.equal($('palette').open,true);
input('palette-search','deepseek');key('Enter',false,$('palette-search'));
await until(()=>$('trail-engine').textContent==='DeepSeek','keyboard route');
key('1',true);await until(()=>$('trail-engine').textContent==='OpenCode','OpenCode route');
click('workspace');
await until(()=>$('engine-status').textContent==='локально · готов','workspace startup');
click('accounts');
await until(()=>buttonBy($('catalog-body'),'GitHub Copilot'),'GitHub available');
buttonBy($('catalog-body'),'GitHub Copilot').click();
await until(()=>buttonBy($('catalog-body'),'вход через браузер'),'provider backends');
buttonBy($('catalog-body'),'вход через браузер').click();
await until(()=>$('catalog-body').textContent.includes('ABCD-EFGH'),'OAuth device code');
buttonBy($('catalog-body'),'открыть вход в браузере').click();
await until(()=>w.__fixture.calls.some(([k,a])=>k==='open_authorization'&&a.url==='https://github.com/login/device'),'system opener');
buttonBy($('catalog-body'),'проверить вход').click();
await until(()=>$('catalog-status').textContent.includes('список моделей обновлён'),'auth refresh');
click('models-tab');
await until(()=>buttonBy($('catalog-body'),'Model fixture'),'model');
buttonBy($('catalog-body'),'Model fixture').click();
input('prompt','проверь форматирование');key('Enter',false,$('prompt'));
await until(()=>$('messages').textContent.includes('начинаю проверку…'),'delta');
await until(()=>buttonBy($('permissions'),'отклонить'),'permission');
buttonBy($('permissions'),'отклонить').click();
await until(()=>$('messages').querySelector('.codeblock pre'),'formatted output');
assert.equal($('messages').querySelector('.codeblock pre').textContent,'const output = "привет";');
assert.equal(w.document.querySelectorAll('script').length,1);
assert($('messages').textContent.includes('<script>throw 1</script>'));
assert.equal(w.__fixture.calls.filter(([,a])=>a?.method==='permission').at(-1)?.[1]?.params?.decision,'reject');
key('3',true);
await until(()=>$('headline').textContent.includes('Работаем локально'),'local route');
buttonBy($('welcome-actions'),'открыть GGUF').click();click('local-exe');click('local-gguf');
await until(()=>!$('local-start').disabled,'native picker');
click('local-start');await until(()=>$('notice').textContent==='модель загружена','local startup');
assert(w.__fixture.calls.some(([,a])=>a?.engine==='local'&&a?.method==='start'&&a.params.modelPath.endsWith('.gguf')));
key('4',true);
await until(()=>$('ff-runtime').textContent.includes('Freefall 0.3.0'),'Freefall status');
input('ff-prompt','покажи пример');
$('ff-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
await until(()=>$('ff-result-title').textContent==='Предпросмотр готов','Freefall preview');
assert(w.__fixture.calls.some(([k,a])=>k==='confirm_freefall'&&a.consentId==='consent-fixture'));
console.log('PASS: startup, no forced engine start, palette/shortcuts, workspace, OAuth browser action, catalog, prompt/streaming, permissions, safe code rendering, local picker, Freefall explicit native consent');
dom.window.close();
