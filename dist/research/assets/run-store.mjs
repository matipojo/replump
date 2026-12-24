import {localDatabase} from '../../local-db.mjs';
import {addUsageCost} from '../../sessions.mjs';

// Image files live apart from the run records, so saving progress never rewrites them.
const transaction=localDatabase('replump-research-v1',{runs:{keyPath:'id'},summaries:{keyPath:'id'},files:undefined},'run history');
const filesOf=id=>IDBKeyRange.bound([id],[id,[]]);

const emptyCost=()=>({amount:0,reported:0,missing:0});
export const newCosts=()=>({analysis:emptyCost(),reconstruction:emptyCost()});
export const addCost=(costs,kind,value)=>{costs[kind]=addUsageCost(costs[kind],value)};

export function totalCost({analysis,reconstruction}) {
  return Object.fromEntries(['amount','reported','missing'].map(key=>[key,analysis[key]+reconstruction[key]]));
}

export function summaryOfRun({id,createdAt,status,run,costs,rows}) {
  const [first]=rows;
  const results=rows.flatMap(row=>row.results);
  return {
    id,createdAt,status,costs,
    title:first.name+(rows.length>1?' + '+(rows.length-1)+' more':''),
    experiments:run.enabled.map(method=>run.labels[method]),
    analysisModel:run.analysisName,reconstructionModel:run.imageName,
    scored:results.filter(result=>result.score).length,total:results.length,
  };
}

export const saveRun=(record,files=[])=>transaction(['runs','summaries','files'],'readwrite',tx=>{
  for (const {name,file} of files) tx.objectStore('files').put(file,[record.id,name]);
  tx.objectStore('runs').put(record);
  tx.objectStore('summaries').put(summaryOfRun(record));
});
export const readRun=id=>transaction(['runs'],'readonly',tx=>tx.objectStore('runs').get(id));
export const readFile=(id,name)=>transaction(['files'],'readonly',tx=>tx.objectStore('files').get([id,name]));
export async function listRuns() {
  const items=await transaction(['summaries'],'readonly',tx=>tx.objectStore('summaries').getAll());
  return items.sort((a,b)=>b.createdAt-a.createdAt);
}
export const deleteRun=id=>transaction(['runs','summaries','files'],'readwrite',tx=>{
  tx.objectStore('runs').delete(id);
  tx.objectStore('summaries').delete(id);
  tx.objectStore('files').delete(filesOf(id));
});
export const clearRuns=()=>transaction(['runs','summaries','files'],'readwrite',tx=>{
  for (const store of ['runs','summaries','files']) tx.objectStore(store).clear();
});
