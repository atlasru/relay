/* Explicit, local-only workbench sizing. Nothing is sent to the agent. */
export function initWorkspacePanes(shell){
  const rail=document.getElementById('rail'),chat=document.getElementById('chat');
  const handles={rail:document.getElementById('wb-resize-rail'),agent:document.getElementById('wb-resize-agent')};
  const media={rail:window.matchMedia('(min-width:861px)'),agent:window.matchMedia('(min-width:1051px)')};
  const limits={rail:[160,380],agent:[270,620]};
  const preferred={rail:read('rail'),agent:read('agent')};
  let drag=null;
  function read(kind){
    try{const raw=localStorage.getItem('relay.wb.width.'+kind);if(raw===null)return null;const n=Number(raw);return Number.isFinite(n)&&n>=limits[kind][0]&&n<=limits[kind][1]?n:null;}catch{return null;}
  }
  function persist(kind){try{if(preferred[kind]===null)localStorage.removeItem('relay.wb.width.'+kind);else localStorage.setItem('relay.wb.width.'+kind,String(preferred[kind]));}catch{}}
  function width(element){return Math.round(element.getBoundingClientRect().width);}
  function bounds(kind){
    const [min,cap]=limits[kind],activity=width(document.getElementById('wb-activity'));
    const freefall=document.getElementById('freefall');
    const side=chat.getClientRects().length?chat:freefall?.getClientRects().length?freefall:null;
    const other=kind==='rail'?(media.agent.matches&&side?width(side):0):(rail.getClientRects().length?width(rail):0);
    const max=Math.max(min,Math.min(cap,window.innerWidth-activity-other-340));
    return [min,max];
  }
  function apply(kind){
    const [min,max]=bounds(kind),handle=handles[kind],target=kind==='rail'?rail:chat;
    if(!media[kind].matches||preferred[kind]===null){
      shell.style.removeProperty('--wb-'+kind+'-custom');
      delete shell.dataset['wb'+(kind==='rail'?'Rail':'Agent')+'Width'];
    }else{
      const px=Math.max(min,Math.min(max,preferred[kind]));
      shell.style.setProperty('--wb-'+kind+'-custom',px+'px');
      shell.dataset['wb'+(kind==='rail'?'Rail':'Agent')+'Width']='true';
    }
    handle.setAttribute('aria-valuemin',min);
    handle.setAttribute('aria-valuemax',max);
    handle.setAttribute('aria-valuenow',Math.max(min,Math.min(max,width(target))));
  }
  function update(){apply('rail');apply('agent');apply('rail');}
  function set(kind,n,{save=false}={}){
    const [min,max]=bounds(kind);
    // Remember user-chosen dimensions, but never force a narrow editor.
    preferred[kind]=Math.round(Math.max(min,Math.min(max,n)));
    update();if(save)persist(kind);
  }
  function stop(e){
    if(!drag||e.pointerId!==drag.id)return;
    const {kind,id}=drag;drag=null;
    shell.classList.remove('wb-pane-dragging');
    if(handles[kind].hasPointerCapture(id))handles[kind].releasePointerCapture(id);
    persist(kind);
  }
  for(const kind of Object.keys(handles)){
    const h=handles[kind],target=kind==='rail'?rail:chat,sign=kind==='rail'?1:-1;
    h.addEventListener('pointerdown',e=>{
      if(e.button!==0||!media[kind].matches)return;
      e.preventDefault();h.focus({preventScroll:true});
      drag={kind,id:e.pointerId,x:e.clientX,w:width(target)};
      h.setPointerCapture(e.pointerId);shell.classList.add('wb-pane-dragging');
    });
    h.addEventListener('pointermove',e=>{if(drag?.id===e.pointerId&&drag.kind===kind)set(kind,drag.w+sign*(e.clientX-drag.x));});
    h.addEventListener('pointerup',stop);h.addEventListener('pointercancel',stop);h.addEventListener('lostpointercapture',stop);
    h.addEventListener('dblclick',()=>{preferred[kind]=null;update();persist(kind);});
    h.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(e.key))return;
      e.preventDefault();
      if(e.key==='Enter'){preferred[kind]=null;update();persist(kind);return;}
      const [min,max]=bounds(kind);
      const n=e.key==='Home'?min:e.key==='End'?max:width(target)+sign*(e.key==='ArrowRight'?1:-1)*(e.shiftKey?32:8);
      set(kind,n,{save:true});
    });
  }
  window.addEventListener('resize',update,{passive:true});
  // Closing a panel or changing route can release space without a window resize.
  new MutationObserver(update).observe(shell,{attributes:true,attributeFilter:['class','data-workspace-agent','data-workspace-utility','data-workspace-panel']});
  update();
}
