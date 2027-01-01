import {node,toggle} from './dom.mjs';
import {icon} from './icons.mjs';
import {t} from './i18n.mjs';
import {relativePath,MAX_TREE_DEPTH} from './workspace-core.mjs';

// Original, small vector symbols. Language colors and distinct shapes (not
// vendor logos) communicate file formats in both the tree and editor tabs.
const shapes={
  folder:'M1.5 4.5h5.2l1.5 1.7h6.3v7.1H1.5z M1.5 6.2v-2',
  'folder-open':'M1.5 12.5V4.5h5.2l1.5 1.7h6.3v1.1 M1.5 13.2l2-5.8h11.3l-2 5.8z',
  ts:'M2 2.4h12v11.2H2z M4 5.5h3.9 M6 5.5v5 M12 6h-1.6l-.8.8v.8l1.8.8.6.7v.7l-.7.7H9.4',
  js:'M2 2.4h12v11.2H2z M7 5.4v4l-.7 1.2H4.4 M12 6h-1.5l-.7.8v.8l1.7.8.5.7v.7l-.7.7H9.6',
  csharp:'M8 1.5l6.1 3.4v6.2L8 14.5l-6.1-3.4V4.9z M8 5H5.4L4 6.4v3.2L5.4 11H8 M10.5 5.4l-.8 5.2 M12.5 5.4l-.8 5.2 M9.2 7.3h4 M9 9h4',
  rust:'M8 1.5l1 2.1 2.3-.6.7 2.3 2.2.7-.5 2.3 1.2 1.3-2 1.7-.1 2.1-2.7-.2L8 15l-1.8-1.8-2.7.2-.1-2.1-2-1.7 1.2-1.3-.5-2.3 2.2-.7.7-2.3 2.3.6z M6 11V5h2.5L10 6v1.2L8.7 8.3H6 M8 8.3l2.4 2.7',
  python:'M2 3.6h8v4.2H6.5l-1.7 1.7H2z M14 12.4H6V8.2h3.5l1.7-1.7H14z M4.2 5.3h.1 M11.8 10.7h.1',
  markdown:'M1.8 4h12.4v8H1.8z M4 9.5V6.4l2 2 2-2v3.1 M11.1 6.5v3.3m-1.3-1.2 1.3 1.3 1.3-1.3',
  json:'M5.9 2.5H4.4l-.9 1v3.1L2 8l1.5 1.4v3.1l.9 1H6 M10.1 2.5h1.5l.9 1v3.1L14 8l-1.5 1.4v3.1l-.9 1H10',
  config:'M2.4 3.6h11.2 M2.4 8h11.2 M2.4 12.4h11.2 M6 2v3.3 M10 6.3v3.4 M5 10.7V14',
  package:'m8 1.8 6.1 3.4V11L8 14.4 1.9 11V5.2z M2 5.2 8 8.5l6-3.3 M8 8.5v5.9 M5 3.4l6 3.4',
  html:'M5.4 4.3 1.9 8l3.5 3.7 M10.6 4.3 14.1 8l-3.5 3.7 M9.3 2.8 6.7 13.2',
  css:'M6 2.3 4.1 13.7 M10.8 2.3 8.9 13.7 M2.5 6h11 M1.8 10h11',
  terminal:'M1.8 3.4h12.4v9.2H1.8z M4.1 6.1 6.3 8l-2.2 1.9 M8.7 10h3',
  c:'M12 5.2 10.3 3.5H5.7L3 6v4l2.7 2.5h4.6l1.7-1.7',
  cpp:'M8 4.5 6.6 3H4L1.7 5.5v5L4 13h2.6L8 11.5 M9 6v4 M7.2 8h3.6 M13 6v4 M11.2 8h3.6',
  jvm:'M3 2.5v11 M3 8l6.6-5.5 M3 8l6.6 5.5 M12.4 3.2v9.6',
  xml:'M5 4.5 2 8l3 3.5 M11 4.5 14 8l-3 3.5 M9.7 3.1 6.3 12.9',
  lock:'M4.6 6V4.3a3.4 3.4 0 0 1 6.8 0V6 M3.1 6h9.8v7.5H3.1z M8 9v1.7',
  go:'M7 4.5H4.4L2.5 6v4l1.9 1.5H7V8.6H5.4 M9.6 5.2h2.5L13.5 7v2.2l-1.4 1.6H9.6L8.3 9.2V7z',
  sql:'M2.5 4c0-1.3 2.5-2.4 5.5-2.4s5.5 1.1 5.5 2.4-2.5 2.4-5.5 2.4S2.5 5.3 2.5 4z M2.5 4v8c0 1.3 2.5 2.4 5.5 2.4s5.5-1.1 5.5-2.4V4 M2.5 8c0 1.3 2.5 2.4 5.5 2.4s5.5-1.1 5.5-2.4',
  lua:'M10.6 2.3A6.2 6.2 0 1 0 13.7 11 5.4 5.4 0 0 1 10.6 2.3z M12.7 2.1v2.6 M11.4 3.4h2.6',
  ruby:'M4.6 2.5h6.8l3.1 4L8 14l-6.5-7.5z M1.5 6.5h13 M4.6 2.5 6 6.5l2 7.5 2-7.5 1.4-4',
  swift:'M2 3.5 8.5 7 6.8 2.4l6.3 5.9 1 3.9-4.1-1.4-3.1 2.6L2 11l4.8-.6z',
  container:'M2 5h12v8H2z M5 5V3h6v2 M5 7.3v3.4 M8 7.3v3.4 M11 7.3v3.4',
  text:'M3 1.8h6.7L13 5v9.2H3z M9.7 1.8V5H13 M5.3 8h5.4 M5.3 10.5h5.4',
};
const formats={ts:'ts',mts:'ts',cts:'ts',tsx:'ts',js:'js',mjs:'js',cjs:'js',jsx:'js',cs:'csharp',rs:'rust',py:'python',pyw:'python',md:'markdown',mdx:'markdown',rst:'markdown',json:'json',jsonc:'json',yaml:'config',yml:'config',toml:'config',ini:'config',cfg:'config',conf:'config',properties:'config',html:'html',htm:'html',css:'css',scss:'css',less:'css',sh:'terminal',zsh:'terminal',fish:'terminal',ps1:'terminal',bat:'terminal',cmd:'terminal',c:'c',h:'c',cpp:'cpp',cc:'cpp',cxx:'cpp',hpp:'cpp',hxx:'cpp',java:'jvm',kt:'jvm',kts:'jvm',gradle:'jvm',xml:'xml',svg:'xml',csproj:'xml',xaml:'xml',props:'xml',targets:'xml',fsproj:'xml',vbproj:'xml',sln:'config',go:'go',sql:'sql',lua:'lua',rb:'ruby',swift:'swift',lock:'lock'};
export function fileKind(path){
  const name=String(path).split('/').at(-1).toLowerCase();
  if(['dockerfile','containerfile'].includes(name))return 'container';
  if(['package.json','cargo.toml','pyproject.toml','package-lock.json','makefile','gemfile'].includes(name))return name.endsWith('lock.json')?'lock':'package';
  const ext=name.split('.').at(-1);return Object.hasOwn(formats,ext)?formats[ext]:'text';
}
export function fileIcon(path,{directory=false,expanded=false}={}){
  const kind=directory?(expanded?'folder-open':'folder'):fileKind(path),ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 16 16');svg.classList.add('wb-format-icon');svg.dataset.format=kind;svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
  const p=document.createElementNS(ns,'path');p.setAttribute('d',shapes[kind]);p.setAttribute('fill','none');p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width',kind==='csharp'||kind==='rust'||kind==='ts'||kind==='js'?1.1:1.35);p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');svg.append(p);return svg;
}

