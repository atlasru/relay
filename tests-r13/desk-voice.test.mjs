import {test} from 'node:test';
import assert from 'node:assert/strict';
import {insertTranscript} from '../ui-r13/desk-voice.mjs';
test('recognized speech is inserted at caret without overwriting the prior draft',()=>{
  assert.deepEqual(insertTranscript('черновик','покажи настройки',8,100),{draft:'черновик покажи настройки',caret:25,inserted:true});
  assert.deepEqual(insertTranscript('ab cd','inside',2,100),{draft:'ab inside cd',caret:9,inserted:true});
  assert.deepEqual(insertTranscript('hola, amigo','mundo',4,100),{draft:'hola mundo, amigo',caret:10,inserted:true});
});
test('control marks filtered, UTF-16 length bounded, and unrecognized input leaves draft as is',()=>{
  assert.equal(insertTranscript('a','\u202epad\u0000word',1,100).draft,'a pad word');
  assert.equal(insertTranscript('a','🐋🐋',1,4).draft,'a 🐋');
  assert.deepEqual(insertTranscript('full','test',4,4),{draft:'full',caret:4,inserted:false});
  assert.deepEqual(insertTranscript('draft',{},5,100),{draft:'draft',caret:5,inserted:false});
});
