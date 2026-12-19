import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,copyFile,readdir,writeFile,rm,realpath} from 'node:fs/promises';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {resolve,join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const scratch=await mkdtemp(join(tmpdir(),'relay-r12-project-review-'));
const work=join(scratch,'same-folder'),data=join(scratch,'data'),fakeModules=join(scratch,'modules-r12');
const tests=[];
const pass=name=>{tests.push(name);console.log('PASS '+name)};
await Promise.all([mkdir(work),mkdir(data),mkdir(fakeModules),copyFile(join(root,'bridge-r12.mjs'),join(scratch,'bridge-r12.mjs'))]);
// Copy the real registry code exactly; original backends are replaced by inert request sinks.
for(const f of await readdir(join(root,'modules-r12')))if(/^project[^\\/]*\.mjs$/u.test(f)){
 await copyFile(join(root,'modules-r12',f),join(fakeModules,f));
}
for(const [file,klass] of [['dsh','DshEngine'],['opencode','OpenCodeEngine'],['local','LocalEngine']]){
 const code=[
  "import {readFile, writeFile} from 'node:fs/promises';",
  "import {join} from 'node:path';",
  "export class "+klass+" {",
  " constructor({stateDir}){this.counter=join(stateDir,'counter');}",
  " async call(method,p){",
  " if(method==='newSession'){let n=0;try{n=Number(await readFile(this.counter,'utf8'));}catch{};await writeFile(this.counter,String(++n));const row={id:'test-'+n,mode:p.mode||'chat',workspace:p.workspace};return "+(file==="local"?"{session:row}":"row")+";}",
  " if(method==='permissionContext')return {canChange:true,workspace:p.workspace,sessionID:p.sessionID};",
  " return {received:p};",
  " }",
  "}"
 ].join('\n');
 await writeFile(join(fakeModules,file+'.mjs'),code);
}
let current;
function boot(){
 const c=spawn(process.execPath,[join(scratch,'bridge-r12.mjs'),scratch,data],{stdio:['pipe','pipe','pipe'],windowsHide:true,cwd:scratch});
 const pending=new Map(),lines=createInterface({input:c.stdout});
 let next=0,stderr='';
 c.stderr.on('data',x=>stderr+=x);
 lines.on('line',line=>{const x=JSON.parse(line);pending.get(x.id)?.(x)});
 c.on('exit',()=>{for(const r of pending.values())r({ok:false,error:'premature bridge exit '+stderr.slice(0,320)})});
 current={c,lines};
 return async(engine,method,params={})=>{
  const id=++next;
  return new Promise((ok,fail)=>{
   const timeout=setTimeout(()=>{pending.delete(id);fail(Error(engine+'.'+method+' timeout'))},5000);
   pending.set(id,x=>{clearTimeout(timeout);pending.delete(id);ok(x)});
   c.stdin.write(JSON.stringify({id,engine,method,params})+'\n');
  });
 };
}
async function stop(){
 if(!current)return;
 const {c,lines}=current;current=null;
 if(c.exitCode===null){const exited=once(c,'exit');c.stdin.end();const timer=setTimeout(()=>c.kill(),6000);await exited;clearTimeout(timer);}
 lines.close();
}
const profile=(name,a,b)=>({name,workspace:work,instructions:a,context:b});
const unwrap=x=>{assert.equal(x.ok,true,String(x.error||''));return x.result};
const rejected=x=>assert.equal(x.ok,false,JSON.stringify(x));
const markers={aI:'R12_ALPHA_INSTRUCTION',aC:'R12_ALPHA_CONTEXT',bI:'R12_BETA_INSTRUCTION',bC:'R12_BETA_CONTEXT',edit:'R12_ALPHA_EDIT_AFTER_RESTART'};
const sent=(x,...wanted)=>{const s=JSON.stringify(unwrap(x).received);for(const v of wanted)assert(s.includes(v),s);for(const v of Object.values(markers).filter(v=>!wanted.includes(v)))assert(!s.includes(v),s);return s;};
try{
 let call=boot();
 const blank=unwrap(await call('projects','list'));assert.deepEqual(blank,{projects:[],bindings:[]});
 const a=unwrap(await call('projects','create',profile('Проект «Альфа»',markers.aI,markers.aC)));
 const b=unwrap(await call('projects','create',profile('Проект «Бета»',markers.bI,markers.bC)));
 assert(a.id&&b.id&&a.id!==b.id);assert.equal(a.workspace,b.workspace);
 rejected(await call('projects','create',profile('',markers.aI,markers.aC)));
 rejected(await call('projects','create',profile('x'.repeat(500),markers.aI,markers.aC)));
 rejected(await call('projects','create',profile('normal','x'.repeat(80000),'empty')));
 pass('Project records distinct even for same folder; names and text bounded');
 const engines=['dsh','opencode','local'];
 const byEngine={};
 for(const engine of engines){
  const rec=x=>engine==='local'?unwrap(x).session.id:unwrap(x).id;
  const sessionID=id=>engine==='local'?{sessionId:id}:{sessionID:id};
  const sa=rec(await call(engine,'newSession',{projectId:a.id}));
  const sb=rec(await call(engine,'newSession',{projectId:b.id}));
  const priv=rec(await call(engine,'newSession',{}));
  byEngine[engine]={sa,sb,priv};
  sent(await call(engine,'prompt',{...sessionID(sa),projectId:a.id,text:'question A'}),markers.aI,markers.aC);
  sent(await call(engine,'prompt',{...sessionID(sb),projectId:b.id,text:'question B'}),markers.bI,markers.bC);
  sent(await call(engine,'prompt',{...sessionID(priv),text:'personal question'}));
  rejected(await call(engine,'prompt',{...sessionID(sa),projectId:b.id,text:'wrong project'}));
  rejected(await call(engine,'prompt',{...sessionID(sa),text:'missing project'}));
  rejected(await call(engine,'prompt',{...sessionID(priv),projectId:a.id,text:'attach old personal silently'}));
  rejected(await call(engine,'prompt',{...sessionID(sa),projectId:a.id,projectSystem:'RENDERER_OVERRIDE',text:'override'}));
  rejected(await call(engine,'prompt',{...sessionID(sa),projectId:a.id,projectContext:'RENDERER_OVERRIDE',text:'override context'}));
  for(const method of ['messages','usage','abort']){
   rejected(await call(engine,method,{...sessionID(sa),projectId:b.id}));
   rejected(await call(engine,method,{...sessionID(sa)}));
   unwrap(await call(engine,method,{...sessionID(sa),projectId:a.id}));
  }
  rejected(await call(engine,'bindWorkspace',{...sessionID(sa),projectId:a.id,workspace:work}));
 }
 pass('All engine channels: correct trusted prompt/context; wrong, missing, or client-injected scope rejected');
 const initial=unwrap(await call('projects','list'));
 assert.equal(initial.projects.length,2);assert.equal(initial.bindings.length,6);
 for(const engine of engines){
  const {sa,sb,priv}=byEngine[engine];
  assert(initial.bindings.some(x=>x.engine===engine&&x.sessionId===sa&&x.projectId===a.id));
  assert(initial.bindings.some(x=>x.engine===engine&&x.sessionId===sb&&x.projectId===b.id));
  assert(!initial.bindings.some(x=>x.engine===engine&&x.sessionId===priv));
 }
 pass('Identical engine-local IDs do not collide; ordinary chat stays unbound');
 await stop();
 call=boot();
 const reopened=unwrap(await call('projects','list'));
 assert.deepEqual(reopened,initial);
 unwrap(await call('projects','update',{...a,instructions:markers.edit}));
 const after=unwrap(await call('projects','list'));
 assert.deepEqual(after.bindings,initial.bindings);
 assert.equal(after.projects.find(x=>x.id===b.id).instructions,b.instructions);
 for(const engine of engines){
  const {sa,sb,priv}=byEngine[engine],sessionID=id=>engine==='local'?{sessionId:id}:{sessionID:id};
  sent(await call(engine,'prompt',{...sessionID(sa),projectId:a.id,text:'after edit A'}),markers.edit,markers.aC);
  sent(await call(engine,'prompt',{...sessionID(sb),projectId:b.id,text:'after edit B'}),markers.bI,markers.bC);
  sent(await call(engine,'prompt',{...sessionID(priv),text:'after edit personal'}));
 }
 pass('Restart restores projects and bindings; edit takes effect only for saved project');
 const alternate=join(scratch,'different-folder');await mkdir(alternate);
 rejected(await call('dsh','newSession',{projectId:a.id,mode:'project',workspace:alternate}));
 const d=unwrap(await call('dsh','newSession',{projectId:a.id,mode:'project',workspace:work})).id;
 rejected(await call('projects','update',{id:a.id,workspace:alternate}));
 for(const method of ['permission','permissionContext','setPermissionMode','replyQuestion']){
  rejected(await call('dsh',method,{sessionID:d,projectId:b.id}));
  rejected(await call('dsh',method,{sessionID:d}));
 }
 const good=unwrap(await call('dsh','permissionContext',{sessionID:d,projectId:a.id,workspace:work}));
 assert.equal(good.canChange,true);
 const wrong=unwrap(await call('dsh','permissionContext',{sessionID:d,projectId:a.id,workspace:alternate}));
 assert.equal(wrong.canChange,false);
 const textOnly=unwrap(await call('dsh','permissionContext',{sessionID:byEngine.dsh.sa,projectId:a.id,workspace:work}));
 assert.equal(textOnly.canChange,false);
 rejected(await call('dsh','setPermissionMode',{sessionID:d,projectId:a.id,expectedWorkspace:alternate,nativeApproved:true,mode:'workspace'}));
 rejected(await call('dsh','prompt',{sessionID:d,projectId:a.id,workspace:alternate,text:'wrong folder'}));
 const grantedPrompt=sent(await call('dsh','prompt',{sessionID:d,projectId:a.id,text:'authorized fixture'}),markers.edit,markers.aC);
 assert.equal(JSON.parse(grantedPrompt).expectedProjectWorkspace,work);
 pass('Workspace-mode project binding requires exact folder; permission state cannot cross scopes');
 await stop();
 await writeFile(join(data,'projects-v1.json'),'invalid test file');
 call=boot();
 rejected(await call('projects','list'));
 rejected(await call('dsh','prompt',{sessionID:byEngine.dsh.sa,projectId:a.id,text:'cannot send'}));
 pass('Corrupt persisted registry blocks scoped model sends, not silently unbound');
 console.log(JSON.stringify({checks:tests,scope:'actual bridge with inert adapter sinks; no provider calls'}));
}finally{
 await stop();
 const safe=await realpath(scratch),base=await realpath(tmpdir()),rel=relative(base,safe);
 if(/^relay-r12-project-review-[a-zA-Z0-9]+$/u.test(rel))await rm(safe,{recursive:true,force:true});
}
