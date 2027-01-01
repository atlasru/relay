import {EditorState,EditorView,Compartment,Prec,EditorSelection,keymap,lineNumbers,highlightActiveLineGutter,
  highlightActiveLine,drawSelection,dropCursor,defaultKeymap,search,searchKeymap,closeSearchPanel,searchPanelOpen,
  getSearchQuery,setSearchQuery,SearchQuery,findNext,findPrevious,
  HighlightStyle,syntaxHighlighting,tags,bracketMatching,indentUnit,foldGutter,foldKeymap,indentOnInput,StreamLanguage,
  javascript,python,rust,json,html,css,markdown,c,cpp,csharp,java,kotlin,jsonStream,toml,yaml,shell,powerShell,xml,go,standardSQL,lua,dockerFile,ruby,swift}
  from './workspace-codemirror.vendor.mjs';
import {MAX_BYTES,MAX_LINES,validateDraft,indentText} from './workspace-core.mjs';

// A language extension is only a parser/highlighter: it never executes the document.
const compiled=new Map();
const definitions=[
  ['JavaScript',['js','mjs','cjs','javascript'],()=>javascript()],
  ['JSX',['jsx'],()=>javascript({jsx:true})],
  ['TypeScript',['ts','mts','cts','typescript'],()=>javascript({typescript:true})],
  ['TSX',['tsx'],()=>javascript({typescript:true,jsx:true})],
  ['Python',['py','pyw','python'],()=>python()],['Rust',['rs','rust'],()=>rust()],
  ['C#',['cs','csharp'],()=>StreamLanguage.define(csharp)],
  ['C',['c','h'],()=>StreamLanguage.define(c)],['C++',['cpp','cc','cxx','hpp','hxx'],()=>StreamLanguage.define(cpp)],
  ['Java',['java'],()=>StreamLanguage.define(java)],['Kotlin',['kt','kts'],()=>StreamLanguage.define(kotlin)],
  ['JSON',['json'],()=>json()],['JSONC',['jsonc'],()=>StreamLanguage.define(jsonStream)],
  ['HTML',['html','htm'],()=>html()],['CSS',['css'],()=>css()],
  ['XML',['xml','csproj','xaml','svg'],()=>StreamLanguage.define(xml)],
  ['Go',['go'],()=>StreamLanguage.define(go)], ['SQL',['sql'],()=>StreamLanguage.define(standardSQL)],
  ['Lua',['lua'],()=>StreamLanguage.define(lua)],['Dockerfile',['dockerfile','containerfile'],()=>StreamLanguage.define(dockerFile)],
  ['Ruby',['rb','ruby','gemfile','rakefile'],()=>StreamLanguage.define(ruby)],
  ['Swift',['swift'],()=>StreamLanguage.define(swift)],
  ['TOML',['toml'],()=>StreamLanguage.define(toml)],['YAML',['yaml','yml'],()=>StreamLanguage.define(yaml)],
  ['Shell',['sh','zsh','bash'],()=>StreamLanguage.define(shell)],['PowerShell',['ps1','powershell'],()=>StreamLanguage.define(powerShell)],
  ['Markdown',['md','markdown','mdx'],()=>markdown({codeLanguages:info=>{
    const spec=definitions.find(([_,names])=>names.includes(String(info).toLowerCase().split(/\s/u)[0]));
    if(!spec||spec[0]==='Markdown')return null;
    const supported=extensionFor(spec);return supported.language??supported;
  }})],
];
function extensionFor(spec){if(!compiled.has(spec[0]))compiled.set(spec[0],spec[2]());return compiled.get(spec[0]);}
export function editorLanguage(name){
  const lower=String(name??'').toLowerCase(),ext=lower.includes('.')?lower.split('.').at(-1):lower;
  const spec=definitions.find(([_,names])=>names.includes(ext));
  return spec?{label:spec[0],extension:extensionFor(spec)}:{label:'Plain text',extension:[]};
}
const highlight=HighlightStyle.define([
  {tag:[tags.comment,tags.lineComment,tags.blockComment,tags.docComment],class:'relay-hl-comment'},
  {tag:[tags.keyword,tags.controlKeyword,tags.moduleKeyword,tags.definitionKeyword,tags.operatorKeyword],class:'relay-hl-keyword'},
  {tag:[tags.string,tags.regexp,tags.character,tags.escape],class:'relay-hl-string'},
  {tag:[tags.number,tags.integer,tags.float,tags.bool,tags.null,tags.atom],class:'relay-hl-number'},
  {tag:[tags.typeName,tags.className,tags.namespace,tags.standard(tags.typeName)],class:'relay-hl-type'},
  {tag:[tags.function(tags.variableName),tags.function(tags.propertyName),tags.labelName,tags.macroName],class:'relay-hl-function'},
  {tag:[tags.propertyName,tags.attributeName,tags.definition(tags.variableName)],class:'relay-hl-property'},
  {tag:[tags.tagName,tags.heading,tags.heading1,tags.heading2,tags.heading3,tags.heading4,tags.heading5,tags.heading6],class:'relay-hl-heading'},
  {tag:[tags.link,tags.url,tags.annotation,tags.meta],class:'relay-hl-meta'},
  {tag:[tags.operator,tags.punctuation,tags.separator,tags.bracket],class:'relay-hl-punctuation'},
  {tag:[tags.emphasis,tags.strong],class:'relay-hl-emphasis'},
  {tag:[tags.invalid],class:'relay-hl-invalid'},
]);
const selectionOf=state=>[state.selection.main.from,state.selection.main.to];
const selectFor=(doc,range=[0,0])=>EditorSelection.single(Math.max(0,Math.min(doc.length,range[0]??0)),Math.max(0,Math.min(doc.length,range[1]??0)));
const cssURL=new URL('./workspace-editor.css',import.meta.url).href;

