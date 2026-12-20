import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { lstat, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { DshEngine } from "../modules-r13/dsh.mjs";
import { projectToolNames } from "../modules-r13/dsh-project-plugin.mjs";

const r4=resolve(import.meta.dirname,"..");
const baseDir=dirname(r4);
const stateDir=await mkdtemp(join(import.meta.dirname,"permissions-dsh-state-"));
const workspace=await realpath(await mkdtemp(join(baseDir,"permissions-dsh-workspace-")));
const events=[],requests=[],errors=[];
const absent=async child=>await assert.rejects(lstat(join(workspace,child)),{code:"ENOENT"});
const toolset=[...projectToolNames].sort();
const cases={
  ASK:["relay_create_directory",{path:"draft"}],
  READONLY:["relay_create_directory",{path:"readonly"}],
  CREATE:["relay_create_directory",{path:"draft/src"}],
  WRITE:["relay_create_file",{path:"draft/src/readme.md",text:"# Relay\n"}],
  EDIT:["relay_edit_file",{path:"draft/src/readme.md",oldText:"Relay",newText:"Relay fixture"}],
  MOVE:["relay_move_directory",{path:"draft/src",destination:"draft/docs"}],
  DELETEFILE:["relay_delete_file",{path:"draft/docs/readme.md"}],
  DELETE:["relay_delete_directory",{path:"draft/docs"}],
};
const modelID="r12-fixture-model";
const fixture=createServer(async(req,res)=>{
  try{
    assert.equal(req.url,"/v1/chat/completions");
    assert.equal(req.headers.authorization,"Bearer r12-fixture-key");
    let raw=""; for await(const chunk of req){raw+=chunk;if(raw.length>900_000)throw Error("large fixture request");}
    const input=JSON.parse(raw);
    assert.equal(input.model,modelID);
    const userAt=input.messages.findLastIndex(msg=>msg.role==="user"&&/\bR12_[A-Z]+\b/.test(JSON.stringify(msg.content)));
    const op=JSON.stringify(input.messages[userAt]?.content).match(/\bR12_([A-Z]+)\b/)?.[1];
    assert.ok(op);
    const tools=(input.tools??[]).map(t=>t.function?.name).sort();
    assert.deepEqual(tools,["CHAT","PROJECTPRIVATE","PROJECTNOFILES"].includes(op)?[]:toolset);
    const result=input.messages.slice(userAt+1).findLast(x=>x.role==="tool")?.content;
    requests.push({op,result,messages:input.messages});
    res.writeHead(200,{"content-type":"text/event-stream","cache-control":"no-store"});
    const part=(delta,reason=null)=>"data: "+JSON.stringify({id:"s",object:"chat.completion.chunk",created:1,model:modelID,
      choices:[{index:0,delta,finish_reason:reason}]})+"\n\n";
    res.write(part({role:"assistant"}));
    if(cases[op]&&!result){
      const [name,args]=cases[op];
      res.write(part({tool_calls:[{index:0,id:"call_"+op.toLowerCase(),type:"function",function:{name,arguments:JSON.stringify(args)}}]}));
      res.write(part({},"tool_calls"));
    }else res.write(part({content:"fixture "+op.toLowerCase()+" complete"},"stop"));
    res.end("data: "+JSON.stringify({id:"s",object:"chat.completion.chunk",created:1,model:modelID,choices:[],
      usage:{prompt_tokens:30,completion_tokens:10,total_tokens:40}})+"\n\ndata: [DONE]\n\n");
  }catch(error){errors.push(String(error?.stack??error));if(!res.headersSent)res.writeHead(422);res.end();}
});
fixture.listen(0,"127.0.0.1");
await once(fixture,"listening");
const make=()=>new DshEngine({baseDir,stateDir,emit:e=>events.push(e)});
let relay=make();
let model;
async function watch(type,id,start) {
  const end=Date.now()+22_000;
  do {
    const found=events.slice(start).find(e=>e.type===type&&e.data.sessionID===id);
    if(found)return found.data;
    if(errors.length)throw Error(errors.join("\n"));
    await sleep(30);
  }while(Date.now()<end);
  throw Error("DSH fixture timed out: "+JSON.stringify(events.slice(-8)));
}
async function turn(id,op,approve,extra={}) {
  const start=events.length,begin=requests.length;
  assert.equal((await relay.call("prompt",{sessionID:id,text:"R12_"+op,model,...extra})).accepted,true);
  if(approve)await approve(await watch("permission",id,start));
  await watch("idle",id,start);
  assert.deepEqual(events.slice(start).filter(x=>x.type==="error"),[]);
  if(!approve)assert.deepEqual(events.slice(start).filter(x=>x.type==="permission"),[]);
  assert.ok(requests.slice(begin).some(x=>x.op===op));
  return requests.slice(begin);
}
try {
  assert.equal((await relay.call("start")).status,"ready");
  const saved=await relay.call("saveProvider",{name:"R12 fixture",baseURL:"http://127.0.0.1:"+fixture.address().port+"/v1",
    modelID,apiKey:"r12-fixture-key"});
  model={providerID:saved.id,modelID};
  const chat=await relay.call("newSession",{title:"R12 private chat"});
  const project=await relay.call("newSession",{mode:"project",workspace,title:"R12 project"});
  const sessionID=project.id;
  const mode=(mode,params={})=>relay.call("setPermissionMode",{sessionID,mode,nativeApproved:true,expectedWorkspace:workspace,...params});
  const reply=(p,nativeApproved=true)=>relay.call("permission",{sessionID,requestID:p.requestID,decision:"once",nativeApproved});
  assert.equal(chat.permissionMode,"read-only");
  assert.equal(project.permissionMode,"ask");
  assert.equal((await relay.call("permissionContext",{sessionID:chat.id})).canChange,false);
  assert.deepEqual(await relay.call("permissionContext",{sessionID}),{sessionID,title:project.title,workspace,permissionMode:"ask",canChange:true});
  await assert.rejects(mode("workspace",{sessionID:chat.id}),/exact project folder/);
  await assert.rejects(mode("workspace",{nativeApproved:false}),/native Relay/);
  await assert.rejects(mode("workspace",{expectedWorkspace:stateDir}),/exact project folder/);
  await turn(chat.id,"CHAT");
  const second=await relay.call("newSession",{mode:"project",workspace,title:"Same folder, separate project",expectedProjectWorkspace:workspace});
  assert.notEqual(project.id,second.id);
  await assert.rejects(relay.call("newSession",{mode:"project",workspace,expectedProjectWorkspace:stateDir}),/project folder/);
  await assert.rejects(relay.call("prompt",{sessionID:project.id,text:"R12_MISMATCH",expectedProjectWorkspace:stateDir}),/project folder/);
  const aRows=await turn(project.id,"PROJECTA",null,{expectedProjectWorkspace:workspace,projectSystem:"R12sysAlpha {{literal}}",projectContext:"R12notesAlpha"});
  const bRows=await turn(second.id,"PROJECTB",null,{expectedProjectWorkspace:workspace,projectSystem:"R12sysBravo",projectContext:"R12notesBravo"});
  const personal=await turn(chat.id,"PROJECTPRIVATE");
  const noFiles=await relay.call("newSession",{title:"Named chat (no folder)",mode:"chat"});
  const namedRows=await turn(noFiles.id,"PROJECTNOFILES",null,{projectSystem:"R12sysNoFiles",projectContext:"R12notesNoFiles"});
  const systems=rows=>JSON.stringify(rows.flatMap(r=>r.messages.filter(m=>m.role==="system")));
  assert.match(systems(namedRows),/R12sysNoFiles/);
  assert.match(systems(namedRows),/R12notesNoFiles/);
  assert.doesNotMatch(JSON.stringify(namedRows),/R12sys(?:Alpha|Bravo)|R12notes(?:Alpha|Bravo)/);
  assert.match(systems(aRows),/R12sysAlpha \{\{literal\}\}/);
  assert.match(systems(aRows),/R12notesAlpha/);
  assert.match(systems(aRows),/actual permissions/);
  assert.match(systems(bRows),/R12sysBravo/);
  assert.match(systems(bRows),/R12notesBravo/);
  assert.doesNotMatch(JSON.stringify(bRows),/R12sysAlpha|R12notesAlpha|R12_PROJECTA/);
  assert.doesNotMatch(JSON.stringify(personal),/R12sys(?:Alpha|Bravo)|R12notes(?:Alpha|Bravo)/);
  assert.doesNotMatch(JSON.stringify(await relay.call("messages",{sessionID:project.id})),/R12sysAlpha|R12notesAlpha/);
  await turn(sessionID,"ASK",async permission=>{
    assert.match(permission.action,/Create.*folder/i);
    assert.ok(permission.detail.includes(join(workspace,"draft")));
    await absent("draft");
    assert.deepEqual(await reply(permission,false),{accepted:false});
    await assert.rejects(mode("workspace"),/active turn changed/);
    assert.deepEqual(await reply(permission),{accepted:true});
    assert.deepEqual(await reply(permission),{accepted:false});
  });
  assert.equal((await lstat(join(workspace,"draft"))).isDirectory(),true);
  assert.deepEqual(await mode("read-only"),{permissionMode:"read-only"});
  const denied=await turn(sessionID,"READONLY");
  assert.ok(denied.some(x=>String(JSON.stringify(x.result)).includes("read-only")));
  await absent("readonly");
  assert.deepEqual(await mode("workspace"),{permissionMode:"workspace"});
  await turn(sessionID,"CREATE");
  await turn(sessionID,"WRITE");
  await turn(sessionID,"EDIT");
  await turn(sessionID,"MOVE",async permission=>{
    assert.ok(permission.detail.includes(join(workspace,"draft","src")));
    assert.ok(permission.detail.includes(join(workspace,"draft","docs")));
    assert.deepEqual(await reply(permission),{accepted:true});
  });
  await absent("draft/src");
  assert.equal(await readFile(join(workspace,"draft","docs","readme.md"),"utf8"),"# Relay fixture\n");
  await turn(sessionID,"DELETEFILE",async permission=>{
    assert.ok(permission.detail.includes(join(workspace,"draft","docs","readme.md")));
    assert.match(permission.detail,/SHA-256/);
    assert.deepEqual(await reply(permission),{accepted:true});
  });
  await absent("draft/docs/readme.md");
  await turn(sessionID,"DELETE",async permission=>{
    assert.ok(permission.detail.includes(join(workspace,"draft","docs")));
    assert.deepEqual(await reply(permission),{accepted:true});
  });
  await absent("draft/docs");
  await relay.close();
  relay=make();
  const reopened=await relay.call("permissionContext",{sessionID});
  assert.equal(reopened.workspace,workspace);
  assert.equal(reopened.permissionMode,"ask");
  assert.equal(reopened.canChange,false);
  assert.ok((await relay.call("messages",{sessionID})).some(x=>x.text==="fixture delete complete"));
  assert.equal((await relay.call("bindWorkspace",{sessionID,workspace})).workspaceGranted,true);
  assert.equal((await relay.call("permissionContext",{sessionID})).canChange,true);
  const refreshed=await turn(sessionID,"PROJECTUPDATED",null,{expectedProjectWorkspace:workspace,projectSystem:"R12sysUpdated",projectContext:"R12notesUpdated"});
  const updateSlots=refreshed.flatMap(r=>r.messages.filter(m=>JSON.stringify(m.content).includes("R12sysUpdated")));
  assert.ok(updateSlots.length>0);
  assert.ok(updateSlots.every(m=>m.role==="system" || /<system-reminder>.*replaces all earlier/is.test(JSON.stringify(m.content))));
  assert.ok(updateSlots.every(m=>!JSON.stringify(m.content).includes("R12_PROJECTUPDATED")));
  assert.match(JSON.stringify(refreshed),/R12notesUpdated/);
  assert.doesNotMatch(JSON.stringify(refreshed),/R12sysBravo|R12notesBravo|R12_PROJECTB/);
  console.log("R12 DeepSeek instructions: actual system slots A/B, plain chat, literal braces, same-folder separation and update after restart.");
  console.log("Pinned DeepSeek Harness: chat has no project tools; nine real turns, native approvals + denied read-only edit, folder create/rename/delete, grant restart and history verified.");
}finally {
  await relay?.close();
  fixture.closeAllConnections();
  await new Promise(ok=>fixture.close(ok));
}
