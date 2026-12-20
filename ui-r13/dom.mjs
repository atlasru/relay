import {t} from './i18n.mjs';
export const $=id=>document.getElementById(id);
export function node(tag, className='', text='') {
  const x=document.createElement(tag);
  if(className) x.className=className;
  if(text!==undefined&&text!=='') x.textContent=String(text);
  return x;
}
export function btn(label, click, className='inline-button') {
  const b=node('button',className);
  b.append(document.createTextNode(label));b.type='button';
  b.addEventListener('click',click);
  return b;
}
export function toggle(x, on) { x.hidden=!on; }
export function controlsMessage(parent, text) { parent.replaceChildren(node('p','',text)); }
export function modal(dialog) {
  const others=document.querySelectorAll('dialog[open]');
  for(const other of others) if(other!==dialog) other.close();
  if(!dialog.open) dialog.showModal();
}
export async function native(command, params={}) {
  const invoke=window.__TAURI__?.core?.invoke;
  if(typeof invoke!=='function') throw Error(t("интерфейс запущен вне Relay Desktop","This interface must run in Relay Desktop"));
  return invoke(command, params);
}
export function call(engine,method,params={}) {
  return native('engine_call',{engine,method,params});
}

