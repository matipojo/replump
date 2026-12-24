import test from 'node:test';
import assert from 'node:assert/strict';
import {tokenPrices,usdPerMillion,groupModels,isBatchVariant} from '../dist/model-pricing.mjs';
test('token rates are converted to USD per million tokens',()=>{
  assert.equal(tokenPrices({pricing:{prompt:'0.000001',completion:'0.000003'}}),'$1/$3');
  assert.equal(usdPerMillion('0.000000075'),'$0.075');
  assert.equal(usdPerMillion('0'),'$0');
  assert.equal(usdPerMillion('-1'),'Variable');
  assert.equal(usdPerMillion(undefined),'—');
  assert.equal(tokenPrices({pricing:{prompt:'0.0000004'}}),'$0.4/—');
});

test('models are grouped by publisher, then sorted by output price and name',()=>{
  const m=(id,name,completion)=>({id,name,pricing:{prompt:'0.000001',completion}});
  const models=[
    m('google/z','Zulu','0.000003'),
    m('openai/b','Beta','0.000002'),
    m('google/variable','A Variable','-1'),
    m('google/alpha','Alpha','0.000003'),
    m('google/free','Free','0'),
    m('google/unknown','Z Unknown',null),
    m('openai/a','Alpha','0.000001'),
    m('anthropic/c','Claude','0.00001'),
    m('google/cheap','Cheap','0.0000005')
  ];
  const original=models.map(m=>m.id);
  const groups=groupModels(models);
  assert.deepEqual(groups.map(g=>g.label),['Anthropic','Google','OpenAI']);
  assert.deepEqual(groups[1].models.map(m=>m.id),['google/free','google/cheap','google/alpha','google/z','google/variable','google/unknown']);
  assert.deepEqual(groups[2].models.map(m=>m.id),['openai/a','openai/b']);
  assert.deepEqual(models.map(m=>m.id),original);
});

test('batch-only variants are excluded without excluding ordinary real-time models',()=>{
  const cases=[
    {id:'openai/gpt-test:batch',name:'GPT Test'},
    {id:'google/test-batch',name:'Google Test'},
    {id:'anthropic/test',name:'Claude Test (Batch)'},
    {id:'vendor/model:BATCH',name:'Model'},
  ];
  assert(cases.every(isBatchVariant));
  assert(!isBatchVariant({id:'openai/gpt-test',name:'GPT Test',description:'Supports batch requests',supported_parameters:['batch']}));
  assert(!isBatchVariant({id:'google/test',name:'Google Test'}));
  assert(!isBatchVariant({id:'vendor/batchless',name:'Batchless model'}));
});
