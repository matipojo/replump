import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowState,fitImage,comparisonLayout,sizeReduction,encodeComparison,chooseShareFile,wizardStage,comparisonPosition} from '../dist/workflow.mjs';
import fs from 'node:fs';
const html=fs.readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
const js=fs.readFileSync(new URL('../dist/app.js',import.meta.url),'utf8');
test('progress follows real stages including share; no package step',()=>{
  const states=o=>workflowState(o).steps.map(s=>s.state);
  assert.deepEqual(states({}),['ready','pending','pending','pending','pending']);
  assert.deepEqual(states({uploading:true}),['working','pending','pending','pending','pending']);
  assert.deepEqual(states({source:true,phase:'analysis'}),['done','working','pending','pending','pending']);
  assert.deepEqual(states({source:true,packageReady:true,phase:'reconstruction'}),['done','done','working','pending','pending']);
  assert.deepEqual(states({source:true,packageReady:true,output:true}),['done','done','done','ready','ready']);
  assert.deepEqual(states({source:true,packageReady:true,output:true,comparisonViewed:true,shareState:'working'}),['done','done','done','done','working']);
  assert.equal(workflowState({source:true,packageReady:true,output:true,comparisonViewed:true,shareState:'done'}).steps[4].state,'done');
  assert.equal(workflowState({imported:true,packageReady:true,output:true}).steps[3].state,'skipped');
  assert.equal((html.match(/class="flow-step"/g)||[]).length,5);
});
test('comparison layout preserves both complete images without cropping or distortion',()=>{
  const l=comparisonLayout(3648,2736);
  assert(l.width<=2450);assert(l.height<=1600);
  const fit=fitImage(3648,2736,l.panelWidth,l.panelHeight);
  assert.equal(fit.width/fit.height,3648/2736);
  const vertical=fitImage(500,1000,l.panelWidth,l.panelHeight);
  assert(vertical.width<=l.panelWidth&&vertical.height<=l.panelHeight);
});
test('compression saving is signed and remains unavailable until the completed package',()=>{
  assert.equal(sizeReduction(1000,250),75);
  assert.equal(sizeReduction(1000,1500),-50);
  assert.equal(sizeReduction(0,1000),null);
  assert.match(js,/const packageReady=phase!=='analysis'&&!!refs.length&&!!\$\('prompt'\).value.trim\(\)/);
  assert.match(js,/\$\('packageSize'\).textContent=packageReady\?fmt\(total\):'—'/);
});
test('image sharing exposes a native files share only when supported, plus PNG download and clipboard',()=>{
  assert.match(js,/navigator.canShare\(\{files:\[file\]\}\)/);
  assert.match(js,/navigator.share\(\{files:\[shareNativeFile\]\}\)/);
  assert.match(js,/new ClipboardItem\(\{'image\/png':sharePng\}\)/);
  assert.match(js,/encodeComparison\(c\)/);
  assert.match(html,/id="shareNative"[^>]*hidden/);
});

test('comparison uses WebP quality .95 with PNG fallback for clipboard and native sharing',async()=>{
  const calls=[];
  const encoder={toBlob(cb,type,quality){calls.push({type,quality});cb(new Blob(['image'],{type}))}};
  const {preferred,png}=await encodeComparison(encoder);
  assert.equal(preferred.type,'image/webp');
  assert.equal(preferred.name,'replump-before-after.webp');
  assert.equal(png.type,'image/png');
  assert.equal(calls[0].quality,.95);
  assert.equal(chooseShareFile(preferred,png,file=>file.type==='image/png'),png);
  assert.equal(chooseShareFile(preferred,png,()=>false),null);
  const fallback=await encodeComparison({toBlob(cb){cb(new Blob(['image'],{type:'image/png'}))}});
  assert.equal(fallback.preferred,fallback.png);
});

