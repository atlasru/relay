import {t as translate} from './i18n.mjs';
/**
 * Markdown presentation, not Markdown HTML. Marked is only a lexer. Every
 * output element below is chosen by Relay; model text never goes to an HTML,
 * script, style, image, DOM navigation, or network API.
 */
import { Lexer } from './markdown-marked.vendor.mjs';
import { decodeHTMLStrict } from './markdown-entities.vendor.mjs';

const MAX_SOURCE = 240_000;
const MAX_STREAM_SOURCE = 96_000;
const MAX_NODES = 30_000;
const MAX_STREAM_NODES = 12_000;
const MAX_DEPTH = 64;
const MAX_URL = 2048;
const BUDGET = Symbol('Markdown display budget');
const LEX_OPTIONS = Object.freeze({gfm: true, breaks: false, pedantic: false});

const value = x => typeof x === 'string' ? x : '';
const raw = x => value(x?.raw) || value(x?.text);

/** Only an absolute HTTP(S) destination; it is copied/opened on explicit click. */
export function markdownHttpUrl(destination) {
  if(typeof destination !== 'string' || destination.length > MAX_URL)return null;
  const decoded = decodeHTMLStrict(destination);
  // No ambiguous protocol, userinfo, backslash-as-slash, IDN format controls or hidden whitespace.
  if(decoded.length > MAX_URL || !/^https?:\/\/[^/]/iu.test(decoded)
    || /[\\\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(decoded)
    || /^https?:\/\/[^/?#]*@/iu.test(decoded))return null;
  try {
    const url = new URL(decoded);
    if((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname
      || url.username || url.password || url.href.length > MAX_URL)return null;
    return url.href;
  } catch {return null;}
}

function element(ctx, tag, klass = '') {
  if(--ctx.budget < 0)throw BUDGET;
  const el=ctx.doc.createElement(tag);
  if(klass)el.className=klass;
  return el;
}
function text(ctx, into, s) {
  if(!s)return;
  if(--ctx.budget < 0)throw BUDGET;
  into.append(ctx.doc.createTextNode(s));
}
function elText(ctx, tag, klass, s) {
  const el=element(ctx, tag, klass);
  text(ctx,el,s);
  return el;
}

function copyButton(ctx, code, pending) {
  const button=elText(ctx, 'button', 'link-button md-code-copy',
    pending ? translate("код ещё поступает","Code is still streaming") : translate("копировать","Copy"));
  button.type='button';
  if(pending) {
    button.disabled=true;
    return button;
  }
  let busy=false;
  button.addEventListener('click',async ()=>{
    if(busy)return;
    busy=true;
    try {
      if(ctx.onCopy)await ctx.onCopy(code);
      else {
        const clipboard=ctx.doc.defaultView?.navigator?.clipboard;
        if(!clipboard?.writeText)throw new Error('Clipboard unavailable');
        await clipboard.writeText(code);
      }
      button.textContent=translate("скопировано","Copied");
    } catch { button.textContent=translate("выдели код для копирования","Select the code to copy it"); }
    finally { busy=false; }
  });
  return button;
}

function appendLink(ctx, root, token, depth, interact) {
  const href=markdownHttpUrl(token.href);
  const action=interact && href && (ctx.onLink||ctx.onCopy);
  const node=element(ctx,action?'button':'span',action?'md-link':'md-link-inert');
  const label=value(token.text);
  if(Array.isArray(token.tokens) && token.tokens.length)inline(ctx,node,token.tokens,depth+1,false);
  else text(ctx,node,decodeHTMLStrict(label || href || raw(token)));
  // A model-supplied label/title is not a trusted description of a destination.
  if(href)node.title=(action&&!ctx.onLink?translate("Скопировать адрес: ","Copy address: "):'')+href;
  if(action) {
    node.type='button';
    node.dataset.linkAction=ctx.onLink?'open':'copy';
    let busy=false;
    node.addEventListener('click',async ()=>{
      if(busy)return;
      busy=true;
      try {
        await action(href);
        if(!ctx.onLink){
          node.dataset.linkFeedback='copied';
          node.title=translate("Адрес скопирован: ","Address copied: ")+href;
        }
      } catch {
        node.dataset.linkFeedback='error';
        node.title=translate("Не удалось выполнить действие: ","Could not complete the action: ")+href;
      } finally {busy=false;}
    });
  }
  root.append(node);
}
function taskMarker(ctx,t) {
  const checked=t.checked===true;
  const el=elText(ctx,'span','md-task-marker',checked?'☑':'☐');
  el.setAttribute('role','img');
  el.setAttribute('aria-label',checked?translate("выполнено","checked"):translate("не выполнено","unchecked"));
  return el;
}

function inline(ctx, root, tokens, depth, interact=true) {
  if(depth>MAX_DEPTH){
    for(const t of tokens||[])text(ctx,root,raw(t));
    return;
  }
  for(const t of tokens||[]) {
    const tag={strong:'strong', em:'em', del:'del'}[t.type];
    if(tag==='strong'||tag==='em'||tag==='del'){
      const el=element(ctx,tag);
      if(Array.isArray(t.tokens) && t.tokens.length)inline(ctx,el,t.tokens,depth+1,interact);
      else text(ctx,el,decodeHTMLStrict(value(t.text)));
      root.append(el);
      continue;
    }
    switch(t.type) {
      case 'text':
        if(Array.isArray(t.tokens) && t.tokens.length)inline(ctx,root,t.tokens,depth+1,interact);
        else text(ctx,root,decodeHTMLStrict(value(t.text)));
        break;
      case 'escape':text(ctx,root,value(t.text));break;
      case 'codespan':root.append(elText(ctx,'code','inline',value(t.text)));break;
      case 'br':root.append(element(ctx,'br'));break;
      case 'link':appendLink(ctx,root,t,depth,interact);break;
      case 'image': {
        // Embedded model images must not make ambient HTTP requests.
        const alt=decodeHTMLStrict(value(t.text));
        root.append(elText(ctx,'span','md-image',alt?translate("[изображение: ","[image: ")+alt+']':translate("[изображение]","[image]")));
        break;
      }
      case 'checkbox':root.append(taskMarker(ctx,t));text(ctx,root,' ');break;
      case 'html':text(ctx,root,raw(t));break;
      default:text(ctx,root,raw(t));break;
    }
  }
}

function appendTable(ctx, root, token, depth) {
  const shell=element(ctx,'div','md-table-scroll');
  shell.tabIndex=0;
  shell.setAttribute('role','region');
  shell.setAttribute('aria-label',translate("Таблица","Table"));
  const table=element(ctx,'table','md-table');
  const thead=element(ctx,'thead');
  const tbody=element(ctx,'tbody');
  function row(cells, heading) {
    const tr=element(ctx,'tr');
    for(const data of cells||[]) {
      const align=data.align;
      const klass=align==='left'||align==='right'||align==='center'?'md-align-'+align:'';
      const cell=element(ctx,heading?'th':'td',klass);
      if(heading)cell.scope='col';
      if(Array.isArray(data.tokens) && data.tokens.length)inline(ctx,cell,data.tokens,depth+1);
      else text(ctx,cell,decodeHTMLStrict(value(data.text)));
      tr.append(cell);
    }
    return tr;
  }
  thead.append(row(token.header,true));
  for(const cells of token.rows||[])tbody.append(row(cells,false));
  table.append(thead,tbody);
  shell.append(table);
  root.append(shell);
}

const words=s=>new Set(s.split(' '));
const profiles=new Map([
  ['javascript',{line:'//',block:['/*','*/'],tick:true,kw:words('const let var function class extends super return throw try catch finally if else switch case default break continue while do for of in async await yield new typeof instanceof delete void true false null undefined import export from as type interface enum implements namespace readonly public private protected static this get set satisfies never unknown boolean number string any') }],
  ['python',{line:'#',triple:true,kw:words('and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return True try while with yield') }],
  ['rust',{line:'//',block:['/*','*/'],kw:words('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while') }],
  ['c',{line:'//',block:['/*','*/'],kw:words('alignas auto bool break case char class const constexpr continue default do double else enum extern false float for if inline int long namespace nullptr private protected public return short signed sizeof static struct switch template true typedef typename union unsigned using void volatile while') }],
  ['java',{line:'//',block:['/*','*/'],kw:words('abstract assert boolean break byte case catch char class continue default do double else enum extends false final finally float for if implements import instanceof int interface long new null package private protected public return short static super switch this throw throws true try var void while') }],
  ['go',{line:'//',block:['/*','*/'],tick:true,kw:words('break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var') }],
  ['json',{kw:words('false null true')}],
  ['html',{block:['<!--','-->'],markup:true}],
  ['css',{block:['/*','*/'],kw:words('inherit initial revert unset important')}],
  ['config',{line:'#',kw:words('true false null yes no on off')}],
  ['shell',{line:'#',tick:true,kw:words('alias break case continue do done elif else esac export fi for function if in local readonly return select set then until unset while') }],
  ['powershell',{line:'#',block:['<#','#>'],kw:words('begin break catch class continue data define do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using while') }],
  ['sql',{line:'--',block:['/*','*/'],nocase:true,kw:words('select from as join left right inner outer where group by order having limit offset insert into values update set delete create alter drop table view index distinct union all is not null true false and or exists like case then else end when with') }],
]);

const langs=new Map([
  ['js','javascript'],['jsx','javascript'],['ts','javascript'],['tsx','javascript'],['mjs','javascript'],['cjs','javascript'],['typescript','javascript'],
  ['py','python'],['rs','rust'],['cpp','c'],['c++','c'],['h','c'],['hpp','c'],['cs','c'],['c#','c'],['kotlin','java'],['kt','java'],
  ['golang','go'],['jsonl','json'],['jsonc','json'],['xml','html'],['svg','html'],
  ['yaml','config'],['yml','config'],['toml','config'],['ini','config'],
  ['sh','shell'],['bash','shell'],['zsh','shell'],['ps1','powershell'],['pwsh','powershell'],
]);
const identifierStart=/[A-Za-z_$]/;
const identifierPart=/[A-Za-z_$0-9]/;
const numeric=/(?:0[xX][A-Fa-f0-9_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?[\d_]+)?)/y;

function languageLabel(input) {
  const first=value(input).trim().split(/\s+/,1)[0]?.toLowerCase();
  return first && /^[a-z0-9_+#.-]{1,28}$/u.test(first)?first:'';
}
function spans(code, profile) {
  const result=[];
  // Bounded single scan. No grammar dependencies, dynamic regex, workers, or WASM.
  for(let i=0;i<code.length;) {
    let end=i+1, kind='';
    const ch=code[i];
    if(profile.block&&code.startsWith(profile.block[0],i)) {
      const stop=code.indexOf(profile.block[1],i+profile.block[0].length);
      end=stop<0?code.length:stop+profile.block[1].length;
      kind='comment';
    } else if(profile.line&&code.startsWith(profile.line,i)) {
      const stop=code.indexOf('\n',i+profile.line.length);
      end=stop<0?code.length:stop;
      kind='comment';
    } else if(profile.markup&&ch==='<'&&/^\/?[A-Za-z!?]/.test(code.slice(i+1,i+4))) {
      // Quoted values may contain '>'; keep the tag as one literal span.
      let q='';
      for(let j=i+1;j<code.length;j++) {
        const c=code[j];
        if(c==='<')break;
        if(q){if(c===q)q='';}
        else if(c==='"'||c==="'")q=c;
        else if(c==='>'){end=j+1;kind='tag';break;}
      }
      if(!kind)end=i+1;
    } else if(ch==='"'||ch==="'"||ch==='\x60'&&profile.tick) {
      const multi=ch==='\x60'||(profile.triple&&code.startsWith(ch.repeat(3),i));
      const quote=multi&&ch!=='\x60'?ch.repeat(3):ch;
      end=i+quote.length;
      while(end<code.length) {
        const c=code[end];
        if(!multi&&(c==='\n'||c==='\r'))break;
        if(c==='\\'){end=Math.min(code.length,end+2);continue;}
        if(code.startsWith(quote,end)){end+=quote.length;break;}
        end++;
      }
      kind='string';
    } else if(!profile.markup&&identifierStart.test(ch)) {
      while(end<code.length&&identifierPart.test(code[end]))end++;
      const id=code.slice(i,end);
      if(profile.kw?.has(profile.nocase?id.toLowerCase():id))kind='keyword';
    } else if(!profile.markup&&ch>='0'&&ch<='9') {
      numeric.lastIndex=i;
      const found=numeric.exec(code);
      if(found){end=numeric.lastIndex;kind='number';}
    }
    if(kind)result.push({begin:i,end,kind});
    if(result.length>1400)return [];
    i=end;
  }
  return result;
}
function highlight(ctx, root, code, lang) {
  const profile=profiles.get(langs.get(lang)||lang);
  const blocks=!ctx.streaming&&profile&&code.length<=28_000?spans(code,profile):[];
  let at=0;
  for(const {begin,end,kind} of blocks) {
    text(ctx,root,code.slice(at,begin));
    root.append(elText(ctx,'span','syntax-'+kind,code.slice(begin,end)));
    at=end;
  }
  text(ctx,root,code.slice(at));
}

function pendingFence(t) {
  const lines=raw(t).replace(/\r\n?/g,'\n').split('\n');
  const start=/^ {0,3}(\x60{3,}|~{3,})/.exec(lines[0]);
  if(!start)return false;
  let i=lines.length-1;
  while(i>0&&/^[ \t]*$/u.test(lines[i]))i--;
  if(i===0)return true;
  const end=/^ {0,3}(\x60{3,}|~{3,})[ \t]*$/u.exec(lines[i]);
  return !end||end[1][0]!==start[1][0]||end[1].length<start[1].length;
}
function appendBlockCode(ctx, root, token) {
  const code=value(token.text);
  const lang=languageLabel(token.lang);
  const pending=ctx.streaming&&pendingFence(token);
  const block=element(ctx,'div',pending?'codeblock md-code-pending':'codeblock');
  const head=element(ctx,'div','codehead');
  head.append(elText(ctx,'span','',lang||'code'),copyButton(ctx,code,pending));
  const pre=element(ctx,'pre');
  pre.tabIndex=0;
  pre.setAttribute('aria-label',lang?translate("Блок кода: ","Code block: ")+lang:translate("Блок кода","Code block"));
  const body=element(ctx,'code','md-code');
  if(lang)body.dataset.language=lang;
  highlight(ctx,body,code,lang);
  pre.append(body);
  block.append(head,pre);
  root.append(block);
}

function appendList(ctx, root, token, depth) {
  const list=element(ctx,token.ordered?'ol':'ul');
  if(token.ordered&&Number.isInteger(token.start)&&token.start>=0&&token.start<=999_999_999)
    list.start=token.start;
  for(const item of token.items||[]){
    const li=element(ctx,'li',item.task?'md-task-item':'');
    const parts=Array.isArray(item.tokens)?item.tokens:[];
    const marker=parts[0]?.type==='checkbox'?parts[0]:item.task?{checked:item.checked}:null;
    const blocksToRender=parts[0]?.type==='checkbox'?parts.slice(1):parts;
    if(blocksToRender.length)blocks(ctx,li,blocksToRender,depth+1,!item.loose&&!token.loose);
    else text(ctx,li,decodeHTMLStrict(value(item.text)));
    if(marker) {
      const first=li.firstElementChild;
      const markerParent=first?.localName==='p'&&first===li.firstChild?first:li;
      markerParent.prepend(taskMarker(ctx,marker),ctx.doc.createTextNode(' '));
    }
    list.append(li);
  }
  root.append(list);
}

function blocks(ctx, root, tokens, depth, tight=false) {
  if(depth>MAX_DEPTH){
    for(const t of tokens||[])text(ctx,root,raw(t));
    return;
  }
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i];
    switch(t.type) {
      case 'space':
      case 'def':break;
      case 'heading': {
        const n=Number.isInteger(t.depth)&&t.depth>=1&&t.depth<=6?t.depth:3;
        const el=element(ctx,'h'+n);
        inline(ctx,el,t.tokens||[{type:'text',text:t.text}],depth+1);
        root.append(el);break;
      }
      case 'paragraph':{
        const el=element(ctx,'p');
        inline(ctx,el,t.tokens||[{type:'text',text:t.text}],depth+1);
        root.append(el);break;
      }
      case 'text':{
        const el=tight?root:element(ctx,'p');
        inline(ctx,el,[t],depth+1);
        while(tokens[i+1]?.type==='text'){
          text(ctx,el,'\n');inline(ctx,el,[tokens[++i]],depth+1);
        }
        if(!tight)root.append(el);
        break;
      }
      case 'blockquote':{
        const el=element(ctx,'blockquote');
        blocks(ctx,el,t.tokens||[],depth+1);
        root.append(el);break;
      }
      case 'hr':root.append(element(ctx,'hr'));break;
      case 'list':appendList(ctx,root,t,depth);break;
      case 'table':appendTable(ctx,root,t,depth);break;
      case 'code':appendBlockCode(ctx,root,t);break;
      case 'html':root.append(elText(ctx,'div','md-literal',raw(t)));break;
      default:inline(ctx,root,[t],depth+1);break;
    }
  }
}

function asPlain(doc, source) {
  const fragment=doc.createDocumentFragment();
  const holder=doc.createElement('div');
  holder.className='markdown-body';
  const p=doc.createElement('p');
  p.className='md-literal md-plain';
  p.textContent=source;
  holder.append(p);
  fragment.append(holder);
  return fragment;
}

/**
 * @param {string} input Untrusted assistant response. Does not read external files.
 * @param {{streaming?: boolean, onCopy?: (v:string)=>unknown, onLink?: (url:string)=>unknown, document?: Document}} options
 * @returns {DocumentFragment}
 */
export function renderMarkdown(input, options={}) {
  const doc=options.document||globalThis.document;
  const source=value(input).replace(/^\uFEFF/u,'');
  const streaming=options.streaming===true;
  if(source.length>(streaming?MAX_STREAM_SOURCE:MAX_SOURCE))return asPlain(doc,source);
  const ctx={doc,streaming,budget:streaming?MAX_STREAM_NODES:MAX_NODES,
    onCopy:typeof options.onCopy==='function'?options.onCopy:null,
    onLink:typeof options.onLink==='function'?options.onLink:null};
  try {
    const out=doc.createDocumentFragment();
    const holder=element(ctx,'div','markdown-body');
    if(source)blocks(ctx,holder,Lexer.lex(source,{...LEX_OPTIONS}),0);
    out.append(holder);
    return out;
  } catch {
    // Unfinished/deep/weird messages still display, bounded without a broken transcript.
    return asPlain(doc,source);
  }
}
