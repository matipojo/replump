// Derive progress from actual workspace state, not a timer or fabricated percentages.
export function workflowState({source=false,imported=false,uploading=false,phase='',packageReady=false,output=false,comparisonViewed=false,shareState='',interrupted=false,reconstructionInterrupted=false}={}){
  const steps=[
    {state:uploading?'working':source||imported?'done':'ready',label:uploading?'Uploading':source?'Complete':imported?'Imported':'Ready'},
    {state:phase==='analysis'?'working':packageReady?'done':interrupted?'interrupted':source?'ready':'pending',label:phase==='analysis'?'In progress':packageReady?imported?'Imported':'Complete':interrupted?'Interrupted':source?'Ready':'Pending'},
    {state:phase==='reconstruction'?'working':output?'done':reconstructionInterrupted&&packageReady?'interrupted':packageReady?'ready':'pending',label:phase==='reconstruction'?'In progress':output?'Complete':reconstructionInterrupted&&packageReady?'Interrupted':packageReady?'Ready':'Pending'},
    {state:output&&source?comparisonViewed?'done':'ready':output&&!source?'skipped':'pending',label:output&&source?comparisonViewed?'Complete':'Ready':output&&!source?'No original':'Pending'},
    {state:output&&source?shareState==='working'?'working':shareState==='done'?'done':'ready':output?'skipped':'pending',label:output&&source?shareState==='working'?'Preparing':shareState==='done'?'Complete':'Ready':output?'No original':'Pending'}
  ];
  let current=steps.findIndex(s=>s.state==='working');
  if(current<0)current=steps.findIndex(s=>s.state==='ready'||s.state==='interrupted');
  if(current<0)current=steps.every(s=>['done','skipped'].includes(s.state))?4:Math.max(0,steps.findIndex(s=>s.state==='pending'));
  return {steps,current};
}
export function fitImage(width,height,boxWidth,boxHeight){
  const scale=Math.min(boxWidth/width,boxHeight/height);
  const w=width*scale,h=height*scale;
  return {x:(boxWidth-w)/2,y:(boxHeight-h)/2,width:w,height:h};
}
export function comparisonLayout(width,height){
  const scale=Math.min(1,1200/width,1400/height);
  // Labels have room even if the original is an unusually narrow portrait.
  const panelWidth=Math.max(420,Math.round(width*scale)),panelHeight=Math.max(180,Math.round(height*scale));
  const gap=12,padding=16,labelHeight=48,footerHeight=44;
  return {panelWidth,panelHeight,gap,padding,labelHeight,footerHeight,width:panelWidth*2+gap+padding*2,height:panelHeight+labelHeight+footerHeight+padding*2};
}
export function sizeReduction(original,packed){
  if(!(original>0)||!(packed>=0))return null;
  return 100*(1-packed/original);
}

// Keep the smaller high-quality WebP for downloads/native sharing and a PNG
// companion for clipboard compatibility and devices without WebP sharing.
export async function encodeComparison(canvas){
  const encode=(type,quality)=>new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('Could not encode comparison image.')),type,quality));
  const [webp,png]=await Promise.all([encode('image/webp',.95).catch(()=>null),encode('image/png')]);
  const fallback=new File([png],'replump-before-after.png',{type:'image/png'});
  const preferred=webp?.type==='image/webp'?new File([webp],'replump-before-after.webp',{type:'image/webp'}):fallback;
  return {preferred,png:fallback};
}
export function chooseShareFile(preferred,png,canShare){
  return canShare(preferred)?preferred:preferred!==png&&canShare(png)?png:null;
}

// Map a handle drag onto the exact displayed image width, including both endpoints.
export function comparisonPosition(start,deltaX,imageWidth){
  if(!(imageWidth>0)||![start,deltaX,imageWidth].every(Number.isFinite))return start;
  return Math.max(0,Math.min(100,Math.round(start+100*deltaX/imageWidth)));
}

// The simplified workspace follows the real session; past stages are
// navigable for deliberate re-analysis or reconstruction.
export function wizardStage({source=false,packageReady=false,output=false,phase='',uploading=false,override=null}={}){
  if(uploading)return 'upload';
  if(phase==='analysis')return 'analyze';
  if(phase==='reconstruction')return 'reconstruct';
  if(override==='analyze'&&source)return 'analyze';
  if(override==='reconstruct'&&packageReady)return 'reconstruct';
  if(output)return 'compare';
  if(packageReady)return 'reconstruct';
  if(source)return 'analyze';
  return 'upload';
}
