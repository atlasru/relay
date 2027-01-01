// Bounded text buffers and honest line diff for the user-only Workspace.
export const MAX_BYTES=128*1024,MAX_LINES=10000,MAX_FILES=32,MAX_TREE_DEPTH=12;
const encoder=new TextEncoder();
const unsafeText=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const unsafeNames=/^(?:\.|id_(?:rsa|dsa|ecdsa|ed25519)$|(?:credentials?|secrets?|tokens?|private[-_]?key|api[-_]?keys?|access[-_]?keys?|auth[-_]?tokens?|passwords?)(?:[._-]|$))/iu;
const secretSegment=/(?:^|[-_\.])(?:credentials?|secrets?|passwords?|private[-_]?keys?|api[-_]?keys?)(?:[-_\.]|$)|^(?:auth|tokens?|keys?)\.(?:json|ya?ml|toml|ini|txt)$/iu;
const textExtensions=new Set('txt md mdx rst js mjs cjs jsx ts mts cts tsx json jsonc py pyw rs toml yaml yml html htm css scss less xml xaml svg csproj c h cpp cc cxx hpp hxx cs java kt kts go rb php lua sql sh zsh fish ps1 bat cmd ini cfg conf properties gradle make cmake csv tsv svelte vue swift dart zig nim lock'.split(' '));
const specialText=new Set(['makefile','dockerfile','containerfile','license','readme','changelog','rakefile','gemfile','procfile']);
export function safeName(name) {
  return typeof name==='string'&&name.length>0&&name.length<=255&&name!=='.'&&name!=='..'&&name.isWellFormed()&&!/[\\/\p{Cc}\p{Cf}:]/u.test(name);
}
export function localTextFile(name) {
  if(!safeName(name)||unsafeNames.test(name)||secretSegment.test(name))return false;
  const lower=name.toLowerCase(),ext=lower.includes('.')?lower.split('.').at(-1):'';
  return textExtensions.has(ext)||specialText.has(lower);
}
export function relativePath(path) {
  return typeof path==='string'&&path.length<=1024&&(path==='.'||path.split('/').length<=MAX_TREE_DEPTH+1&&path.split('/').every(safeName));
}
export function childPath(parent,name) {
  if(!relativePath(parent)||!safeName(name))throw Error('Invalid relative path');
  const path=parent==='.'?name:parent+'/'+name;
  if(!relativePath(path))throw Error('Path limit');
  return path;
}
// Only reclaim clean, closed snapshots from a currently browsable folder.
// A missing/error listing is unknown, not evidence that a snapshot can be
// reopened. Collapsed (but still listed) folders are fine. This is purely
// local bookkeeping: it does not read files, refresh grants or discard drafts.
export function closedFolderCacheVictim({scope,docs,tabs,activeId,directories}) {
  if(scope?.kind!=='folder'||typeof scope.token!=='string'||!scope.token)return null;
  const open=new Set(tabs);
  for(const [id,d] of docs){
    if(id===activeId||open.has(id)||d.id!==id||d.path!==id||id==='.'||!relativePath(id)||d.draft!==d.original)continue;
    const parts=id.split('/');let parent='.',listed=true;
    for(let i=0;i<parts.length;i++){
      const directory=directories.get(parent),path=childPath(parent,parts[i]);
      if(!directory||directory.loading||directory.error||!directory.children?.some(row=>row.path===path&&row.directory===(i<parts.length-1))){listed=false;break;}
      parent=path;
    }
    if(listed)return id;
  }
  return null;
}
export function normalizeText(raw) {
  if(typeof raw!=='string'||!raw.isWellFormed()||unsafeText.test(raw)||encoder.encode(raw).length>MAX_BYTES)throw Error('Not bounded UTF-8 text');
  const bom=raw.startsWith('\ufeff'),text=bom?raw.slice(1):raw;
  const crlf=(text.match(/\r\n/gu)||[]).length,lf=(text.replace(/\r\n/gu,'').match(/\n/gu)||[]).length,cr=(text.replace(/\r\n/gu,'').match(/\r/gu)||[]).length;
  const kinds=[crlf,lf,cr].filter(Boolean).length;
  const eol=kinds>1?'Mixed':crlf?'CRLF':cr?'CR':'LF';
  const normalized=text.replace(/\r\n?/gu,'\n');
  if(normalized.split('\n').length>MAX_LINES)throw Error('Too many lines');
  return {normalized,bom,eol};
}
export function makeDocument({id,path,name,text,stamp=null}) {
  if(typeof id!=='string'||!safeName(name)||!relativePath(path))throw Error('Invalid file identity');
  const {normalized,bom,eol}=normalizeText(text);
  return {id,path,name,stamp,raw:text,original:normalized,draft:normalized,bom,eol,undo:[],redo:[],selection:[0,0],scrollTop:0,scrollLeft:0};
}
export function bytesForDraft(doc) {
  if(doc.draft===doc.original)return doc.raw;
  const lineEnding=doc.eol==='CRLF'?'\r\n':doc.eol==='CR'?'\r':'\n';
  const text=(doc.bom?'\ufeff':'')+doc.draft.replace(/\n/gu,lineEnding);
  if(encoder.encode(text).length>MAX_BYTES)throw Error('Draft byte limit');
  return text;
}
const selection=(value,range)=>[Math.max(0,Math.min(value.length,Number(range?.[0])||0)),Math.max(0,Math.min(value.length,Number(range?.[1])||0))].sort((a,b)=>a-b);
function patchBetween(before,after,oldSel,newSel,kind,time){
  let start=0,endBefore=before.length,endAfter=after.length;
  while(start<endBefore&&start<endAfter&&before[start]===after[start])start++;
  while(start<endBefore&&start<endAfter&&before[endBefore-1]===after[endAfter-1]){endBefore--;endAfter--;}
  return {start,old:before.slice(start,endBefore),next:after.slice(start,endAfter),before:selection(before,oldSel),after:selection(after,newSel),kind,time};
}
function cost(p){return (p.old.length+p.next.length)*2+64;}
export function validateDraft(doc,value){
  // The local editor uses normalized LF; original BOM/EOL remain separate.
  if(typeof value!=='string'||!value.isWellFormed()||value.includes('\r')||unsafeText.test(value)||value.split('\n').length>MAX_LINES||encoder.encode(value).length>MAX_BYTES)throw Error('Draft limit');
  const candidate=(doc.bom?'\ufeff':'')+value.replace(/\n/gu,doc.eol==='CRLF'?'\r\n':doc.eol==='CR'?'\r':'\n');
  if(encoder.encode(candidate).length>MAX_BYTES)throw Error('Draft byte limit');
  return value;
}
export function setDraft(doc,value,newSel,oldSel=doc.selection,kind='edit',time=Date.now()){
  validateDraft(doc,value);
  if(doc.draft===value){doc.selection=selection(value,newSel);return false;}
  const change=patchBetween(doc.draft,value,oldSel,newSel,kind,time),last=doc.undo.at(-1);
  if(last&&kind==='insertText'&&last.kind===kind&&!last.old&&!change.old&&change.start===last.start+last.next.length
     &&!/[\n\t]/u.test(change.next)&&time-last.time<800&&!doc.redo.length){
    last.next+=change.next;last.after=change.after;last.time=time;
  }else doc.undo.push(change);
  while(doc.undo.length>100||doc.undo.reduce((n,p)=>n+cost(p),0)>512*1024)doc.undo.shift();
  doc.redo.length=0;doc.draft=value;doc.selection=change.after;
  return true;
}
export function historyStep(doc,redo=false){
  const from=redo?doc.redo:doc.undo,to=redo?doc.undo:doc.redo,edit=from.at(-1);
  if(!edit)return false;
  const expected=redo?edit.old:edit.next,replace=redo?edit.next:edit.old;
  if(doc.draft.slice(edit.start,edit.start+expected.length)!==expected)throw Error('History mismatch');
  from.pop();doc.draft=doc.draft.slice(0,edit.start)+replace+doc.draft.slice(edit.start+expected.length);
  to.push(edit);doc.selection=redo?edit.after:edit.before;return true;
}
export function indentText(value,start,end,unindent=false) {
  [start,end]=selection(value,[start,end]);
  if(start===end&&!unindent)return {value:value.slice(0,start)+'  '+value.slice(end),selection:[start+2,start+2]};
  const first=start===0?0:value.lastIndexOf('\n',start-1)+1;
  let last=value.indexOf('\n',end>start&&value[end-1]==='\n'?end-1:end);
  if(last<0)last=value.length;
  const rows=value.slice(first,last).split('\n');
  let firstDelta=0,total=0;
  const changed=rows.map((line,i)=>{
    const remove=unindent?(line.startsWith('\t')?1:line.startsWith('  ')?2:line.startsWith(' ')?1:0):0;
    const delta=unindent?-remove:2;
    if(i===0)firstDelta=delta;
    total+=delta;
    return unindent?line.slice(remove):'  '+line;
  }).join('\n');
  const next=value.slice(0,first)+changed+value.slice(last);
  if(start===end){const caret=Math.max(first,start+firstDelta);return {value:next,selection:[caret,caret]};}
  return {value:next,selection:[first,last+total]};
}
export function lineDiff(original,draft){
  const a=original.split('\n'),b=draft.split('\n');
  if(a.length>MAX_LINES||b.length>MAX_LINES)throw Error('Diff line limit');
  let pre=0,tail=0;
  while(pre<a.length&&pre<b.length&&a[pre]===b[pre])pre++;
  while(tail<a.length-pre&&tail<b.length-pre&&a[a.length-tail-1]===b[b.length-tail-1])tail++;
  const x=a.slice(pre,a.length-tail),y=b.slice(pre,b.length-tail),rows=[];
  let oldNo=0,newNo=0,added=0,removed=0;
  const equal=text=>rows.push({kind:'equal',old:++oldNo,next:++newNo,text});
  const drop=text=>{removed++;rows.push({kind:'remove',old:++oldNo,next:null,text});};
  const add=text=>{added++;rows.push({kind:'add',old:null,next:++newNo,text});};
  a.slice(0,pre).forEach(equal);
  const cells=(x.length+1)*(y.length+1),minimal=cells<=1000000;
  if(minimal){
    const w=y.length+1,table=new Uint32Array(cells);
    for(let i=x.length-1;i>=0;i--)for(let j=y.length-1;j>=0;j--)
      table[i*w+j]=x[i]===y[j]?1+table[(i+1)*w+j+1]:Math.max(table[(i+1)*w+j],table[i*w+j+1]);
    let i=0,j=0;
    while(i<x.length||j<y.length){
      if(i<x.length&&j<y.length&&x[i]===y[j]){equal(x[i]);i++;j++;}
      else if(i<x.length&&(j===y.length||table[(i+1)*w+j]>=table[i*w+j+1]))drop(x[i++]);
      else add(y[j++]);
    }
  }else{x.forEach(drop);y.forEach(add);}
  a.slice(a.length-tail).forEach(equal);
  const folded=[];
  for(let i=0;i<rows.length;){
    if(rows[i].kind!=='equal'){folded.push(rows[i++]);continue;}
    let end=i;
    while(end<rows.length&&rows[end].kind==='equal')end++;
    if(end-i>10)folded.push(...rows.slice(i,i+3),{kind:'fold',count:end-i-6},...rows.slice(end-3,end));
    else folded.push(...rows.slice(i,end));
    i=end;
  }
  const visible=folded.slice(0,1500);
  return {added,removed,minimal,rows:visible,omitted:folded.length-visible.length};
}
export function positionOf(text,index){
  const before=text.slice(0,index),last=before.lastIndexOf('\n');
  return {line:before.split('\n').length,column:before.length-last};
}
export function languageFor(name){
  const lower=name.toLowerCase(),ext=lower.split('.').at(-1);
  return ({js:'JavaScript',mjs:'JavaScript',cjs:'JavaScript',jsx:'JSX',ts:'TypeScript',tsx:'TSX',py:'Python',pyw:'Python',rs:'Rust',kt:'Kotlin',kts:'Kotlin',java:'Java',md:'Markdown',mdx:'MDX',html:'HTML',htm:'HTML',css:'CSS',scss:'SCSS',json:'JSON',jsonc:'JSONC',xml:'XML',svg:'SVG',yaml:'YAML',yml:'YAML',toml:'TOML',cpp:'C++',c:'C',h:'C / C++',hpp:'C++',cs:'C#',go:'Go',sql:'SQL',lua:'Lua',sh:'Shell',ps1:'PowerShell',bat:'Batch',cmd:'Batch',txt:'Plain text'})[ext]||'Plain text';
}
