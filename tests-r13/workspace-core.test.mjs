import {test} from 'node:test'
import assert from 'node:assert/strict'
import {MAX_BYTES,MAX_FILES,closedFolderCacheVictim,localTextFile,relativePath,makeDocument,bytesForDraft,setDraft,historyStep,indentText,lineDiff,normalizeText} from '../ui-r13/workspace-core.mjs'
const doc=text=>makeDocument({id:'sample',name:'sample.ts',path:'sample.ts',text})
test('UTF-8 BOM, CRLF and unchanged mixed EOL are retained',()=>{
 const d=doc('\ufeffa\r\nb\r\n');assert.equal(d.bom,true);assert.equal(d.eol,'CRLF')
 assert.equal(d.original,'a\nb\n')
 setDraft(d,'a\nБ\n',[3,3]);assert.equal(bytesForDraft(d),'\ufeffa\r\nБ\r\n')
 assert.ok(historyStep(d));assert.equal(bytesForDraft(d),'\ufeffa\r\nb\r\n')
 const mixed=doc('a\r\nb\nc\r');assert.equal(bytesForDraft(mixed),'a\r\nb\nc\r')
})
test('undo redo preserve draft and selections',()=>{
 const d=doc('a');setDraft(d,'ab',[2,2],[1,1],'insertText',1000);setDraft(d,'abc',[3,3],[2,2],'insertText',1100)
 assert.ok(historyStep(d));assert.equal(d.draft,'a');assert.deepEqual(d.selection,[1,1]);assert.ok(historyStep(d,true));assert.equal(d.draft,'abc')
})
test('indent supports empty first line and multiline selections',()=>{
 assert.equal(indentText('\na',0,2).value,'  \n  a')
 assert.equal(indentText('  a\n  b',0,7,true).value,'a\nb')
 assert.deepEqual(indentText('x',1,1),{value:'x  ',selection:[3,3]})
})
test('valid text and relative paths are bounded',()=>{
 for(const bad of ['.env','api-keys.json','auth.json','db-password.txt','config-credentials.md','credentials.json','id_rsa','private-key.txt','image.png','../a.ts','a/b.txt'])assert.equal(localTextFile(bad),false,bad)
 for(const good of ['README.md','main.ts','Makefile','ёж.js'])assert.equal(localTextFile(good),true,good)
 assert.equal(relativePath('../sample.ts'),false);assert.equal(relativePath('src/sample.ts'),true)
 assert.throws(()=>normalizeText('x'.repeat(MAX_BYTES+1)));assert.throws(()=>normalizeText('a\0b'));assert.throws(()=>normalizeText('\n'.repeat(10001)))
})
test('diff is real and bounded for many unrelated lines',()=>{
 const d=lineDiff('a\nb\nc','a\nб\nc');assert.equal(d.added,1);assert.equal(d.removed,1)
 assert.deepEqual(d.rows.map(r=>r.kind),['equal','remove','add','equal'])
 const large=lineDiff('a\n'.repeat(2500),'b\n'.repeat(2500))
 assert.equal(large.minimal,false);assert.equal(large.added,2500);assert.equal(large.removed,2500);assert.ok(large.rows.length<=1500);assert.ok(large.omitted>0)
})

const snapshot=id=>makeDocument({id,path:id,name:id.split('/').at(-1),text:'synthetic '+id});
const listed=(children,extra={})=>({children:children.map(([path,directory=false])=>({path,directory})),...extra});
const folder={kind:'folder',token:'synthetic-grant'};
test('closed folder cache victim preserves open, active, dirty and unlisted snapshots',()=>{
 const paths=['dirty.ts','open.ts','active.ts','missing.ts','src/a.ts','next.ts'];
 const docs=new Map(paths.map(id=>[id,snapshot(id)]));
 setDraft(docs.get('dirty.ts'),'edited',[6,6]);
 const directories=new Map([
  ['.',listed([['dirty.ts'],['open.ts'],['active.ts'],['src',true],['next.ts']])],
  ['src',listed([['src/a.ts']],{expanded:false})]
 ]);
 const state={scope:folder,docs,tabs:['open.ts'],activeId:'active.ts',directories};
 assert.equal(closedFolderCacheVictim(state),'src/a.ts');
 assert.deepEqual([...docs.keys()],paths);
 assert.equal(docs.get('dirty.ts').draft,'edited');
 directories.get('src').error=true;
 assert.equal(closedFolderCacheVictim(state),'next.ts');
 directories.get('.').loading=true;
 assert.equal(closedFolderCacheVictim(state),null);
});
test('only a current native folder grant permits reclaiming a snapshot',()=>{
 const docs=new Map([['a.ts',snapshot('a.ts')]]),directories=new Map([['.',listed([['a.ts']])]]);
 const state={scope:folder,docs,tabs:[],activeId:null,directories};
 assert.equal(closedFolderCacheVictim(state),'a.ts');
 for(const scope of [null,{kind:'file',token:'synthetic-grant'},{kind:'manual'},{kind:'detached',token:'synthetic-grant'},{kind:'folder'},{kind:'folder',token:''}])assert.equal(closedFolderCacheVictim({...state,scope}),null);
 docs.get('a.ts').path='different.ts';assert.equal(closedFolderCacheVictim(state),null);
});
test('35 sequential synthetic files retain dirty closed draft and bounded clean cache',()=>{
 const names=Array.from({length:35},(_,i)=>'file-'+String(i+1).padStart(2,'0')+'.ts');
 const docs=new Map(),tabs=[],directories=new Map([['.',listed(names.map(id=>[id]))]]),state={scope:folder,docs,tabs,activeId:null,directories};
 for(const id of names){
  // Model exactly the insertion after a successful explicit user read, not before.
  const d=snapshot(id);
  if(docs.size>=MAX_FILES){const victim=closedFolderCacheVictim(state);assert.notEqual(victim,null);docs.delete(victim);}
  docs.set(id,d);tabs.push(id);state.activeId=id;
  if(id===names[0])setDraft(d,'keep my draft',[13,13]);
  tabs.pop();state.activeId=null;
  assert.ok(docs.size<=MAX_FILES);
 }
 assert.equal(docs.size,MAX_FILES);
 assert.equal(docs.get(names[0]).draft,'keep my draft');
 assert.equal(docs.has(names[1]),false);
 assert.equal(docs.has(names.at(-1)),true);
 tabs.push(...docs.keys());assert.equal(closedFolderCacheVictim(state),null);
});
