const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const graphemes=new Intl.Segmenter('und',{granularity:'grapheme'});
const tolerance=1e-9;

export function imageBox(left,top,right,bottom) {
  if (![left,top,right,bottom].every(Number.isFinite)) return null;
  const x=clamp(left,0,1), y=clamp(top,0,1);
  const width=clamp(right,0,1)-x, height=clamp(bottom,0,1)-y;
  return width>0 && height>0?{x,y,width,height}:null;
}

function intersectionArea(a,b) {
  const width=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x));
  const height=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
  return width*height;
}

export function intersectionOverUnion(a,b) {
  const overlap=intersectionArea(a,b);
  return overlap/(a.width*a.height+b.width*b.height-overlap);
}

function geometricScore(a,b) {
  const x=(a.x+a.width/2)-(b.x+b.width/2);
  const y=(a.y+a.height/2)-(b.y+b.height/2);
  const distance=Math.hypot(x/Math.max(a.width,b.width),y/Math.max(a.height,b.height));
  const sizeRatio=Math.min(a.width*a.height,b.width*b.height)/Math.max(a.width*a.height,b.width*b.height);
  if (distance>.75 || sizeRatio<.15) return 0;
  return .7*intersectionOverUnion(a,b)+.3*(1-distance/.75)*Math.sqrt(sizeRatio);
}

export function matchRegions(originals,candidates) {
  const eligible=originals.map(source=>candidates.map(target=>geometricScore(source.box,target.box)));
  const pairs=[];
  for (const [source,scores] of eligible.entries()) {
    for (const [target,score] of scores.entries()) {
      if (score>=.17) pairs.push({source,target,score});
    }
  }
  const assigned=originals.map(()=>null);
  const used=new Set();
  for (const {source,target,score} of pairs.sort((a,b)=>b.score-a.score)) {
    if (assigned[source] || used.has(target)) continue;
    const competing=eligible[source].some((other,index)=>index!==target && other>=.17 && other>=score-.08) ||
      eligible.some((scores,index)=>index!==source && scores[target]>=.17 && scores[target]>=score-.08);
    assigned[source]={target,review:competing || score<.25};
    used.add(target);
  }
  return {matches:assigned,unmatched:candidates.map((_,index)=>index).filter(index=>!used.has(index))};
}

function characters(text) {
  const normalized=text.normalize('NFC').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/gu,' ').trim();
  return Array.from(graphemes.segment(normalized),entry=>entry.segment);
}

export function editDistance(a,b) {
  let before=Uint32Array.from({length:b.length+1},(_,i)=>i);
  let after=new Uint32Array(b.length+1);
  for (const [index,char] of a.entries()) {
    after[0]=index+1;
    for (let j=1;j<=b.length;j++) {
      after[j]=Math.min(after[j-1]+1,before[j]+1,before[j-1]+(char===b[j-1]?0:1));
    }
    [before,after]=[after,before];
  }
  return before[b.length];
}

function matchTextRegions(originals,candidates) {
  const originalText=originals.map(region=>characters(region.text).join(''));
  const candidateText=candidates.map(region=>characters(region.text).join(''));
  const matches=originals.map(()=>null);
  const used=new Set();
  const exact=[];
  for (const [source,text] of originalText.entries()) {
    if (!text) continue;
    for (const [target,comparison] of candidateText.entries()) {
      if (text===comparison) exact.push({source,target,score:geometricScore(originals[source].box,candidates[target].box)});
    }
  }
  for (const {source,target} of exact.sort((a,b)=>b.score-a.score)) {
    if (matches[source] || used.has(target)) continue;
    matches[source]={target};
    used.add(target);
  }
  const left=originals.map((_,index)=>index).filter(index=>!matches[index]);
  const right=candidates.map((_,index)=>index).filter(index=>!used.has(index));
  const remaining=matchRegions(left.map(index=>originals[index]),right.map(index=>candidates[index]));
  remaining.matches.forEach((match,index)=>{
    if (match) matches[left[index]]={target:right[match.target]};
  });
  return {matches,unmatched:remaining.unmatched.map(index=>right[index])};
}

export function textAccuracy(originals,candidates) {
  const {matches,unmatched}=matchTextRegions(originals,candidates);
  const fragments=matches.map(match=>match?[candidates[match.target]]:[]);
  const unverified=[];
  for (const index of unmatched) {
    const candidate=candidates[index];
    const area=candidate.box.width*candidate.box.height;
    let best=-1, coverage=.6;
    for (const [position,original] of originals.entries()) {
      const overlap=intersectionArea(candidate.box,original.box)/area;
      if (overlap>coverage) {
        best=position;
        coverage=overlap;
      }
    }
    if (best<0) unverified.push(index);
    else fragments[best].push(candidate);
  }
  const pairs=originals.map((original,index)=>{
    const regions=fragments[index];
    const rtl=/^\P{L}*[\p{Script=Hebrew}\p{Script=Arabic}]/u.test(original.text);
    const rowHeight=original.box.height/2;
    const textRow=({box})=>Math.floor((box.y+box.height/2-original.box.y)/rowHeight);
    regions.sort((a,b)=>textRow(a)-textRow(b) || (rtl?b.box.x-a.box.x:a.box.x-b.box.x));
    const actual=regions.map(region=>region.text).join(' ');
    const boxes=regions.map(region=>region.box);
    const outputBox=boxes.length?imageBox(
      Math.min(...boxes.map(box=>box.x)),Math.min(...boxes.map(box=>box.y)),
      Math.max(...boxes.map(box=>box.x+box.width)),Math.max(...boxes.map(box=>box.y+box.height)),
    ):null;
    const expected=characters(original.text);
    return {expected:original.text,actual,characters:expected.length,errors:editDistance(expected,characters(actual)),outputBox,
      placement:outputBox?intersectionOverUnion(original.box,outputBox):0};
  });
  const unverifiedText=unverified.map(index=>candidates[index].text);
  const count=pairs.reduce((sum,pair)=>sum+pair.characters,0);
  const errors=pairs.reduce((sum,pair)=>sum+pair.errors,0);
  return {cer:count?errors/count:null,count,errors,exact:pairs.filter(pair=>pair.errors===0).length,pairs,unverifiedText,unmatched:unverified};
}

export function metricWinners(results,metric) {
  if (!results.length || results.some(result=>!Number.isFinite(result[metric]))) return [];
  const scores=results.map(result=>result[metric]);
  const best=metric==='faceScore'?Math.max(...scores):Math.min(...scores);
  return results.filter(result=>Math.abs(result[metric]-best)<tolerance).map(result=>result.method);
}

export function metricRanking(rows,methods,metric) {
  const complete=rows.filter(row=>row.results.length===methods.length &&
    row.results.every(result=>Number.isFinite(result[metric])));
  if (!complete.length) return {complete:0,ranking:[]};
  const totals=new Map(methods.map(method=>[method,{method,score:0,wins:0}]));
  for (const row of complete) {
    for (const result of row.results) totals.get(result.method).score+=result[metric];
    const winners=metricWinners(row.results,metric);
    for (const winner of winners) totals.get(winner).wins+=1/winners.length;
  }
  const direction=metric==='faceScore'?-1:1;
  const ranking=Array.from(totals.values(),entry=>({
    ...entry,score:entry.score/complete.length,winRate:entry.wins/complete.length,
  })).sort((a,b)=>direction*(a.score-b.score));
  ranking.forEach((entry,i)=>{
    entry.rank=i>0 && Math.abs(entry.score-ranking[i-1].score)<tolerance?ranking[i-1].rank:i+1;
  });
  return {complete:complete.length,ranking};
}