// Only names previously received from the native listing are indexed. No
// traversal requests are made here, and a missing/error listing isn't guessed.
export function isListedPath(path,directories,directory=false){
  if(path==='.'||!relativePath(path))return false;
  const parts=path.split('/');let parent='.';
  for(let i=0;i<parts.length;i++){
    const child=parent==='.'?parts[i]:parent+'/'+parts[i],d=directories.get(parent);
    if(!d||d.loading||d.error||!d.children?.some(r=>r.path===child&&r.directory===(i<parts.length-1||directory)))return false;
    parent=child;
  }
  return true;
}
export function collectListedFiles(directories,limit=2000){
  const rows=[];let visited=0,partial=false;
  function walk(path,depth){
    const d=directories.get(path);
    if(!d||d.loading||d.error||!d.children){partial=true;return;}
    if(d.truncated)partial=true;
    for(const row of d.children){
      if(++visited>limit){partial=true;return;}
      if(row.directory){if(depth<MAX_TREE_DEPTH)walk(row.path,depth+1);else partial=true;}
      else rows.push({...row,id:row.path,depth});
      if(visited>limit)return;
    }
  }
  walk('.',0);return {rows,partial};
}
export function matchListedFiles(rows,query,limit=100){
  const needle=String(query??'').trim().toLowerCase().slice(0,256),terms=needle.split(/\s+/u).filter(Boolean);
  const candidates=[];
  for(const row of rows){
    const name=row.name.toLowerCase(),path=row.path.toLowerCase();
    if(!terms.every(q=>name.includes(q)||path.includes(q)))continue;
    const rank=!needle?0:name===needle?0:name.startsWith(needle)?1:name.includes(needle)?2:path.startsWith(needle)?3:4;
    candidates.push({row,rank});
  }
  candidates.sort((a,b)=>a.rank-b.rank||a.row.name.localeCompare(b.row.name,undefined,{numeric:true,sensitivity:'base'})||a.row.path.localeCompare(b.row.path));
  return {rows:candidates.slice(0,limit).map(x=>x.row),total:candidates.length};
}

