const preference=window.matchMedia('(prefers-reduced-motion: reduce)');
const running=new WeakMap();
export const motionEnabled=()=>!preference.matches;
function settle(el) {
  const prior=running.get(el);
  prior?.cancel();
  running.delete(el);
}
export function resizeFrom(el,before,{duration=175}={}) {
  settle(el);
  if(!motionEnabled()||!el.isConnected||typeof el.animate!=='function')return;
  const after=el.getBoundingClientRect().height;
  if(!Number.isFinite(before)||before<=0||after<=0||Math.abs(after-before)<3)return;
  const animation=el.animate([{height:before+'px'},{height:after+'px'}],{duration,easing:'cubic-bezier(.2,.8,.2,1)'});
  running.set(el,animation);
  animation.finished.catch(()=>{}).finally(()=>{if(running.get(el)===animation)running.delete(el);});
  return animation;
}
export function measureAndResize(el,update,opts){
  const before=el.getBoundingClientRect().height;
  settle(el);
  const out=update();
  resizeFrom(el,before,opts);
  return out;
}
export function settleResize(el){settle(el);}
preference.addEventListener('change',()=>{
  if(!motionEnabled())for(const el of document.querySelectorAll('[data-resize-surface]'))settle(el);
});
function clearReveals(root){
  const touched=new Set();
  for(const span of root.querySelectorAll('[data-live-fragment]')){
    touched.add(span.parentNode);
    span.replaceWith(document.createTextNode(span.textContent));
  }
  for(const el of touched)el?.normalize();
  for(const el of root.querySelectorAll('.stream-append'))el.classList.remove('stream-append');
}
function tailReveal(before,after){
  if(before.nodeType!==1||after.nodeType!==1)return;
  const old=before.textContent,next=after.textContent;
  if(!old||next.length<=old.length||next.length>30720||!next.startsWith(old))return;
  const iterator=document.createTreeWalker(after,NodeFilter.SHOW_TEXT), suffix=[];
  let at=0,part;
  while((part=iterator.nextNode())&&suffix.length<24){
    const len=part.length;
    if(at+len>old.length&&part.parentElement&&!part.parentElement.closest('button')){
      suffix.push([part,Math.max(0,old.length-at)]);
    }
    at+=len;
  }
  for(const [text,offset] of suffix){
    const fresh=offset?text.splitText(offset):text;
    if(!fresh.data.trim())continue;
    const span=document.createElement('span');
    span.setAttribute('data-live-fragment','');
    fresh.replaceWith(span);
    span.append(fresh);
  }
}
function revealNewBlock(block){
  if(block.nodeType===1&&block.textContent.trim())block.classList.add('stream-append');
}
export function firstStreamReveal(body){
  if(motionEnabled()){
    const root=body.querySelector('.markdown-body');
    if(root)for(const child of [...root.children].slice(-8))revealNewBlock(child);
  }
}
export function patchStreamBody(body,fragment){
  const current=body.querySelector('.markdown-body');
  const next=fragment.querySelector('.markdown-body');
  if(!current||!next){body.replaceChildren(fragment);firstStreamReveal(body);return;}
  clearReveals(current);
  const old=[...current.childNodes], model=[...next.childNodes];
  for(let i=0;i<model.length;i++){
    const from=old[i],to=model[i];
    if(from?.isEqualNode(to))continue;
    if(motionEnabled()){
      if(from)tailReveal(from,to);
      else revealNewBlock(to);
    }
    if(from)from.replaceWith(to);
    else current.append(to);
  }
  for(const extra of old.slice(model.length))extra.remove();
}
