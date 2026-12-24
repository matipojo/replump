const kernel=Array.from({length:11},(_,i)=>Math.exp(-((i-5)**2)/(2*1.5**2)));
const total=kernel.reduce((sum,value)=>sum+value,0);
const weights=kernel.map(value=>value/total);
const clamp=(value,max)=>Math.max(0,Math.min(max,value));

function gaussianBlur(input,width,height) {
  const horizontal=new Float64Array(input.length);
  const output=new Float64Array(input.length);
  for (let y=0;y<height;y++) {
    for (let x=0;x<width;x++) {
      const row=y*width;
      for (let k=0;k<weights.length;k++) horizontal[row+x]+=weights[k]*input[row+clamp(x+k-5,width-1)];
    }
  }
  for (let y=0;y<height;y++) {
    for (let x=0;x<width;x++) {
      for (let k=0;k<weights.length;k++) output[y*width+x]+=weights[k]*horizontal[clamp(y+k-5,height-1)*width+x];
    }
  }
  return output;
}

const linear=Array.from({length:256},(_,value)=>{
  const s=value/255;
  return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;
});

function oklab(r,g,b,out,index) {
  const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b);
  const m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b);
  const s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
  out[index]=.2104542553*l+.7936177850*m-.0040720468*s;
  out[index+1]=1.9779984951*l-2.4285922050*m+.4505937099*s;
  out[index+2]=.0259040371*l+.7827717662*m-.8086757660*s;
}

export function preparePixels({data,width,height}) {
  const length=width*height;
  const luminance=new Float64Array(length);
  const squared=new Float64Array(length);
  const lab=new Float64Array(length*3);
  for (let i=0;i<length;i++) {
    const [r,g,b]=[data[i*4],data[i*4+1],data[i*4+2]];
    luminance[i]=(.2126*r+.7152*g+.0722*b)/255;
    squared[i]=luminance[i]**2;
    oklab(linear[r],linear[g],linear[b],lab,i*3);
  }
  return {
    width,height,luminance,lab,
    mean:gaussianBlur(luminance,width,height),
    meanSquare:gaussianBlur(squared,width,height),
  };
}

export function comparePixels(original,reconstruction) {
  const {width,height}=original;
  if (width!==reconstruction.width || height!==reconstruction.height) throw Error('Comparison grids must match.');
  const length=width*height;
  const product=new Float64Array(length);
  for (let i=0;i<length;i++) product[i]=original.luminance[i]*reconstruction.luminance[i];
  const meanProduct=gaussianBlur(product,width,height);
  let ssim=0, deltaE=0;
  const c1=.01**2, c2=.03**2;
  for (let i=0;i<length;i++) {
    const a=original.mean[i], b=reconstruction.mean[i];
    const covariance=meanProduct[i]-a*b;
    const variance=Math.max(0,original.meanSquare[i]-a*a)+Math.max(0,reconstruction.meanSquare[i]-b*b);
    ssim+=(2*a*b+c1)*(2*covariance+c2)/((a*a+b*b+c1)*(variance+c2));
    const index=i*3;
    deltaE+=Math.hypot(
      original.lab[index]-reconstruction.lab[index],
      original.lab[index+1]-reconstruction.lab[index+1],
      original.lab[index+2]-reconstruction.lab[index+2],
    );
  }
  return {ssim:Math.max(-1,Math.min(1,ssim/length)),deltaE:100*deltaE/length};
}

const tolerance=1e-9;
function scoreOrder(a,b) {
  const structure=b.ssim-a.ssim;
  if (Math.abs(structure)>tolerance) return structure;
  const color=a.deltaE-b.deltaE;
  return Math.abs(color)>tolerance?color:0;
}

export function imageWinners(results) {
  if (!results.length || results.some(result=>!result.score)) return [];
  const ranked=results.toSorted((a,b)=>scoreOrder(a.score,b.score));
  return ranked.filter(result=>scoreOrder(result.score,ranked[0].score)===0).map(result=>result.method);
}

export function datasetRanking(rows,methods) {
  const complete=rows.filter(row=>row.results.length===methods.length && row.results.every(result=>result.score));
  if (!complete.length || !methods.length) return {complete:0,ranking:[]};

  const totals=new Map(methods.map(method=>[method,{method,ssim:0,deltaE:0,wins:0}]));
  for (const row of complete) {
    for (const {method,score} of row.results) {
      totals.get(method).ssim+=score.ssim;
      totals.get(method).deltaE+=score.deltaE;
    }
    const winners=imageWinners(row.results);
    for (const method of winners) totals.get(method).wins+=1/winners.length;
  }
  const ranking=Array.from(totals.values(),entry=>({
    ...entry,ssim:entry.ssim/complete.length,deltaE:entry.deltaE/complete.length,winRate:entry.wins/complete.length,
  })).sort(scoreOrder);
  ranking.forEach((entry,index)=>{
    entry.rank=index>0 && scoreOrder(entry,ranking[index-1])===0?ranking[index-1].rank:index+1;
  });
  return {complete:complete.length,ranking};
}
