import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizationUrl,attributionHeaders} from '../dist/openrouter.mjs';

test('OAuth requests name the new OpenRouter key and preserve the PKCE return URL',()=>{
  const callback='https://replump.mati-h.chatgpt.site/?state=random-state';
  const challenge='pkce-challenge';
  const url=authorizationUrl(callback,challenge);
  assert.equal(url.origin,'https://openrouter.ai');
  assert.equal(url.pathname,'/auth');
  assert.equal(url.searchParams.get('callback_url'),callback);
  assert.equal(url.searchParams.get('code_challenge'),challenge);
  assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  assert.equal(url.searchParams.get('key_label'),'RePlump');
});

test('attribution identifies the same RePlump app for browser and worker requests',()=>{
  assert.deepEqual(attributionHeaders,{
    'HTTP-Referer':'https://replump.mati-h.chatgpt.site',
    'X-OpenRouter-Title':'RePlump',
  });
});
