import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtemp,writeFile,readFile,rm,realpath} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,relative,sep} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {openCodeEngineForTest} from '../modules-r13/opencode.mjs'

test('actual OpenCode adapter selects only advertised native variant and confirms it before prompting',async t=>{
  const parent=await realpath(tmpdir()),dir=await mkdtemp(join(parent,'relay-variant-qa-'))
  t.after(async()=>{if(relative(parent,dir).startsWith('relay-variant-qa-')&&!relative(parent,dir).includes(sep))await rm(dir,{recursive:true,force:true})})
  const script=join(dir,'fixture.cjs'),log=join(dir,'requests.jsonl')
  await writeFile(script,`const http=require('node:http'),fs=require('node:fs');
  const log=${JSON.stringify(log)},rows=new Map();let seq=0,port;
  const deny=[{action:'*',resource:'*',effect:'deny'}];
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1'),p=url.pathname;
    if(req.headers.authorization!=='Basic '+Buffer.from('opencode:'+process.env.OPENCODE_PASSWORD).toString('base64')){res.writeHead(401);return res.end()}
    let body='';for await(const c of req)body+=c;const b=body?JSON.parse(body):{};
    fs.appendFileSync(log,JSON.stringify({method:req.method,path:p,body:b})+'\\n');
    const send=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data))};
    const empty=()=>{res.writeHead(204);res.end()};
    if(p==='/api/info')return send({version:'2.6.3',pid:process.pid,urls:['http://127.0.0.1:'+port]});
    if(p==='/api/location')return send({data:{directory:process.cwd()}});
    if(p.startsWith('/api/integration/'))return send({data:{methods:[{type:'oauth',id:'fixture',label:'Fixture'}],connections:[]}});
    if(p==='/api/provider')return send({data:[{id:'p',name:'Fixture provider'}]});
    if(p==='/api/model')return send({data:[{id:'m',providerID:'p',type:'chat',name:'Fixture model',variants:[{id:'xhigh',headers:{secret:'do-not-expose'}},{id:'persistent'},{id:'unconfirmed'}],experimental:{defaultVariant:'xhigh'}}]});
    if(p==='/api/session'&&req.method==='POST'){const id='ses-'+(++seq);const row={id,title:b.title??'Fixture session',location:b.location,permissions:b.permissions,time:{updated:1},model:{providerID:'p',id:'m'}};rows.set(id,row);return send({data:row});}
    if(p==='/api/event'){res.writeHead(200,{'content-type':'text/event-stream'});return res.end('data: '+JSON.stringify({type:'noop',data:{}})+'\\n\\n')}
    const wait=/^\\/api\\/experimental\\/session\\/([^/]+)\\/wait$/.exec(p);if(wait)return empty();
    const m=/^\\/api\\/session\\/([^/]+)(?:\\/(model|prompt|message|interrupt))?$/.exec(p);
    if(m){const row=rows.get(m[1]);if(!row)return send({},404);
      if(m[2]==='model'){if(b.model.variant!=='unconfirmed')row.model=b.model;return empty()}
      if(m[2]==='prompt'){if(JSON.stringify(row.permissions)!==JSON.stringify(deny))return send({},403);return empty()}
      if(m[2]==='message')return send({data:[]}); if(m[2]==='interrupt')return empty();
      if(req.method==='PATCH'){row.permissions=b.permissions;return empty()}return send({data:row});}
    return send({},404);
  });server.listen(0,'127.0.0.1',()=>{port=server.address().port;console.log('http://127.0.0.1:'+port)});
  `)
  const events=[],engine=openCodeEngineForTest({stateDir:join(dir,'state'),baseDir:dir,emit:e=>events.push(e)},{exe:process.execPath,prefixArgs:[script]})
  t.after(()=>engine.close())
  assert.equal((await engine.call('start')).status,'ready')
  const catalog=await engine.call('providers'),m=catalog.find(g=>g.id==='p').models[0]
  assert.deepEqual(m.variants,[{id:'xhigh'},{id:'persistent'},{id:'unconfirmed'}]);assert.doesNotMatch(JSON.stringify(catalog),/do-not-expose/)
  const sessionID=(await engine.call('newSession',{mode:'chat'})).id
  const rows=async()=>(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse)
  const prompt=(variant)=>engine.call('prompt',{sessionID,text:'synthetic',model:{providerID:'p',modelID:'m',variant}})
  await assert.rejects(prompt('unsupported'),/does not advertise/)
  assert.equal((await rows()).filter(r=>r.path.endsWith('/prompt')).length,0)
  await assert.rejects(prompt('unconfirmed'),/did not confirm/)
  assert.equal((await rows()).filter(r=>r.path.endsWith('/prompt')).length,0)
  assert.equal((await prompt('persistent')).accepted,true)
  for(let i=0;i<100&&!events.some(e=>e.type==='idle'&&e.data.sessionID===sessionID);i++)await delay(20)
  assert.ok(events.some(e=>e.type==='idle'&&e.data.sessionID===sessionID))
  const logRows=await rows(),calls=logRows.filter(r=>r.path.endsWith('/prompt'))
  assert.equal(calls.length,1)
  const at=logRows.findIndex(r=>r.path.endsWith('/model')&&r.body.model?.variant==='persistent');assert.ok(at>=0)
  assert.ok(logRows.slice(at+1,logRows.indexOf(calls[0])).some(r=>r.method==='GET'&&r.path===`/api/session/${sessionID}`))
  assert.ok(!events.some(e=>e.type==='error'))
  await engine.close()
})
