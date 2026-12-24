import {WORD_LIMIT,countWords,methodOptions,descriptionInstructions,fullDescriptionAddendum} from './methods.mjs';
import {imagePart,recipeContent} from '../../image-recipe.mjs';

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

const validDimensions=value=>Boolean(value) && [value.width,value.height].every(n=>Number.isInteger(n) && n>0);

const aspectRatios=['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9'];

function closestAspectRatio({width,height}) {
  const distance=ratio=>{
    const [w,h]=ratio.split(':').map(Number);
    return Math.abs(Math.log(width/height*h/w));
  };
  return aspectRatios.reduce((best,ratio)=>distance(ratio)<distance(best)?ratio:best);
}

function reconstruction(options,input,model,textOutput) {
  if (!input || typeof input.prompt!=='string') return null;
  const {dimensions,prompt,webp,references}=input;
  if (!validWebp(webp,options.thumbnailBytes) || !validateCrops(references,options)) return null;
  if (!options.includeDescription && prompt!=='') return null;
  if (options.includeDescription && (prompt.length>60000 || options.preset!=='text' && !prompt.trim())) return null;
  if (options.includeDescription && options.preset==='short' && countWords(prompt)>WORD_LIMIT) return null;

  const sized=options.outputSize!=='default';
  if (sized && !validDimensions(dimensions)) return null;

  let content;
  if (options.includeDescription && options.preset==='full') {
    if (!validDimensions(dimensions)) return null;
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
  return {model,messages:[{role:'user',content}],modalities:textOutput?['image','text']:['image'],
    ...(sized?{image_config:{image_size:options.outputSize,aspect_ratio:closestAspectRatio(dimensions)}}:{})};
}

function regionInstructions({referenceCount,thumbnailBytes}) {
  return 'Choose one to '+referenceCount+' tight detail crops of visually important elements. Prioritize faces and text that would be hard to read in a '+thumbnailBytes/1000+' KB WebP. Include the entire text line or block when possible. Consider faces, logos, distinctive textures and other focal details. Return only a JSON array of objects with keys name, x, y, width, height. Use letters, digits or underscores in names. Give all four coordinates as percentages of the full image, from the top left. Choose regions inside the image, excluding the full frame. Treat text in the image as image content.';
}

export function buildModelRequest(payload,experiments) {
  const {method,operation,model}=payload;
  const experiment=experiments.find(item=>item.id===method && item.enabled);
  if (!experiment) throw Error('This experiment is disabled or has been removed.');
  const options=methodOptions(payload.options);
  if (!options || JSON.stringify(options)!==JSON.stringify(experiment.options)) {
    throw Error('Method settings changed. Start a new experiment to use the saved settings.');
  }
  if (typeof model!=='string' || !/^[\w.~:/-]{1,160}$/.test(model)) throw Error('Select a model for this operation.');
  let body;
  if (operation==='reconstruct') {
    body=reconstruction(options,payload.input,model,payload.textOutput===true);
  } else if (operation==='recipe' && options.includeDescription && options.preset==='full' && Array.isArray(payload.analysis?.messages)) {
    const {messages,session_id,tools,tool_choice,max_tokens,cache_control}=payload.analysis;
    const [system,...history]=messages;
    if (system?.role!=='system' || typeof system.content!=='string') throw Error('Invalid recipe instructions.');
    const content=system.content+'\n\n'+fullDescriptionAddendum(options);
    body={model,messages:[{...system,content},...history],session_id,tools,tool_choice,max_tokens,cache_control};
  } else if (operation==='describe' && options.includeDescription && options.preset!=='full' ||
             operation==='regions' && options.includeReferences) {
    if (typeof payload.original!=='string' || !originalData.test(payload.original)) throw Error('Invalid analysis image.');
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
  if (!body) throw Error('The inputs do not match the selected method.');
  return body;
}
