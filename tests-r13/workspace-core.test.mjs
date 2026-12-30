import {test} from 'node:test'
import assert from 'node:assert/strict'
import {MAX_BYTES,localTextFile,relativePath,makeDocument,bytesForDraft,setDraft,historyStep,indentText,lineDiff,normalizeText} from '../ui-r13/workspace-core.mjs'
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
