export const $=id=>document.getElementById(id);
export function node(tag, className='', text='') {
  const x=document.createElement(tag);
  if(className) x.className=className;
  if(text!==undefined&&text!=='') x.textContent=String(text);
  return x;
}
export function btn(label, click, className='inline-button') {
  const b=node('button',className);
  if(className.split(/\s+/).includes('inline-button')){
    const icon=node('span','inline-icon',className.includes('danger')?'×':'→');
    icon.setAttribute('aria-hidden','true');b.append(icon);
  }
  b.append(document.createTextNode(label));b.type='button';
  b.addEventListener('click',click);
  return b;
}
export function toggle(x, on) { x.hidden=!on; }
export function appendText(x, text) {
  const parts=String(text).split(/\x60([^\x60\n]+)\x60/g);
  for(let i=0;i<parts.length;i++) {
    x.append(i%2 ? node('code','inline',parts[i]) : document.createTextNode(parts[i]));
  }
}
export function controlsMessage(parent, text) { parent.replaceChildren(node('p','',text)); }
export function modal(dialog) {
  const others=document.querySelectorAll('dialog[open]');
  for(const other of others) if(other!==dialog) other.close();
  if(!dialog.open) dialog.showModal();
}
export async function native(command, params={}) {
  const invoke=window.__TAURI__?.core?.invoke;
  if(typeof invoke!=='function') throw Error('интерфейс запущен вне Relay Desktop');
  return invoke(command, params);
}
export function call(engine,method,params={}) {
  return native('engine_call',{engine,method,params});
}

