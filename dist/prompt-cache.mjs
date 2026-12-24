// OpenRouter prompt caching: a new sticky session per multi-turn compression.
// Keep the model, tool array and opening messages fixed for the entire run.
const qwenExplicit=new Set(['qwen/qwen3-max','qwen/qwen-plus','qwen/qwen3.6-plus','qwen/qwen3-coder-plus','qwen/qwen3-coder-flash']);
export function cacheMode(model){
  const id=model.replace(/^~/,'').split(':')[0];
  if(id.startsWith('anthropic/claude'))return 'claude';
  if(qwenExplicit.has(id))return 'qwen';
  return 'implicit';
}
export function cacheRequest(model,sessionId,messages,tools){
  const mode=cacheMode(model);
  let payload=messages;
  if(mode==='qwen'){
    // A text breakpoint after the original image marks the stable prefix.
    payload=messages.map((m,i)=>i===1?{...m,content:[...m.content,{type:'text',text:'Analyze the supplied original using the available tools.',cache_control:{type:'ephemeral'}}]}:m);
  }
  return {model,session_id:sessionId,messages:payload,tools,tool_choice:'auto',max_tokens:6000,
    ...(mode==='claude'?{cache_control:{type:'ephemeral'}}:{})};
}

const number=value=>value===null||value===undefined||value===''?null:(Number.isFinite(Number(value))&&Number(value)>=0?Number(value):null);
export function cacheUsage(usage){
  const input=number(usage?.prompt_tokens);
  const read=number(usage?.prompt_tokens_details?.cached_tokens);
  const write=number(usage?.prompt_tokens_details?.cache_write_tokens);
  return {input,read,write,cost:number(usage?.cost),hitRate:input>0&&read!==null?100*read/input:null};
}
// Estimate from catalog rates, not an actual counterfactual bill. Gemini
// explicit cache storage pricing is not treated as a per-token write premium.
export function cacheSavings(metrics,pricing,model){
  const {read,write}=metrics;
  if(read===null)return null;
  const input=number(pricing?.prompt),cached=number(pricing?.input_cache_read),writePrice=number(pricing?.input_cache_write);
  if(input===null||(read>0&&cached===null))return null;
  if(write>0&&(writePrice===null||model.startsWith('google/')))return null;
  return read*(input-(cached??input))-(write??0)*((writePrice??input)-input);
}
