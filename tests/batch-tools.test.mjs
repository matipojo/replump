import test from 'node:test';
import assert from 'node:assert/strict';
import {toolSpecs,executeTool,operationCount} from '../dist/batch-tools.mjs';

test('all measurement and crop tools declare bounded arrays',()=>{
  assert.equal(toolSpecs.length,6);
  for(const spec of toolSpecs.slice(1)){
    const parameters=spec.function.parameters;
    const [field]=parameters.required;
    assert.equal(parameters.properties[field].type,'array');
    assert(parameters.properties[field].maxItems>1);
    assert(parameters.properties[field].items.required.length>0);
  }
});
test('64 independent color samples are returned by one call in input order',async()=>{
  const points=Array.from({length:64},(_,i)=>({x:i,y:50}));
  const calls=[];
  const result=await executeTool('sample_colors',{points},async(name,point)=>{
    calls.push(name);
    return {text:{...point,hex:'#AABBCC'}};
  });
  assert.equal(operationCount('sample_colors',{points}),64);
  assert.equal(result.text.succeeded,64);
  assert.equal(result.text.results[63].index,64);
  assert.deepEqual(result.text.results.map(x=>x.x),points.map(x=>x.x));
  assert(calls.every(x=>x==='sample_color'));
  assert.equal(result.images.length,0);
});
test('crop previews return their own labeled images and per-item errors',async()=>{
  const crops=[{x:5,y:5,width:20,height:20},{x:95,y:95,width:20,height:20},{x:30,y:30,width:20,height:20}];
  const result=await executeTool('preview_crops',{crops},async(name,box)=>{
    assert.equal(name,'preview_crop');
    if(box.x+box.width>100)throw Error('Invalid rectangle');
    return {text:{box},image:'data:image/png;base64,'+box.x};
  });
  assert.equal(result.text.succeeded,2);
  assert.equal(result.text.failed,1);
  assert.equal(result.text.results[1].error,'Invalid rectangle');
  assert.deepEqual(result.images.map(x=>x.text.index),[1,3]);
  assert.deepEqual(result.images.map(x=>x.image),['data:image/png;base64,5','data:image/png;base64,30']);
});
test('reference writes run serially and honor remaining quota independently',async()=>{
  const references=['face','plate','logo'].map(name=>({name,x:5,y:5,width:10,height:10}));
  const saved=[];
  const result=await executeTool('save_references',{references},async(name,ref)=>{
    assert.equal(name,'save_reference');assert(saved.length<3);
    if(saved.length>=2)throw Error('Maximum detail references reached');
    const entry={name:ref.name,bytes:800};
    saved.push(entry);return {text:entry,image:'data:image/webp;base64,'+entry.name};
  });
  assert.deepEqual(saved.map(r=>r.name),['face','plate']);
  assert.equal(result.text.failed,1);assert.equal(result.images.length,2);
  const removed=await executeTool('remove_references',{references:[{name:'face'},{name:'plate'}]},async(name,ref)=>{
    assert.equal(name,'remove_reference');return {text:{removed:ref.name}};
  });
  assert.equal(removed.text.succeeded,2);
});
test('invalid array bounds and cancellation do not run more operations',async()=>{
  let count=0;
  await assert.rejects(executeTool('sample_colors',{points:[]},()=>count++),/1–64/);
  await assert.rejects(executeTool('preview_crops',{crops:Array(9).fill({})},()=>count++),/1–8/);
  assert.equal(count,0);
  const controller=new AbortController();
  await assert.rejects(executeTool('sample_colors',{points:[{},{}]},async()=>{
    count++;controller.abort();return {text:{}};
  },controller.signal),{name:'AbortError'});
  assert.equal(count,1);
});
