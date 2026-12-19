// Local, disposable OpenCode V2 API fixture. No upstream network or account contact.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
const workspace = process.cwd();
const header = "Basic " + Buffer.from("opencode:" + process.env.OPENCODE_PASSWORD).toString("base64");
let port, active = new Map(), streams = new Set(), sessions = new Map(), signins = new Map();
const oauthPaths = { openai: "https://auth.openai.com/api/accounts/authorize?fixture=1", "github-copilot": "https://github.com/login/device" };
function json(res, data, status = 200){res.writeHead(status,{"Content-Type":"application/json"});res.end(JSON.stringify(data));}
function status(res, code){res.writeHead(code);res.end();}
function event(type, data) {
  for(const s of streams) s.write("event: message\r\ndata: "+JSON.stringify({type,data})+"\r\n\r\n");
}
function complete(id, outcome) {
  const run = active.get(id);
  if (!run) return false;
  active.delete(id);
  event("session.execution."+outcome,{sessionID:id});
  for(const r of run.waiters) status(r,204);
  return true;
}
const http = createServer(async (req,res)=>{
  if (req.headers.authorization!==header) { status(res,401);return; }
  let raw="";
  for await (const part of req) raw+=part;
  const body = raw?JSON.parse(raw):{};
  const u = new URL(req.url,"http://127.0.0.1:"+port);
  const p=u.pathname;
  if (p==="/api/info") return json(res,{version:"2.6.3",pid:process.pid,urls:[u.origin]});
  if (p==="/api/location") return json(res,{directory:workspace});
  if (p==="/api/provider") return json(res,{data:[{id:"fixture",name:"Fixture",activation:"enabled",headers:{Authorization:"never expose"}}]});
  if (p==="/api/model") return json(res,{data:[{id:"default",modelID:"outside-alias",type:"chat",name:"Fixture",providerID:"fixture",enabled:true},{id:"image",type:"image",providerID:"fixture",enabled:true}]});
  let m = /^\/api\/integration\/([^/]+)(?:\/connect\/(oauth|key)(?:\/([^/]+)(?:\/(complete))?)?)?$/.exec(p);
  if (m) {
    const [,id,kind,attempt,enter] = m;
    const methods = id==="openai" ? [{id:"chatgpt-token-sharing",type:"oauth",label:"Sign in with ChatGPT"},{type:"key"}] : [{id:"device",type:"oauth",label:"Login with GitHub Copilot"}];
    if (!kind) return json(res,{data:{id,name:id,methods,connections:[]}});
    if (kind==="key") return status(res,body.key==="fixture-key"?204:400);
    if (!attempt) {
      if (id==="github-copilot" && body.answer?.deploymentType !== "github.com") return status(res,400);
      const n="try_"+(signins.size+1);
      const denied = process.env.RELAY_MOCK_AUTH_REDIRECT === "1";
      signins.set(n,{poll:0,id});
      return json(res,{data:{attemptID:n,url:denied?"https://github.com.evil.example/login/device":oauthPaths[id],
        mode:"auto",paste:id==="openai",instructions:id==="github-copilot"?"Enter code: ABCD-EFGH":"Continue in your browser",time:{expires:Date.now()+60000}}});
    }
    const a=signins.get(attempt);
    if (!a||a.id!==id) return status(res,404);
    if (req.method==="DELETE") {signins.delete(attempt);return status(res,204);}
    if (enter) {a.poll=2;return status(res,204);}
    return json(res,{data:{status:++a.poll>=2?"complete":"pending"}});
  }
  if (p==="/api/session" && req.method==="GET") return json(res,{data:[...sessions.values()].map(s=>s.info)});
  if (p==="/api/session" && req.method==="POST") {
    const id="ses_"+(sessions.size+1);
    if (!body.permissions?.some(p=>p.action==="*"&&p.effect==="ask")||
        !body.permissions?.some(p=>p.action==="external_directory"&&p.effect==="deny") ||
        body.location?.directory !== workspace) return status(res,400);
    const info={id,title:body.title,time:{created:Date.now(),updated:Date.now()},location:{directory:workspace}};
    sessions.set(id,{info,messages:[]});return json(res,{data:info});
  }
  if (p==="/api/event") {
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    res.write("data: "+JSON.stringify({type:"server.connected",data:{}})+"\n\n");
    streams.add(res);res.on("close",()=>streams.delete(res));return;
  }
  m=/^\/api\/(experimental\/)?session\/([^/]+)(?:\/(.*))?$/.exec(p);
  if (!m) return status(res,404);
  const [,exp,id,op]=m;
  if (id==="ses_foreign") return json(res,{data:{id,location:{directory:"C:/Elsewhere"}}});
  const session=sessions.get(id);if (!session)return status(res,404);
  if (!op) return json(res,{data:session.info});
  if (op==="message") return json(res,{data:session.messages.slice().reverse()});
  if (op==="model") return status(res,body.model?.id==="default"&&body.model.providerID==="fixture"?204:400);
  if (exp && op==="wait") {
    const run=active.get(id);
    if (run){run.waiters.push(res);return;}
    return status(res,204);
  }
  if (op==="interrupt") return json(res,{interrupted:complete(id,"interrupted")});
  if (op==="prompt") {
    const i=session.messages.length;
    session.messages.push({id:"msg_"+i+"u",text:body.text,type:"user",time:{created:Date.now()}});
    const messageID="msg_"+i+"a";
    active.set(id,{waiters:[]});
    json(res,{data:{accepted:true}});
    if(body.text.includes("permission")){
      setTimeout(()=>event("permission.asked",{id:"perm_test",sessionID:id,action:"shell",resources:["echo harmless fixture"]}),30);
    }else if(!body.text.includes("hold")){
      setTimeout(()=>{
        event("session.text.delta",{sessionID:"ses_foreign",assistantMessageID:"msg_foreign",delta:"foreign data"});
        event("session.text.delta",{sessionID:id,assistantMessageID:messageID,delta:"fixture"});
        session.messages.push({id:messageID,type:"assistant",content:[{type:"text",text:"fixture"}],time:{created:Date.now()}});
        complete(id,"succeeded");
      },35);
    }
    return;
  }
  if(op==="permission/perm_test/reply"){
    if(body.decision!=="reject")return status(res,400);
    status(res,204);complete(id,"interrupted");return;
  }
  status(res,404);
});
http.listen(0,"127.0.0.1",()=>{port=http.address().port;console.log("http://127.0.0.1:"+port);});

