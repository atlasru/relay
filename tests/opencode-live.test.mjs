import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { OpenCodeEngine, openCodeEngineForTest } from "../modules/opencode.mjs";

const r4 = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baseDir = resolve(r4, "..");
const runtime = join(r4, "runtime", "opencode", "opencode.exe");
const fixtureRoot = join(r4, "runtime", "opencode");
async function until(fn, timeout = 10000) {
  const end = Date.now() + timeout;
  do { const value = fn(); if (value) return value; await sleep(30); } while (Date.now() < end);
  throw new Error("condition not met");
}

test("actual Windows OpenCode binary: start, connect catalog, stream, abort, reopen", {
  skip: process.platform !== "win32" || process.env.RELAY_TEST_REAL_OC !== "1", timeout: 85000,
}, async (t) => {
  const stateDir = await mkdtemp(join(fixtureRoot, "live-test-"));
  const events = [];
  let server, oc;
  t.after(async () => {
    await oc?.close();
    if (server) {server.closeAllConnections(); await new Promise(ok => server.close(ok));}
    await rm(stateDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  });
  const requests = [];
  let held = false;
  server = createServer(async (req, res) => {
    let chunks = "";
    for await (const chunk of req) chunks += chunk;
    if (req.url !== "/v1/chat/completions") {res.writeHead(404);res.end();return;}
    const input = JSON.parse(chunks);
    requests.push({ model: input.model, text: JSON.stringify(input.messages) });
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", Connection: "keep-alive" });
    res.flushHeaders();
    const part = (delta, ending = null) =>
      "data: " + JSON.stringify({ id: "fixture-0", object: "chat.completion.chunk", created: 1,
        model: input.model, choices: [{index: 0, delta, finish_reason: ending}] }) + "\n\n";
    const latestUser = [...input.messages].reverse().find(x=>x.role==="user");
    if (JSON.stringify(latestUser).includes("permission approval fixture") && !input.messages.some(x=>x.role==="tool")) {
      const t = input.tools?.find(x=>["shell","bash"].includes(x.function?.name));
      if (!t) {
        res.end("data: "+JSON.stringify({error:{message:"No fixture shell tool",type:"fixture"}})+"\n\n");
        return;
      }
      const c = {command:"echo relay-permission-fixture",description:"Echo a harmless fixture string",timeout:2000};
      res.write(part({tool_calls:[{index:0,id:"fixture_call",type:"function",function:{name:t.function.name,arguments:JSON.stringify(c)}}]}));
      res.write(part({}, "tool_calls"));
      res.end("data: [DONE]\n\n");
      return;
    }
    res.write(part({role:"assistant"}));
    if (requests.at(-1).text.includes("hold response fixture")) {
      held = true;
      return;
    }
    res.write(part({content: "local"}));
    await sleep(35);
    res.write(part({content: " fixture reply"}, "stop"));
    res.end("data: [DONE]\n\n");
  });
  await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
  const port = server.address().port;
  const config = {
    update: "disable",
    permissions: [{action:"*",resource:"*",effect:"ask"},{action:"external_directory",resource:"*",effect:"deny"}],
    model: "fixture/alias",
    providers: { fixture: {
      env: ["RELAY_FIXTURE_KEY"],
      name: "Local Fixture",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: "http://127.0.0.1:" + port + "/v1" },
      models: { alias: { modelID: "upstream/real-name", name: "Relay Smoke" } },
    }}
  };
  const make = () => openCodeEngineForTest({stateDir,baseDir,emit:e=>events.push(e)}, {
    exe: runtime, config, env: { RELAY_FIXTURE_KEY: "fixture-not-a-secret", OPENCODE_DISABLE_MODELS_FETCH: "1" },
  });
  oc = make();
  const started = Date.now();
  const ready = await oc.call("start");
  t.diagnostic("ready in " + (Date.now() - started) + " ms; version " + ready.version);
  assert.equal(ready.status, "ready");
  assert.equal(ready.version, "2.6.3");
  const github = await oc.call("authMethods", {providerID:"github-copilot"});
  assert.ok(github.some(m => m.id === "device" && m.type === "oauth"));
  let usable = await oc.call("providers"); for(let i=0;i<8&&!usable.some(p=>p.id==="fixture");i++){await sleep(600);usable=await oc.call("providers");}
  const f = usable.find(p=>p.id === "fixture");
  assert.ok(f?.models.some(m => m.id === "alias"), JSON.stringify(usable.map(p=>({id:p.id,modelIDs:p.models.map(m=>m.id)}))));
  const s = await oc.call("newSession", {title:"Relay OpenCode test"});
  assert.ok((await oc.call("sessions")).some(x=>x.id === s.id));
  const opts = { sessionID:s.id, model:{providerID:"fixture",modelID:"alias"} };
  await oc.call("prompt", { ...opts, text:"safe loopback fixture inquiry" });
  await until(() => events.some(e=>e.type === "idle" && e.data.sessionID === s.id), 25000);
  assert.ok(events.some(e=>e.type==="text" && e.data.delta.includes("fixture reply")), JSON.stringify(events.map(e=>({type:e.type,error:e.type==="error"?e.data.message:undefined}))));
  let history = await oc.call("messages", opts);
  assert.equal(history.at(-1).text, "local fixture reply");
  assert.equal(requests[0].model, "upstream/real-name");
  await oc.call("prompt", { ...opts, text:"hold response fixture" });
  await until(()=>held);
  assert.deepEqual(await oc.call("abort", opts), {aborted:true});
  await until(() => events.filter(e=>e.type === "idle" && e.data.sessionID===s.id).length > 1, 15000);
  const fresh = await oc.call("newSession", {title:"Permission fixture"});
  const approvalOpts = { ...opts, sessionID:fresh.id };
  await oc.call("prompt", { ...approvalOpts, text:"permission approval fixture" });
  const permission=await until(()=>events.find(e=>e.type==="permission"&&e.data.sessionID===fresh.id),15000);
  assert.match(permission.data.resource,/echo relay-permission-fixture/);
  await assert.rejects(oc.call("permission",{ ...approvalOpts, requestID:permission.data.requestID,decision:"always" }), /pending action/);
  assert.deepEqual(await oc.call("permission",{ ...approvalOpts, requestID:permission.data.requestID,decision:"reject" }), {resolved:true});
  await until(() => events.some(e=>e.type==="idle"&&e.data.sessionID===fresh.id),15000);
  assert.equal((await oc.call("stop")).status, "stopped");
  oc=make(); await oc.call("start");
  history=await oc.call("messages",opts);
  assert.ok(history.some(m=>m.text === "local fixture reply"));
});

