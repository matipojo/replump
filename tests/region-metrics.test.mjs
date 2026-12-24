import assert from 'node:assert/strict';
import test from 'node:test';
import {imageBox,matchRegions,textAccuracy,metricWinners,metricRanking} from '../dist/research/assets/region-metrics.mjs';

const region=(x,text)=>({box:{x,y:.2,width:.18,height:.14},text});

test('image boxes stay within the normalized image and faces match one to one',()=>{
  assert.deepEqual(imageBox(-.2,.25,.5,2),{x:0,y:.25,width:.5,height:.75});
  assert.equal(imageBox(.5,.5,.4,.9),null);
  const originals=[region(.1),region(.25),region(.7)];
  const output=[region(.24),region(.11)];
  const {matches,unmatched}=matchRegions(originals,output);
  assert.deepEqual(matches.map(match=>match?.target ?? null),[1,0,null]);
  assert.deepEqual(unmatched,[]);
  assert.equal(matchRegions([region(.1)],[region(.1),region(.102)]).matches[0].review,true);
});

test('CER counts edits in reviewed regions and keeps unverified OCR separate',()=>{
  const originals=[region(.1,'שלום 12!'),region(.35,'West'),region(.64,'X')];
  const output=[region(.11,'שלום 13!'),region(.79,'West'),region(.44,'ON')];
  const score=textAccuracy(originals,output);
  assert.equal(score.count,13);
  assert.equal(score.errors,2);
  assert.equal(score.cer,2/13);
  assert.equal(score.exact,1);
  assert.equal(score.pairs[1].placement,0);
  assert.deepEqual(score.unverifiedText,['ON']);
  assert.equal(textAccuracy([region(.1,'e\u0301')],[region(.1,'é')]).cer,0);
  assert.equal(textAccuracy([region(.1,'1')],[region(.1,'199')]).cer,2);
  assert.equal(textAccuracy([],[region(.1,'New')]).cer,null);
});

test('CER combines split OCR from one reviewed sign in reading order',()=>{
  const sign={box:{x:.1,y:.2,width:.4,height:.15},text:'מרכז הרכב'};
  const readings=[region(.11,'הרכב'),region(.3,'מרכז'),region(.75,'OTHER TEXT')];
  const score=textAccuracy([sign],readings);
  assert.equal(score.pairs[0].actual,'מרכז הרכב');
  assert.equal(score.cer,0);
  assert.deepEqual(score.unverifiedText,['OTHER TEXT']);
});

test('region metrics rank matched datasets independently and retain a confirmed missing face score of zero',()=>{
  const rows=[
    {results:[{method:'a',faceScore:0,textScore:.15},{method:'b',faceScore:.9,textScore:.4}]},
    {results:[{method:'a',faceScore:.4,textScore:.05},{method:'b',faceScore:null,textScore:.3}]},
  ];
  assert.deepEqual(metricWinners(rows[0].results,'faceScore'),['b']);
  assert.deepEqual(metricWinners(rows[1].results,'faceScore'),[]);
  assert.equal(metricRanking(rows,['a','b'],'faceScore').complete,1);
  assert.deepEqual(metricRanking(rows,['a','b'],'faceScore').ranking.map(x=>[x.method,x.score]),[['b',.9],['a',0]]);
  assert.equal(metricRanking(rows,['a','b'],'textScore').complete,2);
  assert.deepEqual(metricRanking(rows,['a','b'],'textScore').ranking.map(x=>x.method),['a','b']);
});
