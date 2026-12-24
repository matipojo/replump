import assert from 'node:assert/strict';
import test from 'node:test';
import {agreesWithOcrCrop,readableOcrCandidate,distinctTextRegions,worthReviewing} from '../dist/research/assets/ocr-quality.mjs';
import {textComponents} from '../dist/research/assets/scene-text-geometry.mjs';

const line=(text,confidence,words=[{text,confidence}])=>({text,confidence,words});

test('scene OCR rejects punctuation and weak guesses while retaining plausible short text for a second pass',()=>{
  assert.equal(readableOcrCandidate(line('|| / —',99)),false);
  assert.equal(readableOcrCandidate(line('פופו פופו ₪ |',26)),false);
  assert.equal(readableOcrCandidate(line('02',81)),true);
  assert.equal(worthReviewing(line('7',75)),false);
  assert.equal(worthReviewing(line('7',95)),true);
  assert.equal(readableOcrCandidate(line('WA ||',88,[{text:'WA',confidence:52},{text:'||',confidence:95}])),false);
  assert.equal(readableOcrCandidate(line('שלום 2026',91)),true);
});

test('verification tolerates one changed character in a longer reading and stays exact for short labels',()=>{
  assert.equal(agreesWithOcrCrop(line('RePlump 2026!',89),line('replump 2026',91)),true);
  assert.equal(agreesWithOcrCrop(line('שלום עולם',78),line('שלום עולמ',89)),true);
  assert.equal(agreesWithOcrCrop(line('02',81),line('07',93)),false);
  assert.equal(agreesWithOcrCrop(line('Wa',60),line('WA',65)),false);
  assert.equal(agreesWithOcrCrop(line('||',98),line('||',99)),false);
});

test('text suggestions do not duplicate confirmed regions or contained fragments',()=>{
  const reference={text:'שלום עולם',box:{x:.1,y:.1,width:.3,height:.1}};
  const fragment={text:'שלום',box:{x:.1,y:.112,width:.12,height:.08}};
  const other={text:'לפני',box:{x:.5,y:.1,width:.2,height:.1}};
  assert.deepEqual(distinctTextRegions([fragment,reference,other]),[reference,other]);
  assert.deepEqual(distinctTextRegions([fragment,other],[reference]),[other]);
});

test('scene detector groups a tilted connected text region and ignores weak background',()=>{
  const width=64,height=48;
  const heatmap=new Float32Array(width*height);
  for (let x=6;x<43;x++) {
    const start=12+Math.floor(x*.25);
    for (let y=start;y<start+7;y++) heatmap[y*width+x]=.87;
  }
  heatmap[3]=.7;
  for (let y=35;y<42;y++) for (let x=12;x<32;x++) heatmap[y*width+x]=.38;
  const [region,...rest]=textComponents(heatmap,width,height);
  assert.equal(rest.length,0);
  assert.ok(region.angle>.12 && region.angle<.38);
  assert.ok(region.width>35 && region.width>region.height*2);
});
