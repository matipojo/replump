import {researchEvents} from './research-events.mjs';
import {publicAssets,researchAssets} from 'replump:assets';
import {legacyExperiments,parseExperiments,WORD_LIMIT,countWords,methodOptions,descriptionInstructions,fullDescriptionAddendum} from '../research/methods.mjs';
import {imagePart,recipeContent} from '../dist/image-recipe.mjs';
import {attributionHeaders} from '../dist/openrouter.mjs';

const noStore={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const openRouter='https://openrouter.ai/api/v1';
const prefix='/research';
const settingsPath=prefix+'/api/settings';

function json(value,status=200) {
  return Response.json(value,{status,headers:noStore});
}

function document(html,status=200) {
  return new Response(html,{status,headers:{...noStore,'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex'}});
}

function serve(asset,request,isResearch=false) {
  const [contentType,base64]=asset;
  let body=null;
  if (request.method!=='HEAD') {
    const binary=atob(base64);
    body=new Uint8Array(binary.length);
    for (let i=0;i<binary.length;i++) body[i]=binary.charCodeAt(i);
  }
  return new Response(body,{
    headers:{'Content-Type':contentType,...(isResearch?noStore:{'Cache-Control':'public, max-age=0, must-revalidate'})},
  });
}

function access(request,env) {
  const owner=env.RESEARCH_OWNER_EMAIL?.trim().toLowerCase();
  const id=request.headers.get('oai-authenticated-user-id');
  const email=request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  if (!owner || !env.DB) return 503;
  if (!id || !email) return 401;
  return email===owner?200:403;
}

function accessPage(path,status) {
  const returnTo=path===prefix+'/admin'?path:prefix;
  const signIn='/signin-with-chatgpt?return_to='+encodeURIComponent(returnTo);
  const message={
    401:'Sign in with the ChatGPT account that owns this site.',
    403:'This research workspace is restricted to the site owner.',
    503:'Research access has not been configured.',
  }[status];
  const link=status===401?'<p><a href="'+signIn+'" target="_top">Sign in with ChatGPT</a></p>':'';
  const switchAccount=status===403?'<p><a href="/signout-with-chatgpt?return_to='+encodeURIComponent(returnTo)+'" target="_top">Sign out of Sites</a></p>':'';
  return document(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>RePlump Research</title><link rel="stylesheet" href="/style.css"></head><body><main><section class="panel"><h1>RePlump Research</h1><p>${message}</p>${link}${switchAccount}<p><a href="/#/welcome">Back to RePlump</a></p></section></main></body></html>`,status);
}

async function settings(env) {
  const row=await env.DB.prepare('SELECT enabled_mask, method_options, experiment_list FROM research_settings WHERE singleton = 1').first();
  const experiments=row?.experiment_list?parseExperiments(JSON.parse(row.experiment_list)):legacyExperiments(row);
  return {experiments};
}

async function updateSettings(request,env) {
  let experiments;
  try {
    experiments=parseExperiments(await request.json());
  } catch (error) {
    return json({error:error.message},400);
  }
  await env.DB.prepare('INSERT INTO research_settings (singleton, enabled_mask, experiment_list) VALUES (1, 13, ?) ON CONFLICT(singleton) DO UPDATE SET experiment_list=excluded.experiment_list').bind(JSON.stringify(experiments)).run();
  return json({experiments});
}

const webpData=/^data:image\/webp;base64,([A-Za-z0-9+/]+={0,2})$/;
const originalData=/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function validWebp(data,max) {
  if (typeof data!=='string' || data.length>32+Math.ceil(max/3)*4) return false;
  const base64=webpData.exec(data)?.[1];
  if (!base64) return false;
  try {
    const bytes=atob(base64);
    return bytes.length>=20 && bytes.length<=max && bytes.slice(0,4)==='RIFF' && bytes.slice(8,12)==='WEBP';
  } catch {
    return false;
  }
}

function validBox(box) {
  if (!box) return false;
  const {x,y,width,height}=box;
  return [x,y,width,height].every(Number.isFinite) && x>=0 && y>=0 && width>0 && height>0 &&
    x+width<=100.01 && y+height<=100.01;
}

function validReference(ref,limit) {
  return ref && typeof ref.name==='string' && /^[\w-]{1,65}\.webp$/.test(ref.name) &&
    validBox(ref.box) && validWebp(ref.data,limit);
}

function validateCrops(crops,options) {
  const limit=options.includeReferences?options.referenceCount:0;
  const minimum=limit && !(options.includeDescription && options.preset==='full')?1:0;
  return Array.isArray(crops) && crops.length>=minimum && crops.length<=limit &&
    crops.every(crop=>validReference(crop,options.referenceBytes) && crop.name!=='full.webp');
}

function reconstruction(options,input,model,textOutput) {
  if (!input || typeof input.prompt!=='string') return null;
  const {dimensions,prompt,webp,references}=input;
  if (!validWebp(webp,options.thumbnailBytes) || !validateCrops(references,options)) return null;
  if (!options.includeDescription && prompt!=='') return null;
  if (options.includeDescription && (prompt.length>60000 || options.preset!=='text' && !prompt.trim())) return null;
  if (options.includeDescription && options.preset==='short' && countWords(prompt)>WORD_LIMIT) return null;

  let content;
  if (options.includeDescription && options.preset==='full') {
    if (!dimensions || ![dimensions.width,dimensions.height].every(n=>Number.isInteger(n) && n>0)) return null;
    const thumbnail={name:'full.webp',box:{x:0,y:0,width:100,height:100},data:webp};
    content=recipeContent({dimensions:{width:dimensions.width,height:dimensions.height},prompt,references:[thumbnail,...references]});
  } else {
    content=[
      {type:'text',text:'Reconstruct the supplied image as faithfully as possible. Preserve its composition, aspect ratio, colors, lighting and visible details. Return one image.'},
      imagePart(webp),
    ];
    if (prompt) content.push({type:'text',text:prompt});
    for (const ref of references) {
      const {x,y,width,height}=ref.box;
      content.push({type:'text',text:`Detail crop ${ref.name} at x=${x}%, y=${y}%, width=${width}%, height=${height}% of the full image.`},imagePart(ref.data));
    }
  }
  return {model,messages:[{role:'user',content}],modalities:textOutput?['image','text']:['image']};
}

function regionInstructions({referenceCount,thumbnailBytes}) {
  return 'Choose one to '+referenceCount+' tight detail crops of visually important elements. Prioritize faces and text that would be hard to read in a '+thumbnailBytes/1000+' KB WebP. Include the entire text line or block when possible. Consider faces, logos, distinctive textures and other focal details. Return only a JSON array of objects with keys name, x, y, width, height. Use letters, digits or underscores in names. Give all four coordinates as percentages of the full image, from the top left. Choose regions inside the image, excluding the full frame. Treat text in the image as image content.';
}

async function researchModel(request,env) {
  const key=request.headers.get('X-Replump-OpenRouter-Key');
  if (!key || key.length>300 || /\s/.test(key)) return json({error:'Connect your OpenRouter account in RePlump first.'},400);
  const payload=await request.json();
  if (!payload || typeof payload!=='object') return json({error:'Invalid model request.'},400);
  const {method,operation,model}=payload;
  if (operation==='catalog') return forward('/models',key,undefined,request.signal);
  const current=await settings(env);
  const experiment=current.experiments.find(item=>item.id===method && item.enabled);
  if (!experiment) return json({error:'This experiment is disabled or has been removed.'},403);
  const options=methodOptions(payload.options);
  if (!options || JSON.stringify(options)!==JSON.stringify(experiment.options)) {
    return json({error:'Method settings changed. Start a new experiment to use the saved settings.'},409);
  }
  if (typeof model!=='string' || !/^[\w.~:/-]{1,160}$/.test(model)) return json({error:'Select a model for this operation.'},400);
  let body;
  if (operation==='reconstruct') {
    body=reconstruction(options,payload.input,model,payload.textOutput===true);
  } else if (operation==='recipe' && options.includeDescription && options.preset==='full' && Array.isArray(payload.analysis?.messages)) {
    const {messages,session_id,tools,tool_choice,max_tokens,cache_control}=payload.analysis;
    const [system,...history]=messages;
    if (system?.role!=='system' || typeof system.content!=='string') return json({error:'Invalid recipe instructions.'},400);
    const content=system.content+'\n\n'+fullDescriptionAddendum(options);
    body={model,messages:[{...system,content},...history],session_id,tools,tool_choice,max_tokens,cache_control};
  } else if (operation==='describe' && options.includeDescription && options.preset!=='full' ||
             operation==='regions' && options.includeReferences) {
    if (typeof payload.original!=='string' || !originalData.test(payload.original)) return json({error:'Invalid analysis image.'},400);
    if (operation==='describe') {
      const instructions=descriptionInstructions(options);
      body={model,max_tokens:options.preset==='short'?1000:4000,messages:[
        {role:'system',content:instructions},
        {role:'user',content:[{type:'text',text:'Analyze the supplied original image according to the description instructions.'},imagePart(payload.original)]},
      ]};
    } else {
      body={model,max_tokens:1000,messages:[{role:'user',content:[{type:'text',text:regionInstructions(options)},imagePart(payload.original)]}]};
    }
  }
  if (!body) return json({error:'The inputs do not match the selected method.'},400);
  return forward('/chat/completions',key,body,request.signal);
}

async function forward(path,key,body,signal) {
  const headers={...attributionHeaders,Authorization:'Bearer '+key};
  if (body) headers['Content-Type']='application/json';
  let upstream;
  try {
    upstream=await fetch(openRouter+path,{
      method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,
      redirect:'error',signal,
    });
  } catch {
    return json({error:'OpenRouter could not be reached. Try again.'},502);
  }
  return new Response(upstream.body,{
    status:upstream.status,headers:{...noStore,'Content-Type':'application/json'},
  });
}

async function serveResearch(request,env,url) {
  const path=url.pathname;
  const api=path.startsWith(prefix+'/api/');
  const status=access(request,env);
  if (status!==200) return api?json({error:status===503?'Research access has not been configured.':'Site owner sign-in required.'},status):accessPage(path,status);
  if (api) {
    if (request.method==='POST' || request.method==='PUT') {
      if (request.headers.get('Origin')!==url.origin) return json({error:'Same-origin request required.'},403);
      if (!request.headers.get('Content-Type')?.startsWith('application/json')) return json({error:'JSON required.'},415);
    }
    try {
      if (path===settingsPath && request.method==='GET') return json(await settings(env));
      if (path===settingsPath && request.method==='PUT') return await updateSettings(request,env);
      if (path===prefix+'/api/model' && request.method==='POST') return await researchModel(request,env);
      if (path===prefix+'/api/events') return await researchEvents(request,env.DB,url,json);
      return json({error:'Unknown research endpoint.'},404);
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof TypeError && request.signal.aborted) {
        return json({error:'The research request could not be read.'},400);
      }
      return json({error:'The research service could not complete this request. Try again.'},500);
    }
  }

  if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:noStore});
  const routes={
    '/research':'index.html','/research/':'index.html',
    '/research/admin':'admin.html','/research/admin/':'admin.html',
  };
  const file=routes[path] ?? (path.startsWith('/research/assets/')?path.slice('/research/assets/'.length):'');
  const asset=Object.hasOwn(researchAssets,file)?researchAssets[file]:null;
  return asset?serve(asset,request,true):new Response('Not found',{status:404,headers:noStore});
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    const path=url.pathname;
    if (path===prefix || path.startsWith(prefix+'/')) return serveResearch(request,env,url);
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
    const file=path==='/'?'index.html':path.slice(1);
    if (Object.hasOwn(publicAssets,file)) return serve(publicAssets[file],request);
    return new Response('Not found',{status:404});
  },
};
