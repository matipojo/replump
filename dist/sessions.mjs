// Session content stays in this browser's IndexedDB, separate from the API key.
export const defaultModels={vision:'anthropic/claude-sonnet-5.6',imageModel:'google/gemini-nano-banana-3'};
const cleanTitle=value=>String(value??'').replace(/^[\s*#]+|[\s*#]+$/g,'').replace(/\s+/g,' ').slice(0,100);
export function promptTitle(prompt,fallback='Untitled image'){
  const first=String(prompt??'').trim().split(/\r?\n/)[0];
  const labeled=first?.match(/^\s*(?:#{1,6}\s+)?(?:\*\*)?title\s*:\s*(?:\*\*)?(.+)$/i);
  const heading=first?.match(/^\s*#{1,6}\s+(.+)$/);
  return cleanTitle(labeled?.[1]??heading?.[1]??fallback)||'Untitled image';
}
export function ensurePromptTitle(prompt,fallback){
  const content=String(prompt??'').trim();
  const first=content.split(/\r?\n/)[0];
  const hasTitle=/^\s*(?:(?:#{1,6}\s+)?(?:\*\*)?title\s*:|#{1,6}\s+)/i.test(first);
  return hasTitle?content:'Title: '+promptTitle('',fallback)+'\n\n'+content;
}
export function fileTitle(filename){
  return cleanTitle(String(filename??'').replace(/\.[^.]+$/,'').replace(/[_-]+/g,' '))||'Untitled image';
}
// Reported costs are authoritative; an unreported request makes the amount incomplete.
export function addUsageCost(previous,value){
  const next={amount:0,reported:0,missing:0,...previous};
  if(typeof value==='number'&&Number.isFinite(value)&&value>=0){next.amount+=value;next.reported++}
  else next.missing++;
  return next;
}
function formatAmount(amount,lowerBound=false){return (lowerBound?Math.floor((amount+1e-12)*100)/100:amount).toFixed(2)}
export function costLabel(cost){
  if(!cost?.reported)return '—';
  return (cost.missing?'≥':cost.approximate?'~':'')+'$'+formatAmount(cost.amount,!!cost.missing);
}
export function pairCost(record){
  const a=record?.analysisCost,r=record?.reconstructionCost;
  if(!a?.reported&&!r?.reported)return '—';
  const partial=!a?.reported||a.missing||(record.reconstructionAttempted&&(!r?.reported||r.missing));
  return (partial?'≥':a?.approximate||r?.approximate?'~':'')+'$'+formatAmount((a?.amount??0)+(r?.amount??0),!!partial);
}
export function forkSession(parent,id,createdAt){
  return {id,title:parent.title,createdAt,analysisModel:parent.analysisModel||'',reconstructionModel:'',status:'ready',
    analysisCost:parent.analysisCost?{...parent.analysisCost}:null,reconstructionCost:null,reconstructionAttempted:false,
    analysisLog:parent.analysisLog||'',parentSessionId:parent.id};
}
// Older sessions did not persist costs. Recover only clearly attributable logged amounts.
export function restoreLegacyCosts(record){
  if(Object.hasOwn(record,'analysisCost'))return record;
  const lines=String(record.log||'').split('\n');
  const end=lines.findIndex(line=>line.includes('Reconstruction prompt received'));
  const roundCost=line=>line?.match(/Round cost \$([0-9.]+) · Total \$/)?.[1];
  let analysisCost=null,reconstructionCost=null;
  if(end>=0){
    const analysis=lines.slice(0,end),charges=analysis.map(roundCost).filter(x=>x!==undefined);
    if(charges.length){
      analysisCost=charges.reduce((cost,v)=>addUsageCost(cost,Number(v)),null);
      const rounds=analysis.filter(line=>/Round \d+ · .*Cache (?:HIT|MISS)|Round \d+ · Provider did not report prompt cache usage/.test(line)).length;
      analysisCost.approximate=true;analysisCost.missing=Math.max(0,rounds-charges.length);
    }
  }
  const success=lines.findLastIndex(line=>(line.includes('Reconstruction used a separate request with only the package')||line.includes('Reconstruction used a separate request with only the image recipe')));
  if(record.output&&success>=0){
    const prior=lines[success-1]?.includes('Remote image could not be copied locally')?lines[success-2]:lines[success-1];
    const amount=roundCost(prior);
    if(amount!==undefined)reconstructionCost={...addUsageCost(null,Number(amount)),approximate:true};
  }
  return {...record,analysisCost,reconstructionCost,reconstructionAttempted:!!(record.reconstructionModel||record.output||success>=0||record.restoreError),analysisLog:end>=0?lines.slice(0,end+1).join('\n')+'\n':''};
}
export function summaryOf(record){
  return {id:record.id,title:record.title,createdAt:record.createdAt,analysisModel:record.analysisModel||'',reconstructionModel:record.reconstructionModel||'',status:record.status,analysisCost:record.analysisCost??null,reconstructionCost:record.reconstructionCost??null,reconstructionAttempted:!!(record.reconstructionAttempted||record.reconstructionModel||record.output),parentSessionId:record.parentSessionId??null};
}
export function isRecentModel(model,now=new Date()){
  const created=Number(model?.created);
  if(!Number.isFinite(created)||created<=0)return true; // unknown age, don't assume old
  const cutoff=new Date(now);cutoff.setUTCFullYear(cutoff.getUTCFullYear()-1);
  return created*1000>=cutoff.getTime();
}

const DB='replump-sessions-v1';
let connection;
function database(){
  if(!connection)connection=new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains('sessions'))db.createObjectStore('sessions',{keyPath:'id'});
      if(!db.objectStoreNames.contains('summaries'))db.createObjectStore('summaries',{keyPath:'id'});
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error??new Error('Could not open session history'));
    req.onblocked=()=>reject(new Error('Session history is blocked by another tab'));
  }).catch(error=>{connection=undefined;throw error});
  return connection;
}
async function transaction(stores,mode,action){
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(stores,mode);
    let result;
    tx.oncomplete=()=>resolve(result?.result);
    tx.onerror=()=>reject(tx.error??new Error('Session storage failed'));
    tx.onabort=()=>reject(tx.error??new Error('Session storage was aborted'));
    try{result=action(tx)}catch(error){tx.abort();reject(error)}
  });
}
export const saveSession=record=>transaction(['sessions','summaries'],'readwrite',tx=>{
  tx.objectStore('sessions').put(record);tx.objectStore('summaries').put(summaryOf(record));
});
export const readSession=id=>transaction(['sessions'],'readonly',tx=>tx.objectStore('sessions').get(id));
export async function listSessions(){
  const items=await transaction(['summaries'],'readonly',tx=>tx.objectStore('summaries').getAll());
  return (items??[]).sort((a,b)=>b.createdAt-a.createdAt);
}
export const clearSessions=()=>transaction(['sessions','summaries'],'readwrite',tx=>{
  tx.objectStore('sessions').clear();tx.objectStore('summaries').clear();
});
export const deleteSession=id=>transaction(['sessions','summaries'],'readwrite',tx=>{
  tx.objectStore('sessions').delete(id);tx.objectStore('summaries').delete(id);
});
