import assert from 'node:assert/strict';
import test from 'node:test';
import {newExperimentOptions} from '../dist/research/assets/methods.mjs';
import {promptExcerpt,renderResearchReport} from '../dist/research/assets/report.mjs';

test('long prompts show the beginning, center and end even when returned as one long line',()=>{
  const lines=Array.from({length:21},(_,i)=>'Line '+(i+1));
  const groups=promptExcerpt(lines.join('\n'));
  assert.deepEqual(groups,[{label:'Beginning',lines:lines.slice(0,3)},
    {label:'Middle',lines:lines.slice(9,12)},{label:'End',lines:lines.slice(-3)}]);
  const wrapped=promptExcerpt('word '.repeat(850));
  assert.equal(wrapped.flatMap(group=>group.lines).length,9);
  assert.ok(wrapped.every(group=>group.lines.every(line=>line.length<=100)));
  assert.equal(promptExcerpt('short\nprompt')[0].lines.length,2);
});

test('the portable report records the experiment settings, every result and escaped prompt excerpts',()=>{
  const prompt=Array.from({length:21},(_,i)=>'Private line '+(i+1)).join('\n');
  const recipe={...newExperimentOptions,includeDescription:true,preset:'custom',customPrompt:prompt,thumbnailBytes:7800,outputSize:'2K'};
  const run={enabled:['named-recipe'],experiments:[{id:'named-recipe',name:'Sign experiment',enabled:true,options:recipe}],
    labels:{'named-recipe':'Sign experiment'},
    startedAt:'2026-12-24T00:00:00.000Z',imageModel:'model/image',analysisModel:'model/analysis'};
  const preview='data:image/webp;base64,AAAA';
  const row={file:{name:'<img onerror=alert(1)>',size:54000},preview,dimensions:{width:500,height:600},
    annotations:{faces:[],text:[]},results:[{method:'named-recipe',preview,score:{ssim:.84,deltaE:1.1},cost:.0531,
      faceScore:.5,textScore:.25,output:{bytes:62000,width:500,height:600},
      input:{prompt:prompt.replace('Private line 1','<script>alert(1)</script>'),references:[],
        webp:{name:'full.webp',data:preview,bytes:5000,width:500,height:600}}}]};
  const html=renderResearchReport([row],run,'');
  assert.match(html,/Experiment configurations/);
  assert.match(html,/Sign experiment/);
  assert.match(html,/7\.80 KB/);
  assert.match(html,/Custom/);
  assert.match(html,/Private line 11/);
  assert.match(html,/Private line 21/);
  assert.doesNotMatch(html,/Private line 7\b/);
  assert.doesNotMatch(html,/<script>|<img onerror/);
  assert.match(html,/&lt;script&gt;/);
  assert.match(html,/0\.8400/);
  assert.match(html,/50\.0%/);
  assert.match(html,/25\.0%/);
  assert.match(html,/full\.webp/);
  assert.match(html,/Output size<\/dt><dd>2K/);
  assert.match(html,/500 × 600 · requested 2K · \$0\.0531/);
});
