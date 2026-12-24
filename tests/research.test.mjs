import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {preparePixels,comparePixels,imageWinners,datasetRanking} from '../research/similarity.mjs';
import {methods,legacyExperiments,parseExperiments,limitPrompt,countWords} from '../research/methods.mjs';

const owner={'oai-authenticated-user-id':'site-scoped-owner','oai-authenticated-user-email':'owner@example.com'};
const site='https://replump.example';
const makeRequest=(path,options={})=>new Request(site+path,options);
const jsonHeaders={'Content-Type':'application/json',Origin:site,...owner};
const keyHeaders={...jsonHeaders,'X-Replump-OpenRouter-Key':'fixture-key'};
const options=(method,body,headers=jsonHeaders)=>({method,headers,body:JSON.stringify(body)});

const allMethodIds=methods.map(method=>method.id);
const defaults=Object.fromEntries(methods.map(method=>[method.id,method.defaults]));

function bindings(mask,methodOptions=null) {
  let experimentList=null;
  return {
    RESEARCH_OWNER_EMAIL:'owner@example.com',
    DB:{prepare(sql) {
      if (sql.startsWith('SELECT')) return {first:async()=>mask===undefined && experimentList===null?null:{enabled_mask:mask ?? 13,method_options:methodOptions,experiment_list:experimentList}};
      return {bind:config=>({run:async()=>{experimentList=config;}})};
    }},
  };
}

test('the deployed Worker checks owner identity on pages, assets, configuration and generation',async()=>{
  const {default:worker}=await import('../dist/server/index.js');
  const env=bindings();
  assert.equal((await worker.fetch(makeRequest('/'),env)).status,200);
  assert.equal((await worker.fetch(makeRequest('/app.js'),env)).status,200);
  assert.equal((await worker.fetch(makeRequest('/brand.svg'),env)).status,200);
  for (const path of ['/research','/research/admin','/research/assets/research.mjs','/research/api/settings','/research/api/model','/research/api/events']) {
    assert.equal((await worker.fetch(makeRequest(path),env)).status,401);
    const visitor={...owner,'oai-authenticated-user-email':'visitor@example.com'};
    assert.equal((await worker.fetch(makeRequest(path,{headers:visitor}),env)).status,403);
  }
  assert.equal((await worker.fetch(makeRequest('/research',{headers:owner}),{})).status,503);
  assert.equal((await worker.fetch(makeRequest('/research',{headers:owner}),env)).headers.get('cache-control'),'private, no-store');
  assert.equal((await worker.fetch(makeRequest('/research/admin',{headers:owner}),env)).status,200);
  assert.equal((await worker.fetch(makeRequest('/research/assets/research.mjs',{headers:owner}),env)).status,200);
  assert.equal((await worker.fetch(makeRequest('/research/assets/lpips-squeeze.onnx'),env)).status,401);
  const model=await worker.fetch(makeRequest('/research/assets/lpips-squeeze.onnx',{method:'HEAD',headers:owner}),env);
  assert.equal(model.status,200);
  assert.equal(model.headers.get('content-type'),'application/octet-stream');
  assert.equal((await worker.fetch(makeRequest('/assets/research.mjs',{headers:owner}),env)).status,404);
  const initial=await worker.fetch(makeRequest('/research/api/settings',{headers:owner}),env);
  assert.deepEqual(await initial.json(),{experiments:legacyExperiments()});
  assert.deepEqual(allMethodIds,['recipe','webp-25','webp-text-crops']);
  const savedChoice=await worker.fetch(makeRequest('/research/api/settings',{headers:owner}),bindings(12));
  assert.deepEqual((await savedChoice.json()).experiments.filter(item=>item.enabled).map(item=>item.id),['webp-25','webp-text-crops']);
  const removedChoice=await worker.fetch(makeRequest('/research/api/settings',{headers:owner}),bindings(2));
  assert.deepEqual((await removedChoice.json()).experiments.filter(item=>item.enabled),[]);
  const legacyEdited={...defaults.recipe,thumbnailBytes:13500,referenceCount:3};
  const legacy=await worker.fetch(makeRequest('/research/api/settings',{headers:owner}),bindings(1,JSON.stringify({recipe:legacyEdited})));
  assert.deepEqual((await legacy.json()).experiments[0],{id:'recipe',name:'RePlump recipe',enabled:true,options:legacyEdited});
  const disabled=options('POST',{method:'recipe',operation:'reconstruct',model:'model'},keyHeaders);
  const config={experiments:parseExperiments([
    {id:'named-a',name:'Image only',options:{thumbnailBytes:21000}},
    {id:'named-b',name:'Hebrew crop prompt',options:{includeDescription:true,preset:'custom',customPrompt:'Describe the architecture in Hebrew.',includeReferences:true,referenceBytes:2400,referenceCount:2}},
    {id:'named-c',name:'Control',enabled:false},
    {id:'named-d',name:'Text and signs',options:{includeDescription:true,preset:'text'}},
  ])};
  const invalid={experiments:[{name:'Invalid custom',options:{includeDescription:true,preset:'custom'}}]};
  assert.equal((await worker.fetch(makeRequest('/research/api/settings',options('PUT',invalid)),env)).status,400);
  const crossOrigin=options('PUT',config,{...jsonHeaders,Origin:'https://elsewhere.example'});
  assert.equal((await worker.fetch(makeRequest('/research/api/settings',crossOrigin),env)).status,403);
  const saved=await worker.fetch(makeRequest('/research/api/settings',options('PUT',config)),env);
  assert.deepEqual(await saved.json(),config);
  assert.deepEqual(await (await worker.fetch(makeRequest('/research/api/settings',{headers:owner}),env)).json(),config);
  assert.equal((await worker.fetch(makeRequest('/research/api/model',disabled),env)).status,403);
});

