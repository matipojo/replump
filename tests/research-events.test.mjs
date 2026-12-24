import test from 'node:test';
import assert from 'node:assert/strict';
import {parseExperiments,newExperimentOptions} from '../research/methods.mjs';

test('experiment JSON accepts named minimal drafts, fills defaults and keeps stable IDs on round trip',()=>{
  const imported=parseExperiments({experiments:[
    {name:'  10 KB control  '},
    {id:'signs',name:'Signs',enabled:false,options:{includeDescription:true,preset:'text'}},
  ]});
  assert.equal(imported[0].name,'10 KB control');
  assert.equal(imported[0].enabled,true);
  assert.deepEqual(imported[0].options,newExperimentOptions);
  assert.deepEqual(parseExperiments(JSON.parse(JSON.stringify({experiments:imported}))),imported);
  assert.throws(()=>parseExperiments([{id:'dup',name:'A'},{id:'dup',name:'B'}]),/unique id/);
  assert.throws(()=>parseExperiments([{name:'typo',options:{thumbnailKB:10}}]),/unrecognized option/);
  assert.throws(()=>parseExperiments([{name:'missing prompt',options:{includeDescription:true,preset:'custom'}}]),/invalid/);
});

test('an owner can publish idempotent events and listen using SSE or a JSON cursor',async()=>{
  const {default:worker}=await import('../dist/server/index.js');
  const site='https://replump.example';
  const owner={'oai-authenticated-user-id':'owner-test','oai-authenticated-user-email':'owner@example.com'};
  const box=new Map();
  const db={
    prepare(sql) {
      const query=after=>({all:async()=>{
        const results=Array.from(box.values()).filter(row=>after===undefined || row.sequence>after);
        return {results:after===undefined?results.reverse():results};
      }});
      if (sql.startsWith('SELECT')) return {...query(),bind:after=>query(after)};
      return {bind:(id,event_json)=>({run:()=>{if (!box.has(id)) box.set(id,{sequence:box.size+1,created_at:'2026-12-24T00:00:00Z',event_json})}})};
    },
    batch:statements=>statements.forEach(statement=>statement.run()),
  };
  const env={DB:db,RESEARCH_OWNER_EMAIL:'owner@example.com'};
  const url=site+'/research/api/events';
  const event={id:'stop-once',type:'experiment.finished',runId:'run-a',experimentId:'signs',
    experimentName:'Sign crop test',completed:2,total:4,status:'stopped',pendingFaceReview:true};
  const post=events=>worker.fetch(new Request(url,{
    method:'POST',headers:{...owner,Origin:site,'Content-Type':'application/json'},body:JSON.stringify({events}),
  }),env);
  assert.equal((await post([event])).status,200);
  assert.equal((await post([event])).status,200);
  assert.equal((await post([{...event,completed:6}])).status,400);
  assert.equal((await worker.fetch(new Request(url),env)).status,401);
  const json=await worker.fetch(new Request(url+'?after=0',{headers:owner}),env);
  const {events}=await json.json();
  assert.equal(events.length,1);
  assert.equal(events[0].type,'experiment.finished');
  assert.equal(events[0].status,'stopped');
  assert.equal(events[0].pendingFaceReview,true);

  const stream=await worker.fetch(new Request(url+'?after=0',{headers:{...owner,Accept:'text/event-stream'}}),env);
  assert.match(stream.headers.get('content-type'),/text\/event-stream/);
  const reader=stream.body.getReader();
  try {
    const first=await reader.read();
    assert.match(new TextDecoder().decode(first.value),/connected/);
    const second=await reader.read();
    const text=new TextDecoder().decode(second.value);
    assert.match(text,/id: 1\nevent: experiment\.finished/);
    assert.match(text,/"experimentName":"Sign crop test"/);
  } finally {
    await reader.cancel();
  }
});
