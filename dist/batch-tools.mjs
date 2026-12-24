const objectSchema=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const number={type:'number'};
const point=objectSchema({x:number,y:number});
const rect=objectSchema({x:number,y:number,width:number,height:number});
const namedRect=objectSchema({...rect.properties,name:{type:'string'}});
const name=objectSchema({name:{type:'string'}});
const tool=(name,description,properties)=>({type:'function',function:{name,description,parameters:objectSchema(properties)}});

// All coordinates are percentages of the original image. Batch limits bound
// local work and the number of images passed back to the model.
const batches={
  sample_colors:{single:'sample_color',field:'points',limit:64,schema:point,description:'Read exact RGB HEX for many points at once (up to 64). Batch all independent color measurements.'},
  region_colors:{single:'region_colors',field:'regions',limit:12,schema:rect,description:'Sample a 5×5 color grid for each of up to 12 rectangular regions at once.'},
  preview_crops:{single:'preview_crop',field:'crops',limit:8,schema:rect,description:'Inspect up to 8 cropped regions at once without saving. Returns a separately labeled image for each successful crop.'},
  save_references:{single:'save_reference',field:'references',limit:20,schema:namedRect,description:'Crop and compress several references in one call. Each item has its own name and rectangle. Respect the remaining detail-reference limit; returns actual sizes and separately labeled compressed images.'},
  remove_references:{single:'remove_reference',field:'references',limit:20,schema:name,description:'Remove multiple previously saved detail references at once by exact filename. The full-image reference cannot be removed.'}
};
export const toolSpecs=[
  tool('get_image_info','Get original dimensions, saved references, byte budget and remaining reference capacity',{}),
  ...Object.entries(batches).map(([key,def])=>tool(key,def.description,{[def.field]:{type:'array',items:def.schema,minItems:1,maxItems:def.limit}}))
];

export function operationCount(name,args){
  const def=batches[name];
  return def&&Array.isArray(args?.[def.field])?args[def.field].length:1;
}
function checkAbort(signal){
  if(signal?.aborted)throw new DOMException('Aborted','AbortError');
}

export async function executeTool(name,args,runSingle,signal){
  checkAbort(signal);
  const def=batches[name];
  if(!def)return runSingle(name,args);
  const items=args?.[def.field];
  if(!Array.isArray(items)||items.length<1||items.length>def.limit)
    throw new Error(def.field+' must be an array of 1–'+def.limit+' items');

  const results=[],images=[];
  // Process in order, not concurrently: reference names and quotas are shared.
  // There is only one network tool response, regardless of local item count.
  for(const [index,item] of items.entries()){
    checkAbort(signal);
    try{
      if(!item||typeof item!=='object'||Array.isArray(item))throw new Error('Invalid item');
      const result=await runSingle(def.single,item);
      checkAbort(signal);
      const row={index:index+1,...result.text};
      results.push(row);
      if(result.image)images.push({image:result.image,text:row});
    }catch(error){
      if(error.name==='AbortError'||signal?.aborted)throw new DOMException('Aborted','AbortError');
      results.push({index:index+1,error:error.message??String(error)});
    }
  }
  const failed=results.filter(r=>r.error).length;
  return {text:{requested:items.length,succeeded:items.length-failed,failed,results},images};
}