test('reconstruction requests contain only the selected method inputs and enforce the budgets',async t=>{
  const {default:worker}=await import('../dist/server/index.js');
  const env=bindings();
  const demo=await readFile(new URL('../dist/demo/references/full.webp',import.meta.url));
  const webpOfSize=size=>'data:image/webp;base64,'+Buffer.concat([demo,Buffer.alloc(size-demo.length)]).toString('base64');
  const requests=[];
  t.mock.method(globalThis,'fetch',async(_url,init)=>{
    assert.equal(init.headers['HTTP-Referer'],'https://replump.mati-h.chatgpt.site');
    assert.equal(init.headers['X-OpenRouter-Title'],'RePlump');
    requests.push(JSON.parse(init.body));
    return Response.json({choices:[]});
  });
  const reconstruct=(method,input)=>worker.fetch(makeRequest('/research/api/model',
    options('POST',{method,operation:'reconstruct',model:'test/model',options:defaults[method],input},keyHeaders)),env);
  const reference={name:'detail.webp',box:{x:20,y:20,width:20,height:20},data:webpOfSize(3000)};
  const prompt='A red line of dark bricks.';
  const pure={prompt:'',webp:webpOfSize(25000),references:[]};
  assert.equal((await reconstruct('webp-25',pure)).status,200);
  assert.deepEqual(requests[0].messages[0].content.slice(1),[{type:'image_url',image_url:{url:pure.webp}}]);
  assert.equal((await reconstruct('webp-25',{...pure,prompt})).status,400);
  assert.equal((await reconstruct('webp-25',{...pure,references:[reference]})).status,400);
  assert.equal((await reconstruct('webp-25',{...pure,webp:webpOfSize(25001)})).status,400);

  assert.equal((await reconstruct('webp-7-text',pure)).status,403);
  assert.equal((await reconstruct('webp-15',pure)).status,403);

  const input={prompt,webp:webpOfSize(10000),references:[reference]};
  assert.equal((await reconstruct('webp-text-crops',input)).status,200);
  const combined=requests[1].messages[0].content;
  assert.deepEqual(combined.filter(part=>part.type==='image_url').map(part=>part.image_url.url),[input.webp,reference.data]);
  assert.ok(combined.some(part=>part.text===prompt));
  assert.equal((await reconstruct('webp-text-crops',{...input,prompt:'word '.repeat(201)})).status,400);
  assert.equal((await reconstruct('webp-text-crops',{...input,webp:webpOfSize(10001)})).status,400);
  assert.equal((await reconstruct('webp-text-crops',{...input,references:[]})).status,400);
  const oversizedCrop={...reference,data:webpOfSize(3001)};
  assert.equal((await reconstruct('webp-text-crops',{...input,references:[oversizedCrop]})).status,400);
  const recipe={prompt,dimensions:{width:160,height:120},webp:webpOfSize(5000),references:[reference]};
  assert.equal((await reconstruct('recipe',recipe)).status,200);
  assert.match(requests[2].messages[0].content[0].text,/Original dimensions/);
  assert.equal((await reconstruct('recipe',{...recipe,references:[oversizedCrop]})).status,400);
  assert.equal((await reconstruct('recipe',{...recipe,webp:webpOfSize(5001)})).status,400);
  assert.equal(requests.length,3);
});

