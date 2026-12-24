function convexHull(points) {
  const ordered=points.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
  const chain=(entries)=>{
    const result=[];
    for (const entry of entries) {
      while (result.length>1) {
        const [a,b]=result.slice(-2);
        const turn=(b[0]-a[0])*(entry[1]-a[1])-(b[1]-a[1])*(entry[0]-a[0]);
        if (turn>0) break;
        result.pop();
      }
      result.push(entry);
    }
    result.pop();
    return result;
  };
  return chain(ordered).concat(chain(ordered.reverse()));
}

function enclosingRectangle(points) {
  const hull=convexHull(points);
  let best;
  for (let i=0;i<hull.length;i++) {
    const [x,y]=hull[i], [nextX,nextY]=hull[(i+1)%hull.length];
    const angle=Math.atan2(nextY-y,nextX-x);
    const cosine=Math.cos(angle), sine=Math.sin(angle);
    let left=Infinity, top=Infinity, right=-Infinity, bottom=-Infinity;
    for (const [px,py] of hull) {
      const u=px*cosine+py*sine, v=-px*sine+py*cosine;
      left=Math.min(left,u);
      right=Math.max(right,u);
      top=Math.min(top,v);
      bottom=Math.max(bottom,v);
    }
    const width=right-left, height=bottom-top;
    if (!best || width*height<best.width*best.height) {
      const u=(left+right)/2,v=(top+bottom)/2;
      best={x:u*cosine-v*sine,y:u*sine+v*cosine,width,height,angle};
    }
  }
  if (!best || Math.min(best.width,best.height)<2.5) return null;
  if (best.height>best.width*1.12) {
    [best.width,best.height]=[best.height,best.width];
    best.angle+=Math.PI/2;
  }
  best.angle=(best.angle+Math.PI*2) % Math.PI;
  if (best.angle>Math.PI/2) best.angle-=Math.PI;
  const margin=Math.max(2,.8*best.width*best.height/(best.width+best.height));
  best.width+=2*margin;
  best.height+=2*margin;
  return best;
}

export function textComponents(probability,width,height) {
  const visited=new Uint8Array(probability.length);
  const runs=new Int32Array(probability.length);
  const components=[];
  for (let start=0;start<probability.length;start++) {
    if (visited[start] || probability[start]<.32) continue;
    visited[start]=1;
    let length=1, sum=0;
    runs[0]=start;
    const edges=[];
    for (let index=0;index<length;index++) {
      const current=runs[index];
      sum+=probability[current];
      const x=current%width,y=Math.floor(current/width);
      let boundary=false;
      for (let dy=-1;dy<=1;dy++) {
        for (let dx=-1;dx<=1;dx++) {
          const nx=x+dx, ny=y+dy;
          if (nx<0 || nx>=width || ny<0 || ny>=height || probability[ny*width+nx]<.32) {
            boundary=true;
            continue;
          }
          const neighbor=ny*width+nx;
          if (visited[neighbor]) continue;
          runs[length++]=neighbor;
          visited[neighbor]=1;
        }
      }
      if (boundary) edges.push([x,y]);
    }
    const confidence=sum/length;
    if (length<18 || confidence<.58) continue;
    const rectangle=enclosingRectangle(edges);
    if (rectangle) components.push({...rectangle,confidence});
  }
  return components;
}
