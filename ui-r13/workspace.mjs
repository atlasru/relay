import { $, node, toggle, modal, native } from './dom.mjs';
import { icon } from './icons.mjs';
import { t } from './i18n.mjs';
import { MAX_BYTES, MAX_FILES, MAX_TREE_DEPTH, safeName, localTextFile, relativePath, childPath, makeDocument,
  bytesForDraft, setDraft, historyStep, indentText, lineDiff, positionOf, languageFor, closedFolderCacheVictim } from './workspace-core.mjs';

// The explorer is a user-only, local view. It never uses engine_call, project
// grants, prompts, tool events, localStorage or model-managed file methods.
export function initWorkspace({ensureChat,onFileOpen,onAssistant,newChat,history,copyText,setRailOpen,settings}) {
  const shell=$('shell'), editor=$('wb-code'), tabsEl=$('wb-tabs'), tree=$('wb-tree'), picker=$('wb-picker');
  const docs=new Map(), directories=new Map();
  let scope=null,tabs=[],activeId=null,panel='editor',agentVisible=true,utility=false,pending=0,generation=0,view='code',beforeSelection=[0,0],tabFocus=false;
  let editorDoc=null,lastNumberCount=0,notice='',fallbackAvailable=typeof window.__TAURI__?.core?.invoke!=='function';
  const compact=window.matchMedia('(max-width:1050px)'),desktop=window.matchMedia('(min-width:861px)');
  const active=()=>docs.get(activeId);
  const dirty=d=>!!d&&d.draft!==d.original;
  const hasDirty=()=>[...docs.values()].some(dirty);
  const isNative=()=>scope?.kind==='folder'||scope?.kind==='file';
  const localMessage=(ru,en)=>t(ru,en);
  const say=text=>{$('wb-editor-message').textContent=text||'';$('wb-editor-message').title=text||'';};
  const sourceNotice=text=>{notice=text||'';$('wb-explorer-status').textContent=notice;};
  const button=(label,cls)=>{const b=node('button',cls);b.type='button';b.setAttribute('aria-label',label);return b;};
  const label=(id,ru,en)=>{$(id).setAttribute('aria-label',t(ru,en));$(id).title=t(ru,en);};
  [
    ['wb-activity-conversations','Чаты агентов','Agent conversations'],['wb-rail-files','Проводник','Explorer'],['wb-rail-agents','Чаты агентов','Agent conversations'],
    ['wb-refresh','Обновить список файлов','Refresh file names'],['wb-close-scope','Закрыть рабочую область','Close selected workspace'],
    ['wb-editor-open','Открыть файл','Open file'],['wb-chat-new','Новый чат ассистента','New assistant chat'],
    ['wb-chat-history','История чатов ассистента','Assistant chat history'],
    ['wb-activity-files','Проводник','Explorer'],['wb-activity-history','Поиск чатов','Search conversations'],
    ['wb-activity-diff','Изменения локального черновика','Review local draft changes'],['wb-activity-agent','Открыть ассистента','Show assistant'],['wb-activity-settings','Настройки','Settings'],
    ['wb-agent-toggle','Панель ассистента','Toggle assistant'],['wb-agent-close','Скрыть ассистента','Hide assistant'],
    ['wb-open-folder','Открыть папку','Open folder'],['wb-open-file','Открыть файл','Open file'],
    ['wb-confirm-close','Отмена','Cancel']
  ].forEach(([id,ru,en])=>label(id,ru,en));
  editor.setAttribute('aria-label',t('Редактируемый черновик файла','Editable file draft'));
  tree.setAttribute('aria-label',t('Файлы рабочей области','Workspace files'));
  $('wb-editor').setAttribute('aria-label',t('Редактор кода','Code editor'));
  $('wb-diff').setAttribute('aria-label',t('Изменения локального черновика','Local draft changes'));
  const validDoc=(payload,id,path)=>{
    if(!payload||payload.path!==path||path==='.'||!relativePath(path)||!safeName(payload.name)||payload.name!==path.split('/').at(-1))
      throw Error('Invalid file response');
    return makeDocument({id,path,name:payload.name,text:payload.text,stamp:payload.stamp});
  };
  function validGrant(grant,kind){
    if(!grant||grant.mode!==kind||typeof grant.token!=='string'||!grant.token||grant.token.length>256||
       typeof grant.root!=='string'||grant.root.length>4096||!grant.root||
       typeof grant.label!=='string'||!grant.label||grant.label.length>512)throw Error('Invalid workspace grant');
    return {kind,token:grant.token,root:grant.root,label:grant.label};
  }
  function updateButtons(){
    const d=active(),busy=pending>0;
    editor.readOnly=busy;
    for(const id of ['wb-open-folder','wb-open-file','wb-empty-folder','wb-empty-file','wb-editor-open','wb-import','wb-close-scope','wb-refresh'])$(id).disabled=busy;
    toggle($('wb-import'),fallbackAvailable&&!scope?.token);
    toggle($('wb-refresh'),scope?.kind==='folder');
    toggle($('wb-close-scope'),!!scope);
    toggle($('wb-save-as'),!!d&&isNative());
    toggle($('wb-reload'),!!d&&isNative());
    $('wb-save-as').disabled=busy||!d;$('wb-reload').disabled=busy||!d;
    $('wb-revert').disabled=busy||!dirty(d);$('wb-copy').disabled=!d;$('wb-diff-toggle').disabled=!d||!dirty(d);
    $('wb-diff-toggle').setAttribute('aria-pressed',String(view==='diff'));
    $('wb-activity-diff').disabled=!d||!dirty(d)||busy;
    $('wb-activity-diff').setAttribute('aria-pressed',String(view==='diff'));
    $('wb-agent-toggle').setAttribute('aria-pressed',String(agentVisible));
    shell.dataset.workspaceAgent=agentVisible?'open':'closed';
    $('wb-panel-editor').setAttribute('aria-pressed',String(panel==='editor'));
    $('wb-panel-chat').setAttribute('aria-pressed',String(panel==='chat'));
  }
  function tracked(task){
    pending++;updateButtons();
    return Promise.resolve().then(task).finally(()=>{pending--;updateButtons();});
  }
  const confirmDialog=$('wb-confirm');
  let confirmResolve=null;
  function finishConfirm(value){
    const finish=confirmResolve;if(!finish)return;
    confirmResolve=null;if(confirmDialog.open)confirmDialog.close();finish(value);
  }
  function ask(title,text,action){
    if(confirmResolve)return Promise.resolve(false);
    $('wb-confirm-title').textContent=title;$('wb-confirm-text').textContent=text;$('wb-confirm-apply').textContent=action;
    const promise=new Promise(resolve=>{confirmResolve=resolve;});
    modal(confirmDialog);$('wb-confirm-cancel').focus();
    return promise;
  }
  $('wb-confirm-cancel').onclick=$('wb-confirm-close').onclick=()=>finishConfirm(false);
  $('wb-confirm-apply').onclick=()=>finishConfirm(true);
  confirmDialog.addEventListener('cancel',e=>{e.preventDefault();finishConfirm(false);});
  confirmDialog.addEventListener('close',()=>finishConfirm(false));
  const allowReplace=()=>!hasDirty()?Promise.resolve(true):ask(
    t('Закрыть текущие черновики?','Close current drafts?'),
    t('Черновики редактора будут потеряны. Исходные файлы на диске не изменятся.','Editor drafts will be discarded. Original files on disk will not change.'),
    t('Закрыть черновики','Discard drafts'));
  function capture(){
    const d=active();if(!d||editorDoc!==d.id)return;
    d.selection=[editor.selectionStart,editor.selectionEnd];d.scrollTop=editor.scrollTop;d.scrollLeft=editor.scrollLeft;
  }
  function clearState(next){
    generation++;docs.clear();directories.clear();tabs=[];activeId=null;editorDoc=null;scope=next;view='code';tabFocus=false;
    sourceNotice('');say('');renderAll(true);
  }
  function selectPanel(value,focus=false){
    panel=value==='chat'?'chat':'editor';
    if(panel==='chat')agentVisible=true;
    shell.dataset.workspacePanel=panel;updateButtons();
    if(focus){if(panel==='chat'){if(utility)$('wb-freefall-back').focus({preventScroll:true});else onAssistant();}else if(active())editor.focus({preventScroll:true});else $('wb-empty-file').focus({preventScroll:true});}
  }
  function updateLayoutControls(){
    toggle($('wb-activity'),desktop.matches);
    toggle($('wb-rail-switch'),!desktop.matches);
    toggle($('wb-window-title'),true);
    toggle($('wb-editor-bottom'),true);
    toggle($('wb-agent-toggle'),!compact.matches);
    toggle($('wb-agent-close'),!compact.matches);
    toggle($('wb-chat-note'),true);
    toggle($('wb-welcome-mark'),true);
    toggle($('wb-compact-switch'),compact.matches);
    $('wb-panel-chat').textContent=utility?'Freefall':t('Ассистент','Assistant');
  }
  function showRail(kind,{open=true,toggleCurrent=false}={}){
    const same=shell.dataset.workspaceRail===kind;
    shell.dataset.workspaceRail=kind;
    toggle($('wb-explorer'),kind==='files');
    $('wb-rail-files').setAttribute('aria-pressed',String(kind==='files'));
    $('wb-rail-agents').setAttribute('aria-pressed',String(kind==='agents'));
    if(open)setRailOpen(!(toggleCurrent&&same&&shell.classList.contains('rail-open')));
    else setRailOpen(shell.classList.contains('rail-open'));
  }
  function toggleAgent(open,focus=false){
    if(compact.matches){selectPanel(open?'chat':'editor',focus);return;}
    agentVisible=open;if(open){panel='chat';shell.dataset.workspacePanel=panel;}updateButtons();
    if(focus){if(open){if(utility)$('wb-freefall-back').focus({preventScroll:true});else onAssistant();}else $('wb-agent-toggle').focus({preventScroll:true});}
  }
  async function revealAssistant(){if(await ensureChat())toggleAgent(true,true);}
  $('wb-panel-editor').onclick=()=>selectPanel('editor',true);
  $('wb-panel-chat').onclick=()=>selectPanel('chat',true);
  $('wb-chat-new').onclick=newChat;$('wb-chat-history').onclick=history;
  $('wb-activity-files').onclick=()=>showRail('files',{toggleCurrent:true});
  $('wb-activity-conversations').onclick=()=>showRail('agents',{toggleCurrent:true});
  $('wb-rail-files').onclick=()=>showRail('files');
  $('wb-rail-agents').onclick=()=>showRail('agents');
  $('wb-activity-history').onclick=history;
  $('wb-activity-settings').onclick=settings;
  $('wb-activity-diff').onclick=()=>{selectPanel('editor');$('wb-diff-toggle').click();};
  $('wb-activity-agent').onclick=revealAssistant;
  $('wb-freefall-back').onclick=revealAssistant;
  $('wb-agent-toggle').onclick=()=>toggleAgent(!agentVisible,true);
  $('wb-agent-close').onclick=()=>toggleAgent(false,true);
  compact.addEventListener('change',updateLayoutControls);
  desktop.addEventListener('change',updateLayoutControls);
  function displayRows(){
    const output=[],limit=1000;
    if(!scope)return output;
    if(scope.kind==='detached')return [...docs.values()].map(d=>({id:d.id,path:d.path,name:d.name,directory:false,depth:0}));
    if(scope.kind==='manual')return scope.files.map(file=>({id:file.id,path:file.path,name:file.label,directory:false,depth:0}));
    if(scope.kind==='file'){const d=docs.get(scope.fileId);return d?[{id:d.id,path:d.path,name:d.name,directory:false,depth:0}]:[];}
    function walk(path,depth){
      const d=directories.get(path);
      if(!d)return;
      if(d.loading){output.push({note:t('Загружаю…','Loading…')});return;}
      if(d.error){output.push({note:t('Папка недоступна.','Directory unavailable.')});return;}
      for(const row of d.children??[]){
        if(output.length>=limit)return;
        output.push({...row,id:row.path,depth});
        if(row.directory&&directories.get(row.path)?.expanded)walk(row.path,depth+1);
      }
      if(d.truncated&&output.length<limit)output.push({note:t('Список ограничен. Открой более узкую папку.','Listing is limited. Open a narrower folder.')});
    }
    walk('.',0);
    if(output.length>=limit)output.push({note:t('Достигнут предел проводника.','Explorer display limit reached.')});
    return output;
  }
  function renderExplorer(){
    toggle($('wb-scope'),!!scope);
    $('wb-scope-label').textContent=scope?.label??'';
    $('wb-scope-path').textContent=scope?.root??'';
    $('wb-scope-path').title=scope?.root??'';
    $('wb-explorer-status').textContent=notice;
    const focused=tree.contains(document.activeElement)?document.activeElement?.dataset.path:null,rows=[];
    for(const r of displayRows()){
      if(r.note){rows.push(node('p','wb-tree-note',r.note));continue;}
      const b=button(r.name,'wb-row');b.dataset.path=r.id;b.dataset.kind=r.directory?'directory':'file';b.dataset.depth=String(Math.min(MAX_TREE_DEPTH,r.depth));
      if(!r.directory)b.dataset.fileType=fileType(r.name);
      b.setAttribute('role','treeitem');b.setAttribute('aria-level',String(r.depth+1));b.setAttribute('aria-selected',String(!r.directory&&activeId===r.id));b.title=r.path;
      const arrow=node('span','wb-chevron');arrow.append(icon('angle'));
      if(r.directory)b.setAttribute('aria-expanded',String(!!directories.get(r.path)?.expanded));
      b.append(arrow,icon(r.directory?'folder':'file'),node('span','wb-file-name',r.name));
      if(!r.directory&&dirty(docs.get(r.id))){const dot=node('span','wb-row-dot');dot.title=t('Локальный черновик','Local draft');b.append(dot);}
      b.addEventListener('click',()=>void (r.directory?toggleDirectory(r.path):openRow(r)));
      rows.push(b);
    }
    if(!rows.length&&scope)rows.push(node('p','wb-tree-note',t('Нет доступных файлов.','No available files.')));
    tree.replaceChildren(...rows);
    if(focused)rows.find(el=>el.dataset.path===focused)?.focus({preventScroll:true});
  }
  tree.addEventListener('keydown',e=>{
    const row=e.target.closest('.wb-row');if(!row)return;
    const rows=[...tree.querySelectorAll('.wb-row')],i=rows.indexOf(row);
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();rows[Math.max(0,Math.min(rows.length-1,i+(e.key==='ArrowDown'?1:-1)))]?.focus();return;
    }
    if(e.key==='ArrowRight'&&row.dataset.kind==='directory'){
      e.preventDefault();if(row.getAttribute('aria-expanded')==='false')void toggleDirectory(row.dataset.path);else rows[i+1]?.focus();
    }else if(e.key==='ArrowLeft'&&row.dataset.kind==='directory'&&row.getAttribute('aria-expanded')==='true'){
      e.preventDefault();void toggleDirectory(row.dataset.path);
    }
  });
  async function listDirectory(path,replace=false){
    const selected=scope,epoch=generation;
    if(selected?.kind!=='folder'||!relativePath(path))return;
    let d=directories.get(path);
    if(d?.loading)return;
    if(!d||replace){d={expanded:true,children:null,loading:true,error:false,truncated:false};directories.set(path,d);}
    else{d.loading=true;d.error=false;}
    renderExplorer();
    await tracked(async()=>{
      try{
        const result=await native('workspace_list',{token:selected.token,path});
        if(generation!==epoch||scope!==selected)return;
        if(!Array.isArray(result?.entries)||result.entries.length>160||typeof result.truncated!=='boolean')throw Error('Invalid directory response');
        const seen=new Set(),children=[];
        for(const row of result.entries){
          if(!safeName(row?.name)||typeof row.directory!=='boolean'||seen.has(row.name.toLowerCase()))throw Error('Invalid directory entry');
          seen.add(row.name.toLowerCase());children.push({path:childPath(path,row.name),name:row.name,directory:row.directory});
        }
        children.sort((a,b)=>Number(b.directory)-Number(a.directory)||a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}));
        d.children=children;d.truncated=result.truncated;
      }catch{if(generation===epoch&&scope===selected){d.error=true;d.children=null;}}
      finally{if(generation===epoch&&scope===selected){d.loading=false;renderExplorer();}}
    });
  }
  async function toggleDirectory(path){
    if(pending||scope?.kind!=='folder'||!relativePath(path))return;
    const d=directories.get(path);
    if(d?.expanded){d.expanded=false;renderExplorer();return;}
    if(path.split('/').length>=MAX_TREE_DEPTH){sourceNotice(t('Достигнут предел глубины проводника.','Explorer depth limit reached.'));return;}
    if(d?.children&&!d.error){d.expanded=true;renderExplorer();return;}
    await listDirectory(path,true);
  }
  function fileType(name){const ext=name.toLowerCase().split('.').at(-1);return ['js','mjs','cjs','ts','tsx','jsx','json','jsonc','css','scss','html','htm','py','rs','md','mdx','toml','yaml','yml'].includes(ext)?ext:'text';}
  function renderTabs(){
    const focus=tabsEl.contains(document.activeElement)?document.activeElement?.dataset.tab:null;
    const nodes=[];
    for(const id of tabs){
      const d=docs.get(id);if(!d)continue;
      const wrap=node('div','wb-tab-wrap'),tab=button(d.name,'wb-tab'),close=button(t('Закрыть вкладку: ','Close tab: ')+d.name,'icon wb-tab-close');
      tab.dataset.tab=id;tab.dataset.fileType=fileType(d.name);tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(id===activeId));
      tab.tabIndex=id===activeId?0:-1;tab.title=d.path;
      tab.append(icon('file'),node('span','wb-tab-name',d.name));
      if(dirty(d)){const marker=node('span','wb-tab-marker');marker.title=t('Черновик','Draft');tab.append(marker);}
      close.title=close.getAttribute('aria-label');close.append(icon('x'));
      tab.addEventListener('click',()=>activateDoc(id));close.onclick=()=>closeTab(id);
      tab.addEventListener('keydown',e=>{
        if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
        e.preventDefault();const index=tabs.indexOf(id);
        const next=tabs[(index+tabs.length+(e.key==='ArrowRight'?1:-1))%tabs.length];
        activateDoc(next,false);[...tabsEl.querySelectorAll('.wb-tab')].find(x=>x.dataset.tab===next)?.focus();
      });
      wrap.append(tab,close);nodes.push(wrap);
    }
    tabsEl.replaceChildren(...nodes);
    if(focus)nodes.flatMap(x=>[...x.querySelectorAll('.wb-tab')]).find(x=>x.dataset.tab===focus)?.focus({preventScroll:true});
  }
  function renderDiff(d){
    const result=lineDiff(d.original,d.draft),lines=$('wb-diff-lines'),items=[];
    $('wb-diff-summary').textContent='+'+result.added+'  −'+result.removed;
    const notes=[];
    if(!result.minimal)notes.push(t('Большой блок: показана корректная замена строк, без поиска минимального diff.','Large block: exact line replacement, without computing a minimal diff.'));
    if(result.omitted)notes.push(t('Показана только первая часть изменений.','Only the first part of the diff is displayed.'));
    $('wb-diff-note').textContent=notes.join(' ');
    for(const r of result.rows){
      if(r.kind==='fold'){items.push(node('div','wb-diff-fold',t('… без изменений: ','… unchanged lines: ')+r.count));continue;}
      const line=node('div','wb-diff-line');line.dataset.kind=r.kind;
      line.append(node('span','',r.old??''),node('span','',r.next??''),node('span','',r.kind==='add'?'+':r.kind==='remove'?'−':' '),node('code','',r.text));
      items.push(line);
    }
    if(result.omitted)items.push(node('div','wb-diff-fold',t('… оставшиеся строки скрыты: ','… remaining rows hidden: ')+result.omitted));
    lines.replaceChildren(...items);lines.scrollTop=0;lines.scrollLeft=0;
  }
  function renderMeta(sync=false){
    const d=active();
    const title=[scope?.label,'Relay IDE',d?.name].filter(Boolean).join(' - ');
    $('wb-window-title').textContent=title;$('wb-window-title').title=title;
    toggle($('wb-empty'),!d);toggle($('wb-toolbar'),!!d);toggle($('wb-code-panel'),!!d&&view==='code');toggle($('wb-diff'),!!d&&view==='diff');
    if(!d){
      editor.value='';editorDoc=null;lastNumberCount=0;$('wb-gutter').textContent='';$('wb-file-path').textContent='';
      for(const id of ['wb-position','wb-language','wb-encoding','wb-dirty'])$(id).textContent='';
      updateButtons();return;
    }
    $('wb-file-path').textContent=d.path.replaceAll('/',' › ');$('wb-file-path').title=d.path;
    if(sync||editorDoc!==d.id){
      editor.value=d.draft;editorDoc=d.id;lastNumberCount=0;
      editor.setSelectionRange(...d.selection);editor.scrollTop=d.scrollTop;editor.scrollLeft=d.scrollLeft;
    }
    if(view==='code'){
      const count=d.draft.split('\n').length;
      if(lastNumberCount!==count){$('wb-gutter').textContent=Array.from({length:count},(_,i)=>String(i+1)).join('\n');lastNumberCount=count;}
      $('wb-gutter').scrollTop=editor.scrollTop;
    }
    const pos=positionOf(d.draft,d.selection[0]);
    $('wb-position').textContent=t('Стр. ','Ln ')+pos.line+t(', ст. ', ', Col ')+pos.column;
    $('wb-language').textContent=languageFor(d.name);
    $('wb-encoding').textContent='UTF-8'+(d.bom?' BOM':'')+' · '+d.eol;
    $('wb-dirty').dataset.dirty=String(dirty(d));$('wb-dirty').textContent=dirty(d)?t('Черновик','Draft'):t('Снимок файла','File snapshot');
    updateButtons();
  }
  function renderAll(sync=false){renderExplorer();renderTabs();renderMeta(sync);}
  function activateDoc(id,focus=true){
    const d=docs.get(id);if(!d)return;
    capture();if(!tabs.includes(id)){
      if(tabs.length>=MAX_FILES){say(t('Достигнут предел вкладок.','Tab limit reached.'));return;}
      tabs.push(id);
    }
    activeId=id;view='code';tabFocus=false;say('');selectPanel('editor');renderAll(true);onFileOpen();
    if(focus)editor.focus({preventScroll:true});
  }
  function closeTab(id){
    const i=tabs.indexOf(id);if(i<0)return;capture();tabs.splice(i,1);
    if(activeId===id){activeId=tabs[Math.min(i,tabs.length-1)]??null;editorDoc=null;view='code';}
    renderAll(true);say(dirty(docs.get(id))?t('Черновик остался в проводнике.','Draft retained in Explorer.'):'');
  }
  async function openRow(r){
    if(pending)return;
    if(docs.has(r.id)){activateDoc(r.id);return;}
    const eviction=()=>closedFolderCacheVictim({scope,docs,tabs,activeId,directories});
    const limit=()=>say(t('Достигнут предел открытых файлов.','Open file limit reached.'));
    if(!scope||scope.kind==='detached'||(docs.size>=MAX_FILES&&!eviction())){limit();return;}
    const currentScope=scope,epoch=generation;
    // Each file read is an explicit user row click; no directory traversal or
    // automatic model context. Concurrent file opens cannot replace the last choice.
    const request=++openSequence;
    await tracked(async()=>{
      try{
        let d;
        if(currentScope.kind==='manual'){
          const row=currentScope.files.find(f=>f.id===r.id);
          if(!row||row.file.size>MAX_BYTES||!localTextFile(row.file.name))throw Error('Unsupported file');
          const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await row.file.arrayBuffer());
          d=makeDocument({id:row.id,path:row.path,name:row.file.name,text});
        }else{
          if(!relativePath(r.path)||r.path==='.')throw Error('Invalid file path');
          d=validDoc(await native('workspace_read',{token:currentScope.token,path:r.path}),r.id,r.path);
        }
        if(scope!==currentScope||generation!==epoch)return;
        if(!docs.has(d.id)){
          if(docs.size>=MAX_FILES){const victim=eviction();if(!victim){limit();return;}docs.delete(victim);}
          docs.set(d.id,d);
        }
        if(request===openSequence)activateDoc(d.id);else renderExplorer();
      }catch{if(scope===currentScope&&generation===epoch)sourceNotice(t('Файл недоступен или не поддерживается как UTF-8 текст до 128 КиБ.','File is unavailable or is not supported UTF-8 text up to 128 KiB.'));}
    });
  }
  let openSequence=0;
  async function revokeToken(token){
    if(!token)return true;
    try{return (await native('workspace_close',{token}))?.closed===true;}
    catch(error){return /^Workspace access is no longer granted\.(?: Open it again\.)?$/u.test(String(error?.message??error));}
  }
  async function closeScope(){
    if(!scope?.token)return true;
    if(await revokeToken(scope.token))return true;
    sourceNotice(t('Не удалось закрыть доступ. Повтори закрытие; черновики сохранены.','Could not revoke workspace access. Retry closing; drafts are retained.'));
    return false;
  }
  function detachScope(token){
    generation++;directories.clear();
    scope={kind:'detached',token,label:t('Снимки в памяти','In-memory snapshots'),root:t('Доступ к исходникам отключён','Original file access disabled')};
    renderAll(true);
  }
  async function pickNative(kind){
    if(pending||confirmResolve||!await allowReplace())return;
    await tracked(async()=>{
      let result=null,rotated=false;
      try{
        result=await native('workspace_open',{kind});if(result==null)return;
        rotated=true;fallbackAvailable=false;
        const next=validGrant(result,kind);let d=null;
        if(kind==='file'){
          const file=result.file;
          if(!file||!relativePath(file.path)||file.path==='.')throw Error('Invalid file response');
          d=validDoc(file,file.path,file.path);next.fileId=d.id;
        }
        clearState(next);showRail('files',{open:desktop.matches});
        if(d){docs.set(d.id,d);activateDoc(d.id);}
        else await listDirectory('.',true);
      }catch(error){
        if(rotated){
          const token=typeof result?.token==='string'?result.token:null;
          const revoked=token&&await revokeToken(token);
          detachScope(revoked?null:token);
          sourceNotice(revoked?t('Файл не поддерживается редактором. Новый доступ закрыт.','File is unsupported by the editor. New access revoked.'):t('Файл не поддерживается. Закрой доступ перед повторной попыткой.','File unsupported. Close the access before retrying.'));
        }else{
          fallbackAvailable=typeof window.__TAURI__?.core?.invoke!=='function'||(!scope?.token&&/^Command workspace_open not found\.?$/iu.test(String(error?.message??error)));
          sourceNotice(fallbackAvailable?t('Нативный выбор недоступен. Можно открыть отдельно выбранные текстовые файлы.','Native picker is unavailable. You can open individually selected text files.'):t('Не удалось открыть выбранный объект. Доступ не предоставлен.','Could not open the selected item. Access was not granted.'));
        }
      }
    });
  }
  $('wb-open-folder').onclick=$('wb-empty-folder').onclick=()=>void pickNative('folder');
  $('wb-open-file').onclick=$('wb-empty-file').onclick=$('wb-editor-open').onclick=()=>void pickNative('file');
  $('wb-import').onclick=async()=>{if(fallbackAvailable&&!pending&&!scope?.token&&await allowReplace())picker.click();};
  picker.addEventListener('change',()=>{
    const chosen=[...picker.files??[]];picker.value='';if(!chosen.length||pending||!fallbackAvailable||scope?.token)return;
    const items=[],names=new Map();let total=0;
    for(const file of chosen){
      if(items.length>=MAX_FILES||!localTextFile(file.name)||file.size>MAX_BYTES||total+file.size>MAX_FILES*MAX_BYTES)continue;
      total+=file.size;const count=(names.get(file.name)||0)+1;names.set(file.name,count);
      items.push({id:'local-'+items.length,path:file.name,label:file.name+(count>1?' ('+count+')':''),file});
    }
    if(!items.length){sourceNotice(t('Нет поддерживаемых текстовых файлов.','No supported text files selected.'));return;}
    clearState({kind:'manual',label:t('Выбранные файлы','Selected files'),root:t('Локальный просмотр · без записи','Local preview · no disk writes'),files:items});
    if(items.length!==chosen.length)sourceNotice(t('Часть файлов пропущена: ограничения типа, размера или числа файлов.','Some files were skipped: type, size or file-count limits.'));
    void openRow(items[0]);
  });
  $('wb-refresh').onclick=async()=>{if(scope?.kind!=='folder'||pending)return;directories.clear();await listDirectory('.',true);sourceNotice('');};
  $('wb-close-scope').onclick=async()=>{if(!pending&&await allowReplace())await tracked(async()=>{if(await closeScope())clearState(null);});};
  editor.addEventListener('beforeinput',()=>{beforeSelection=[editor.selectionStart,editor.selectionEnd];});
  editor.addEventListener('input',e=>{
    const d=active();if(!d)return;
    try{setDraft(d,editor.value,[editor.selectionStart,editor.selectionEnd],beforeSelection,e.inputType||'edit');say('');}
    catch{editor.value=d.draft;editor.setSelectionRange(...d.selection);say(t('Черновик превышает предел текста (128 КиБ или 10 000 строк).','Draft exceeds text limit (128 KiB or 10,000 lines).'));}
    renderExplorer();renderTabs();renderMeta();
  });
  const updateCursor=()=>{const d=active();if(!d||editorDoc!==d.id)return;d.selection=[editor.selectionStart,editor.selectionEnd];const p=positionOf(d.draft,d.selection[0]);$('wb-position').textContent=t('Стр. ','Ln ')+p.line+t(', ст. ', ', Col ')+p.column;};
  editor.addEventListener('click',updateCursor);editor.addEventListener('keyup',updateCursor);editor.addEventListener('select',updateCursor);
  editor.addEventListener('scroll',()=>{$('wb-gutter').scrollTop=editor.scrollTop;const d=active();if(d){d.scrollTop=editor.scrollTop;d.scrollLeft=editor.scrollLeft;}});
  editor.addEventListener('keydown',e=>{
    if(e.isComposing)return;const d=active();if(!d)return;
    if(editor.readOnly)return;
    const key=e.key.toLowerCase(),ctrl=e.ctrlKey||e.metaKey;
    if(e.key==='Escape'){e.preventDefault();tabFocus=true;say(t('Tab переместит фокус за пределы редактора.','Tab will move focus out of the editor.'));return;}
    if(e.key==='Tab'&&!ctrl&&!e.altKey){
      if(tabFocus){tabFocus=false;return;}
      e.preventDefault();const edit=indentText(d.draft,editor.selectionStart,editor.selectionEnd,e.shiftKey);
      try{setDraft(d,edit.value,edit.selection,[editor.selectionStart,editor.selectionEnd],'indent');renderAll(true);}
      catch{say(t('Достигнут предел черновика.','Draft limit reached.'));}
      return;
    }
    tabFocus=false;
    if(ctrl&&!e.altKey&&(key==='z'||key==='y')){
      e.preventDefault();if(historyStep(d,key==='y'||e.shiftKey&&key==='z')){renderAll(true);say('');}return;
    }
    if(ctrl&&!e.altKey&&key==='s'){e.preventDefault();say(t('Исходник не перезаписывается. Используй «Сохранить как…» или «Копировать».','Originals are not overwritten. Use Save as… or Copy.'));}
  });
  $('wb-diff-toggle').onclick=()=>{
    const d=active();if(!d||!dirty(d))return;capture();view=view==='code'?'diff':'code';
    renderMeta(view==='code');if(view==='diff')renderDiff(d);else editor.focus({preventScroll:true});
  };
  $('wb-copy').onclick=async()=>{
    const d=active();if(!d)return;
    try{await copyText(bytesForDraft(d));say(t('Черновик скопирован.','Draft copied.'));}
    catch{say(t('Не удалось скопировать.','Could not copy draft.'));}
  };
  $('wb-revert').onclick=async()=>{
    const d=active();if(!dirty(d)||!await ask(t('Отменить черновик?','Discard draft?'),t('Локальные правки исчезнут. Исходный файл не изменится.','Local edits will be discarded. The original file is unchanged.'),t('Отменить правки','Discard changes')))return;
    if(active()!==d)return;d.draft=d.original;d.undo=[];d.redo=[];d.selection=[0,0];d.scrollTop=d.scrollLeft=0;view='code';renderAll(true);
    say(t('Черновик отменён.','Draft discarded.'));
  };
  $('wb-reload').onclick=async()=>{
    const d=active(),selected=scope;
    if(!d||!isNative()||pending)return;
    if(dirty(d)&&!await ask(t('Перечитать исходник?','Reload original?'),t('Текущий локальный черновик будет отброшен только после успешного чтения.','The current local draft will be discarded only after a successful read.'),t('Перечитать','Reload')))return;
    await tracked(async()=>{
      try{
        const updated=validDoc(await native('workspace_read',{token:selected.token,path:d.path}),d.id,d.path);
        if(scope!==selected||docs.get(d.id)!==d)return;
        docs.set(d.id,updated);view='code';renderAll(true);say(t('Снимок файла обновлён.','File snapshot updated.'));
      }catch{say(t('Не удалось перечитать. Черновик сохранён в памяти.','Reload failed. Draft retained in memory.'));}
    });
  };
  $('wb-save-as').onclick=async()=>{
    const d=active(),selected=scope;if(!d||!isNative()||pending)return;
    await tracked(async()=>{
      try{
        const result=await native('workspace_save_as',{token:selected.token,text:bytesForDraft(d)});
        if(result==null){say(t('Сохранение отменено. Черновик сохранён в памяти.','Save cancelled. Draft retained in memory.'));return;}
        if(!safeName(result.name)||!Number.isInteger(result.bytes)||result.bytes<0||result.bytes>MAX_BYTES)throw Error('Invalid copy result');
        say(t('Создана копия: ','Copy created: ')+result.name+t('. Исходник не изменён.','. Original unchanged.')+(d.eol==='Mixed'&&dirty(d)?t(' Переносы строк приведены к LF.',' Mixed line endings normalized to LF.') : ''));
      }catch{say(t('Не удалось создать новую копию. Исходник и черновик не перезаписаны.','Could not create a new copy. Original and draft not overwritten.'));}
    });
  };
  window.addEventListener('beforeunload',event=>{if(hasDirty()){event.preventDefault();event.returnValue='';}});
  toggle($('wb-editor'),true);toggle($('wb-chat-head'),true);toggle($('wb-explorer'),true);
  updateLayoutControls();renderAll(true);updateButtons();
  return {hasDirty,busy:()=>pending>0||!!confirmResolve,
    routeAvailable(isChat){
      const next=!isChat;if(utility===next)return;utility=next;
      shell.dataset.workspaceUtility=utility?'freefall':'agent';agentVisible=true;
      if(compact.matches)selectPanel('chat');else updateButtons();
      updateLayoutControls();
    },
    showAssistant(){toggleAgent(true);}};
}
