import {canvas} from './experiment.mjs';
import {imageBox} from './region-metrics.mjs';
import {textComponents} from './scene-text-geometry.mjs';

// RapidOCR's PP-OCRv4 detector returns a text probability map. The browser
// downloads these weights once; image pixels stay in the local WASM session.
const weights='https://huggingface.co/SWHL/RapidOCR/resolve/1cfba2e90fc938db55889873735088de210cc173/PP-OCRv4/ch_PP-OCRv4_det_infer.onnx';
const mean=[.485,.456,.406], std=[.229,.224,.225];
let pendingDetector;

async function getDetector(ort) {
  pendingDetector ??=(async()=>{
    const response=await fetch(weights,{credentials:'omit',signal:AbortSignal.timeout(15000)});
    if (!response.ok) return null;
    return ort.InferenceSession.create(await response.arrayBuffer(),{executionProviders:['wasm']});
  })().catch(()=>null);
  return pendingDetector;
}

function inputFrame(image) {
  const scale=Math.min(1,1280/Math.max(image.width,image.height));
  const width=Math.max(1,Math.round(image.width*scale)), height=Math.max(1,Math.round(image.height*scale));
  const frame=canvas(Math.ceil(width/32)*32,Math.ceil(height/32)*32);
  const context=frame.getContext('2d',{willReadFrequently:true});
  context.fillStyle='#888';
  context.fillRect(0,0,frame.width,frame.height);
  context.drawImage(image,0,0,width,height);
  const {data}=context.getImageData(0,0,frame.width,frame.height);
  const pixels=frame.width*frame.height;
  const tensor=new Float32Array(3*pixels);
  for (let channel=0;channel<3;channel++) {
    for (let i=0;i<pixels;i++) tensor[channel*pixels+i]=(data[i*4+2-channel]/255-mean[channel])/std[channel];
  }
  return {tensor,frame,width,height};
}

function normalizedBox(rectangle,width,height) {
  const {x,y,angle}=rectangle;
  const a=Math.abs(Math.cos(angle)), b=Math.abs(Math.sin(angle));
  const rx=(rectangle.width*a+rectangle.height*b)/2, ry=(rectangle.width*b+rectangle.height*a)/2;
  if (x>=width || y>=height) return null;
  return imageBox((x-rx)/width,(y-ry)/height,(x+rx)/width,(y+ry)/height);
}

function cropRegion(image,rectangle,width,height) {
  const scaleX=image.width/width, scaleY=image.height/height;
  const w=rectangle.width*scaleX, h=rectangle.height*scaleY;
  const magnification=Math.min(1800/w,Math.max(1,Math.min(4,56/h)));
  const crop=canvas(w*magnification+12,h*magnification+12);
  const context=crop.getContext('2d');
  context.fillStyle='#ddd';
  context.fillRect(0,0,crop.width,crop.height);
  context.translate(crop.width/2,crop.height/2);
  context.scale(magnification,magnification);
  context.rotate(-rectangle.angle);
  context.drawImage(image,-rectangle.x*scaleX,-rectangle.y*scaleY);
  return crop;
}

export async function detectSceneText(image,ort,signal) {
  const model=await getDetector(ort);
  if (!model) return null;
  signal?.throwIfAborted();
  const {tensor,frame,width,height}=inputFrame(image);
  const outputs=await model.run({x:new ort.Tensor('float32',tensor,[1,3,frame.height,frame.width])});
  signal?.throwIfAborted();
  const mask=outputs[model.outputNames[0]];
  const [, , rows,columns]=mask.dims;
  const regions=[];
  for (const rectangle of textComponents(mask.data,columns,rows)) {
    const xScale=frame.width/columns, yScale=frame.height/rows;
    const view={...rectangle,x:rectangle.x*xScale,y:rectangle.y*yScale,width:rectangle.width*xScale,height:rectangle.height*yScale};
    const box=normalizedBox(view,width,height);
    if (box) regions.push({box,confidence:rectangle.confidence,crop:()=>cropRegion(image,view,width,height)});
  }
  return regions;
}
