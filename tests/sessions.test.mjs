import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultModels,promptTitle,ensurePromptTitle,fileTitle,summaryOf,isRecentModel,addUsageCost,costLabel,pairCost,forkSession,restoreLegacyCosts} from '../dist/sessions.mjs';

test('session names use the title from the generated prompt without removing it',()=>{
  assert.equal(promptTitle('Title: Child on the moon\n\nA photorealistic portrait','fallback'),'Child on the moon');
  assert.equal(promptTitle('**Title:** Sunset over the city\n\nDescription'),'Sunset over the city');
  assert.equal(promptTitle('# A family photograph\nDescription'),'A family photograph');
  assert.equal(ensurePromptTitle('Title: A portrait\n\nDescription','fallback'),'Title: A portrait\n\nDescription');
  assert.equal(ensurePromptTitle('An image description','Photo 123'),'Title: Photo 123\n\nAn image description');
  assert.equal(fileTitle('child-on_moon.jpg'),'child on moon');
});
test('sidebar summaries hold model names and date, not large images or credentials',()=>{
  const s=summaryOf({id:'1',title:'A flower',createdAt:12,analysisModel:'Claude Sonnet 5.6',reconstructionModel:'Nano Banana 3',status:'ready',sourceUrl:'data:image/png;base64,abc',output:'data:image/png;base64,xyz',key:'secret'});
  assert.deepEqual(s,{id:'1',title:'A flower',createdAt:12,analysisModel:'Claude Sonnet 5.6',reconstructionModel:'Nano Banana 3',status:'ready',analysisCost:null,reconstructionCost:null,reconstructionAttempted:true,parentSessionId:null});
});
test('default models use stable non-preview versions',()=>{
  assert.deepEqual(defaultModels,{vision:'anthropic/claude-sonnet-5.6',imageModel:'google/gemini-nano-banana-3'});
});
test('calendar-year filtering excludes only models older than one year',()=>{
  const now=new Date('2026-12-23T00:00:00Z');
  const model=iso=>({created:Date.parse(iso)/1000});
  assert(isRecentModel(model('2025-12-23T00:00:00Z'),now));
  assert(!isRecentModel(model('2025-12-22T23:59:59Z'),now));
  assert(isRecentModel(model('2026-12-01T00:00:00Z'),now));
  assert(isRecentModel({},now));
});

test('reported charges accumulate and a new reconstruction inherits only analysis cost',()=>{
  const parent={id:'old',title:'A flower',analysisModel:'Vision',reconstructionModel:'Image',reconstructionAttempted:true,analysisCost:addUsageCost(addUsageCost(null,.01),.02),reconstructionCost:addUsageCost(null,.04)};
  assert.equal(pairCost(parent),'$0.07');
  const child=forkSession(parent,'new',42);
  assert.notEqual(child.analysisCost,parent.analysisCost);
  assert.equal(child.reconstructionCost,null);
  child.reconstructionAttempted=true;
  child.reconstructionCost=addUsageCost(null,.07);
  assert.equal(pairCost(child),'$0.10');
  assert.equal(pairCost(parent),'$0.07');
  assert.equal(costLabel(addUsageCost(null,0)),'$0.00');
  assert.equal(costLabel(addUsageCost(null,null)),'—');
  assert.equal(costLabel(addUsageCost(parent.analysisCost,null)),'≥$0.03');
  assert.equal(pairCost({reconstructionCost:child.reconstructionCost,reconstructionAttempted:true}),'≥$0.07');
});

test('legacy costs are recovered only from attributable rounded log records',()=>{
  const record=restoreLegacyCosts({analysisModel:'Vision',output:'image',reconstructionModel:'Generator',log:'Round cost $0.013000 · Total $0.013000\nRound 1 · Cache HIT\nReconstruction prompt received\nRound cost $0.020000 · Total $0.020000\nReconstruction used a separate request with only the package\n'});
  assert.equal(costLabel(record.analysisCost),'~$0.01');
  assert.equal(pairCost(record),'~$0.03');
  assert.equal(restoreLegacyCosts({log:'unknown'}).analysisCost,null);
});

test('display rounds cents without rounding stored charges or summing rounded stages',()=>{
  const analysisCost=addUsageCost(null,.006),reconstructionCost=addUsageCost(null,.006);
  assert.equal(costLabel(analysisCost),'$0.01');
  assert.equal(pairCost({analysisCost,reconstructionCost,reconstructionAttempted:true}),'$0.01');
  assert.equal(analysisCost.amount,.006);
});
