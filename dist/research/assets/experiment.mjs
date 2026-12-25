import {analyzeRecipe,createRecipeTools,outputImage,responseText} from '../../image-recipe.mjs';
import {encodeReference} from '../../reference-encoding.mjs';
import {ensurePromptTitle,fileTitle} from '../../sessions.mjs';
import {fitImage} from '../../workflow.mjs';
import {attributionHeaders} from '../../openrouter.mjs';
import {checksThumbnail,limitPrompt,countWords} from './methods.mjs';
import {buildModelRequest} from './model-request.mjs';
import {loadExperiments} from './storage.mjs';
import {preparePixels,comparePixels} from './similarity.mjs';

const openRouter='https://openrouter.ai/api/v1';
const full={x:0,y:0,width:100,height:100};
const metricEdge=256;
const utf8=new TextEncoder();

export const bytes=value=>utf8.encode(value).byteLength;

export function canvas(width,height) {
  const frame=document.createElement('canvas');
  frame.width=Math.max(1,Math.round(width));
  frame.height=Math.max(1,Math.round(height));
  return frame;
}

function dataURL(file) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('Could not read the image.'));
    reader.readAsDataURL(file);
  });
}

export function imageFrom(url) {
  return new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve(image);
    image.onerror=()=>reject(Error('Could not decode the image.'));
    image.src=url;
  });
}

function webp(canvas,quality) {
  return new Promise((resolve,reject)=>canvas.toBlob(file=>{
    if (file?.type==='image/webp') resolve(file);
    else reject(Error('This browser does not support WebP encoding.'));
  },'image/webp',quality));
}

function boxValid(box) {
  const {x,y,width,height}=Object.fromEntries(Object.keys(full).map(key=>[key,Number(box?.[key])]));
  if (![x,y,width,height].every(Number.isFinite) || x<0 || y<0 || width<=0 || height<=0 ||
      x+width>100.01 || y+height>100.01) throw Error('The crop must fit within the original image.');
  return {x,y,width,height};
}

function regionOf(image,box=full,limit=2048) {
  const {x,y,width,height}=boxValid(box);
  const w=image.width*width/100, h=image.height*height/100;
  const scale=Math.min(1,limit/Math.max(w,h));
  const frame=canvas(w*scale,h*scale);
  frame.getContext('2d').drawImage(image,image.width*x/100,image.height*y/100,w,h,0,0,frame.width,frame.height);
  return frame;
}

async function encodeSmallImage(image,cap,signal) {
  let edge=Math.min(1600,Math.max(image.width,image.height));
  while (true) {
    signal.throwIfAborted();
    const frame=regionOf(image,full,edge);
    const high=await webp(frame,.95);
    let best=high;
    if (high.size>cap) {
      best=await webp(frame,.06);
      if (best.size>cap) {
        if (edge===1) throw Error('Could not encode a WebP within '+cap+' bytes.');
        edge=Math.max(1,Math.floor(edge*.78));
        continue;
      }
      let low=.06, highQuality=.95;
      for (let attempt=0;attempt<8;attempt++) {
        const candidate=(low+highQuality)/2;
        const file=await webp(frame,candidate);
        if (file.size<=cap) {
          low=candidate;
          if (file.size>best.size) best=file;
        } else {
          highQuality=candidate;
        }
      }
    }
    return {name:'original-'+cap/1000+'kb.webp',data:await dataURL(best),bytes:best.size,width:frame.width,height:frame.height};
  }
}

function metricPixels(image,width,height) {
  const frame=canvas(width,height);
  const context=frame.getContext('2d',{willReadFrequently:true});
  context.fillStyle='#808080';
  context.fillRect(0,0,width,height);
  context.imageSmoothingQuality='high';
  const fit=fitImage(image.width,image.height,width,height);
  context.drawImage(image,fit.x,fit.y,fit.width,fit.height);
  return preparePixels(context.getImageData(0,0,width,height));
}

