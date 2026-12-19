import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { Readable } from 'node:stream'
import { createServer } from 'node:http'
import { basename, dirname, join, relative } from 'node:path'
import { lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { DshEngine } from '../modules-r6/dsh.mjs'
import { createWeatherGetter } from '../modules-r6/dsh-weather.mjs'

const packageDir=dirname(import.meta.dirname)
const baseDir=dirname(packageDir)
const stateDir=await mkdtemp(join(import.meta.dirname,'dsh-state-fixture-'))
const workspace=await realpath(await mkdtemp(join(import.meta.dirname,'dsh-project-fixture-')))
const output=join(workspace,'forecast.md')
const fixtureEvents=[], requests=[], errors=[]
const expectedTools=['relay_list_files','relay_read_file','relay_create_file','relay_edit_file','relay_weather_get'].sort()
const weatherConnections=[]
const forecast={
  timezone:'Europe/Warsaw',utc_offset_seconds:3600,latitude:52.23,longitude:21.012,
  hourly_units:{temperature_2m:'°C',apparent_temperature:'°C',precipitation_probability:'%',precipitation:'mm',weather_code:'wmo code',wind_speed_10m:'km/h'},
  hourly:{time:['2026-12-19T20:00','2026-12-19T21:00','2026-12-19T22:00','2026-12-19T23:00','2026-12-20T00:00'],
    temperature_2m:[0,1,1,0,-1],apparent_temperature:[-3,-2,-2,-3,-4],
    precipitation_probability:[10,10,5,0,0],precipitation:[0,0,0,0,0],weather_code:[3,3,3,2,2],wind_speed_10m:[8,9,10,8,7]},
}
const findCity=['relay_weather_get',{operation:'find_city',city:'Warsaw'}]
const getForecast=['relay_weather_get',{operation:'forecast',latitude:52.23,longitude:21.012,hours:5}]
const projectWeather=createWeatherGetter({
  async lookup(host,options) {
    assert.ok(['api.open-meteo.com','geocoding-api.open-meteo.com'].includes(host))
    assert.equal(options.family,4)
    weatherConnections.push(['resolve',host])
    return [{address:'1.1.1.1',family:4}]
  },
  request(options,onResponse) {
    weatherConnections.push(['connect',options.path])
    assert.equal(options.hostname,'1.1.1.1')
    assert.equal(options.rejectUnauthorized,true)
    assert.equal(options.headers.host,options.servername)
    assert.equal(options.headers.authorization,undefined)
    assert.equal(options.headers.cookie,undefined)
    const req=new EventEmitter()
    req.end=()=>{
      const data=options.path.startsWith('/v1/search?')
        ? {results:[{name:'Warsaw',country:'Poland',latitude:52.23,longitude:21.012,timezone:'Europe/Warsaw'}]} : forecast
      const response=Readable.from([Buffer.from(JSON.stringify(data))])
      response.statusCode=200; response.headers={'content-type':'application/json'}
      onResponse(response)
    }
    return req
  },
})
const specs={
  CREATE:['relay_create_file',{path:'forecast.md',text:'# Forecast fixture\nNo live weather was checked.\n'}],
  EDIT:['relay_edit_file',{path:'forecast.md',oldText:'No live weather was checked.',newText:'Offline fixture only.'}],
  READ:['relay_read_file',{path:'forecast.md'}],
  LIST:['relay_list_files',{path:'.'}],
  REJECT:['relay_create_file',{path:'rejected.md',text:'not approved'}],
  STALE:['relay_edit_file',{path:'forecast.md',oldText:'Offline fixture only.',newText:'incorrect override'}],
  OUTSIDE:['relay_read_file',{path:'../never-read-fixture.md'}],
  CANCEL:['relay_create_file',{path:'cancelled.md',text:'not approved'}],
  WEATHERDENY:findCity,
  OVERSIZE:['relay_create_file',{path:'large.md',text:'a'.repeat(4097)}],
}
const quote=value=>JSON.stringify(value).slice(0,2000)
const fixture=createServer(async (req,res)=>{
  try {
    assert.equal(req.url,'/v1/chat/completions')
    assert.equal(req.headers.authorization,'Bearer project-fixture-key')
    let raw=''
    for await(const part of req) { raw+=part; if(raw.length>900_000) throw Error('fixture request too big') }
    const input=JSON.parse(raw)
    assert.equal(input.model,'r6-fixture')
    const userAt=input.messages.findLastIndex(msg=>msg.role==='user'&&/R6_[A-Z]+/u.test(quote(msg.content)))
    const op=quote(input.messages[userAt]?.content).match(/R6_([A-Z]+)/u)?.[1]
    assert.ok(op)
    const tools=(input.tools??[]).map(t=>t.function?.name).sort()
    const results=input.messages.slice(userAt+1).filter(msg=>msg.role==='tool')
    const priorResult=results.at(-1)
    requests.push({op,tools,result:priorResult?.content})
    assert.deepEqual(tools,op==='CHAT' ? [] : expectedTools)
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
    const chunk=(delta,finish_reason=null)=>'data: '+JSON.stringify({id:'s',object:'chat.completion.chunk',created:1,model:'r6-fixture',choices:[{index:0,delta,finish_reason}]})+'\n\n'
    let out=chunk({role:'assistant'})
    const action=op==='WEATHERCASE' && results.length<3
      ? [findCity,getForecast,['relay_create_file',{path:'public-weather.md',text:'# Warsaw weather, synthetic fixture\nEurope/Warsaw, 20:00: 0°C\nSource: Open-Meteo\n'}]][results.length]
      : !priorResult ? specs[op] : undefined
    if (op==='WEATHERCASE' && results.length===1) assert.match(quote(priorResult.content),/Warsaw/u)
    if (op==='WEATHERCASE' && results.length===2) assert.match(quote(priorResult.content),/2026-12-19T20:00/u)
    if(action) {
      const [name,args]=action
      out+=chunk({tool_calls:[{index:0,id:'call_'+op.toLowerCase()+'_'+results.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]})+chunk({},'tool_calls')
    } else {
      out+=chunk({content:'fixture '+op.toLowerCase()+' complete'})+chunk({},'stop')
    }
    out+='data: '+JSON.stringify({id:'s',object:'chat.completion.chunk',created:1,model:'r6-fixture',choices:[],usage:{
      prompt_tokens:30,completion_tokens:10,total_tokens:40,prompt_tokens_details:{cached_tokens:5},completion_tokens_details:{reasoning_tokens:2},
    }})+'\n\ndata: [DONE]\n\n'
    res.end(out)
  } catch(error) {
    errors.push(String(error?.stack??error))
    if(!res.headersSent) res.writeHead(422)
    res.end()
  }
})
fixture.listen(0,'127.0.0.1')
await once(fixture,'listening')

function engine() {
  return new DshEngine({baseDir,stateDir,projectWeather,emit(event) {
    fixtureEvents.push(event)
    if(event.type==='error') console.error('Host event:',event.data.message)
    if(event.type==='permission') console.log('permission:',event.data.action)
    if(event.type==='tool') console.log('tool status:',event.data.action,event.data.status)
  }})
}
let relay=engine()
const modelID='r6-fixture'
let model
async function watch(type,id,start=0) {
  const deadline=Date.now()+25_000
  while(Date.now()<deadline) {
    const found=fixtureEvents.slice(start).find(event=>event.type===type && event.data.sessionID===id)
    if(found) return found.data
    if(errors.length) throw Error(errors.join('\n'))
    await new Promise(resolve=>setTimeout(resolve,35))
  }
  throw Error('No '+type+' event; recent fixture requests '+quote(requests.slice(-2))+'; recent events '+quote(fixtureEvents.slice(-6)))
}
async function prompt(id,op,wantPermission=false) {
  const start=fixtureEvents.length
  assert.equal((await relay.call('prompt',{sessionID:id,text:'R6_'+op,model})).accepted,true)
  const permission=wantPermission ? await watch('permission',id,start) : undefined
  return {permission,start,idle:()=>watch('idle',id,start)}
}
try {
  assert.equal((await relay.call('start')).status,'ready')
  const saved=await relay.call('saveProvider',{name:'R6 loopback fixture',baseURL:'http://127.0.0.1:'+fixture.address().port+'/v1',
    modelID,apiKey:'project-fixture-key'})
  model={providerID:saved.id,modelID}
  const chat=await relay.call('newSession',{title:'chat fixture'})
  assert.equal(chat.mode,'chat')
  await (await prompt(chat.id,'CHAT')).idle()
  const chatHistory=await relay.call('messages',{sessionID:chat.id})
  assert.equal(chatHistory.at(-1)?.text,'fixture chat complete')
  const chatUsage=await relay.call('usage',{sessionID:chat.id})
  console.log('chat usage:',quote(chatUsage),'message usage:',quote(chatHistory.at(-1)?.usage))
  const project=await relay.call('newSession',{title:'project fixture',mode:'project',workspace})
  assert.equal(project.workspace,workspace)
  assert.equal(project.workspaceGranted,true)
  const {permission,idle}=await prompt(project.id,'CREATE',true)
  assert.ok(permission.detail.includes(output))
  await assert.rejects(lstat(output),{code:'ENOENT'})
  const decision={sessionID:project.id,requestID:permission.requestID,decision:'once'}
  assert.equal((await relay.call('permission',decision)).accepted,false)
  assert.equal((await relay.call('permission',{...decision,sessionID:chat.id,nativeApproved:true})).accepted,false)
  assert.equal((await relay.call('permission',{...decision,nativeApproved:true})).accepted,true)
  await idle()
  assert.equal((await relay.call('permission',{...decision,nativeApproved:true})).accepted,false)
  assert.equal(await readFile(output,'utf8'),'# Forecast fixture\nNo live weather was checked.\n')
  await (await prompt(project.id,'LIST')).idle()
  assert.match(requests.findLast(x=>x.op==='LIST').result,/forecast\.md/u)
  await (await prompt(project.id,'READ')).idle()
  assert.match(requests.findLast(x=>x.op==='READ').result,/No live weather was checked\./u)
  const edit=await prompt(project.id,'EDIT',true)
  assert.ok(edit.permission.detail.includes('Offline fixture only.'))
  assert.equal((await relay.call('permission',{sessionID:project.id,requestID:edit.permission.requestID,decision:'once',nativeApproved:true})).accepted,true)
  await edit.idle()
  assert.equal(await readFile(output,'utf8'),'# Forecast fixture\nOffline fixture only.\n')
  const rejected=await prompt(project.id,'REJECT',true)
  assert.equal((await relay.call('permission',{sessionID:project.id,requestID:rejected.permission.requestID,decision:'reject'})).accepted,true)
  await rejected.idle()
  await assert.rejects(lstat(join(workspace,'rejected.md')),{code:'ENOENT'})
  const stale=await prompt(project.id,'STALE',true)
  await writeFile(output,'# Externally changed test preimage\n')
  assert.equal((await relay.call('permission',{sessionID:project.id,requestID:stale.permission.requestID,decision:'once',nativeApproved:true})).accepted,true)
  await stale.idle()
  assert.equal(await readFile(output,'utf8'),'# Externally changed test preimage\n')
  assert.match(requests.findLast(x=>x.op==='STALE').result,/changed after preview/u)
  await (await prompt(project.id,'OUTSIDE')).idle()
  assert.match(requests.findLast(x=>x.op==='OUTSIDE').result,/relative path/u)
  const cancelled=await prompt(project.id,'CANCEL',true)
  assert.equal((await relay.call('abort',{sessionID:project.id})).aborted,true)
  assert.equal((await relay.call('permission',{sessionID:project.id,requestID:cancelled.permission.requestID,decision:'once',nativeApproved:true})).accepted,false)
  await assert.rejects(lstat(join(workspace,'cancelled.md')),{code:'ENOENT'})
  const oversized=await prompt(project.id,'OVERSIZE')
  await oversized.idle()
  await assert.rejects(lstat(join(workspace,'large.md')),{code:'ENOENT'})
  assert.ok(!fixtureEvents.slice(oversized.start).some(e=>e.type==='permission'))
  assert.match(requests.findLast(x=>x.op==='OVERSIZE').result,/too large to show for approval/u)

  const denied=await prompt(project.id,'WEATHERDENY',true)
  assert.match(denied.permission.detail,/https:\/\/geocoding-api\.open-meteo\.com\/v1\/search\?name=Warsaw/u)
  assert.deepEqual(weatherConnections,[])
  assert.equal((await relay.call('permission',{sessionID:project.id,requestID:denied.permission.requestID,decision:'reject'})).accepted,true)
  await denied.idle()
  assert.deepEqual(weatherConnections,[])

  const weather=await prompt(project.id,'WEATHERCASE',true)
  assert.deepEqual(weatherConnections,[])
  const approve=async permission=>assert.equal((await relay.call('permission',
    {sessionID:project.id,requestID:permission.requestID,decision:'once',nativeApproved:true})).accepted,true)
  const nextAfter=current=>watch('permission',project.id,fixtureEvents.findIndex(e=>e.data?.requestID===current.requestID)+1)
  await approve(weather.permission)
  const forecastApproval=await nextAfter(weather.permission)
  assert.match(forecastApproval.detail,/forecast_hours=5&timezone=auto/u)
  assert.equal(weatherConnections.length,2)
  await approve(forecastApproval)
  const fileApproval=await nextAfter(forecastApproval)
  assert.match(fileApproval.detail,/public-weather\.md/u)
  await assert.rejects(lstat(join(workspace,'public-weather.md')),{code:'ENOENT'})
  await approve(fileApproval)
  await weather.idle()
  assert.match(await readFile(join(workspace,'public-weather.md'),'utf8'),/Europe\/Warsaw, 20:00: 0°C/u)
  assert.equal(weatherConnections.length,4)
  const usage=await relay.call('usage',{sessionID:project.id})
  console.log('project usage:',quote(usage))
  assert.equal(chatUsage.state,'reported')
  assert.ok(usage.inputTokens > chatUsage.inputTokens)
  assert.ok(usage.outputTokens > chatUsage.outputTokens)
  assert.equal(Object.hasOwn(usage,'costUsd'),false)
  await relay.close()
  relay=engine()
  const listings=await relay.call('sessions')
  assert.equal(listings.find(s=>s.id===chat.id).mode,'chat')
  const persisted=listings.find(s=>s.id===project.id)
  assert.equal(persisted.mode,'project')
  assert.equal(persisted.workspaceGranted,false)
  await assert.rejects(relay.call('prompt',{sessionID:project.id,text:'R6_READ',model}),/Pick the original project folder/u)
  await assert.rejects(relay.call('bindWorkspace',{sessionID:project.id,workspace:stateDir}),/original folder/u)
  assert.equal((await relay.call('bindWorkspace',{sessionID:project.id,workspace})).workspaceGranted,true)
  await (await prompt(project.id,'READ')).idle()
  assert.match(requests.findLast(x=>x.op==='READ').result,/Externally changed test preimage/u)
  assert.deepEqual(errors,[])
  assert.deepEqual(fixtureEvents.filter(x=>x.type==='error'),[])
  console.log('PASS actual DSH no-tools chat, scoped project read/list/create/edit, complete/oversize review, native proof/reject/replay, stale-write refusal, scoped path denial, Stop/restart/regrant, actual token usage, fixture weather consent → forecast → file')
} catch(error) {
  console.error(error)
  if(errors.length) console.error(errors)
  console.error('recent requests:',quote(requests.slice(-4)))
  process.exitCode=1
} finally {
  await relay.close().catch(error=>{console.error(error);process.exitCode=1})
  fixture.closeAllConnections()
  fixture.close()
  for (const dir of [stateDir,workspace]) {
    const child=relative(import.meta.dirname,dir)
    if (child===basename(dir) && /^dsh-(state|project)-fixture-[a-zA-Z0-9]{6}$/u.test(child))
      await rm(dir,{recursive:true,force:true})
  }
}

