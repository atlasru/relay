import assert from "node:assert/strict";
import { createServer } from "node:http";
import { lstat, mkdtemp, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { openCodeEngineForTest } from "../modules-r10/opencode.mjs";

const r4 = resolve(import.meta.dirname,"..");
const baseDir = dirname(r4);
const stateDir = await mkdtemp(join(import.meta.dirname,"permissions-oc-state-"));
const workspace = await realpath(await mkdtemp(join(baseDir,"permissions-oc-workspace-")));
const runtime = join(r4,"runtime","opencode","opencode.exe");
const events=[],requests=[],errors=[];
const absent = async path=> assert.equal(await lstat(path).then(()=>true,e=>e.code==="ENOENT"?false:Promise.reject(e)),false,path);
async function until(fn,timeout=14000) {
  const end=Date.now()+timeout;
  do {const x=fn();if(x)return x;await sleep(30);} while(Date.now()<end);
  throw new Error("OpenCode fixture timed out: "+JSON.stringify(events.slice(-9)));
}
const cases = {
  ASK: ["relay_create_directory",{path:"draft"}],
  CREATE: ["relay_create_directory",{path:"draft/sub"}],
  WRITE: ["relay_create_file",{path:"draft/sub/test.txt",text:"relay-test\n"}],
  MOVE: ["relay_move_directory",{path:"draft/sub",destination:"draft/moved"}],
  DEL_NONEMPTY: ["relay_delete_directory",{path:"draft/moved"}],
  DEL_FILE: ["relay_delete_file",{path:"draft/moved/test.txt"}],
  DEL_DIR: ["relay_delete_directory",{path:"draft/moved"}],
  DENY_DIR: ["relay_delete_directory",{path:"draft"}],
  READ: ["relay_read_file",{path:"hello.txt"}],
  OUTSIDE: ["relay_create_directory",{path:"../not-a-relay-child"}],
};
const server=createServer(async(req,res)=>{
  try{
    assert.equal(req.url,"/v1/chat/completions");
    assert.equal(req.headers.authorization,"Bearer fixture-key");
    let raw=""; for await(const chunk of req){raw+=chunk;if(raw.length>900000)throw Error("large fixture request");}
    const input=JSON.parse(raw);
    const latest=[...input.messages].reverse().find(x=>x.role==="user");
    const at=input.messages.lastIndexOf(latest);
    const command=String(latest.content).match(/\bCASE:([A-Z_]+)\b/)?.[1];
    const toolResult=input.messages.slice(at+1).find(x=>x.role==="tool")?.content;
    const tools=input.tools?.map(x=>x.function.name)??[];
    requests.push({command,tools,toolResult});
    const spec=cases[command];
    const chosen=tools.find(x=>x.endsWith("_"+spec?.[0]));
    res.writeHead(200,{"content-type":"text/event-stream; charset=utf-8"});
    const part=(delta,reason=null)=>"data: "+JSON.stringify({id:"result-"+requests.length,object:"chat.completion.chunk",created:1,
      model:input.model,choices:[{index:0,delta,finish_reason:reason}]})+"\n\n";
    res.write(part({role:"assistant"}));
    if(chosen&&!toolResult){
      res.write(part({tool_calls:[{index:0,id:"fixture_"+requests.length,type:"function",function:{name:chosen,arguments:JSON.stringify(spec[1])}}]}));
      res.write(part({},"tool_calls"));
    }else res.write(part({content:"fixture done "+command},"stop"));
    res.end("data: [DONE]\n\n");
  }catch(e){errors.push(e.message);res.writeHead(500);res.end();}
});
let oc;
try {
  await writeFile(join(workspace,"hello.txt"),"hello fixture\n");
  await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
  const port = server.address().port;
  const config={model:"fixture/alias",providers:{fixture:{
    env:["RELAY_FIXTURE_KEY"],name:"Local Fixture",package:"@opencode/ai/providers/openai-compatible",
    settings:{baseURL:"http://127.0.0.1:"+port+"/v1"},models:{alias:{modelID:"fixture-model",name:"Relay Fixture"}},
  }}};
  const make=()=>openCodeEngineForTest({stateDir,baseDir,emit:e=>events.push(e)},{
    exe:runtime,config,env:{RELAY_FIXTURE_KEY:"fixture-key",OPENCODE_DISABLE_MODELS_FETCH:"1"},
  });
  const model={providerID:"fixture",modelID:"alias"};
  oc=make();
  async function waitModel(){
    for(let i=0;i<15;i++){
      const rows=await oc.call("providers");
      if(rows.some(x=>x.id==="fixture"&&x.models.some(m=>m.id==="alias")))return;
      await sleep(600);
    }
    throw Error("local model fixture did not appear");
  }
  let ready=await oc.call("start",{workspace});
  await waitModel();
  assert.equal(ready.workspace,workspace);
  const a=await oc.call("newSession",{title:"Relay OpenCode permissions"});
  const b=await oc.call("newSession",{title:"Second session"});
  const sessionID=a.id;
  assert.equal(a.permissionMode,"ask");
  assert.equal(b.permissionMode,"ask");
  assert.deepEqual(await oc.call("permissionContext",{sessionID}),{
    sessionID,title:a.title,workspace,permissionMode:"ask",canChange:true
  });
  const mode=(mode,extra={})=>oc.call("setPermissionMode",{sessionID,mode,nativeApproved:true,expectedWorkspace:workspace,...extra});
  await assert.rejects(mode("workspace",{nativeApproved:false}),/native Relay/);
  await assert.rejects(mode("workspace",{expectedWorkspace:stateDir}),/exact project folder/);
  await assert.rejects(mode("full"),/native Relay/);
  async function turn(command,approver) {
    const start=events.length,begin=requests.length;
    const id=command==="PRIVATE"?b.id:sessionID;
    await oc.call("prompt",{sessionID:id,model,text:"CASE:"+command});
    if(approver){
      const event=await until(()=>events.slice(start).find(e=>e.type==="permission"&&e.data.sessionID===id));
      await approver(event.data);
    }
    await until(()=>events.slice(start).some(e=>e.type==="idle"&&e.data.sessionID===id));
    const actual=events.slice(start);
    assert.deepEqual(actual.filter(e=>e.type==="error"),[]);
    if(!approver)assert.deepEqual(actual.filter(e=>e.type==="permission"),[]);
    const rows=requests.slice(begin);
    assert.ok(rows.some(x=>x.command===command),JSON.stringify(rows));
    assert.deepEqual(errors,[]);
    for(const row of rows)assert.ok(row.tools.every(x=>/^rw_[a-f0-9]{18}_relay_/.test(x)),JSON.stringify(row.tools));
    return rows;
  }
  const reply=(p,decision,nativeApproved=true,sessionID=p.sessionID)=>oc.call("permission",{
    sessionID,requestID:p.requestID,decision,nativeApproved
  });
  await turn("ASK",async p=>{
    assert.match(p.action,/Create (directory|folder)/i);
    assert.ok(p.detail.includes(join(workspace,"draft")));
    await absent(join(workspace,"draft"));
    assert.deepEqual(await reply(p,"once",false),{accepted:false,resolved:false});
    assert.deepEqual(await reply(p,"once",true,b.id),{accepted:false,resolved:false});
    await assert.rejects(mode("workspace"),/active OpenCode turn/);
    assert.deepEqual(await reply(p,"once"),{accepted:true,resolved:true});
    assert.deepEqual(await reply(p,"once"),{accepted:false,resolved:false});
  });
  assert.equal((await lstat(join(workspace,"draft"))).isDirectory(),true);
  assert.deepEqual(await mode("workspace"),{permissionMode:"workspace"});
  assert.equal((await oc.call("permissionContext",{sessionID:b.id})).permissionMode,"ask");
  await turn("CREATE");
  await turn("WRITE");
  await turn("MOVE",async p=>{
    assert.match(p.action,/Move|Rename/i);
    assert.ok(p.detail.includes(join(workspace,"draft","sub")));
    assert.ok(p.detail.includes(join(workspace,"draft","moved")));
    assert.deepEqual(await reply(p,"once"),{accepted:true,resolved:true});
  });
  await absent(join(workspace,"draft","sub"));
  assert.equal(await readFile(join(workspace,"draft","moved","test.txt"),"utf8"),"relay-test\n");
  await turn("DEL_NONEMPTY");
  assert.equal(await readFile(join(workspace,"draft","moved","test.txt"),"utf8"),"relay-test\n");
  await turn("DEL_FILE",async p=>{
    assert.match(p.action,/Delete.*file/i);
    assert.ok(p.detail.includes(join(workspace,"draft","moved","test.txt")));
    assert.match(p.detail,/SHA-256/);
    assert.deepEqual(await reply(p,"once"),{accepted:true,resolved:true});
  });
  await turn("DEL_DIR",async p=>{
    assert.ok(p.detail.includes(join(workspace,"draft","moved")));
    assert.deepEqual(await reply(p,"once"),{accepted:true,resolved:true});
  });
  await absent(join(workspace,"draft","moved"));
  await turn("DENY_DIR",async p=>{assert.deepEqual(await reply(p,"reject",false),{accepted:true,resolved:true});});
  assert.equal((await lstat(join(workspace,"draft"))).isDirectory(),true);
  const outside=await turn("OUTSIDE");
  assert.ok(outside.some(x=>String(JSON.stringify(x.toolResult)).includes("project-relative path")));
  assert.deepEqual(await mode("read-only"),{permissionMode:"read-only"});
  const read=await turn("READ");
  assert.ok(read.some(x=>String(JSON.stringify(x.toolResult)).includes("hello fixture")));
  assert.ok(read.every(x=>x.tools.length===2 && x.tools.every(y=>/_relay_(?:list_files|read_file)$/.test(y))));
  assert.ok((await oc.call("sessions")).some(x=>x.id===sessionID&&x.permissionMode==="read-only"));
  await oc.call("stop");
  oc=make(); await oc.call("start",{workspace});
  assert.equal((await oc.call("permissionContext",{sessionID})).permissionMode,"ask");
  assert.ok((await oc.call("messages",{sessionID})).some(x=>x.text.includes("fixture done READ")));
  await oc.call("stop");
  await oc.call("start");
  await waitModel();
  const privateSession=await oc.call("newSession",{title:"Private fixture"});
  assert.equal(privateSession.permissionMode,"read-only");
  assert.equal((await oc.call("permissionContext",{sessionID:privateSession.id})).canChange,false);
  const begin=requests.length;
  await oc.call("prompt",{sessionID:privateSession.id,model,text:"CASE:PRIVATE"});
  await until(()=>events.some(e=>e.type==="idle"&&e.data.sessionID===privateSession.id));
  assert.ok(requests.length>begin);
  assert.deepEqual(requests[begin].tools,[]);
  console.log("Pinned OpenCode: nine project turns + private chat; permission proof, per-session mode, native deletes, folder create/move/delete, no stock tools, restart/history verified.");
}finally {
  await oc?.close();
  server.closeAllConnections();
  await new Promise(ok=>server.close(ok));
}