export async function requestModel(payload,key,signal) {
  const catalog=payload.operation==='catalog';
  const body=catalog?undefined:JSON.stringify(buildModelRequest(payload,loadExperiments()));
  const response=await fetch(openRouter+(catalog?'/models':'/chat/completions'),{
    method:body?'POST':'GET',
    headers:{...attributionHeaders,Authorization:'Bearer '+key,...(body?{'Content-Type':'application/json'}:{})},
    body,signal,
  });
  const result=await response.json().catch(()=>null);
  if (!response.ok || result?.error || !result) {
    throw Error(result?.error?.message || result?.error || 'Model request failed ('+response.status+').');
  }
  return result;
}

export async function makeExperiment(row,options,signal) {
  const image=await imageFrom(row.original);
  signal.throwIfAborted();
  const dimensions={width:image.width,height:image.height};
  row.dimensions=dimensions;
  const scale=metricEdge/Math.max(image.width,image.height);
  const width=Math.max(1,Math.round(image.width*scale)), height=Math.max(1,Math.round(image.height*scale));
  const original=metricPixels(image,width,height);
  const region=(box,limit)=>regionOf(image,box,limit);
  const encode=(box,name,cap)=>encodeReference({box,name,cap,region,canvas,blob:webp,dataURL});
  const {analysisModel,imageModel,textOutput,key,methodOptions}=options;
  async function modelRequest(operation,method,body,signal,model=analysisModel) {
    const response=await requestModel({operation,method,model,options:methodOptions[method],...body},key,signal);
    options.onCost(operation==='reconstruct'?'reconstruction':'analysis',response.usage?.cost);
    return response;
  }
  let analysisImage;
  const source=()=>analysisImage ??=region(undefined,1600).toDataURL('image/jpeg',.94);

  async function answer(operation,method,body,signal) {
    const response=await modelRequest(operation,method,body,signal);
    const text=responseText(response.choices?.[0]?.message?.content).trim();
    if (!text) throw Error('The analysis model returned no thumbnail check.');
    return text;
  }

  async function thumbnailCheck(method,thumbnail,signal,progress) {
    progress('Reading the thumbnail');
    const reading=await answer('reading',method,{thumbnail:thumbnail.data},signal);
    progress('Comparing with the original');
    return {reading,gaps:await answer('gaps',method,{original:source(),reading},signal)};
  }

  async function recipe(method,thumbnail,signal,progress) {
    const settings=methodOptions[method];
    const maxReferences=settings.includeReferences?settings.referenceCount:0;
    const references=[{...thumbnail,box:full}];
    const runSingleTool=createRecipeTools({
      source:()=>image,dimensions:()=>dimensions,refs:()=>references,
      budget:()=>settings.referenceBytes,maxRefs:()=>maxReferences,
      canvas,boxValid,region,encode:(box,name)=>encode(box,name,settings.referenceBytes),
    });
    const check=checksThumbnail(settings)?await thumbnailCheck(method,thumbnail,signal,progress):null;
    progress('Analyzing recipe');
    const description=await analyzeRecipe({
      request:(_path,analysis,signal)=>modelRequest('recipe',method,{analysis},signal),
      model:analysisModel,sessionId:crypto.randomUUID(),signal,runSingleTool,dimensions,maxReferences,
      flat:region(undefined,1800).toDataURL('image/png'),notes:check?'Gaps between the thumbnail reading and the original:\n'+check.gaps:'',onRound:round=>progress('Analyzing recipe · round '+round),
    });
    return {references:references.slice(1),prompt:ensurePromptTitle(description,fileTitle(row.file.name)),...(check?{check}:{})};
  }

  async function description(method,signal) {
    const response=await modelRequest('describe',method,{original:source()},signal);
    const raw=responseText(response.choices?.[0]?.message?.content).trim();
    const {preset}=methodOptions[method];
    if (preset==='text' && /^NO_READABLE_TEXT\.?$/i.test(raw)) return '';
    const result=preset==='short'?limitPrompt(raw):raw;
    if (!result || !countWords(result)) throw Error('The analysis model returned no description.');
    return result;
  }

  async function detailCrops(method,webp,signal) {
    const {referenceCount,referenceBytes,cropSelection}=methodOptions[method];
    const response=await modelRequest('regions',method,{original:source(),...(cropSelection==='lost'?{thumbnail:webp.data}:{})},signal);
    const text=responseText(response.choices?.[0]?.message?.content).trim().replace(/^```(?:json)?\s*|\s*```$/gi,'');
    let regions;
    try { regions=JSON.parse(text); } catch { throw Error('The analysis model returned unreadable crop coordinates.'); }
    if (!Array.isArray(regions) || !regions.length || regions.length>referenceCount) {
      throw Error('The analysis model did not select valid detail crops.');
    }
    const crops=[];
    for (const [index,selected] of regions.entries()) {
      signal.throwIfAborted();
      const box=boxValid(selected);
      if (box.width*box.height>=9900) throw Error('A selected detail crop covered the full image.');
      const name=String(selected.name || 'detail').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,42) || 'detail';
      crops.push(await encode(box,name+'_'+(index+1)+'.webp',referenceBytes));
    }
    return crops;
  }

  async function getWebp(limit,signal) {
    const compressed=row.derived.webp ??= {};
    compressed[limit] ??=await encodeSmallImage(image,limit,signal);
    return compressed[limit];
  }

  async function inputs(method,signal,progress) {
    const {includeThumbnail,thumbnailBytes,includeDescription,preset,includeReferences,referenceBytes,referenceCount,cropSelection}=methodOptions[method];
    const fullDescription=includeDescription && preset==='full';
    progress('Compressing '+thumbnailBytes/1000+' KB WebP');
    const compressed=await getWebp(thumbnailBytes,signal);
    const webp=fullDescription?{...compressed,name:'full.webp'}:compressed;
    const sent=includeThumbnail?{webp}:{};
    if (fullDescription) {
      return {dimensions,...sent,...await recipe(method,webp,signal,progress)};
    }
    let prompt='', references=[];
    if (includeDescription) {
      if (preset==='text') {
        if (row.annotations.text.some(region=>region.text.trim())) {
          if (row.derived.transcription===undefined) {
            progress('Writing text transcription');
            row.derived.transcription=await description(method,signal);
          }
          prompt=row.derived.transcription;
        }
      } else {
        progress('Writing description');
        prompt=await description(method,signal);
      }
    }
    if (includeReferences) {
      const crops=row.derived.crops ??= {};
      const budget=[thumbnailBytes,referenceBytes,referenceCount,cropSelection].join(':');
      if (!crops[budget]) {
        progress('Selecting detail crops');
        crops[budget]=await detailCrops(method,webp,signal);
      }
      references=crops[budget];
    }
    return {dimensions,...sent,prompt,references};
  }

  async function reconstruct(method,input,signal) {
    const {prompt,references,webp,dimensions}=input;
    const response=await modelRequest('reconstruct',method,{
      input:{prompt,references,webp:webp?.data,dimensions},textOutput,
    },signal,imageModel);
    const url=outputImage(response);
    if (!url) throw Error('The model returned no image. Try another reconstruction model.');
    if (!/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(url) && !/^https:\/\//.test(url)) {
      throw Error('The model returned an unsupported image format.');
    }
    return {url,cost:response.usage?.cost};
  }

  async function receive(url,signal) {
    const response=await fetch(url,{signal,credentials:'omit',referrerPolicy:'no-referrer'});
    if (!response.ok) throw Error('Could not read the reconstructed image.');
    const file=await response.blob();
    if (!/^image\/(?:png|jpeg|webp)$/.test(file.type)) throw Error('The model returned an unsupported image format.');
    return file;
  }

  async function score(file,signal) {
    const local=URL.createObjectURL(file);
    try {
      const result=await imageFrom(local);
      signal.throwIfAborted();
      return {
        output:{url:local,bytes:file.size,width:result.width,height:result.height},
        score:comparePixels(original,metricPixels(result,width,height)),
      };
    } catch (error) {
      URL.revokeObjectURL(local);
      throw error;
    }
  }

  return {inputs,reconstruct,receive,score};
}