test('both description workflows prioritize original-script transcription and crops for lettering',async t=>{
  const {default:worker}=await import('../dist/server/index.js');
  const env=bindings();
  const bodies=[];
  t.mock.method(globalThis,'fetch',async(_url,init)=>{
    bodies.push(JSON.parse(init.body));
    return Response.json({choices:[]});
  });
  const request=(method,operation,payload)=>worker.fetch(makeRequest('/research/api/model',
    options('POST',{method,operation,model:'test/model',options:defaults[method],...payload},keyHeaders)),env);
  const messages=[{role:'system',content:'Use the Title format.'},{role:'user',content:'Original image'}];
  assert.equal((await request('recipe','recipe',{analysis:{messages}})).status,200);
  const system=bodies[0].messages[0].content;
  assert.match(system,/Use the Title format/);
  assert.match(system,/original language and script/);
  assert.match(system,/Prioritize tight crops of important lettering/);
  assert.deepEqual(bodies[0].messages.slice(1),messages.slice(1));
  const original='data:image/png;base64,AAAA';
  assert.equal((await request('webp-text-crops','describe',{original})).status,200);
  assert.match(bodies[1].messages[0].content,/original language and script/);
  assert.match(bodies[1].messages[0].content,/at most 200 words/);
  assert.equal((await request('webp-text-crops','regions',{original})).status,200);
  assert.match(bodies[2].messages[0].content[0].text,/Prioritize faces and text/);
  assert.match(bodies[2].messages[0].content[0].text,/10 KB WebP/);
  assert.equal((await request('webp-7-text','transcribe',{original})).status,403);
  assert.equal((await request('webp-25','describe',{original})).status,400);
  assert.equal(bodies.length,3);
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

test('saved presets and reference switches are independent, with stale run options rejected',async t=>{
  const {default:worker}=await import('../dist/server/index.js');
  const demo=await readFile(new URL('../dist/demo/references/full.webp',import.meta.url));
  const webp='data:image/webp;base64,'+demo.toString('base64');
  const method='webp-25';
  const config={...defaults[method],thumbnailBytes:11000,includeReferences:true,referenceBytes:1000,referenceCount:1};
  const custom={...config,includeDescription:true,preset:'custom',customPrompt:'Describe the window in Spanish.',includeReferences:false};
  const text={...custom,preset:'text',customPrompt:''};
  const bodies=[];
  t.mock.method(globalThis,'fetch',async(_url,init)=>{
    bodies.push(JSON.parse(init.body));
    return Response.json({choices:[]});
  });
  const invoke=(settings,operation,payload,sent=settings)=>worker.fetch(makeRequest('/research/api/model',
    options('POST',{method,operation,model:'test/model',options:sent,...payload},keyHeaders)),
    bindings(4,JSON.stringify({...defaults,[method]:settings})));
  const original='data:image/png;base64,AAAA';
  assert.equal((await invoke(config,'regions',{original})).status,200);
  assert.match(bodies.at(-1).messages[0].content[0].text,/11 KB WebP/);
  assert.equal((await invoke(config,'describe',{original})).status,400);
  const crop={name:'window.webp',box:{x:10,y:10,width:10,height:10},data:webp};
  const input={prompt:'',webp,references:[crop]};
  assert.equal((await invoke(config,'reconstruct',{input})).status,200);
  assert.equal((await invoke(config,'reconstruct',{input:{...input,references:[crop,crop]}})).status,400);
  assert.equal((await invoke(config,'reconstruct',{input},defaults[method])).status,409);

  assert.equal((await invoke(custom,'describe',{original})).status,200);
  assert.equal(bodies.at(-1).messages[0].content,custom.customPrompt);
  assert.equal((await invoke(custom,'regions',{original})).status,400);
  assert.equal((await invoke(text,'describe',{original})).status,200);
  assert.match(bodies.at(-1).messages[0].content,/NO_READABLE_TEXT/);
  assert.equal((await invoke(text,'reconstruct',{input:{...input,references:[]}})).status,200);
  assert.equal(bodies.at(-1).messages[0].content.filter(part=>part.type==='text').length,1);
});
