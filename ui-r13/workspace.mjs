import { $, node, toggle, modal, native } from './dom.mjs';
import { icon } from './icons.mjs';
import { t } from './i18n.mjs';
import { createWorkspaceEditor } from './workspace-editor.mjs';
import { initExplorerView, fileIcon, fileKind, isListedPath, collectListedFiles } from './workspace-explorer.mjs';
import { MAX_BYTES, MAX_FILES, MAX_TREE_DEPTH, safeName, localTextFile, relativePath, childPath, makeDocument,
  bytesForDraft, setDraft, historyStep, lineDiff, positionOf, closedFolderCacheVictim } from './workspace-core.mjs';

// The explorer is a user-only, local view. It never uses engine_call, project
// grants, prompts, tool events, localStorage or model-managed file methods.
export function initWorkspace({ensureChat,onFileOpen,onAssistant,newChat,history,copyText,setRailOpen,settings}) {
  const shell=$('shell'), editorHost=$('wb-code'), tabsEl=$('wb-tabs'), tree=$('wb-tree'), picker=$('wb-picker'), editorPane=$('wb-editor'), tabMenu=$('wb-tab-menu');
  const docs=new Map(), directories=new Map();
  let scope=null,tabs=[],activeId=null,panel='editor',agentVisible=true,utility=false,pending=0,generation=0,view='code';
  let editorDoc=null,notice='',menuTarget=null,fallbackAvailable=typeof window.__TAURI__?.core?.invoke!=='function';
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
    ['wb-find-files','Поиск перечисленных файлов','Find listed files (Ctrl+P)'],['wb-collapse-all','Свернуть папки','Collapse folders'],['wb-new-file','Создать пустой файл','New empty file…'],
    ['wb-refresh','Обновить список файлов','Refresh file names'],['wb-close-scope','Закрыть рабочую область','Close selected workspace'],
    ['wb-editor-open','Открыть файл','Open file'],['wb-chat-new','Новый чат ассистента','New assistant chat'],
    ['wb-chat-history','История чатов ассистента','Assistant chat history'],
    ['wb-activity-files','Проводник','Explorer'],['wb-activity-history','Поиск чатов','Search conversations'],
    ['wb-activity-diff','Изменения локального черновика','Review local draft changes'],['wb-activity-agent','Открыть ассистента','Show assistant'],['wb-activity-settings','Настройки','Settings'],
    ['wb-agent-toggle','Панель ассистента','Toggle assistant'],['wb-agent-close','Скрыть ассистента','Hide assistant'],
    ['wb-open-folder','Открыть папку','Open folder'],['wb-open-file','Открыть файл','Open file'],
    ['wb-confirm-close','Отмена','Cancel']
  ].forEach(([id,ru,en])=>label(id,ru,en));
  const editor=createWorkspaceEditor(editorHost,{
    label:t('Редактируемый черновик файла','Editable file draft'),
    onEdit(d,value,selection,oldSelection,kind){
      if(active()!==d)return;
      try{setDraft(d,value,selection,oldSelection,kind);say('');}
      catch{queueMicrotask(()=>{if(active()===d)editor.load(d);});editorLimit();}
      renderExplorer();renderTabs();renderMeta();
    },
    onCursor(d,selection){if(active()===d){d.selection=selection;showCursor(d);}},
    onScroll(d,top,left){if(active()===d){d.scrollTop=top;d.scrollLeft=left;}},
    onHistory(d,redo){if(active()===d&&historyStep(d,redo)){renderAll(true);say('');}},
    onLimit:editorLimit,translate:t,onFileTransfer:()=>say(t('Открой файл через проводник.','Open files with the picker.')),
    onSaveNotice:()=>void saveShortcut(),
    onTabNotice:()=>say(t('Tab переместит фокус за пределы редактора.','Tab will move focus out of the editor.')),
  });
  function editorLimit(){say(t('Черновик превышает предел текста (128 КиБ или 10 000 строк).','Draft exceeds text limit (128 KiB or 10,000 lines).'));}
  function showCursor(d){const pos=positionOf(d.draft,d.selection[0]);$('wb-position').textContent=t('Стр. ','Ln ')+pos.line+t(', ст. ', ', Col ')+pos.column;}
  tree.setAttribute('aria-label',t('Файлы рабочей области','Workspace files'));
  const explorer=initExplorerView({tree,menu:$('wb-explorer-menu'),quick:$('wb-quick-open'),quickInput:$('wb-quick-input'),quickList:$('wb-quick-results'),quickStatus:$('wb-quick-status'),quickPick:$('wb-quick-pick'),findButton:$('wb-find-files'),scopeButton:$('wb-scope'),
    openRow:(row,options)=>options?.quick?openQuickRow(row):openRow(row),toggleDirectory,actionsFor,quickRows:quickFiles,hasScope:()=>!!scope,pickFolder:()=>pickNative('folder'),busy:()=>pending>0||!!confirmResolve});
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
    editor.setReadOnly(busy);
    for(const id of ['wb-open-folder','wb-open-file','wb-empty-folder','wb-empty-file','wb-editor-open','wb-import','wb-close-scope','wb-refresh','wb-find-files','wb-new-file','wb-collapse-all'])$(id).disabled=busy;
    toggle($('wb-import'),fallbackAvailable&&!scope?.token);
    toggle($('wb-refresh'),scope?.kind==='folder');toggle($('wb-collapse-all'),scope?.kind==='folder');toggle($('wb-new-file'),scope?.kind==='folder');toggle($('wb-find-files'),!!scope);
    $('wb-collapse-all').disabled=busy||![...directories].some(([path,d])=>path!=='.'&&d.expanded);
    toggle($('wb-close-scope'),!!scope);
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
    d.selection=editor.selection;d.scrollTop=editor.scrollTop;d.scrollLeft=editor.scrollLeft;
  }
  function clearState(next){
    closeTabMenu();explorer.reset();generation++;docs.clear();directories.clear();tabs=[];activeId=null;editorDoc=null;scope=next;view='code';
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
    explorer.closeMenu();const same=shell.dataset.workspaceRail===kind;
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
  $('wb-activity-diff').onclick=()=>void runEditorCommand('changes');
  $('wb-activity-diff').title=t('Изменения черновика (Ctrl+Shift+D)','Draft changes (Ctrl+Shift+D)');
  $('wb-activity-diff').setAttribute('aria-keyshortcuts','Control+Shift+D');
  $('wb-activity-agent').onclick=revealAssistant;
  $('wb-freefall-back').onclick=revealAssistant;
  $('wb-agent-toggle').onclick=()=>toggleAgent(!agentVisible,true);
  $('wb-agent-close').onclick=()=>toggleAgent(false,true);
  compact.addEventListener('change',updateLayoutControls);
  desktop.addEventListener('change',updateLayoutControls);
  function snapshotRows(){return [...docs.values()].filter(d=>dirty(d)&&!isListedPath(d.path,directories)).map(d=>({id:d.id,path:d.path,name:d.name,directory:false,depth:0,snapshot:true}));}
  function displayRows(){
    const output=[],limit=1000;
    if(!scope)return output;
    if(scope.kind==='detached')return [...docs.values()].map(d=>({id:d.id,path:d.path,name:d.name,directory:false,depth:0,snapshot:true}));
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
    if(!output.length)output.push({note:t('Нет доступных файлов.','No available files.')});
    // A changed directory listing must never make a closed, dirty draft
    // inaccessible. These snapshots are visibly separate and require no read.
    const retained=snapshotRows().filter(r=>!tabs.includes(r.id)&&!output.some(x=>x.id===r.id));
    if(retained.length){output.push({note:t('Локальные черновики','Retained drafts')});output.push(...retained);}
    return output;
  }
  function quickFiles(){
    if(scope?.kind!=='folder')return {rows:displayRows().filter(r=>!r.note&&!r.directory),partial:false};
    const index=collectListedFiles(directories),ids=new Set(index.rows.map(r=>r.id));
    for(const row of snapshotRows())if(!ids.has(row.id))index.rows.push(row);
    return index;
  }
  function renderExplorer(){
    toggle($('wb-scope'),!!scope);$('wb-scope').title=scope?.root??'';$('wb-scope').setAttribute('aria-label',t('Действия с рабочей папкой','Workspace actions')+(scope?' · '+scope.label:''));
    $('wb-scope-label').textContent=scope?.label??'';
    $('wb-scope-path').textContent=scope?.root??'';
    $('wb-scope-path').title=scope?.root??'';
    $('wb-explorer-status').textContent=notice;
    explorer.render(displayRows(),{activeId,dirty:id=>dirty(docs.get(id)),expanded:path=>!!directories.get(path)?.expanded});
    $('wb-collapse-all').disabled=pending>0||![...directories].some(([path,d])=>path!=='.'&&d.expanded);
  }
  function openQuickRow(r){
    if(pending)return;
    const current=quickFiles().rows.find(row=>row.id===r.id&&row.path===r.path);if(!current)return;
    if(scope?.kind==='folder'&&!current.snapshot){
      let parent='.';for(const part of current.path.split('/').slice(0,-1)){parent=parent==='.'?part:parent+'/'+part;const d=directories.get(parent);if(d?.children&&!d.error)d.expanded=true;}
    }
    showRail('files',{open:false});renderExplorer();void openRow(current);
  }
  function collapseFolders(){
    if(pending||scope?.kind!=='folder')return;
    for(const [path,d] of directories)if(path!=='.')d.expanded=false;
    renderExplorer();
  }
  function absolutePath(row){
    if(!isNative()||typeof scope?.root!=='string'||!/^[A-Za-z]:\\/u.test(scope.root)||/[\u0000-\u001f\u007f]/u.test(scope.root))return null;
    if(!row)return scope.root;
    if(!relativePath(row.path)||row.path==='.')return null;
    return scope.root.replace(/\\+$/u,'')+'\\'+row.path.replaceAll('/','\\');
  }
  async function copyPath(row,absolute=false){
    const value=absolute?absolutePath(row):row&&relativePath(row.path)&&row.path!=='.'?row.path:null;
    if(!value)return;
    try{await copyText(value);sourceNotice(absolute?t('Полный путь скопирован.','Absolute path copied.'):t('Относительный путь скопирован.','Relative path copied.'));}
    catch{sourceNotice(t('Не удалось скопировать путь.','Could not copy path.'));}
  }
  function actionsFor(row){
    if(!scope)return [];
    const action=(icon,ru,en,run)=>({icon,label:t(ru,en),run});
    const fullPath=absolutePath(row)?[action('files','Копировать полный путь','Copy absolute path',()=>copyPath(row,true))]:[];
    if(!row)return [
      ...(scope.kind==='folder'?[action('plus','Создать пустой файл…','New empty file…',newEmptyFile),action('repeat','Обновить имена файлов','Refresh file names',()=>refreshDirectory('.')),action('files','Свернуть папки','Collapse folders',collapseFolders)]:[]),
      action('folder','Открыть папку…','Open folder…',()=>pickNative('folder')),action('file','Открыть файл…','Open file…',()=>pickNative('file')),...fullPath,
      ...(fallbackAvailable&&!scope.token?[action('file','Выбрать локальные файлы…','Choose local files…',()=>$('wb-import').click())]:[])];
    if(row.directory)return [action('folder',directories.get(row.path)?.expanded?'Свернуть':'Развернуть',directories.get(row.path)?.expanded?'Collapse folder':'Expand folder',()=>toggleDirectory(row.path)),
      action('repeat','Обновить имена файлов','Refresh file names',()=>refreshDirectory(row.path)),action('files','Копировать относительный путь','Copy relative path',()=>copyPath(row)),...fullPath];
    return [action('file','Открыть','Open',()=>openRow(row)),action('files','Копировать относительный путь','Copy relative path',()=>copyPath(row)),...fullPath];
  }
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
  async function refreshDirectory(path){
    if(scope?.kind!=='folder'||pending||!relativePath(path)||path!=='.'&&!isListedPath(path,directories,true))return;
    if(path!=='.'&&path.split('/').length>=MAX_TREE_DEPTH){sourceNotice(t('Достигнут предел глубины проводника.','Explorer depth limit reached.'));return;}
    for(const key of [...directories.keys()])if(path==='.'||key===path||key.startsWith(path+'/'))directories.delete(key);
    await listDirectory(path,true);
  }
  async function newEmptyFile(){
    const selected=scope,epoch=generation;if(selected?.kind!=='folder'||pending||confirmResolve)return;
    await tracked(async()=>{
      try{
        // Existing native fresh-create path, with an explicit destination picker.
        const result=await native('workspace_save_as',{token:selected.token,text:''});
        if(scope!==selected||generation!==epoch)return;
        if(result==null){sourceNotice(t('Создание отменено.','File creation cancelled.'));return;}
        if(!relativePath(result.path)||result.path==='.'||!safeName(result.name)||result.name!==result.path.split('/').at(-1)||result.bytes!==0)throw Error('Invalid create result');
        const parent=result.path.includes('/')?result.path.split('/').slice(0,-1).join('/'):'.';
        if(parent==='.'||isListedPath(parent,directories,true))await listDirectory(parent,true);
        sourceNotice(t('Создан файл: ','File created: ')+result.path);
      }catch{if(scope===selected&&generation===epoch)sourceNotice(t('Не удалось подтвердить создание нового файла. Проверь имя.','Could not confirm new file creation. Check the filename.'));}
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
  function renderTabs(){
    const focus=tabsEl.contains(document.activeElement)?document.activeElement?.dataset.tab:null;
    const nodes=[];
    for(const id of tabs){
      const d=docs.get(id);if(!d)continue;
      const wrap=node('div','wb-tab-wrap'),tab=button(d.name,'wb-tab'),close=button(t('Закрыть вкладку: ','Close tab: ')+d.name,'icon wb-tab-close');
      tab.dataset.tab=id;tab.dataset.fileType=fileKind(d.name);tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(id===activeId));
      tab.tabIndex=id===activeId?0:-1;tab.title=d.path;tab.setAttribute('aria-haspopup','menu');tab.setAttribute('aria-keyshortcuts','Shift+F10');
      tab.append(fileIcon(d.name),node('span','wb-tab-name',d.name));
      if(dirty(d)){const marker=node('span','wb-tab-marker');marker.title=t('Черновик','Draft');tab.append(marker);}
      close.title=close.getAttribute('aria-label');close.append(icon('x'));
      tab.addEventListener('click',()=>activateDoc(id));close.onclick=()=>void runEditorCommand('close',id);
      wrap.addEventListener('contextmenu',e=>{e.preventDefault();openTabMenu(id,e.clientX,e.clientY);});
      tab.addEventListener('keydown',e=>{
        if(e.key==='ContextMenu'||(e.key==='F10'&&e.shiftKey)){e.preventDefault();e.stopPropagation();const r=tab.getBoundingClientRect();openTabMenu(id,r.left,r.bottom);return;}
        if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
        e.preventDefault();const index=tabs.indexOf(id);
        const next=tabs[(index+tabs.length+(e.key==='ArrowRight'?1:-1))%tabs.length];
        activateDoc(next,false);[...tabsEl.querySelectorAll('.wb-tab')].find(x=>x.dataset.tab===next)?.focus();
      });
      wrap.append(tab,close);nodes.push(wrap);
    }
    tabsEl.replaceChildren(...nodes);
    if(menuTarget&&!tabs.includes(menuTarget))closeTabMenu();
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
    toggle($('wb-empty'),!d);toggle($('wb-code-panel'),!!d&&view==='code');toggle($('wb-diff'),!!d&&view==='diff');
    if(!d){
      editor.load(null);editorDoc=null;
      for(const id of ['wb-position','wb-language','wb-encoding','wb-dirty'])$(id).textContent='';
      updateButtons();return;
    }
    if(sync||editorDoc!==d.id){editor.load(d);editorDoc=d.id;}
    showCursor(d);
    $('wb-language').textContent=editor.language(d);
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
    activeId=id;view='code';say('');selectPanel('editor');renderAll(true);onFileOpen();
    if(focus)editor.focus({preventScroll:true});
  }
  function closeTab(id,focus=false){
    const i=tabs.indexOf(id);if(i<0)return;capture();tabs.splice(i,1);
    if(activeId===id){activeId=tabs[Math.min(i,tabs.length-1)]??null;editorDoc=null;view='code';}
    renderAll(true);say(dirty(docs.get(id))?t('Черновик остался в проводнике.','Draft retained in Explorer.'):'');
    if(focus){if(active())editor.focus({preventScroll:true});else $('wb-empty-file').focus({preventScroll:true});}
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
  $('wb-refresh').onclick=async()=>{if(scope?.kind!=='folder'||pending)return;sourceNotice('');await refreshDirectory('.');};
  $('wb-collapse-all').onclick=collapseFolders;$('wb-new-file').onclick=newEmptyFile;
  $('wb-close-scope').onclick=async()=>{if(!pending&&await allowReplace())await tracked(async()=>{if(await closeScope())clearState(null);});};
  // One command registry powers explicit palette/menu actions and editor-only
  // accelerators. It never grants access; the same picked scope and native
  // Save As operation remain the only path to a fresh copy on disk.
  const commandAvailable=(command,id=activeId)=>{
    const d=docs.get(id);if(!d||!tabs.includes(id)||pending||confirmResolve)return false;
    switch(command){
      case 'save':case 'reload':return isNative();
      case 'revert':return dirty(d);
      case 'changes':return dirty(d)||(activeId===id&&view==='diff');
      case 'copy':case 'close':return true;
      case 'next':case 'previous':return tabs.length>1;
      default:return false;
    }
  };
  function editorCommands(id=activeId){
    const comparing=id===activeId&&view==='diff';
    return [
      ['save',t('Сохранить новую копию…','Save as new copy…'),'Ctrl+Shift+S','/editor-save','Control+Shift+S'],
      ['reload',t('Перечитать исходник…','Reload original…'),'Ctrl+Alt+R','/editor-reload','Control+Alt+R'],
      ['revert',t('Отменить черновик…','Discard draft…'),'Ctrl+Alt+Z','/editor-discard','Control+Alt+Z'],
      ['changes',comparing?t('Вернуться к коду','Return to editor'):t('Посмотреть изменения','Review draft changes'),'Ctrl+Shift+D','/editor-changes','Control+Shift+D'],
      ['copy',t('Копировать весь черновик','Copy entire draft'),'Ctrl+Alt+C','/editor-copy','Control+Alt+C'],
      ['close',t('Закрыть вкладку','Close editor tab'),'Ctrl+W','/editor-close','Control+W'],
      ['next',t('Следующая вкладка','Next editor tab'),'Ctrl+Tab','/editor-next','Control+Tab'],
      ['previous',t('Предыдущая вкладка','Previous editor tab'),'Ctrl+Shift+Tab','/editor-previous','Control+Shift+Tab'],
    ];
  }
  function paletteActions(){
    const id=activeId;
    return editorCommands(id).filter(([command])=>commandAvailable(command,id)).map(([command,name,keys,alias])=>[
      t('Редактор: ','Editor: ')+name,keys,()=>runEditorCommand(command,id),alias
    ]);
  }
  const focusTab=id=>[...tabsEl.querySelectorAll('.wb-tab')].find(el=>el.dataset.tab===id)?.focus({preventScroll:true});
  function closeTabMenu(restore=false){
    const id=menuTarget;if(id===null)return;
    menuTarget=null;toggle(tabMenu,false);tabMenu.replaceChildren();if(restore)focusTab(id);
  }
  function openTabMenu(id,x,y){
    if(!tabs.includes(id)||!docs.has(id)||document.querySelector('dialog[open]'))return;
    closeTabMenu();menuTarget=id;
    const rows=editorCommands(id).filter(([command])=>!['next','previous'].includes(command)).map(([command,name,keys,alias,shortcut])=>{
      const row=button(name,'wb-tab-menu-row');row.setAttribute('role','menuitem');row.dataset.editorCommand=command;
      row.setAttribute('aria-keyshortcuts',shortcut);row.tabIndex=-1;row.disabled=!commandAvailable(command,id);
      row.append(node('span','',name),node('kbd','',keys));
      row.onclick=()=>{closeTabMenu(true);void runEditorCommand(command,id);};return row;
    });
    tabMenu.replaceChildren(...rows);toggle(tabMenu,true);
    // Fixed shell-level popup with actual measured geometry; no inline style
    // strings or data-derived markup, and no persistent toolbar row.
    tabMenu.style.left='0px';tabMenu.style.top='0px';
    const r=tabMenu.getBoundingClientRect(),width=Math.max(0,innerWidth-r.width-8),height=Math.max(0,innerHeight-r.height-8);
    tabMenu.style.left=Math.max(8,Math.min(x,width))+'px';tabMenu.style.top=Math.max(8,Math.min(y,height))+'px';
    (rows.find(row=>!row.disabled)??tabMenu).focus({preventScroll:true});
  }
  tabMenu.setAttribute('aria-label',t('Команды вкладки','Editor tab commands'));
  tabMenu.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeTabMenu(true);return;}
    if(e.key==='Tab'){closeTabMenu(true);return;}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();const rows=[...tabMenu.querySelectorAll('button:not(:disabled)')];if(!rows.length)return;
    const index=rows.indexOf(document.activeElement),next=e.key==='Home'?0:e.key==='End'?rows.length-1:
      (index+rows.length+(e.key==='ArrowDown'?1:-1))%rows.length;
    rows[next].focus({preventScroll:true});
  });
  document.addEventListener('pointerdown',e=>{if(menuTarget!==null&&!tabMenu.contains(e.target))closeTabMenu();},{passive:true});
  document.addEventListener('focusin',e=>{if(menuTarget!==null&&!tabMenu.contains(e.target))closeTabMenu();});
  window.addEventListener('resize',()=>closeTabMenu());
  async function saveShortcut(){
    if(commandAvailable('save')&&dirty(active()))return runEditorCommand('save');
    say(isNative()?t('Исходник не перезаписывается. Сохранить копию: Ctrl+Shift+S.','Originals are not overwritten. Save a copy: Ctrl+Shift+S.'):t('Сохранение на диск недоступно. Копировать черновик: Ctrl+Alt+C.','Disk saving is unavailable. Copy the draft: Ctrl+Alt+C.'));
  }
  async function runEditorCommand(command,id=activeId){
    if(!commandAvailable(command,id))return false;
    const d=docs.get(id),selected=scope;
    if(command==='close'){selectPanel('editor');closeTab(id,true);return true;}
    if(command==='next'||command==='previous'){
      const index=tabs.indexOf(id),next=tabs[(index+tabs.length+(command==='next'?1:-1))%tabs.length];
      activateDoc(next);return true;
    }
    if(command==='copy'){
      try{await copyText(bytesForDraft(d));say(t('Черновик скопирован.','Draft copied.'));}
      catch{say(t('Не удалось скопировать.','Could not copy draft.'));}
      return true;
    }
    if(command==='save'){
      await tracked(async()=>{
        try{
          const result=await native('workspace_save_as',{token:selected.token,text:bytesForDraft(d)});
          if(result==null){say(t('Сохранение отменено. Черновик сохранён в памяти.','Save cancelled. Draft retained in memory.'));return;}
          if(!safeName(result.name)||!Number.isInteger(result.bytes)||result.bytes<0||result.bytes>MAX_BYTES)throw Error('Invalid copy result');
          say(t('Создана копия: ','Copy created: ')+result.name+t('. Исходник не изменён.','. Original unchanged.')+(d.eol==='Mixed'&&dirty(d)?t(' Переносы строк приведены к LF.',' Mixed line endings normalized to LF.') : ''));
        }catch{say(t('Не удалось создать новую копию. Исходник и черновик не перезаписаны.','Could not create a new copy. Original and draft not overwritten.'));}
      });return true;
    }
    // Visual commands select the explicit context-menu target, not a stale
    // previously active tab. The picker grant is independent of tab focus.
    if(activeId!==id)activateDoc(id,false);else selectPanel('editor');
    if(command==='changes'){
      capture();view=view==='code'?'diff':'code';renderMeta(view==='code');
      if(view==='diff'){renderDiff(d);$('wb-diff').focus({preventScroll:true});}else editor.focus({preventScroll:true});
      return true;
    }
    if(command==='revert'){
      if(!await ask(t('Отменить черновик?','Discard draft?'),t('Локальные правки исчезнут. Исходный файл не изменится.','Local edits will be discarded. The original file is unchanged.')+' ('+d.name+')',t('Отменить правки','Discard changes')))return false;
      if(active()!==d||scope!==selected)return false;
      d.draft=d.original;d.undo=[];d.redo=[];d.selection=[0,0];d.scrollTop=d.scrollLeft=0;view='code';renderAll(true);
      say(t('Черновик отменён.','Draft discarded.'));editor.focus({preventScroll:true});return true;
    }
    if(command==='reload'){
      if(dirty(d)&&!await ask(t('Перечитать исходник?','Reload original?'),t('Текущий локальный черновик будет отброшен только после успешного чтения.','The current local draft will be discarded only after a successful read.')+' ('+d.name+')',t('Перечитать','Reload')))return false;
      if(scope!==selected||docs.get(id)!==d||pending)return false;
      await tracked(async()=>{
        try{
          const updated=validDoc(await native('workspace_read',{token:selected.token,path:d.path}),d.id,d.path);
          if(scope!==selected||docs.get(d.id)!==d)return;
          docs.set(d.id,updated);if(activeId===id)view='code';renderAll(true);say(t('Снимок файла обновлён.','File snapshot updated.'));
        }catch{say(t('Не удалось перечитать. Черновик сохранён в памяти.','Reload failed. Draft retained in memory.'));}
      });if(activeId===id&&view==='code')editor.focus({preventScroll:true});return true;
    }
    return false;
  }
  // Match only the editor pane (including shadow-root CodeMirror and diff),
  // not chat input, global commands, search input, popups or IME/AltGr.
  editorPane.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.getModifierState?.('AltGraph')||document.querySelector('dialog[open]')||menuTarget!==null||!active())return;
    if(e.composedPath().some(el=>el?.tagName==='INPUT'||el?.tagName==='SELECT'))return;
    const ctrl=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();let command=null;
    if(!ctrl&&!e.altKey&&e.key==='Escape'&&view==='diff')command='changes';
    else if(ctrl&&e.altKey&&!e.shiftKey){command={r:'reload',z:'revert',c:'copy'}[key]??null;}
    else if(ctrl&&!e.altKey){
      if(key==='s')command=e.shiftKey?'save':'save-shortcut';
      else if(key==='d'&&e.shiftKey)command='changes';
      else if(key==='w'&&!e.shiftKey)command='close';
      else if(key==='tab')command=e.shiftKey?'previous':'next';
    }
    if(!command)return;e.preventDefault();e.stopPropagation();
    if(e.repeat&&!['next','previous'].includes(command))return;
    if(command==='save-shortcut'||(command==='save'&&!isNative()))void saveShortcut();else void runEditorCommand(command);
  },{capture:true});
  window.addEventListener('beforeunload',event=>{if(hasDirty()){event.preventDefault();event.returnValue='';}});
  toggle($('wb-editor'),true);toggle($('wb-chat-head'),true);toggle($('wb-explorer'),true);
  updateLayoutControls();renderAll(true);updateButtons();
  return {hasDirty,busy:()=>pending>0||!!confirmResolve,paletteActions,quickOpen:explorer.quickOpen,closeQuickOpen:explorer.closeQuickOpen,
    routeAvailable(isChat){
      const next=!isChat;if(utility===next)return;utility=next;
      shell.dataset.workspaceUtility=utility?'freefall':'agent';agentVisible=true;
      if(compact.matches)selectPanel('chat');else updateButtons();
      updateLayoutControls();
    },
    showAssistant(){toggleAgent(true);}};
}
