import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { openCodeEngineForTest } from "../modules-r5/opencode.mjs";

const here = fileURLToPath(import.meta.url);
const r4 = resolve(dirname(here), "..");
const runtime = join(r4, "runtime", "opencode", "opencode.exe");

function serveStub() {
  let port;
  const auth = "Basic " + Buffer.from("opencode:" + process.env.OPENCODE_PASSWORD).toString("base64");
  const workspace = process.cwd();
  const carried = { input: 20, output: 5, reasoning: 2, cache: { read: 3, write: 0 } };
  const make = (id, fields = {}, directory = workspace) =>
    ({ id, cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      title: id, time: { created: 1, updated: 1 }, location: { directory }, ...fields });
  const fixtures = new Map([
    ["ses_empty", make("ses_empty")],
    ["ses_active", make("ses_active", { tokens: carried, time: { busy: 9, idle: 5 } })],
    ["ses_reported", make("ses_reported", { tokens: carried, cost: 0.00005, time: { busy: 8, idle: 9 } })],
    ["ses_invalid", make("ses_invalid", { tokens: { input: "20", output: 2.5, reasoning: -1, cache: { read: 1 } }, cost: -4 })],
    ["ses_foreign", make("ses_foreign", { tokens: carried, cost: 20 }, "C:/OtherFolder")],
  ]);
  const server = createServer((req, res) => {
    if (req.headers.authorization !== auth) { res.writeHead(401); res.end(); return; }
    const pathname = new URL(req.url, "http://127.0.0.1:" + port).pathname;
    let data;
    if (pathname === "/api/info") data = { version: "2.6.3", pid: process.pid, urls: ["http://127.0.0.1:" + port] };
    else if (pathname === "/api/location") data = { directory: workspace };
    else if (pathname === "/api/session/ses_reported/message") data = { data: [
      { id: "msg_used", type: "assistant", content: [{type:"text",text:"answer"}], tokens: carried, cost: 0, time: {created: 3} },
      { id: "msg_none", type: "assistant", content: [{type:"text",text:"no observation"}], time: {created: 2} },
      { id: "msg_user", type: "user", text: "question", tokens: carried, cost: 0.1, time: {created: 1} },
    ] };
    else if (/^\/api\/session\/ses_\w+$/.test(pathname)) data = { data: fixtures.get(pathname.split("/").at(-1)) };
    if (data === undefined) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(data));
  });
  server.listen(0,"127.0.0.1",()=>{port=server.address().port; console.log("http://127.0.0.1:"+port);});
}

async function until(fn, timeout = 12000) {
  const end = Date.now() + timeout;
  do { const value = await fn(); if (value) return value; await sleep(250); } while (Date.now() < end);
  throw new Error("OpenCode did not finish in time");
}
async function setup(t, options, emit) {
  const stateDir = await mkdtemp(join(dirname(here), ".opencode-r5-"));
  const engine = openCodeEngineForTest({ stateDir, baseDir:resolve(r4,".."), emit }, options);
  t.after(async () => { await engine.close(); await rm(stateDir, { recursive:true, force:true, maxRetries:6, retryDelay:200 }); });
  assert.equal((await engine.call("start")).status, "ready");
  return engine;
}

