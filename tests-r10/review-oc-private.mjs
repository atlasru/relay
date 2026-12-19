// Independent pinned OpenCode quick/private smoke. No real provider, credentials or profile.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,realpath,writeFile} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
const root=process.argv[2],baseDir=dirname(root);
const stateDir=await realpath(await mkdtemp(join(root,'tests-r10','review-oc-private-state-')));
const workspace=await realpath(await mkdtemp(join(baseDir,'review-oc-project-')));
const other=await realpath(await mkdtemp(join(baseDir,'review-oc-other-')));
const {openCodeEngineForTest}=await import(pathToFileURL(join(root,'modules-r10','opencode.mjs')).href);
const exe=join(root,'runtime','opencode','opencode.exe');
const requests=[],events=[],errors=[];
const server=createServer(async(req,res)=>{
 try{
  assert.equal(req.url,'/v1/chat/completions');assert.equal(req.headers.authorization,'Bearer fixture-key');
  let raw=''; for await(const chunk of req){raw+=chunk;assert(raw.length<900000);}
  const input=JSON.parse(raw);
  const user=input.messages.filter(x=>x.role==='user').map(x=>String(x.content));
  requests.push({user,tools:input.tools?.map(x=>x.function.name)??[],projectRootSeen:[workspace,other].some(p=>raw.toLowerCase().includes(basename(p).toLowerCase()))});
  res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8'});
  const part=(delta,reason=null)=>'data: '+JSON.stringify({id:'fixture-'+requests.length,model:input.model,created:1,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason:reason}]})+'\n\n';
  res.end(part({role:'assistant'})+part({content:'fixture answer '+user.at(-1)},'stop')+'data: [DONE]\n\n');
 }catch(e){errors.push(String(e));res.writeHead(500);res.end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const config={model:'fixture/alias',providers:{fixture:{env:['RELAY_FIXTURE_KEY'],name:'Loopback review fixture',package:'@opencode/ai/providers/openai-compatible',settings:{baseURL:'http://127.0.0.1:'+server.address().port+'/v1'},models:{alias:{modelID:'fixture-model',name:'Private fixture'}}}}};
const model={providerID:'fixture',modelID:'alias'};
const make=()=>openCodeEngineForTest({stateDir,baseDir,emit:e=>events.push(e)},{exe,config,env:{RELAY_FIXTURE_KEY:'fixture-key',OPENCODE_DISABLE_MODELS_FETCH:'1'}});
let oc=make();
async function until(fn,label,max=30000){const finish=Date.now()+max;while(Date.now()<finish){const x=await fn();if(x)return x;await sleep(60);}throw Error('timed out '+label);}
async function ready(path){
 const status=await oc.call('start',{workspace:path});
 assert.equal(status.workspace,path);
 await until(async()=>{const p=await oc.call('providers');return p.some(x=>x.id==='fixture'&&x.models.some(m=>m.id==='alias'));},'provider catalog');
}
async function turn(id,text,privateMode){
 const start=events.length;const idx=requests.length;
 await oc.call('prompt',{sessionID:id,model,text});
 await until(()=>events.slice(start).some(x=>x.type==='idle'&&x.data.sessionID===id),'selected session idle');
 assert.deepEqual(events.slice(start).filter(x=>x.type==='permission'||x.type==='error'),[]);
 const used=requests.slice(idx);assert.equal(used.length,1);
 assert.equal(used[0].user.at(-1),text);
 if(privateMode){
   assert.deepEqual(used[0].tools,[]);
   assert(used[0].user.every(x=>!x.includes('PROJECT_FIXTURE_ONLY')));
   assert.equal(used[0].projectRootSeen,false,'private provider request includes an unrelated project root');
 }else assert(used[0].tools.some(x=>/_relay_read_file$/.test(x)),JSON.stringify(used[0].tools));
 assert.deepEqual(errors,[]);
 return used[0];
}
async function enforce(privateID,projectFolder) {
 const c=await oc.call('permissionContext',{sessionID:privateID});
 assert.equal(c.permissionMode,'read-only');
 assert.equal(c.canChange,false);
 assert.equal(c.workspace,undefined);
 await assert.rejects(oc.call('setPermissionMode',{sessionID:privateID,mode:'workspace',expectedWorkspace:projectFolder,nativeApproved:true}),/native|folder|permission|mode|active/i);
}
try{
 await writeFile(join(workspace,'fixture.txt'),'project only, never needed by quick chat');
 await ready(workspace);
 const project=await oc.call('newSession',{title:'Project review fixture'});
 const quick=await oc.call('newSession',{title:'DeskMate quick fixture',mode:'chat'});
 assert.equal(project.mode,'project');assert.equal(project.workspace,workspace);assert.equal(quick.mode,'chat');
 assert.equal(quick.workspaceGranted,undefined);assert.equal(quick.workspace,undefined);
 await enforce(quick.id,workspace);
 await turn(project.id,'PROJECT_FIXTURE_ONLY',false);
 await turn(quick.id,'QUICK_FIXTURE_ONE',true);
 assert((await oc.call('sessions')).some(x=>x.id===quick.id&&x.mode==='chat'));
 await oc.call('stop');oc=make();await ready(workspace);
 const history=await oc.call('sessions');
 assert(history.some(x=>x.id===project.id&&x.mode==='project'));
 assert(history.some(x=>x.id===quick.id&&x.mode==='chat'));
 assert((await oc.call('messages',{sessionID:quick.id})).some(x=>x.text==='fixture answer QUICK_FIXTURE_ONE'));
 await enforce(quick.id,workspace);
 const resumed=await turn(quick.id,'QUICK_FIXTURE_TWO',true);
 assert(resumed.user.includes('QUICK_FIXTURE_ONE'));
 await oc.call('stop');await ready(other);
 const otherRows=await oc.call('sessions');
 assert(otherRows.some(x=>x.id===quick.id&&x.mode==='chat'));
 assert(!otherRows.some(x=>x.id===project.id));
 await enforce(quick.id,other);
 await assert.rejects(oc.call('messages',{sessionID:project.id}),/chosen workspace/i);
 await turn(quick.id,'QUICK_FIXTURE_THREE',true);
 console.log(JSON.stringify({verified:['actual pinned OC project gets only scoped broker tools','quick chat receives 0 tools, no unrelated project path or transcript','restart preserves separate private location and history','cannot escalate private access even with native flag','workspace switch preserves private history and rejects unrelated project'],modelRequests:requests.length}));
}finally{
 await oc?.close();server.closeAllConnections();await new Promise(r=>server.close(r));
}