export function initExplorerView({tree,menu,quick,quickInput,quickList,quickStatus,quickPick,findButton,scopeButton,
  openRow,toggleDirectory,actionsFor,quickRows,hasScope,pickFolder,busy}){
  let rowMap=new Map(),focusId=null,contextAnchor=null,typeahead='',lastType=0,quickRowsNow=[],quickIndex=0,quickRestore=null,skipRestore=false;
  const rowButtons=()=>[...tree.querySelectorAll('.wb-row')];
  function focusRow(row,scroll=true){
    if(!row)return;
    for(const b of rowButtons())b.tabIndex=b===row?0:-1;
    focusId=row.dataset.path;row.focus({preventScroll:!scroll});
  }
  tree.addEventListener('focusin',e=>{const row=e.target.closest('.wb-row');if(row){focusId=row.dataset.path;for(const b of rowButtons())b.tabIndex=b===row?0:-1;}});
  function closeMenu(restore=false){
    if(menu.hidden)return;
    const anchor=contextAnchor;contextAnchor=null;menu.hidden=true;menu.replaceChildren();
    if(restore&&anchor?.isConnected)anchor.focus({preventScroll:true});
  }
  function openMenu(row,anchor,e){
    e?.preventDefault();
    if(busy()||document.querySelector('dialog[open]'))return;
    const actions=actionsFor(row);if(!actions.length)return;closeMenu();contextAnchor=anchor;
    const items=actions.map(a=>{const b=node('button','wb-context-item');b.type='button';b.setAttribute('role','menuitem');b.append(icon(a.icon),node('span','',a.label));b.onclick=()=>{closeMenu(true);void a.run();};return b;});
    menu.replaceChildren(...items);menu.hidden=false;menu.setAttribute('aria-label',row?.name||t('Рабочая папка','Workspace'));
    const r=anchor.getBoundingClientRect(),width=window.innerWidth,height=window.innerHeight,pad=6;
    const pointer=e?.type==='contextmenu'&&(e.clientX||e.clientY),x=pointer?e.clientX:r.left+Math.min(18,r.width),y=pointer?e.clientY:r.bottom;
    menu.style.left=Math.max(pad,Math.min(x,width-pad-menu.offsetWidth))+'px';menu.style.top=Math.max(pad,Math.min(y,height-pad-menu.offsetHeight))+'px';items[0]?.focus({preventScroll:true});
  }
  menu.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeMenu(true);return;}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();
    const rows=[...menu.querySelectorAll('[role=menuitem]')],i=rows.indexOf(document.activeElement);
    rows[e.key==='Home'?0:e.key==='End'?rows.length-1:(i+rows.length+(e.key==='ArrowDown'?1:-1))%rows.length]?.focus();
  });
  menu.addEventListener('focusout',e=>{if(e.relatedTarget&&!menu.contains(e.relatedTarget))closeMenu();});
  document.addEventListener('pointerdown',e=>{if(!menu.hidden&&!menu.contains(e.target))closeMenu();},{passive:true});
  window.addEventListener('resize',()=>closeMenu(true),{passive:true});
  window.addEventListener('blur',()=>closeMenu(),{passive:true});
  tree.addEventListener('scroll',()=>closeMenu(),{passive:true});
  scopeButton.addEventListener('contextmenu',e=>openMenu(null,scopeButton,e));
  scopeButton.addEventListener('click',e=>openMenu(null,scopeButton,e));
  scopeButton.addEventListener('keydown',e=>{if(['Enter',' ','ContextMenu'].includes(e.key)||e.key==='F10'&&e.shiftKey)openMenu(null,scopeButton,e);});
  tree.addEventListener('contextmenu',e=>{const b=e.target.closest('.wb-row');if(!b)return;focusRow(b,false);openMenu(rowMap.get(b.dataset.path),b,e);});
  tree.addEventListener('keydown',e=>{
    const b=e.target.closest('.wb-row');if(!b||e.isComposing)return;
    const rows=rowButtons(),i=rows.indexOf(b),r=rowMap.get(b.dataset.path);if(!r)return;
    if(e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey){openMenu(r,b,e);return;}
    if(e.key==='/'&&!e.ctrlKey&&!e.metaKey||e.key.toLowerCase()==='f'&&(e.ctrlKey||e.metaKey)){e.preventDefault();quickOpen();return;}
    if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
      e.preventDefault();focusRow(rows[e.key==='Home'?0:e.key==='End'?rows.length-1:Math.max(0,Math.min(rows.length-1,i+(e.key==='ArrowDown'?1:-1)))]);return;
    }
    if(e.key==='ArrowRight'){
      e.preventDefault();if(!r.directory||busy())return;
      if(b.getAttribute('aria-expanded')==='false')void toggleDirectory(r.path);
      else if(rows[i+1]&&Number(rows[i+1].dataset.depth)>r.depth)focusRow(rows[i+1]);return;
    }
    if(e.key==='ArrowLeft'){
      e.preventDefault();if(busy())return;
      if(r.directory&&b.getAttribute('aria-expanded')==='true'){void toggleDirectory(r.path);return;}
      const parent=r.path.includes('/')?r.path.split('/').slice(0,-1).join('/'):null;
      if(parent)focusRow(rows.find(x=>x.dataset.path===parent));return;
    }
    if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.key!==' '){
      const now=Date.now();typeahead=(now-lastType<700?typeahead:'')+e.key.toLowerCase();lastType=now;
      const ordered=[...rows.slice(i+1),...rows.slice(0,i+1)],m=ordered.find(x=>rowMap.get(x.dataset.path)?.name.toLowerCase().startsWith(typeahead));
      if(m){e.preventDefault();focusRow(m);}
    }
  });
  function render(rows,{activeId,dirty,expanded}){
    const current=tree.contains(document.activeElement)?document.activeElement?.dataset.path:null,previous=rowMap;
    rowMap=new Map(rows.filter(r=>!r.note).map(r=>[r.id,r]));
    let desired=current||focusId||activeId;
    if(!rowMap.has(desired)){
      let path=previous.get(desired)?.path;
      while(path?.includes('/')&&!rowMap.has(path)){path=path.split('/').slice(0,-1).join('/');}
      desired=rowMap.has(path)?path:rowMap.has(activeId)?activeId:rowMap.keys().next().value??null;
    }
    focusId=desired;closeMenu();const nodes=[];
    for(const r of rows){
      if(r.note){const note=node('p','wb-tree-note',r.note);note.setAttribute('role','presentation');nodes.push(note);continue;}
      const b=node('button','wb-row');b.type='button';b.dataset.path=r.id;b.dataset.kind=r.directory?'directory':'file';b.dataset.depth=String(Math.min(MAX_TREE_DEPTH,r.depth));
      b.dataset.fileType=r.directory?'folder':fileKind(r.path);b.tabIndex=r.id===desired?0:-1;
      b.setAttribute('role','treeitem');b.setAttribute('aria-level',String(r.depth+1));b.setAttribute('aria-selected',String(!r.directory&&activeId===r.id));
      if(r.directory)b.setAttribute('aria-expanded',String(expanded(r.path)));
      const changed=!r.directory&&dirty(r.id);b.setAttribute('aria-label',r.name+(changed?' · '+t('Локальный черновик','Local draft'):''));b.title=r.path;
      const arrow=node('span','wb-chevron');arrow.append(icon('angle'));
      const name=node('span','wb-file-name',r.name);b.append(arrow,fileIcon(r.path,{directory:r.directory,expanded:expanded(r.path)}),name);
      if(changed){const dot=node('span','wb-row-dot');dot.title=t('Локальный черновик','Local draft');b.append(dot);}
      if(r.snapshot)b.dataset.snapshot='true';
      b.addEventListener('click',()=>{focusId=r.id;void (r.directory?toggleDirectory(r.path):openRow(r));});nodes.push(b);
    }
    tree.replaceChildren(...nodes);
    if(current)rowButtons().find(b=>b.dataset.path===desired)?.focus({preventScroll:true});
    if(quick.open)renderQuick();
  }
  function renderQuick(){
    const index=quickRows(),{rows,total}=matchListedFiles(index.rows,quickInput.value);
    quickRowsNow=rows;quickIndex=Math.max(0,Math.min(rows.length-1,quickIndex));
    const buttons=rows.map((r,i)=>{
      const b=node('button','wb-quick-row');b.type='button';b.id='wb-quick-option-'+i;b.tabIndex=-1;b.setAttribute('role','option');b.dataset.path=r.id;
      const text=node('span','wb-quick-label');text.append(node('strong','',r.name),node('small','',r.snapshot?t('Локальный черновик · ','Local draft · ')+r.path:r.path));b.append(fileIcon(r.path),text);
      b.setAttribute('aria-selected',String(i===quickIndex));b.onpointermove=()=>{quickIndex=i;paintQuickSelection(false);};b.onclick=()=>chooseQuick(i);return b;
    });
    if(!buttons.length){quickList.replaceChildren(node('p','wb-quick-empty',index.rows.length?t('Совпадений нет.','No matches.'):t('Нет перечисленных файлов. Открой папку или разверни её подкаталоги.','No listed files. Open a folder or expand its subfolders.')));}
    else quickList.replaceChildren(...buttons);
    quickStatus.textContent=String(total)+(total===1?t(' файл',' file'):t(' файлов',' files'))+(total>rows.length?t(' · показано ',' · showing ')+rows.length:'')+' · '+(index.rows.some(r=>r.snapshot)?t('перечисленные имена и черновики','listed names and retained drafts'):t('только перечисленные имена','listed names only'))+(index.partial?t(' · разверни папки для поиска дальше',' · expand folders for more'):'');
    toggle(quickPick,!hasScope());paintQuickSelection(false);
  }
  function paintQuickSelection(scroll=true){
    const options=[...quickList.querySelectorAll('[role=option]')];
    options.forEach((b,i)=>b.setAttribute('aria-selected',String(i===quickIndex)));
    const selected=options[quickIndex];if(selected){quickInput.setAttribute('aria-activedescendant',selected.id);if(scroll)selected.scrollIntoView({block:'nearest'});}else quickInput.removeAttribute('aria-activedescendant');
  }
  function chooseQuick(i){const r=quickRowsNow[i];if(!r||busy())return;skipRestore=true;quick.close();void openRow(r,{quick:true});}
  function quickOpen(){
    if(quick.open){quick.close();return true;}
    if(busy()||document.querySelector('dialog[open]'))return false;
    closeMenu();quickRestore=document.activeElement;skipRestore=false;quickIndex=0;quickInput.value='';quick.showModal();renderQuick();quickInput.focus();return true;
  }
  quick.addEventListener('pointerdown',e=>{if(e.target!==quick)return;const r=quick.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom){e.preventDefault();quick.close();}});
  quick.addEventListener('close',()=>{const restore=quickRestore;quickRestore=null;quickRowsNow=[];if(!skipRestore&&restore?.isConnected&&(document.activeElement===document.body||quick.contains(document.activeElement)))restore.focus({preventScroll:true});skipRestore=false;});
  quickInput.addEventListener('input',()=>{quickIndex=0;renderQuick();});
  quickInput.addEventListener('keydown',e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();quick.close();return;}
    if(e.key==='Enter'){e.preventDefault();e.stopPropagation();chooseQuick(quickIndex);return;}
    if(!['ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key)||!quickRowsNow.length)return;
    if(e.key==='Home'||e.key==='End')return; // preserve familiar text caret navigation
    e.preventDefault();const step=e.key==='PageUp'?-8:e.key==='PageDown'?8:e.key==='ArrowDown'?1:-1;
    quickIndex=Math.max(0,Math.min(quickRowsNow.length-1,quickIndex+step));paintQuickSelection();
  });
  quickPick.onclick=()=>{skipRestore=true;quick.close();void pickFolder();};
  findButton.onclick=quickOpen;
  return {render,quickOpen,closeQuickOpen(){if(!quick.open)return false;quick.close();return true;},closeMenu,reset(){closeMenu();focusId=null;typeahead='';if(quick.open){skipRestore=true;quick.close();}}};
}
