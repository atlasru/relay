import { ART } from './orca-art.mjs';

export const ORCA_MS=1430;
export const ORCA_FPS=23;
const W=95,H=ART.length+4, step=1000/ORCA_FPS;
const visible=node=>node?.checkVisibility?.()??Boolean(node?.getClientRects().length);
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>{const t=clamp(x);return t*t*(3-2*t);};
const drift=(x,y)=>(((x*137+y*179+x*y*29)%101)+101)%101/100;

// This is the sampled profile, revealed by a moving oblique front with a
// small tail displacement. Neither a video decoder nor a canvas is needed.
export function orcaFrame(milliseconds){
  const q=clamp(milliseconds/ORCA_MS);
  const shift=Math.round(-8*(1-smooth(q/.68)));
  const rise=Math.round(2*(1-smooth(q/.6)));
  const grid=Array.from({length:H},()=>Array(W).fill(' '));
  for(let y=0;y<ART.length;y++)for(let x=0;x<ART[y].length;x++){
    const v=ART[y][x];if(v===' ')continue;
    const delay=(88-x)/240+y/140+drift(x,y)*.18;
    if(q*2.15<delay)continue;
    const tail=Math.max(0,(27-x)/27);
    const flex=Math.round(Math.sin(q*11-x*.095)*tail*2.4*(1-smooth(q/.82)));
    const tx=x+4+shift,ty=y+rise+flex+2;
    if(tx>=0&&tx<W&&ty>=0&&ty<H)
      grid[ty][tx]=q*2.15<delay+.095?'.':v;
  }
  if(q>.06&&q<.77)for(let i=0;i<16;i++){
    const x=6+((i*31+Math.round(q*27))%84),y=3+(i*11%23);
    if(grid[y][x]===' '&&drift(i,Math.floor(q*10))>.48)grid[y][x]=i%6===0?':':'.';
  }
  return grid.map(row=>row.join('')).join('\n');
}

export function mountOrca(stage=document.getElementById('orca-intro')){
  if(!stage)return;
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const ink=document.createElement('span'), highlights=document.createElement('span');
  ink.className='orca-ink';highlights.className='orca-light';
  let id=0, elapsed=0, begin=null, lastFrame=-1, started=false;
  function finish(phase){
    if(id)cancelAnimationFrame(id);id=0;stage.hidden=true;
    stage.dataset.phase=phase;stage.textContent='';
    document.removeEventListener('visibilitychange',visibility);
    motion.removeEventListener('change',motionChange);
  }
  function frame(now){
    if(begin===null)begin=now;
    elapsed=now-begin;
    if(elapsed>=ORCA_MS||document.hidden||!visible(stage.closest('#welcome')))return finish('settled');
    const f=Math.floor(elapsed/step);
    if(lastFrame!==f){
      const cells=orcaFrame(f*step);
      // Only the high-density cells originate from the eye and ventral
      // markings. Keep their positions and use a separate light ink.
      ink.textContent=cells.replace(/[%#@]/g,' ');
      highlights.textContent=cells.replace(/[^\n%#@]/g,' ');
      lastFrame=f;
      stage.dataset.frames=String(lastFrame+1);
    }
    const phase=elapsed>ORCA_MS-235?'leaving':elapsed>45?'visible':'enter';
    if(stage.dataset.phase!==phase)stage.dataset.phase=phase;
    id=requestAnimationFrame(frame);
  }
  function motionChange(){if(motion.matches)finish('reduced');}
  function visibility(){
    if(document.hidden){if(started)finish('settled');return;}
    if(started)return;
    if(motion.matches)return finish('reduced');
    const welcome=stage.closest('#welcome');
    if(window.innerHeight<560||!welcome||welcome.hidden||!visible(welcome))return finish('skipped');
    started=true;stage.replaceChildren(ink,highlights);stage.dataset.frames='0';
    stage.hidden=false;stage.dataset.phase='enter';
    id=requestAnimationFrame(frame);
  }
  if(motion.matches||window.innerHeight<560)return finish(motion.matches?'reduced':'skipped');
  document.addEventListener('visibilitychange',visibility);
  motion.addEventListener('change',motionChange);
  visibility();
}
if(typeof document!=='undefined')mountOrca();