test('focused wizard advances from real data and permits deliberate earlier-stage reruns',()=>{
  assert.equal(wizardStage({}),'upload');
  assert.equal(wizardStage({source:true}),'analyze');
  assert.equal(wizardStage({source:true,packageReady:true}),'reconstruct');
  assert.equal(wizardStage({source:true,packageReady:true,output:true}),'compare');
  assert.equal(wizardStage({source:true,packageReady:true,output:true,override:'reconstruct'}),'reconstruct');
  assert.equal(wizardStage({source:true,packageReady:true,output:true,phase:'analysis',override:'reconstruct'}),'analyze');
  assert.equal(wizardStage({packageReady:true}),'reconstruct');
  assert.equal(wizardStage({packageReady:true,output:true}),'compare');
});
test('technical and history overlays preserve the only real editable controls',()=>{
  assert.match(html,/<dialog id="historyDialog" class="fullscreen-drawer"/);
  assert.match(html,/<dialog id="geekDialog" class="fullscreen-drawer geek-drawer"/);
  assert.equal((html.match(/id="prompt"/g)||[]).length,1);
  assert.match(js,/append\('geekPrompt','promptLabel'\)/);
  assert.match(js,/\$\('promptQuick'\).onclick=\(\)=>navigate\(\{\.\.\.currentRoute\(\),view:'geek\/prompt'\}\)/);
  assert.match(js,/append\('geekReferences','refsHeading','refs'\)/);
});

test('welcome and real demo are separate from five workflow stages',async()=>{
  const html=fs.readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../dist/app.js',import.meta.url),'utf8');
  assert.match(html,/id="welcomeScreen"/);
  assert.match(html,/id="demoStart"/);
  assert.match(html,/id="appShell" hidden/);
  assert.match(app,/const welcome=homeMode\|\|\(!key&&!demoMode\)/);
  assert.match(html,/id="brandHome" href="#\/welcome"/);
  assert.match(app,/navigate\(\{kind:'welcome',view:''\}\)/);
  assert.match(app,/demo\/.*\.webp/);
  assert.match(app,/3191\.7 KB/);
  assert.match(app,/13\.9 KB/);
  assert.match(app,/99\.6% smaller/);
  assert.match(app,/\$0\.14/);
});

test('comparison handle moves across the image, not the surrounding panel',()=>{
  assert.equal(comparisonPosition(0,261,261),100);
  assert.equal(comparisonPosition(50,-130.5,261),0);
  assert.equal(comparisonPosition(50,26.1,261),60);
  assert.equal(comparisonPosition(50,-1000,261),0);
  assert.equal(comparisonPosition(50,1000,261),100);
  assert.equal(comparisonPosition(50,20,0),50);
});

test('comparison preserves native image interaction and an accessible separate range',()=>{
  const css=fs.readFileSync(new URL('../dist/style.css',import.meta.url),'utf8');
  assert.match(html,/<img id="compareOriginal" alt="Original"><img id="compareResult" alt="Reconstruction">/);
  assert.match(html,/<div id="compareHandle" aria-hidden="true">/);
  assert.match(html,/<input id="slider" class="compare-range" type="range"/);
  assert.match(html,/<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(js,/compareHandle.addEventListener\('pointerdown'/);
  assert.match(css,/\.compare-wrap #slider \{\s*position: static;/);
  assert.match(css,/\.compare-wrap \.compare img \{\s*touch-action: auto;\s*-webkit-touch-callout: default;/);
  assert.match(css,/max-width: min\(720px, calc\(var\(--compare-height\) \* var\(--image-ratio\)\)\)/);
});

test('wizard has a focusable real page heading and an explicit compact step label',()=>{
  assert.match(html,/<h1 id="wizardTitle" class="wizard-title" tabindex="-1">Upload an image<\/h1>/);
  assert.match(html,/<strong id="flowStageName">Upload<\/strong>/);
  assert.match(js,/\$\('wizardTitle'\)\.focus\(\{preventScroll:true\}\)/);
});
