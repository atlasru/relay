import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { allowedAuthURL, openCodeEngineForTest } from "../modules/opencode.mjs";
const dir=dirname(fileURLToPath(import.meta.url));
const baseDir=resolve(dir,"../..");
async function setup(t, env={}) {
  const stateDir=await mkdtemp(join(dir,".opencode-test-"));
  const events=[];
  const engine=openCodeEngineForTest({baseDir,stateDir,emit:e=>events.push(e)}, {
    exe:process.execPath,prefixArgs:[join(dir,"opencode-mock-server.mjs")],env,
  });
  t.after(async()=>{ await engine.close(); await rm(stateDir,{recursive:true,force:true,maxRetries:4,retryDelay:120}); });
  return {engine,events,stateDir};
}
async function waitFor(events, pred) {
  const end=Date.now()+5000;
  do { const e=events.find(pred); if(e)return e; await sleep(20); }while(Date.now()<end);
  throw new Error("event timeout");
}
test("OAuth URL only allows exact pinned HTTPS provider hosts and routes",()=>{
  for(const path of ["/api/accounts/authorize","/oauth/authorize","/codex/device"])
    assert.equal(allowedAuthURL("openai","https://auth.openai.com"+path+"?x=1"),"https://auth.openai.com"+path+"?x=1");
  assert.equal(allowedAuthURL("github-copilot","https://github.com/login/device"),"https://github.com/login/device");
  for(const url of [
    "https://github.com.evil.example/login/device",
    "https://github.com:10000/login/device",
    "https://github.com/other",
    "https://evil@github.com/login/device",
    "http://github.com/login/device",
    "https://github.com\\@evil.example/login/device",
  ]) assert.throws(()=>allowedAuthURL("github-copilot",url));
});
test("local direct boot, catalog, workspace ownership, history and SSE stream",async t=>{
  const {engine,events,stateDir}=await setup(t);
  const a=await engine.call("start");
  assert.equal(a.status,"ready");
  const alternate=join(stateDir,"other"); await mkdir(alternate);

  await assert.rejects(engine.call("start",{workspace:alternate}), /Stop OpenCode/);
  const providers=await engine.call("providers");
  assert.deepEqual(providers.find(m=>m.id==="fixture").models,[{id:"default",name:"Fixture",providerID:"fixture"}]);
  assert.ok(!JSON.stringify(providers).includes("never expose"));
  const row=await engine.call("newSession",{title:"Test"});
  assert.equal((await engine.call("sessions"))[0].id,row.id);
  await assert.rejects(engine.call("messages",{sessionID:"ses_foreign"}),/not in the chosen workspace/);
  const input={sessionID:row.id,text:"Hello",model:{modelID:"default",providerID:"fixture"}};
  assert.deepEqual(await engine.call("prompt",input),{accepted:true});
  await waitFor(events,e=>e.type==="idle");
  assert.equal(events.find(e=>e.type==="text").data.delta,"fixture");
  assert.ok(!events.some(e=>e.data.sessionID==="ses_foreign"));
  assert.equal((await engine.call("messages",{sessionID:row.id})).at(-1).text,"fixture");
  assert.equal((await engine.call("stop")).status,"stopped");
});
test("permissions require explicit request, session match and a non-persistent decision; abort works",async t=>{
  const {engine,events}=await setup(t);
  await engine.call("start");
  const row=await engine.call("newSession");
  const request={sessionID:row.id,requestID:"perm_test"};
  await assert.rejects(engine.call("permission",{...request,decision:"reject"}),/pending action/);
  await engine.call("prompt",{sessionID:row.id,text:"permission fixture"});
  const asked=await waitFor(events,e=>e.type==="permission");
  assert.equal(asked.data.resource,"echo harmless fixture");
  await assert.rejects(engine.call("permission",{...request,decision:"always"}),/pending action/);
  assert.deepEqual(await engine.call("permission",{...request,decision:"reject"}),{resolved:true});
  await waitFor(events,e=>e.type==="idle");
  events.length=0;
  await engine.call("prompt",{sessionID:row.id,text:"hold fixture"});
  assert.deepEqual(await engine.call("abort",{sessionID:row.id}),{aborted:true});
  await waitFor(events,e=>e.type==="idle");
});
test("OAuth pending/complete and blocked redirects, no secrets exposed",async t=>{
  const {engine,events}=await setup(t);
  await engine.call("start");
  const attempt=await engine.call("authorize",{providerID:"github-copilot",methodID:"device"});
  assert.ok(attempt.attemptID && !attempt.attemptID.startsWith("try_"));
  assert.equal(attempt.code,"ABCD-EFGH");
  assert.equal(attempt.needsCode,false);
  assert.deepEqual(await engine.call("completeAuth",{attemptID:attempt.attemptID}),{connected:false,pending:true});
  assert.deepEqual(await engine.call("completeAuth",{attemptID:attempt.attemptID}),{connected:true});
  const oa=await engine.call("authorize",{providerID:"openai",methodID:"chatgpt-token-sharing"});
  assert.equal(oa.paste,true);
  await assert.rejects(engine.call("completeAuth",{attemptID:oa.attemptID,code:"https://evil.example/auth/callback?code=x"}),/local sign-in URL/);
  assert.deepEqual(await engine.call("cancelAuth",{attemptID:oa.attemptID}),{cancelled:true});
  await assert.rejects(engine.call("completeAuth",{attemptID:oa.attemptID}),/no longer active/);
  assert.deepEqual(await engine.call("authorize",{providerID:"openai",methodID:"api-key",inputs:{key:"fixture-key"}}),{connected:true});
  assert.ok(!JSON.stringify(events).includes("fixture-key"));
  const blocked=await setup(t,{RELAY_MOCK_AUTH_REDIRECT:"1"});
  await blocked.engine.call("start");
  await assert.rejects(blocked.engine.call("authorize",{providerID:"github-copilot",methodID:"device"}),/unexpected authorization site/);
});

