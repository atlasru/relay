import assert from 'node:assert/strict';
import test from 'node:test';
import {asProviders} from '../ui-r13/model.mjs';
import {effortMetadata,effortOptions,effortPayload,createEffortState,inferenceProgress} from '../ui-r13/effort.mjs';
const dsh={id:'m',providerID:'p',reasoning:{efforts:[{id:'low',name:'Low'},{id:'high',name:'High'},{id:'max',name:'Max'},{id:'high',name:'duplicate'},{id:'invalid\n',name:'bad'}],defaultEffort:'high'},body:{token:'not forwarded'}};
const oc={id:'n',providerID:'p',variants:[{id:'high',headers:{secret:'ignored'}},{id:'persistent'},{id:'ultra'}],defaultVariant:'high'};
const local={id:'g',providerID:'local',inferenceProfiles:['standard','persistent','invented']};
test('sanitized model rows preserve only declared effort IDs, never provider configuration',()=>{
  const models=asProviders([{id:'p',name:'provider',models:[dsh,oc]}])[0].models;
  assert.deepEqual(models[0].reasoning,{efforts:[{id:'low',name:'Low'},{id:'high',name:'High'},{id:'max',name:'Max'}],defaultEffort:'high'});
  assert.deepEqual(models[1].variants,[{id:'high'},{id:'persistent'},{id:'ultra'}]);
  assert.equal(models[1].defaultVariant,'high');assert.doesNotMatch(JSON.stringify(models),/secret|ignored|body|token/);
  assert.deepEqual(effortMetadata(local).inferenceProfiles,['standard','persistent']);
});
test('native DSH, OpenCode and local route their exact fields; unknown persistent rejected',()=>{
  assert.equal(effortOptions('dsh',dsh).persistent,null);
  assert.deepEqual(effortPayload('dsh',dsh,'max'),{reasoningEffort:'max'});
  assert.deepEqual(effortPayload('dsh',dsh,null),{reasoningEffort:'high'});
  assert.deepEqual(effortPayload('dsh',dsh,undefined),{});
  assert.throws(()=>effortPayload('dsh',dsh,'persistent'),/no longer available/);
  assert.deepEqual(effortPayload('opencode',oc,'persistent'),{variant:'persistent'});
  assert.deepEqual(effortPayload('opencode',oc,null),{variant:'high'});
  assert.deepEqual(effortPayload('local',local,'persistent'),{inferenceProfile:'persistent'});
  assert.equal(effortOptions('local',local).persistent.experimental,true);
  assert.throws(()=>effortPayload('local',{...local,inferenceProfiles:['standard']},'persistent'));
});
test('state only applies to exact model and current engine; stale explicit choice is rejected',()=>{
  const s=createEffortState();s.observe('opencode',oc);s.choose('opencode',oc,'persistent');
  assert.equal(s.get('opencode',oc),'persistent');
  const stale={...oc,variants:[{id:'high'}]};assert.equal(s.observe('opencode',stale),'persistent');
  assert.throws(()=>effortPayload('opencode',stale,s.get('opencode',stale)));
  s.choose('opencode',stale,null);assert.deepEqual(effortPayload('opencode',stale,s.get('opencode',stale)),{variant:'high'});
  s.observe('dsh',dsh);assert.equal(s.get('dsh',dsh),undefined);assert.equal(s.get('opencode',oc),undefined);
});
test('local progress never accepts arbitrary text, invalid counts or unknown stage',()=>{
  assert.equal(inferenceProgress({profile:'persistent',maxPasses:4,started:2,completed:1,stage:'candidate-b'}).label,'Persistent 1/4 · Second candidate');
  assert.equal(inferenceProgress({profile:'persistent',maxPasses:4,started:10,completed:7,stage:'candidate-b'}),null);
  assert.equal(inferenceProgress({profile:'persistent',maxPasses:4,started:2,completed:1,stage:'fake text'}),null);
});
