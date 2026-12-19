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
// Keep unfinished fades on the same timeline when the Markdown parser replaces
// a growing block. A token arriving every frame must not reset the opacity of
// previous tokens. All animation work is driven by real incoming text.
const REVEAL_MS=170, MAX_REVEAL_LENGTH=30720, MAX_RANGES=24;
const blockState=new WeakMap();
function snapshot(block){
  return {plain:block.cloneNode(true),ranges:[]};
}
function trimRanges(ranges,now){
  return ranges.filter(r=>r.end>r.start&&now-r.born<REVEAL_MS).slice(-MAX_RANGES);
}
function revealRanges(block,ranges,now){
  if(!motionEnabled()||block.nodeType!==1||!ranges.length||block.textContent.length>MAX_REVEAL_LENGTH)return;
  const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT), pieces=[];
  let offset=0,text;
  while((text=walker.nextNode())){
    const start=offset,end=start+text.length;offset=end;
    if(!text.parentElement||text.parentElement.closest('button'))continue;
    for(const range of ranges){
      const a=Math.max(start,range.start), b=Math.min(end,range.end);
      if(b>a&&text.data.slice(a-start,b-start).trim())pieces.push({text,start:a-start,end:b-start,born:range.born});
      if(pieces.length>=96)break;
    }
    if(pieces.length>=96)break;
  }
  // Work backwards so earlier offsets remain valid after splits.
  for(const part of pieces.reverse()){
    const t=part.text;
    if(part.end<t.length)t.splitText(part.end);
    const fresh=part.start?t.splitText(part.start):t;
    const span=document.createElement('span');
    span.setAttribute('data-live-fragment','');
    span.style.animationDelay=`-${Math.max(0,Math.min(REVEAL_MS-1,now-part.born))}ms`;
    fresh.replaceWith(span);
    span.append(fresh);
    span.addEventListener('animationend',()=>{
      if(span.isConnected){const parent=span.parentNode;span.replaceWith(document.createTextNode(span.textContent));parent?.normalize();}
    },{once:true});
  }
}
function markFresh(block,now){
  if(block.nodeType!==1)return;
  const state=snapshot(block);
  if(motionEnabled()&&block.textContent.trim()&&block.textContent.length<=MAX_REVEAL_LENGTH){
    state.ranges=[{start:0,end:block.textContent.length,born:now}];
    revealRanges(block,state.ranges,now);
  }
  blockState.set(block,state);
}
export function firstStreamReveal(body){
  const root=body.querySelector('.markdown-body');
  if(root){const now=performance.now();for(const block of [...root.children].slice(-8))markFresh(block,now);}
}
export function patchStreamBody(body,fragment){
  const current=body.querySelector('.markdown-body');
  const next=fragment.querySelector('.markdown-body');
  if(!current||!next){body.replaceChildren(fragment);firstStreamReveal(body);return;}
  const old=[...current.childNodes], model=[...next.childNodes], now=performance.now();
  for(let i=0;i<model.length;i++){
    const from=old[i],to=model[i], prior=from&&blockState.get(from);
    if(from&&(prior?.plain??from).isEqualNode(to))continue;
    if(to.nodeType===1){
      if(!from)markFresh(to,now);
      else{
        const state=snapshot(to), prev=(prior?.plain??from).textContent,value=to.textContent;
        if(motionEnabled()&&prev&&value.length>prev.length&&value.length<=MAX_REVEAL_LENGTH&&value.startsWith(prev)){
          state.ranges=trimRanges([...(prior?.ranges??[]),{start:prev.length,end:value.length,born:now}],now);
          revealRanges(to,state.ranges,now);
        }
        blockState.set(to,state);
      }
    }
    if(from)from.replaceWith(to);
    else current.append(to);
  }
  for(const extra of old.slice(model.length))extra.remove();
}
