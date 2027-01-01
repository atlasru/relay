import { VIEW, BODY, PATCH, BELLY } from './orca-shape.mjs';
const ns='http://www.w3.org/2000/svg';
const glyphs=Object.freeze({
  panel:'M5 4.5h14A2.5 2.5 0 0 1 21.5 7v10a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 17V7A2.5 2.5 0 0 1 5 4.5Zm4 0v15',
  edit:'M13 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-7m-9 4 .5-3.5L18 4a1.8 1.8 0 0 1 2.5 2.5L13 14l-3.5 1Z',
  search:'M10.7 17.4a6.7 6.7 0 1 1 0-13.4 6.7 6.7 0 0 1 0 13.4Zm5.1-1.6L20 20',
  window:'M11 19.5H4.5A2.5 2.5 0 0 1 2 17V7A2.5 2.5 0 0 1 4.5 4.5h15A2.5 2.5 0 0 1 22 7v5M2 8.5h20m-9 2.8 1.9 9.7 2.1-3.7 4-.9-8-5.1Z',
  deskmate:'M7 17.5c-2.7 0-4.5-1.6-4.5-4.1a4.6 4.6 0 0 1 3-4.3 6.6 6.6 0 0 1 12.7.4 4.1 4.1 0 0 1-1.1 8H7Zm2.5-4.8h.1m4.8 0h.1',
  chip:'M8 5h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Zm1-3v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 9h6v6H9Z',
  folder:'M3 9V7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z',
  sliders:'M4 6h6m4 0h6M4 12h10m4 0h2M4 18h3m4 0h9M10 4v4m4 2v4m-7 2v4',
  gear:'M10 3h4l.6 2.1 1.6.9 2.1-.6 2 3.5-1.5 1.6v1.9l1.5 1.6-2 3.5-2.1-.6-1.6.9-.6 2.2h-4l-.6-2.2-1.6-.9-2.1.6-2-3.5 1.5-1.6v-1.9L3.7 9l2-3.5 2.1.6 1.6-.9L10 3Zm2 11.6a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2Z',
  'chevron-down':'m6 9 6 6 6-6',
  angle:'m9 6 6 6-6 6',
  command:'M5 5.5h14A2.5 2.5 0 0 1 21.5 8v8a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 16V8A2.5 2.5 0 0 1 5 5.5Zm1 4h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 13h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 16h8',
  plus:'M12 5v14m-7-7h14',
  up:'M12 19V5m-6 6 6-6 6 6',
  down:'M12 5v14m-6-6 6 6 6-6',
  x:'m6 6 12 12M18 6 6 18',
  files:'M9 3.5h8l4 4V17a1.5 1.5 0 0 1-1.5 1.5H9A1.5 1.5 0 0 1 7.5 17V5A1.5 1.5 0 0 1 9 3.5Zm8 0V8h4M5 8H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11',
  diff:'M4 5h16M8 9v6m-3-3h6m3 0h5M4 19h16',
  'side-panel':'M5 4.5h14A2.5 2.5 0 0 1 21.5 7v10a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 17V7A2.5 2.5 0 0 1 5 4.5Zm10 0v15',
  file:'M6 3.5h8l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19V3.5Zm8 0V8h4m-9 5h6m-6 3h6',
  shield:'M12 3.5 5 6v5.3c0 3.8 3.3 7 7 9.2 3.7-2.2 7-5.4 7-9.2V6l-7-2.5Zm-2.8 8.6 1.8 1.8 3.7-3.7',
  chat:'M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.4-3.2a7.5 7.5 0 1 1 13.6-4.3Z',
  more:'M5 12h.01M12 12h.01M19 12h.01',
  archive:'M4 5h16v4H4zM5 9v10h14V9M9 13h6',
  code:'m9 6-6 6 6 6m6-12 6 6-6 6m-2-14-2 16',
  repeat:'M20 6v5h-5m5 0A8 8 0 1 0 19 18',
  check:'m5 12 4 4 10-10'
});
export function icon(name){
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  svg.setAttribute('focusable','false');svg.classList.add('glyph');
  if(name==='relay'){
    svg.setAttribute('viewBox', VIEW);
    const mark=document.createElementNS(ns,'path');
    mark.setAttribute('d',[BODY,PATCH,BELLY].join(' '));
    mark.setAttribute('fill','currentColor');
    mark.setAttribute('fill-rule','evenodd');
    const patches=document.createElementNS(ns,'path');
    patches.classList.add('orca-mark-patches');
    patches.setAttribute('d',PATCH+' '+BELLY);
    patches.setAttribute('fill','var(--orca-mark-patch, #e8f3ff)');
    svg.append(mark,patches);
  }else if(name==='stop'){
    const box=document.createElementNS(ns,'rect');box.setAttribute('x','6.5');box.setAttribute('y','6.5');
    box.setAttribute('width','11');box.setAttribute('height','11');box.setAttribute('rx','1.5');box.setAttribute('fill','currentColor');
    svg.append(box);
  }else if(Object.hasOwn(glyphs,name)){
    const path=document.createElementNS(ns,'path');path.setAttribute('d',glyphs[name]);
    path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');
    path.setAttribute('stroke-width','1.65');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');
    svg.append(path);
  }
  return svg;
}
export function hydrateIcons(){
  for(const item of document.querySelectorAll('[data-icon]'))item.replaceChildren(icon(item.dataset.icon));
}
