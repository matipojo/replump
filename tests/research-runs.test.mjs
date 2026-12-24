import test from 'node:test';
import assert from 'node:assert/strict';
import {addCost,newCosts,summaryOfRun,totalCost} from '../dist/research/assets/run-store.mjs';
import {costLabel} from '../dist/sessions.mjs';

test('run cards summarize names, progress and costs without image data',()=>{
  const costs=newCosts();
  addCost(costs,'analysis',.01);
  addCost(costs,'reconstruction',.0568);
  addCost(costs,'reconstruction',.0576);
  const row=(name,results)=>({name,file:'original-0',derived:{webp:'data:image/webp;base64,AAAA'},results});
  const summary=summaryOfRun({id:'run-1',createdAt:5,status:'stopped',costs,
    run:{enabled:['b','a'],labels:{a:'Thumbnail',b:'Crops',c:'Unused'},analysisName:'Vision',imageName:'Image'},
    rows:[row('lot.jpeg',[{score:{ssim:1}},{file:'output-0-a'}]),row('street.jpeg',[{score:{ssim:1}},{}])]});
  assert.deepEqual(summary,{id:'run-1',createdAt:5,status:'stopped',costs,title:'lot.jpeg + 1 more',
    experiments:['Crops','Thumbnail'],analysisModel:'Vision',reconstructionModel:'Image',scored:2,total:4});
  assert.equal(costLabel(totalCost(costs)),'$0.12');
  addCost(costs,'analysis',undefined);
  assert.equal(costLabel(totalCost(costs)),'≥$0.12');
  assert.equal(costLabel(totalCost(newCosts())),'—');
});