// CodeMirror style-mod uses adoptedStyleSheets in a ShadowRoot. This keeps the
// existing strict CSP and makes its styles independent of the app's input CSS.
// A legacy WebView without constructed sheets uses the safe textarea adapter.
export function createWorkspaceEditor(host,options){
  const {label,onEdit,onCursor,onScroll,onHistory,onLimit,onSaveNotice,onTabNotice,onFileTransfer,translate=(ru,en)=>en}=options;
  // CodeMirror's stock file-drop handler otherwise reads OS File objects with
  // FileReader, outside our explicit picker grant. Block before its handlers.
  const blockTransfer=e=>{
    const transfer=e.dataTransfer??e.clipboardData;if(!transfer)return;
    const hasFiles=Array.from(transfer.types??[]).some(t=>t.toLowerCase()==='files')||
      Array.from(transfer.items??[]).some(item=>item.kind==='file')||(transfer.files?.length??0)>0;
    if(hasFiles){e.preventDefault();e.stopImmediatePropagation();if(e.dataTransfer)try{e.dataTransfer.dropEffect='none';}catch{}
      if(e.type!=='dragover')onFileTransfer?.();return;}
    if(e.type!=='dragover'&&tooLarge(transfer.getData?.('text/plain'))){e.preventDefault();e.stopImmediatePropagation();onLimit();}
  };
  function tooLarge(value){return typeof value==='string'&&(value.length>MAX_BYTES||value.split(/\r\n?|\n/u).length>MAX_LINES);}
  let multilineInput=null;
  const blockLargeInput=e=>{
    if(tooLarge(e.data)){e.preventDefault();e.stopImmediatePropagation();onLimit();return;}
    // Chromium's native multiline insertText may create styled DOM spans even
    // in a text-only contenteditable. Use the editor transaction instead; do
    // not interfere with ordinary single-character input or IME composition.
    if(e.cancelable&&!e.isComposing&&e.inputType==='insertText'&&typeof e.data==='string'&&/[\r\n]/u.test(e.data)&&multilineInput?.(e.data,e)){
      e.preventDefault();e.stopImmediatePropagation();
    }
  };
  for(const event of ['dragover','drop','paste'])host.addEventListener(event,blockTransfer,{capture:true});
  host.addEventListener('beforeinput',blockLargeInput,{capture:true});
  let shadow;
  try{shadow=host.attachShadow({mode:'open'});}catch{return plainEditor(host,options);}
  for(const event of ['dragover','drop','paste'])shadow.addEventListener(event,blockTransfer,{capture:true});
  shadow.addEventListener('beforeinput',blockLargeInput,{capture:true});
  const stylesheet=document.createElement('link');stylesheet.rel='stylesheet';stylesheet.href=cssURL;shadow.append(stylesheet);
  if(!('adoptedStyleSheets' in shadow)||typeof CSSStyleSheet!=='function')return plainEditor(host,options,shadow);
  const mount=document.createElement('div');mount.className='relay-editor-mount';shadow.append(mount);
  let model=null,view,internal=false,locked=false,restoring=false,restoreSeq=0;
  const writable=new Compartment();
  const editable=()=>[EditorState.readOnly.of(locked),EditorView.editable.of(!locked),EditorView.contentAttributes.of({contenteditable:locked?'false':'plaintext-only'})];
  function indent(view,unindent=false){
    if(!model||locked)return true;
    const old=view.state.doc.toString(),[from,to]=selectionOf(view.state),result=indentText(old,from,to,unindent);
    view.dispatch({changes:{from:0,to:old.length,insert:result.value},selection:selectFor(result.value,result.selection),userEvent:'input.indent'});
    return true;
  }
  const keys=Prec.highest(keymap.of([
    {key:'Mod-z',run:()=>{if(model&&!locked)onHistory(model,false);return true;}},
    {key:'Mod-Shift-z',run:()=>{if(model&&!locked)onHistory(model,true);return true;}},
    {key:'Mod-y',run:()=>{if(model&&!locked)onHistory(model,true);return true;}},
    {key:'Mod-s',run:()=>{onSaveNotice();return true;}},
    {key:'Escape',run:v=>{if(searchPanelOpen(v.state)){closeSearchPanel(v);return true;}v.setTabFocusMode(2000);onTabNotice();return true;}},
    {key:'Tab',run:v=>indent(v),shift:v=>indent(v,true)},
  ]));
  // A bounded literal search panel. No regular expression evaluator or file
  // replacement; all searches are local to the current in-memory document.
  function literalSearchPanel(v){
    const doc=host.ownerDocument,dom=doc.createElement('div');dom.className='cm-search relay-code-search';
    const field=doc.createElement('input');field.type='text';field.name='search';field.className='cm-textfield';field.maxLength=1024;
    field.placeholder=translate('Найти в файле','Find in file');field.setAttribute('aria-label',field.placeholder);field.setAttribute('main-field','true');
    const button=(name,text,aria,run)=>{const b=doc.createElement('button');b.type='button';b.name=name;b.className='cm-button';b.textContent=text;b.title=aria;b.setAttribute('aria-label',aria);b.onclick=run;return b;};
    let matchCase=false;
    const commit=()=>{const q=new SearchQuery({search:field.value,caseSensitive:matchCase,literal:true,regexp:false});if(!q.eq(getSearchQuery(v.state)))v.dispatch({effects:setSearchQuery.of(q)});};
    const next=()=>{commit();findNext(v);},previous=()=>{commit();findPrevious(v);};
    const matching=button('case','Aa',translate('Учитывать регистр','Match case'),()=>{matchCase=!matchCase;matching.setAttribute('aria-pressed',String(matchCase));commit();});
    const close=()=>{closeSearchPanel(v);v.focus();};
    dom.append(field,matching,button('prev','↑',translate('Предыдущее совпадение','Previous match'),previous),button('next','↓',translate('Следующее совпадение','Next match'),next),button('close','×',translate('Закрыть поиск','Close search'),close));
    const sync=()=>{const q=getSearchQuery(v.state);if(field.value!==q.search)field.value=q.search.slice(0,1024);matchCase=q.caseSensitive;matching.setAttribute('aria-pressed',String(matchCase));};
    field.addEventListener('input',commit);
    dom.addEventListener('keydown',e=>{
      if(e.isComposing)return;
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
      else if(e.key==='Enter'&&e.target===field){e.preventDefault();e.stopPropagation();(e.shiftKey?previous:next)();}
      else if(e.key==='F3'||((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='g')){e.preventDefault();e.stopPropagation();(e.shiftKey?previous:next)();}
    });
    sync();return {dom,top:true,mount(){field.focus();field.select();},update(){sync();}};
  }
  function extensions(d){
    const lang=editorLanguage(d?.name);
    const commands=defaultKeymap.filter(binding=>!['Mod-z','Mod-y','Mod-Shift-z'].includes(binding.key));
    return [writable.of(editable()),EditorState.allowMultipleSelections.of(false),EditorState.tabSize.of(2),indentUnit.of('  '),
      EditorView.contentAttributes.of({'aria-label':label,spellcheck:'false',autocapitalize:'off',autocomplete:'off'}),
      lineNumbers(),highlightActiveLineGutter(),highlightActiveLine(),drawSelection(),dropCursor(),
      bracketMatching(),foldGutter(),indentOnInput(),search({top:true,literal:true,createPanel:literalSearchPanel}),
      keys,keymap.of([...searchKeymap.filter(k=>!['Mod-d','Mod-Shift-l'].includes(k.key)),...foldKeymap,...commands]),syntaxHighlighting(highlight),lang.extension,
      EditorState.transactionFilter.of(tr=>{
        if(!tr.docChanged||internal)return tr;
        if(!model||locked)return [];
        try{
          if(tr.newDoc.length>MAX_BYTES||tr.newDoc.lines>MAX_LINES)throw Error('Draft limit');
          validateDraft(model,tr.newDoc.toString());return tr;
        }catch{onLimit();return [];}
      }),
      EditorView.updateListener.of(update=>{
        if(internal||!model)return;
        if(update.docChanged){
          onEdit(model,update.state.doc.toString(),selectionOf(update.state),selectionOf(update.startState),
            update.transactions.some(tx=>tx.isUserEvent('input.type'))?'insertText':'edit');
        } else if(update.selectionSet)onCursor(model,selectionOf(update.state));
      }),
    ];
  }
  function makeState(d){const doc=d?.draft??'';return EditorState.create({doc,selection:selectFor(doc,d?.selection),extensions:extensions(d)});}
  try{view=new EditorView({state:makeState(null),parent:mount,root:shadow});}
  catch{mount.remove();return plainEditor(host,options,shadow);}
  multilineInput=(text,event)=>{
    if(!model||locked||view.composing||!event.composedPath().includes(view.contentDOM))return false;
    try{view.dispatch({...view.state.replaceSelection(text.replace(/\r\n?/gu,'\n')),userEvent:'input.type'});}
    catch{onLimit();}
    return true;
  };
  host.dataset.editor='codemirror6';host.dataset.language='Plain text';
  view.scrollDOM.addEventListener('scroll',()=>{if(!internal&&!restoring&&model)onScroll(model,view.scrollDOM.scrollTop,view.scrollDOM.scrollLeft);},{passive:true});
  function load(d){
    const target=d?.draft??'',selection=selectFor(target,d?.selection),changedDoc=model!==d;
    if(!changedDoc&&view.state.doc.toString()===target&&view.state.selection.eq(selection))return;
    const seq=++restoreSeq,top=d?.scrollTop??0,left=d?.scrollLeft??0;
    restoring=true;internal=true;
    try{
      model=d;
      if(changedDoc){view.setState(makeState(d));host.dataset.language=editorLanguage(d?.name).label;}
      else{
        const changes=view.state.doc.toString()===target?undefined:{from:0,to:view.state.doc.length,insert:target};
        view.dispatch({changes,selection,filter:false});
      }
      view.scrollDOM.scrollTop=top;view.scrollDOM.scrollLeft=left;
    }finally{internal=false;}
    requestAnimationFrame(()=>{if(seq===restoreSeq){view.scrollDOM.scrollTop=top;view.scrollDOM.scrollLeft=left;restoring=false;}});
  }
  return {
    load,focus(){view.focus();},language:d=>editorLanguage(d?.name).label,
    get selection(){return selectionOf(view.state);},get scrollTop(){return view.scrollDOM.scrollTop;},get scrollLeft(){return view.scrollDOM.scrollLeft;},
    setReadOnly(value){value=!!value;if(locked===value)return;locked=value;internal=true;try{view.dispatch({effects:writable.reconfigure(editable())});}finally{internal=false;}},
  };
}

function plainEditor(host,options,root=host){
  const {label,onEdit,onCursor,onScroll,onHistory,onLimit,onSaveNotice,onTabNotice}=options;
  const textarea=document.createElement('textarea');textarea.className='relay-editor-fallback wb-code';textarea.setAttribute('aria-label',label);
  textarea.spellcheck=false;textarea.autocapitalize='off';textarea.autocomplete='off';textarea.wrap='off';root.append(textarea);
  host.dataset.editor='plain';host.dataset.language='Plain text';let model=null,oldSelection=[0,0],tabFocus=false;
  const selection=()=>[textarea.selectionStart,textarea.selectionEnd];
  textarea.addEventListener('beforeinput',()=>{oldSelection=selection();});
  textarea.addEventListener('input',e=>{if(!model)return;try{validateDraft(model,textarea.value);onEdit(model,textarea.value,selection(),oldSelection,e.inputType||'edit');}catch{textarea.value=model.draft;textarea.setSelectionRange(...model.selection);onLimit();}});
  for(const event of ['click','keyup','select'])textarea.addEventListener(event,()=>{if(model)onCursor(model,selection());});
  textarea.addEventListener('scroll',()=>{if(model)onScroll(model,textarea.scrollTop,textarea.scrollLeft);},{passive:true});
  textarea.addEventListener('keydown',e=>{if(e.isComposing||!model||textarea.readOnly)return;const ctrl=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
    if(e.key==='Escape'){e.preventDefault();tabFocus=true;onTabNotice();return;}
    if(e.key==='Tab'&&!ctrl&&!e.altKey){if(tabFocus){tabFocus=false;return;}e.preventDefault();const old=selection(),edit=indentText(model.draft,...old,e.shiftKey);try{validateDraft(model,edit.value);textarea.value=edit.value;textarea.setSelectionRange(...edit.selection);onEdit(model,edit.value,edit.selection,old,'indent');}catch{onLimit();}return;}
    tabFocus=false;if(ctrl&&!e.altKey&&(k==='z'||k==='y')){e.preventDefault();onHistory(model,k==='y'||e.shiftKey&&k==='z');}else if(ctrl&&!e.altKey&&k==='s'){e.preventDefault();onSaveNotice();}
  });
  return {load(d){model=d;textarea.value=d?.draft??'';textarea.setSelectionRange(...(d?.selection??[0,0]));textarea.scrollTop=d?.scrollTop??0;textarea.scrollLeft=d?.scrollLeft??0;},focus(){textarea.focus({preventScroll:true});},language:()=> 'Plain text',get selection(){return selection();},get scrollTop(){return textarea.scrollTop;},get scrollLeft(){return textarea.scrollLeft;},setReadOnly(v){textarea.readOnly=!!v;}};
}
