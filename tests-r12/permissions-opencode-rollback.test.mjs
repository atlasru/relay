import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { openCodeEngineForTest as makeR6 } from "../modules-r6/opencode.mjs";
import { openCodeEngineForTest as makeR8 } from "../modules-r12/opencode.mjs";

const r4=resolve(import.meta.dirname,".."), baseDir=dirname(r4);
const stateDir=await mkdtemp(join(import.meta.dirname,"permissions-rollback-state-"));
const workspace=await mkdtemp(join(baseDir,"permissions-rollback-workspace-"));
await mkdir(join(workspace,".opencode"));
await writeFile(join(workspace,"opencode.json"),
  JSON.stringify({instructions:["RELAY_IGNORED_CONFIG_MARKER.md"],providers:{fixture:{name:"Relay ignored config marker"}}}));
await writeFile(join(workspace,".opencode","opencode.json"),
  JSON.stringify({instructions:["RELAY_IGNORED_CONFIG_MARKER.md"]}));
await writeFile(join(workspace,"RELAY_IGNORED_CONFIG_MARKER.md"),"RELAY_NOTE_CONFIG_MARKER");
const seen=[],events=[];
const server=createServer(async(req,res)=>{
  let body="";for await(const chunk of req)body+=chunk;
  if(req.url!=="/v1/chat/completions"){res.writeHead(404);res.end();return;}
  const input=JSON.parse(body);
  const names=input.tools?.map(x=>x.function.name)??[];
  seen.push({names,content:JSON.stringify(input.messages)});
  res.writeHead(200,{"content-type":"text/event-stream"});
  res.end("data: "+JSON.stringify({id:"test",object:"chat.completion.chunk",created:1,model:input.model,
    choices:[{index:0,delta:{role:"assistant",content:"fixture no tools run"},finish_reason:"stop"}]})+"\n\ndata: [DONE]\n\n");
});
let engine;
try{
  await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
  const port=server.address().port;
  const config={model:"fixture/alias",providers:{fixture:{
    env:["RELAY_FIXTURE_KEY"],name:"Safe mock provider",package:"@opencode/ai/providers/openai-compatible",
    settings:{baseURL:"http://127.0.0.1:"+port+"/v1"},models:{alias:{modelID:"local",name:"Local mock"}},
  }}};
  const args=[{stateDir,baseDir,emit:e=>events.push(e)},{
    exe:join(r4,"runtime","opencode","opencode.exe"),config,
    env:{RELAY_FIXTURE_KEY:"fixture-key",OPENCODE_DISABLE_MODELS_FETCH:"1"},
  }];
  async function start(make){
    engine=make(...args);
    await engine.call("start",{workspace});
    for(let i=0;i<15;i++){
      const rows=await engine.call("providers");
      assert.ok(!JSON.stringify(rows).includes("Relay ignored config marker"));
      if(rows.some(x=>x.id==="fixture"&&x.models.some(m=>m.id==="alias")))return;
      await sleep(600);
    }
    throw Error("local model fixture did not appear");
  }
  async function prompt(sessionID,text){
    const from=events.length,begin=seen.length;
    await engine.call("prompt",{sessionID,text,model:{providerID:"fixture",modelID:"alias"}});
    for(let i=0;i<400;i++){
      if(events.slice(from).some(x=>x.type==="idle"&&x.data.sessionID===sessionID)){
        assert.deepEqual(events.slice(from).filter(x=>x.type==="error"),[]);
        const batch=seen.slice(begin);
        assert.equal(batch.length,1);
        assert.ok(!batch[0].content.includes("RELAY_NOTE_CONFIG_MARKER"));
        return batch[0].names;
      }
      await sleep(30);
    }
    throw Error("Run did not reach idle"); 
  }
  await start(makeR6);
  const row=await engine.call("newSession",{title:"R6 preserved session"});
  const old=await prompt(row.id,"R6 transcript baseline, reply only.");
  assert.ok(old.some(x=>["shell","bash","read","write"].includes(x)),JSON.stringify(old));
  await engine.close();
  await start(makeR8);
  const names=await prompt(row.id,"R12 guarded tools advertised, reply only.");
  assert.ok(names.length>=8);
  assert.ok(names.every(x=>/^rw_[a-f0-9]{18}_relay_/.test(x)));
  await engine.close();
  await start(makeR6);
  const after=await prompt(row.id,"R6 rollback, reply only.");
  assert.deepEqual(after.sort(),old.sort());
  const history=await engine.call("messages",{sessionID:row.id});
  for(const sample of ["R6 transcript baseline","R12 guarded tools advertised","R6 rollback"])
    assert.ok(history.some(x=>x.text.includes(sample)));
  console.log("Pinned engine R6 -> R12 -> R6: prior real rules restored; all three history turns retained; benign project config ignored.");
}finally{
  await engine?.close();
  server.closeAllConnections();
  await new Promise(ok=>server.close(ok));
}
