import { test } from 'node:test'
import assert from 'node:assert/strict'
import { officialDshAuthorizationUrl, customDshEndpoint } from '../modules/dsh.mjs'

test('DSH accepts only the exact official DeepSeek sign-in endpoint', () => {
  const valid='https://platform.deepseek.com/dsh/authorize?state=synthetic-fixture';
  assert.equal(officialDshAuthorizationUrl(valid),valid);
  for(const s of [
    'http://platform.deepseek.com/dsh/authorize',
    'https://platform.deepseek.com:444/dsh/authorize',
    'https://platform.deepseek.com/dsh/authorize/other',
    'https://platform.deepseek.com/dsh/authorize#fixture',
    'https://platform.deepseek.com.example.invalid/dsh/authorize',
    'https://fixture@platform.deepseek.com/dsh/authorize',
    'https://example.invalid/dsh/authorize',
  ]) assert.throws(()=>officialDshAuthorizationUrl(s),/unrecognized authorization/);
});

test('custom model provider allows HTTPS APIs or explicit loopback and no URL credentials', () => {
  assert.equal(customDshEndpoint('https://models.example.invalid/v1/'),'https://models.example.invalid/v1');
  assert.equal(customDshEndpoint('http://127.0.0.1:8083/v1/'),'http://127.0.0.1:8083/v1');
  for(const s of [
    'http://models.example.invalid/v1',
    'http://127.0.0.1/v1',
    'http://127.0.0.2:8083/v1',
    'https://key@models.example.invalid/v1',
    'https://models.example.invalid/v1?token=fixture',
    'https://models.example.invalid/v1#fixture',
    'file:///path/device',
  ]) assert.throws(()=>customDshEndpoint(s),/Use an HTTPS provider URL/);
});
