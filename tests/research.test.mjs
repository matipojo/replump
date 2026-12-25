import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {preparePixels,comparePixels,imageWinners,datasetRanking} from '../dist/research/assets/similarity.mjs';
import {methods,limitPrompt,countWords,parseExperiments} from '../dist/research/assets/methods.mjs';
import {buildModelRequest} from '../dist/research/assets/model-request.mjs';

const defaults=Object.fromEntries(methods.map(method=>[method.id,method.defaults]));
const experiments=(options={})=>methods.map(({id,name,defaults})=>({id,name,enabled:true,options:options[id] ?? defaults}));
const invoke=(method,operation,payload,{saved={},sent=saved[method] ?? defaults[method]}={})=>
  buildModelRequest({method,operation,model:'test/model',options:sent,...payload},experiments(saved));
const demoWebp=()=>readFile(new URL('../dist/demo/references/full.webp',import.meta.url));

test('the static research pages reference only files that are published',async()=>{
  for (const page of ['index.html','admin/index.html']) {
    const url=new URL('../dist/research/'+page,import.meta.url);
    const html=await readFile(url,'utf8');
    const links=Array.from(html.matchAll(/(?:href|src)="([^"]+)"/g),match=>match[1]).filter(link=>!link.startsWith('#'));
    assert.ok(links.length);
    for (const link of links) {
      assert.doesNotMatch(link,/^\//,'root-absolute links break under a Pages project path');
      const target=new URL(link.replace(/#.*/,''),url);
      await readFile(target.pathname.endsWith('/')?new URL('index.html',target):target);
    }
  }
});

test('reconstruction requests contain only the selected method inputs and enforce the budgets',async()=>{
  const demo=await demoWebp();
  const webpOfSize=size=>'data:image/webp;base64,'+Buffer.concat([demo,Buffer.alloc(size-demo.length)]).toString('base64');
  const reconstruct=(method,input)=>invoke(method,'reconstruct',{input});
  const rejected=(method,input,error=/do not match/)=>assert.throws(()=>reconstruct(method,input),error);
  const reference={name:'detail.webp',box:{x:20,y:20,width:20,height:20},data:webpOfSize(3000)};
  const oversizedCrop={...reference,data:webpOfSize(3001)};
  const prompt='A red line of dark bricks.';

  const pure={prompt:'',webp:webpOfSize(25000),references:[]};
  assert.deepEqual(reconstruct('webp-25',pure).messages[0].content.slice(1),[{type:'image_url',image_url:{url:pure.webp}}]);
  rejected('webp-25',{...pure,prompt});
  rejected('webp-25',{...pure,references:[reference]});
  rejected('webp-25',{...pure,webp:webpOfSize(25001)});
  rejected('webp-15',pure,/disabled or has been removed/);

  const input={prompt,webp:webpOfSize(10000),references:[reference]};
  const combined=reconstruct('webp-text-crops',input).messages[0].content;
  assert.deepEqual(combined.filter(part=>part.type==='image_url').map(part=>part.image_url.url),[input.webp,reference.data]);
  assert.ok(combined.some(part=>part.text===prompt));
  rejected('webp-text-crops',{...input,prompt:'word '.repeat(201)});
  rejected('webp-text-crops',{...input,webp:webpOfSize(10001)});
  rejected('webp-text-crops',{...input,references:[]});
  rejected('webp-text-crops',{...input,references:[oversizedCrop]});

  const recipe={prompt,dimensions:{width:160,height:120},webp:webpOfSize(5000),references:[reference]};
  assert.match(reconstruct('recipe',recipe).messages[0].content[0].text,/Original dimensions/);
  rejected('recipe',{...recipe,references:[oversizedCrop]});
  rejected('recipe',{...recipe,webp:webpOfSize(5001)});
});

test('both description workflows prioritize original-script transcription and crops for lettering',()=>{
  const messages=[{role:'system',content:'Use the Title format.'},{role:'user',content:'Original image'}];
  const recipe=invoke('recipe','recipe',{analysis:{messages}});
  const system=recipe.messages[0].content;
  assert.match(system,/Use the Title format/);
  assert.match(system,/original language and script/);
  assert.match(system,/Prioritize tight crops of important lettering/);
  assert.deepEqual(recipe.messages.slice(1),messages.slice(1));
  const original='data:image/png;base64,AAAA';
  const describe=invoke('webp-text-crops','describe',{original}).messages[0].content;
  assert.match(describe,/original language and script/);
  assert.match(describe,/at most 200 words/);
  const regions=invoke('webp-text-crops','regions',{original}).messages[0].content[0].text;
  assert.match(regions,/Prioritize faces and text/);
  assert.match(regions,/10 KB WebP/);
  assert.throws(()=>invoke('webp-25','describe',{original}),/do not match/);
});

test('saved presets and reference switches are independent, with stale run options rejected',async()=>{
  const webp='data:image/webp;base64,'+(await demoWebp()).toString('base64');
  const method='webp-25';
  const config={...defaults[method],thumbnailBytes:11000,includeReferences:true,referenceBytes:1000,referenceCount:1};
  const custom={...config,includeDescription:true,preset:'custom',customPrompt:'Describe the window in Spanish.',includeReferences:false};
  const text={...custom,preset:'text',customPrompt:''};
  const run=(settings,operation,payload,sent=settings)=>invoke(method,operation,payload,{saved:{[method]:settings},sent});
  const original='data:image/png;base64,AAAA';
  assert.match(run(config,'regions',{original}).messages[0].content[0].text,/11 KB WebP/);
  assert.throws(()=>run(config,'describe',{original}),/do not match/);
  const crop={name:'window.webp',box:{x:10,y:10,width:10,height:10},data:webp};
  const input={prompt:'',webp,references:[crop]};
  assert.ok(run(config,'reconstruct',{input}));
  assert.throws(()=>run(config,'reconstruct',{input:{...input,references:[crop,crop]}}),/do not match/);
  assert.throws(()=>run(config,'reconstruct',{input},defaults[method]),/settings changed/);

  assert.equal(run(custom,'describe',{original}).messages[0].content,custom.customPrompt);
  assert.throws(()=>run(custom,'regions',{original}),/do not match/);
  assert.match(run(text,'describe',{original}).messages[0].content,/NO_READABLE_TEXT/);
  const body=run(text,'reconstruct',{input:{...input,references:[]}});
  assert.equal(body.messages[0].content.filter(part=>part.type==='text').length,1);
});

test('lost-detail crop selection compares the original with the thumbnail',async()=>{
  const thumbnail='data:image/webp;base64,'+(await demoWebp()).toString('base64');
  const original='data:image/png;base64,AAAA';
  const method='webp-text-crops';
  const settings={...defaults[method],cropSelection:'lost'};
  const regions=(payload,options=settings)=>invoke(method,'regions',payload,{saved:{[method]:options}}).messages[0].content;
  const content=regions({original,thumbnail});
  assert.deepEqual(content.filter(part=>part.type==='image_url').map(part=>part.image_url.url),[original,thumbnail]);
  assert.match(content[0].text,/one to 6 crops/);
  assert.throws(()=>regions({original}),/Invalid thumbnail/);
  assert.equal(regions({original,thumbnail},defaults[method]).filter(part=>part.type==='image_url').length,1);
  const {cropSelection,...older}=defaults[method];
  assert.equal(parseExperiments([{name:'Saved earlier',options:older}])[0].options.cropSelection,'detail');
});

test('the thumbnail check reads the thumbnail alone, then compares the reading with the original',async()=>{
  const thumbnail='data:image/webp;base64,'+(await demoWebp()).toString('base64');
  const original='data:image/png;base64,AAAA';
  const settings={...defaults.recipe,checkThumbnail:true};
  const send=(operation,payload,options=settings)=>invoke('recipe',operation,payload,{saved:{recipe:options}});
  const images=body=>body.messages[0].content.filter(part=>part.type==='image_url').map(part=>part.image_url.url);
  assert.deepEqual(images(send('reading',{thumbnail,original})),[thumbnail]);
  const gaps=send('gaps',{original,reading:'top left | sign | GUESS'});
  assert.deepEqual(images(gaps),[original]);
  assert.match(gaps.messages[0].content.at(-1).text,/top left \| sign \| GUESS/);
  assert.throws(()=>send('gaps',{original,reading:' '}),/Invalid thumbnail reading/);

  const messages=[{role:'system',content:'Use the Title format.'}];
  const system=options=>send('recipe',{analysis:{messages}},options).messages[0].content;
  assert.match(system(settings),/save one tight crop for each/);
  assert.doesNotMatch(system({...settings,includeReferences:false}),/save one tight crop|CROPS/);
  for (const options of [defaults.recipe,{...settings,includeThumbnail:false},{...settings,preset:'short'}]) {
    assert.throws(()=>send('reading',{thumbnail},options),/do not match/);
  }
  assert.doesNotMatch(system(defaults.recipe),/gaps/);
  const {checkThumbnail,...older}=defaults.recipe;
  assert.equal(parseExperiments([{name:'Saved earlier',options:older}])[0].options.checkThumbnail,false);
});

test('an experiment can reconstruct without the thumbnail',async()=>{
  const webp='data:image/webp;base64,'+(await demoWebp()).toString('base64');
  const dimensions={width:4,height:3};
  for (const [method,preset] of [['webp-text-crops','text'],['recipe','full']]) {
    const settings={...defaults[method],includeThumbnail:false,includeDescription:true,preset,includeReferences:false};
    const send=(input,options=settings)=>invoke(method,'reconstruct',{input:{prompt:'A red car.',references:[],dimensions,...input}},{saved:{[method]:options}});
    const content=send({}).messages[0].content;
    assert.ok(content.every(part=>part.type==='text'));
    assert.match(content.map(part=>part.text).join(' '),/A red car\./);
    assert.throws(()=>send({webp}),/do not match/);
    assert.throws(()=>send({},{...settings,includeThumbnail:true}),/do not match/);
  }
  const {includeThumbnail,...older}=defaults['webp-text-crops'];
  assert.equal(parseExperiments([{name:'Saved earlier',options:older}])[0].options.includeThumbnail,true);
  assert.throws(()=>parseExperiments([{name:'Empty',options:{includeThumbnail:false,includeDescription:false}}]),/neither a thumbnail nor a description/);
});

test('an output size is requested only when an experiment sets one',async()=>{
  const webp='data:image/webp;base64,'+(await demoWebp()).toString('base64');
  const method='webp-25';
  const request=(outputSize,dimensions)=>{
    const settings={...defaults[method],outputSize};
    return invoke(method,'reconstruct',{input:{prompt:'',webp,references:[],dimensions}},{saved:{[method]:settings}});
  };
  assert.ok(!('image_config' in request('default',{width:2040,height:1530})));
  assert.deepEqual(request('2K',{width:2040,height:1530}).image_config,{image_size:'2K',aspect_ratio:'4:3'});
  assert.deepEqual(request('4K',{width:1728,height:2304}).image_config,{image_size:'4K',aspect_ratio:'3:4'});
  assert.deepEqual(request('1K',{width:1257,height:688}).image_config,{image_size:'1K',aspect_ratio:'16:9'});
  assert.deepEqual({...request('2K',{width:4,height:3}),image_config:undefined},{...request('default',{width:4,height:3}),image_config:undefined});
  assert.throws(()=>request('2K'),/do not match/);

  const {outputSize,...older}=defaults[method];
  assert.equal(parseExperiments([{name:'Saved earlier',options:older}])[0].options.outputSize,'default');
  assert.equal(parseExperiments([{name:'Large',options:{outputSize:'2K'}}])[0].options.outputSize,'2K');
  assert.throws(()=>parseExperiments([{name:'Bad',options:{outputSize:'3K'}}]),/output size/);
});

test('SSIM and perceptual color distance recognize identical images and color changes',()=>{
  const pixels=(r,g,b)=>preparePixels({
    width:16,height:16,data:Uint8ClampedArray.from({length:16*16*4},(_,i)=>[r,g,b,255][i%4]),
  });
  const original=pixels(200,40,70);
  assert.ok(comparePixels(original,original).ssim>.9999999);
  assert.equal(comparePixels(original,original).deltaE,0);
  const close=comparePixels(original,pixels(201,40,70));
  const distant=comparePixels(original,pixels(0,20,230));
  assert.ok(close.ssim>distant.ssim);
  assert.ok(close.deltaE<distant.deltaE);
  const shortened=limitPrompt('word '.repeat(199)+'שלום! extra');
  assert.equal(countWords(shortened),200);
  assert.ok(shortened.endsWith('שלום!'));
});

test('rankings use paired comparisons and preserve tie credit',()=>{
  const methods=['recipe','webp-25','webp-text-crops'];
  const result=(method,ssim,deltaE)=>({method,score:{ssim,deltaE}});
  const rows=[
    {results:[result('recipe',.9,2),result('webp-25',.7,12),result('webp-text-crops',.9,4)]},
    {results:[result('recipe',.8,4),result('webp-25',.8,4),result('webp-text-crops',.55,7)]},
    {results:[result('recipe',.1,45),result('webp-25',1,0),{method:'webp-text-crops'}]},
  ];
  assert.deepEqual(imageWinners(rows[0].results),['recipe']);
  assert.deepEqual(imageWinners(rows[1].results),['recipe','webp-25']);
  assert.deepEqual(imageWinners(rows[2].results),[]);
  const {complete,ranking}=datasetRanking(rows,methods);
  assert.equal(complete,2);
  assert.deepEqual(ranking.map(entry=>[entry.method,entry.rank,entry.wins,entry.winRate]),[
    ['recipe',1,1.5,.75],['webp-25',2,.5,.25],['webp-text-crops',3,0,0],
  ]);
});
