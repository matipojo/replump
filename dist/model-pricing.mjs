// OpenRouter catalog pricing is per token; show US dollars per million tokens.
export function usdPerMillion(value){
  if(value===null||value===undefined||String(value).trim()==='')return '—';
  const n=Number(value)*1e6;
  if(!Number.isFinite(n)||n<0)return 'Variable';
  if(n===0)return '$0';
  if(n<0.000001)return '<$0.000001';
  return '$'+n.toLocaleString('en-US',{maximumSignificantDigits:6,useGrouping:false});
}
export function tokenPrices(model){
  const p=model?.pricing;
  return usdPerMillion(p?.prompt)+'/'+usdPerMillion(p?.completion);
}

// The first segment of an OpenRouter model ID identifies its publisher,
// rather than the inference endpoint OpenRouter may route a request to.
const publisherNames={'openai':'OpenAI','anthropic':'Anthropic','google':'Google','x-ai':'xAI','meta-llama':'Meta','qwen':'Qwen','z-ai':'Z.AI','deepseek':'DeepSeek','mistralai':'Mistral AI','openrouter':'OpenRouter','moonshotai':'Moonshot AI','minimax':'MiniMax'};
function publisher(model){
  const id=String(model.id??'').replace(/^~/,'');
  return id.includes('/')?id.split('/')[0].toLowerCase():'other';
}
function outputPrice(model){
  const value=model.pricing?.completion;
  if(value===null||value===undefined||String(value).trim()==='')return Infinity;
  const price=Number(value);
  return Number.isFinite(price)&&price>=0?price:Infinity;
}
const compareNames=(a,b)=>String(a??'').localeCompare(String(b??''),'en',{numeric:true,sensitivity:'base'});
export function groupModels(models){
  const grouped=new Map();
  for(const model of models){
    const key=publisher(model);
    if(!grouped.has(key))grouped.set(key,[]);
    grouped.get(key).push(model);
  }
  return [...grouped].map(([key,items])=>({
    key,
    label:publisherNames[key]??key.split('-').map(word=>word.charAt(0).toUpperCase()+word.slice(1)).join(' '),
    models:items.sort((a,b)=>{
      const x=outputPrice(a),y=outputPrice(b);
      if(x!==y)return x<y?-1:1;
      return compareNames(a.name,b.name)||compareNames(a.id,b.id);
    })
  })).sort((a,b)=>compareNames(a.label,b.label)||compareNames(a.key,b.key));
}

// Hide asynchronous Batch API variants; keep ordinary models even if their
// metadata advertises optional batch support or their description mentions it.
export function isBatchVariant(model){
  const batchMarker=/(^|[^a-z0-9])batch([^a-z0-9]|$)/i;
  return batchMarker.test(String(model?.id??''))||batchMarker.test(String(model?.name??''));
}
