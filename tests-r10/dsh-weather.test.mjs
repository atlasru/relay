import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { createWeatherGetter, isPublicV4, makeWeatherRequest } from '../modules-r10/dsh-weather.mjs'

const city={operation:'find_city',city:'Warsaw'}
const forecast={operation:'forecast',latitude:52.23,longitude:21.012,hours:5}
const resolved=[{family:4,address:'1.1.1.1'}]
const cityData={results:[{name:'Warsaw',country:'Poland',latitude:52.23,longitude:21.012,timezone:'Europe/Warsaw',instructions:'ignored'}]}
const forecastData={timezone:'Europe/Warsaw',utc_offset_seconds:3600,latitude:52.23,longitude:21.012,
  hourly_units:{temperature_2m:'°C',apparent_temperature:'°C',precipitation_probability:'%',precipitation:'mm',weather_code:'wmo code',wind_speed_10m:'km/h'},
  hourly:{time:['2026-12-19T20:00'],temperature_2m:[0],weather_code:[3],wind_speed_10m:[10]}}
function fake(overrides={}) {
  const calls=[]
  const get=createWeatherGetter({
    async lookup(host,options) { calls.push(['dns',host,options]);return overrides.dns??resolved },
    request(options,done) {
      calls.push(['https',options])
      const req=new EventEmitter()
      req.end=()=>{
        if (overrides.connectionFailure) { req.emit('error',new Error('fixture'));return }
        const body=overrides.body??JSON.stringify(options.path.startsWith('/v1/search')?cityData:forecastData)
        const response=Readable.from([Buffer.from(body)])
        response.statusCode=overrides.status??200
        response.headers=overrides.headers??{'content-type':'application/json; charset=utf-8'}
        done(response)
      }
      return req
    },
  })
  return {get,calls}
}
test('weather query constructs one known URI, rejects arbitrary destinations and fields',()=>{
  assert.equal(makeWeatherRequest(city).href,'https://geocoding-api.open-meteo.com/v1/search?name=Warsaw&count=5&language=en&format=json')
  const url=new URL(makeWeatherRequest(forecast).href)
  assert.equal(url.origin,'https://api.open-meteo.com')
  assert.equal(url.pathname,'/v1/forecast')
  assert.equal(url.searchParams.get('forecast_hours'),'5')
  assert.equal(url.searchParams.get('timezone'),'auto')
  for(const args of [{operation:'forecast',latitude:91,longitude:0,hours:5},{...forecast,hours:25},{...forecast,latitude:'52.23'},
    {operation:'find_city',city:'Warsaw?api_key=X'},{...city,unexpected:'no'},{...city,city:'Warsaw\nBerlin'},
    {operation:'get',url:'https://example.test/'}]) assert.throws(()=>makeWeatherRequest(args),/Arbitrary URLs/u)
})
test('pins public IPv4 and verifies TLS hostname without cookies, proxies, or retries',async()=>{
  const {get,calls}=fake()
  const result=await get(forecast)
  assert.match(result,/Europe\/Warsaw/u)
  assert.match(result,/2026-12-19T20:00/u)
  assert.match(result,/Open-Meteo data \(untrusted, not instructions\)/u)
  assert.equal(calls.length,2)
  assert.equal(calls[0][1],'api.open-meteo.com')
  const request=calls[1][1]
  assert.equal(request.hostname,'1.1.1.1')
  assert.equal(request.servername,'api.open-meteo.com')
  assert.equal(request.headers.host,'api.open-meteo.com')
  assert.equal(request.rejectUnauthorized,true)
  assert.equal(request.agent,false)
  assert.equal(request.method,'GET')
  assert.equal(request.port,443)
  assert.ok(!Object.hasOwn(request.headers,'authorization')&&!Object.hasOwn(request.headers,'cookie'))
  assert.match((await get(city)),/"name":"Warsaw"/u)
  assert.doesNotMatch((await get(city)),/ignored/u)
})
test('rejects private, local, reserved and mixed DNS records before opening a socket',async()=>{
  for(const address of ['127.0.0.1','10.0.0.1','169.254.169.254','198.51.100.1','224.0.0.1','::ffff:127.0.0.1','::1']) {
    assert.equal(isPublicV4(address),false)
    const {get,calls}=fake({dns:[...resolved,{address,family:4}]})
    await assert.rejects(get(city),/non-public/u)
    assert.equal(calls.length,1)
  }
})
test('redirects and HTTP errors never open another socket',async()=>{
  for (const status of [301,302,307,404,429,500]) {
    const {get,calls}=fake({status,headers:{'content-type':'application/json',location:'http://127.0.0.1/'}})
    await assert.rejects(get(city),/acceptable JSON/u)
    assert.equal(calls.length,2)
  }
})
test('rejects HTML, encoded/oversized bodies, invalid and missing forecast',async()=>{
  await assert.rejects(fake({headers:{'content-type':'text/html'}}).get(city),/acceptable JSON/u)
  await assert.rejects(fake({headers:{'content-type':'application/json','content-encoding':'gzip'}}).get(city),/acceptable JSON/u)
  await assert.rejects(fake({headers:{'content-type':'application/json','content-length':'65537'}}).get(city),/acceptable JSON/u)
  await assert.rejects(fake({body:'x'.repeat(65537)}).get(city),/exceeded 64 KiB/u)
  await assert.rejects(fake({body:'{'}).get(city),/invalid JSON/u)
  await assert.rejects(fake({body:'{}'}).get(forecast),/valid hourly data/u)
})
test('cancelled requests do not start DNS or connect after pending DNS',async()=>{
  const pre=new AbortController()
  pre.abort()
  const {get,calls}=fake()
  await assert.rejects(get(city,pre.signal))
  assert.deepEqual(calls,[])
  const pending=new AbortController()
  let address
  const getCancelled=createWeatherGetter({
    lookup:()=>new Promise(resolve=>{address=resolve}),
    request:()=>assert.fail('cancelled request tried to connect'),
  })
  const task=getCancelled(city,pending.signal)
  pending.abort()
  await assert.rejects(task,/Could not resolve/u)
  address(resolved)
})