if (process.argv.includes("serve")) serveStub();
else {
  test("normalizes supplied usage, rejects cross-workspace totals and does not invent missing costs", async (t) => {
    const oc = await setup(t,{exe:process.execPath,prefixArgs:[here]});
    const usage = sessionID=>oc.call("usage",{sessionID});
    const base = { source:"opencode",scope:"session" };
    assert.deepEqual(await usage("ses_empty"),{...base,state:"unavailable"});
    const counters = { inputTokens:20,outputTokens:5,reasoningTokens:2,cacheReadTokens:3,cacheWriteTokens:0 };
    assert.deepEqual(await usage("ses_reported"),{...base,state:"reported",...counters,costUsd:0.00005});
    assert.deepEqual(await usage("ses_active"),{...base,state:"partial",...counters,costUsd:0});
    assert.deepEqual(await usage("ses_invalid"),{...base,state:"reported",cacheReadTokens:1});
    await assert.rejects(usage("ses_foreign"),/not in the chosen workspace/);
    const rows = await oc.call("messages",{sessionID:"ses_reported"});
    assert.equal(rows[0].usage,undefined);
    assert.equal(rows[1].usage,undefined);
    assert.deepEqual(rows[2].usage,{source:"opencode",...counters,costUsd:0});
  });

  test("actual OpenCode 2.6.3 supplies per-message and session usage from private loopback SSE", {
    skip: process.platform !== "win32" || process.env.RELAY_TEST_REAL_OC !== "1", timeout: 50000,
  }, async t=>{
    const provider = createServer(async (req,res)=>{
      if (req.url!=="/v1/chat/completions") {res.writeHead(404);res.end();return;}
      let raw="";
      for await(const part of req)raw+=part;
      const model=JSON.parse(raw).model;
      const event = data=>"data: "+JSON.stringify({id:"r5-usage-fixture",object:"chat.completion.chunk",created:1,model,...data})+"\n\n";
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      res.write(event({choices:[{index:0,delta:{role:"assistant",content:"fixture usage reply"},finish_reason:null}]}));
      await sleep(40);
      res.write(event({choices:[{index:0,delta:{},finish_reason:"stop"}]}));
      res.write(event({choices:[],usage:{prompt_tokens:20,completion_tokens:5,total_tokens:25,
        prompt_tokens_details:{cached_tokens:3},completion_tokens_details:{reasoning_tokens:2}}}));
      res.end("data: [DONE]\n\n");
    });
    await new Promise(ok=>provider.listen(0,"127.0.0.1",ok));
    t.after(async()=>{provider.closeAllConnections();await new Promise(ok=>provider.close(ok));});
    const url="http://127.0.0.1:"+provider.address().port+"/v1";
    const seen=[];
    const oc=await setup(t,{
      exe:runtime,
      config:{ update:"disable",model:"fixture/alias",
        providers:{ fixture:{name:"Relay usage fixture",env:["RELAY_FIXTURE_KEY"],package:"@opencode/ai/providers/openai-compatible",
          settings:{baseURL:url},models:{alias:{name:"Fixture",cost:{input:2,output:4,cache:{read:0.5,write:1}}}}}} },
      env:{RELAY_FIXTURE_KEY:"test-not-an-account-key",OPENCODE_DISABLE_MODELS_FETCH:"1"},
    },e=>seen.push(e));
    await until(async()=> (await oc.call("providers")).some(p=>p.id==="fixture"&&p.models.some(m=>m.id==="alias")));
    const {id:sessionID}=await oc.call("newSession",{title:"R5 usage fixture"});
    const before=await oc.call("usage",{sessionID});
    assert.equal(before.state,"unavailable");
    assert.equal(before.costUsd,undefined);
    await oc.call("prompt",{sessionID,text:"Answer the private loopback usage test.",model:{providerID:"fixture",modelID:"alias"}});
    await until(()=>seen.find(e=>e.type==="idle"&&e.data.sessionID===sessionID));
    const rows=await oc.call("messages",{sessionID});
    const reply=rows.find(m=>m.role==="assistant"&&m.text==="fixture usage reply");
    assert.ok(reply?.usage);
    assert.equal(reply.usage.source,"opencode");
    assert.ok(reply.usage.inputTokens > 0);
    assert.ok(reply.usage.outputTokens > 0);
    assert.ok(reply.usage.costUsd > 0);
    const total=await oc.call("usage",{sessionID});
    assert.equal(total.state,"reported");
    assert.equal(total.inputTokens,reply.usage.inputTokens);
    assert.equal(total.outputTokens,reply.usage.outputTokens);
    assert.equal(total.costUsd,reply.usage.costUsd);
    const emitted=seen.find(e=>e.type==="message"&&e.data.message.id===reply.id);
    assert.deepEqual(emitted?.data.message.usage,reply.usage);
  });
}

