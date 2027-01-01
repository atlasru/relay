// Real editor API used only for synthetic fixture assertions. User interaction
// still uses the contenteditable keyboard and the application's real buttons.
export const code=p=>p.locator('#wb-code .cm-content');
export const editorText=p=>p.evaluate(async()=>{
  const {EditorView}=await import('/workspace-codemirror.vendor.mjs');
  const host=document.querySelector('#wb-code');
  const dom=host?.shadowRoot?.querySelector('.cm-editor');
  return dom?EditorView.findFromDOM(dom)?.state.doc.toString():undefined;
});
export const waitEditorText=(p,value,exact=false)=>p.waitForFunction(async({value,exact})=>{
  const {EditorView}=await import('/workspace-codemirror.vendor.mjs');
  const dom=document.querySelector('#wb-code')?.shadowRoot?.querySelector('.cm-editor');
  const current=dom&&EditorView.findFromDOM(dom)?.state.doc.toString();
  return typeof current==='string'&&(exact?current===value:current.includes(value));
},{value,exact});
export const editorSelection=p=>p.evaluate(async()=>{
  const {EditorView}=await import('/workspace-codemirror.vendor.mjs');
  const view=EditorView.findFromDOM(document.querySelector('#wb-code').shadowRoot.querySelector('.cm-editor'));
  const range=view.state.selection.main;
  return {from:range.from,to:range.to,text:view.state.sliceDoc(range.from,range.to)};
});
export async function fillCode(p,text){await code(p).focus();await code(p).press('Control+a');await p.keyboard.insertText(text);}