test("stock OpenCode exposes both OAuth integrations without a signed-in user", {
  skip: process.platform !== "win32" || process.env.RELAY_TEST_NETWORK_OC !== "1", timeout: 65000,
}, async (t) => {
  const stateDir = await mkdtemp(join(fixtureRoot,"auth-test-"));
  const oc = new OpenCodeEngine({stateDir,baseDir});
  t.after(async()=>{ await oc.close(); await rm(stateDir, {recursive:true,force:true,maxRetries:6,retryDelay:200}); });
  const selected = join(stateDir, "chosen-workspace");
  await mkdir(selected);
  await writeFile(join(selected,".env"),"OPENAI_API_KEY=relay-test-dotenv-marker\n");
  await oc.call("start",{workspace:selected});
  const [github, openai] = await Promise.all([
    oc.call("authMethods",{providerID:"github-copilot"}),
    oc.call("authMethods",{providerID:"openai"}),
  ]);
  assert.ok(github.some(m=>m.type==="oauth"&&m.id==="device"));
  assert.ok(openai.some(m=>m.type==="oauth"&&m.id==="chatgpt-token-sharing"), JSON.stringify(openai));
  const eyes = [
    {providerID:"openai",methodID:"chatgpt-token-sharing",site:"auth.openai.com",path:"/api/accounts/authorize"},
    {providerID:"github-copilot",methodID:"device",site:"github.com",path:"/login/device"},
  ];
  for (const method of eyes) {
    const attempt=await oc.call("authorize",method);
    const url=new URL(attempt.url);
    assert.equal(url.hostname,method.site);
    assert.equal(url.pathname,method.path);
    if(method.providerID==="github-copilot") assert.ok(attempt.code && !attempt.needsCode);
    assert.deepEqual(await oc.call("completeAuth",{attemptID:attempt.attemptID}),{connected:false,pending:true});
    assert.deepEqual(await oc.call("cancelAuth",{attemptID:attempt.attemptID}),{cancelled:true});
  } 
  const rows = await oc.call("providers");
  for (const id of ["openai","github-copilot"]) {
    assert.equal(rows.find(p=>p.id===id)?.oauthAvailable,true);
    assert.equal(rows.find(p=>p.id===id)?.connected,false);
  }
});

