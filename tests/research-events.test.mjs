import test from 'node:test';
import assert from 'node:assert/strict';
import {parseExperiments,newExperimentOptions} from '../dist/research/assets/methods.mjs';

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

test('experiments and run events persist in browser storage',async t=>{
  const values=new Map();
  globalThis.localStorage={getItem:key=>values.get(key) ?? null,setItem:(key,value)=>values.set(key,String(value))};
  t.after(()=>{delete globalThis.localStorage});
  const {loadExperiments,saveExperiments,appendEvents,readEvents}=await import('../dist/research/assets/storage.mjs');

  assert.equal(loadExperiments().filter(item=>item.enabled).length,4);
  assert.deepEqual(parseExperiments(loadExperiments()),loadExperiments());
  const saved=saveExperiments([{id:'signs',name:'Signs'}]);
  assert.deepEqual(loadExperiments(),saved);
  assert.throws(()=>saveExperiments([{name:''}]),/needs a name/);
  assert.deepEqual(loadExperiments(),saved);
  saveExperiments([]);
  assert.deepEqual(loadExperiments(),[]);

  assert.deepEqual(readEvents(),[]);
  for (let index=0;index<30;index++) appendEvents([{type:'run.started',runId:'a'+index},{type:'run.finished',runId:'a'+index}]);
  const events=readEvents();
  assert.equal(events.length,50);
  assert.equal(events.at(-1).sequence,60);
  assert.equal(events.at(-1).runId,'a29');
});
