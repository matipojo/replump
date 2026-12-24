import test from 'node:test';
import assert from 'node:assert/strict';
import {cacheMode,cacheRequest,cacheUsage,cacheSavings} from '../dist/prompt-cache.mjs';

const messages=[
  {role:'system',content:'System prompt'},
  {role:'user',content:[{type:'text',text:'Original image'},{type:'image_url',image_url:{url:'data:image/png;base64,example'}}]}
];
const tools=[{type:'function',function:{name:'measure'}}];
test('Gemini uses implicit caching and one sticky ID with identical prefix for each tool round',()=>{
  const model='google/gemini-3-flash-preview',id='one-run';
  const a=cacheRequest(model,id,messages,tools);
  const b=cacheRequest(model,id,[...messages,{role:'assistant',content:'Tool call'},{role:'tool',content:'Measurement'}],tools);
  assert.equal(a.session_id,b.session_id);
  assert.equal(a.model,b.model);
  assert.deepEqual(a.messages,b.messages.slice(0,a.messages.length));
  assert.deepEqual(a.tools,b.tools);
  assert(!('cache_control' in a));
  assert.equal(cacheMode(model),'implicit');
  assert.notEqual(cacheRequest(model,'next-run',messages,tools).session_id,a.session_id);
});
test('Claude advances cache breakpoints via top-level cache_control',()=>{
  const a=cacheRequest('anthropic/claude-sonnet-4.5','one-run',messages,tools);
  assert.deepEqual(a.cache_control,{type:'ephemeral'});
  assert.deepEqual(a.messages,messages);
});
test('supported Qwen uses a stable content breakpoint without mutating the history',()=>{
  const before=JSON.stringify(messages);
  const a=cacheRequest('qwen/qwen3.6-plus','one-run',messages,tools);
  const b=cacheRequest('qwen/qwen3.6-plus','one-run',[...messages,{role:'assistant',content:'Response'}],tools);
  assert.deepEqual(a.messages[1].content.at(-1).cache_control,{type:'ephemeral'});
  assert.deepEqual(a.messages,b.messages.slice(0,2));
  assert.equal(JSON.stringify(messages),before);
  assert.equal(cacheMode('qwen/qwen3.5-plus-02-15'),'implicit');
});
test('usage accounting distinguishes missing metrics, hits, writes and actual billed cost',()=>{
  assert.equal(cacheUsage({}).read,null);
  assert.equal(cacheUsage({prompt_tokens:1000,prompt_tokens_details:{cached_tokens:0}}).hitRate,0);
  const m=cacheUsage({prompt_tokens:1000,prompt_tokens_details:{cached_tokens:800,cache_write_tokens:100},cost:0.0012});
  assert.deepEqual(m,{input:1000,read:800,write:100,cost:0.0012,hitRate:80});
  const p={prompt:'0.000003',input_cache_read:'0.0000003',input_cache_write:'0.00000375'};
  assert(Math.abs(cacheSavings(m,p,'anthropic/claude-sonnet-4.5')-0.002085)<1e-12);
  assert(cacheSavings({...m,read:0},p,'anthropic/claude-sonnet-4.5')<0);
  assert.equal(cacheSavings(m,{},'anthropic/claude-sonnet-4.5'),null);
  assert.equal(cacheSavings(m,p,'google/gemini-3-flash-preview'),null);
});
