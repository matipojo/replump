import {canvas} from './experiment.mjs';
import {imageBox,intersectionOverUnion} from './region-metrics.mjs';
import {readableOcrCandidate,agreesWithOcrCrop,groupOcrReadings,hasMatchingScan,worthReviewing,readableSceneText,distinctTextRegions} from './ocr-quality.mjs';
import {detectSceneText} from './scene-text.mjs';

const visionBase='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32';
const faceModel='https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
const ocrBase='https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist';
const ortBase='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist';
const lpipsSize=96;
let detectorPromise,ortPromise,lpipsPromise;
const ocrWorkers=new Map();

function getDetector() {
  detectorPromise ??=(async()=>{
    const {FilesetResolver,FaceDetector}=await import(visionBase+'/vision_bundle.mjs');
    const files=await FilesetResolver.forVisionTasks(visionBase+'/wasm');
    return FaceDetector.createFromOptions(files,{
      baseOptions:{modelAssetPath:faceModel},runningMode:'IMAGE',minDetectionConfidence:.48,
    });
  })().catch(error=>{detectorPromise=null;throw error});
  return detectorPromise;
}

function getOcr(primary='heb') {
  if (!ocrWorkers.has(primary)) ocrWorkers.set(primary,(async()=>{
    const {default:{createWorker,PSM}}=await import(ocrBase+'/tesseract.esm.min.js');
    const worker=await createWorker(primary==='heb'?['heb','eng']:['eng','heb'],1,{
      workerPath:ocrBase+'/worker.min.js',corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',
    });
    return {worker,PSM};
  })().catch(error=>{ocrWorkers.delete(primary);throw error}));
  return ocrWorkers.get(primary);
}

function getOrt() {
  ortPromise ??=import(ortBase+'/ort.wasm.min.mjs').then(ort=>{
    ort.env.wasm.wasmPaths=ortBase+'/';
    ort.env.wasm.numThreads=1;
    return ort;
  }).catch(error=>{ortPromise=null;throw error});
  return ortPromise;
}

function getLpips() {
  lpipsPromise ??=(async()=>{
    const [ort,response]=await Promise.all([getOrt(),fetch(new URL('./lpips-squeeze.json',import.meta.url))]);
    if (!response.ok) throw Error('LPIPS weights could not be loaded.');
    const weights=await response.json();
    const model=await ort.InferenceSession.create(new URL('./lpips-squeeze.onnx',import.meta.url).href,{executionProviders:['wasm']});
    return {ort,model,weights};
  })().catch(error=>{lpipsPromise=null;throw error});
  return lpipsPromise;
}

function imageFrame(image,x=0,y=0,width=image.width,height=image.height,limit=1800) {
  const scale=Math.min(1,limit/Math.max(width,height));
  const frame=canvas(width*scale,height*scale);
  frame.getContext('2d').drawImage(image,x,y,width,height,0,0,frame.width,frame.height);
  return frame;
}

export async function detectFaces(image,signal) {
  const detector=await getDetector();
  signal?.throwIfAborted();
  const {width,height}=image;
  const tiles=[[0,0,1,1]];
  if (Math.min(width,height)>=420) {
    for (const x of [0,.4]) for (const y of [0,.4]) tiles.push([x,y,.6,.6]);
  }
  const detections=[];
  for (const [x,y,w,h] of tiles) {
    signal?.throwIfAborted();
    const frame=imageFrame(image,x*width,y*height,w*width,h*height,1024);
    for (const detection of detector.detect(frame).detections) {
      const bounds=detection.boundingBox;
      const box=imageBox(
        x+w*bounds.originX/frame.width,y+h*bounds.originY/frame.height,
        x+w*(bounds.originX+bounds.width)/frame.width,y+h*(bounds.originY+bounds.height)/frame.height,
      );
      if (!box) continue;
      const eyes=detection.keypoints?.slice(0,2).map(point=>({x:x+point.x*w,y:y+point.y*h}));
      detections.push({box,eyes,confidence:detection.categories[0]?.score ?? 0});
    }
  }
  const faces=[];
  for (const face of detections.sort((a,b)=>b.confidence-a.confidence)) {
    if (!faces.some(other=>intersectionOverUnion(other.box,face.box)>.29)) faces.push(face);
  }
  return faces.sort((a,b)=>a.box.x-b.box.x || a.box.y-b.box.y);
}

export async function scanTextRegions(image,signal) {
  const [{worker,PSM},scene]=await Promise.all([
    getOcr(),
    getOrt().then(ort=>detectSceneText(image,ort,signal)).catch(()=>{
      signal?.throwIfAborted();
      return null;
    }),
  ]);
  const base=imageFrame(image,0,0,image.width,image.height,2400);
  const readings=[];
  for (const angle of scene?[0]:[0,-14,14]) {
    signal?.throwIfAborted();
    const {frame,originalBox}=rotatedTextFrame(base,angle);
    const {data}=await worker.recognize(frame,{tessedit_pageseg_mode:PSM.SPARSE_TEXT},{blocks:true});
    signal?.throwIfAborted();
    for (const block of data.blocks || []) {
      for (const paragraph of block.paragraphs) {
        for (const line of paragraph.lines) {
          if (!readableOcrCandidate(line)) continue;
          const box=originalBox(line.bbox);
          if (box) readings.push({text:line.text.trim(),confidence:line.confidence,box,lineBox:line.bbox,frame,scan:angle});
        }
      }
    }
  }

  const confirmed=[], suggestions=[];
  for (const {box,confidence,crop} of scene ?? []) {
    signal?.throwIfAborted();
    const frame=crop();
    let {data}=await worker.recognize(frame,{tessedit_pageseg_mode:PSM.SINGLE_LINE});
    if (!readableSceneText(data) && frame.width/frame.height<1.4) {
      signal?.throwIfAborted();
      const {data:single}=await worker.recognize(frame,{tessedit_pageseg_mode:PSM.SINGLE_CHAR});
      if (readableSceneText(single) || single.confidence>data.confidence) data=single;
    }
    const numeric=/\p{N}/u.test(data.text) && !/\p{L}/u.test(data.text);
    const weakLatinOrNumeric=!readableSceneText(data) && /[\p{N}\p{Script=Latin}]/u.test(data.text);
    if (numeric || weakLatinOrNumeric) {
      try {
        const {worker:alternate}=await getOcr('eng');
        signal?.throwIfAborted();
        const {data:reading}=await alternate.recognize(frame,{tessedit_pageseg_mode:PSM.SINGLE_LINE});
        if (readableSceneText(reading) && (!readableSceneText(data) || reading.confidence>data.confidence)) data=reading;
      } catch {
        signal?.throwIfAborted();
      }
    }
    if (readableSceneText(data)) confirmed.push({text:data.text.trim(),box});
    else if (confidence>=.69 || worthReviewing(data)) suggestions.push({text:data.text.trim(),box});
  }
  for (const [reading,...alternatives] of groupOcrReadings(readings)) {
    signal?.throwIfAborted();
    const {text,box}=reading;
    if (hasMatchingScan(reading,alternatives)) {
      confirmed.push({text,box});
      continue;
    }
    const crop=ocrLineFrame(reading.frame,reading.lineBox);
    const {data:verification}=await worker.recognize(crop,{tessedit_pageseg_mode:PSM.SINGLE_LINE});
    signal?.throwIfAborted();
    if (agreesWithOcrCrop(reading,verification)) {
      confirmed.push({text:verification.confidence>reading.confidence?verification.text.trim():text,box});
    } else {
      const proposal=[reading,verification].filter(worthReviewing).sort((a,b)=>b.confidence-a.confidence)[0];
      if (proposal) suggestions.push({text:proposal.text.trim(),box});
    }
  }
  const readingOrder=(a,b)=>a.box.y-b.box.y || a.box.x-b.box.x;
  const regions=distinctTextRegions(confirmed);
  return {confirmed:regions.sort(readingOrder),suggestions:distinctTextRegions(suggestions,regions).sort(readingOrder)};
}

function rotatedTextFrame(image,angle) {
  const radians=angle*Math.PI/180;
  const cosine=Math.cos(radians), sine=Math.sin(radians);
  const {width,height}=image;
  const frame=angle===0?image:canvas(Math.abs(width*cosine)+Math.abs(height*sine),Math.abs(width*sine)+Math.abs(height*cosine));
  if (angle!==0) {
    const context=frame.getContext('2d');
    context.fillStyle='#ddd';
    context.fillRect(0,0,frame.width,frame.height);
    context.translate(frame.width/2,frame.height/2);
    context.rotate(radians);
    context.drawImage(image,-width/2,-height/2);
  }
  function unrotate(x,y) {
    const dx=x-frame.width/2, dy=y-frame.height/2;
    return [((dx*cosine+dy*sine)/width+.5),((-dx*sine+dy*cosine)/height+.5)];
  }
  function originalBox({x0,y0,x1,y1}) {
    const [centerX,centerY]=unrotate((x0+x1)/2,(y0+y1)/2);
    if (centerX<0 || centerX>1 || centerY<0 || centerY>1) return null;
    const points=[unrotate(x0,y0),unrotate(x1,y0),unrotate(x0,y1),unrotate(x1,y1)];
    const x=points.map(point=>point[0]), y=points.map(point=>point[1]);
    return imageBox(Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y));
  }
  return {frame,originalBox};
}

function ocrLineFrame(image,{x0,y0,x1,y1}) {
  const lineHeight=Math.max(1,y1-y0);
  const padding=Math.max(3,lineHeight*.2);
  const left=Math.max(0,x0-padding), top=Math.max(0,y0-padding);
  const width=Math.min(image.width,x1+padding)-left;
  const height=Math.min(image.height,y1+padding)-top;
  const scale=Math.min(2400/width,Math.max(1,Math.min(3,48/lineHeight)));
  const frame=canvas(width*scale,height*scale);
  frame.getContext('2d').drawImage(image,left,top,width,height,0,0,frame.width,frame.height);
  return frame;
}

function pixelEyes(image,face) {
  if (face.eyes?.length!==2) return null;
  const points=face.eyes.map(eye=>({x:eye.x*image.width,y:eye.y*image.height})).sort((a,b)=>a.x-b.x);
  return Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y)>=4?points:null;
}

function faceFrame(image,face,eyes) {
  const size=lpipsSize;
  const frame=canvas(size,size), context=frame.getContext('2d',{willReadFrequently:true});
  context.fillStyle='#808080';
  context.fillRect(0,0,size,size);
  context.imageSmoothingQuality='high';
  if (eyes) {
    const [a,b]=eyes;
    const dx=b.x-a.x, dy=b.y-a.y;
    const scale=size*.32/Math.hypot(dx,dy);
    context.translate(size/2,size*.42);
    context.scale(scale,scale);
    context.rotate(-Math.atan2(dy,dx));
    context.translate(-(a.x+b.x)/2,-(a.y+b.y)/2);
    context.drawImage(image,0,0);
  } else {
    const {x,y,width,height}=face.box;
    const edge=1.12*Math.max(width*image.width,height*image.height);
    const scale=size/edge;
    context.translate(size/2,size/2);
    context.scale(scale,scale);
    context.translate(-(x+width/2)*image.width,-(y+height/2)*image.height);
    context.drawImage(image,0,0);
  }
  return frame;
}

export function facePreview(image,face) {
  return faceFrame(image,face,pixelEyes(image,face)).toDataURL('image/jpeg',.8);
}

export function regionPreview(image,box) {
  const {width,height}=image;
  return imageFrame(image,box.x*width,box.y*height,box.width*width,box.height*height,250).toDataURL('image/jpeg',.8);
}

const shift=[-.030,-.088,-.188], scale=[.458,.448,.450];

function lpipsInput(frames) {
  const size=lpipsSize*lpipsSize;
  const data=new Float32Array(2*3*size);
  for (const [batch,frame] of frames.entries()) {
    const rgba=frame.getContext('2d').getImageData(0,0,lpipsSize,lpipsSize).data;
    for (let channel=0;channel<3;channel++) {
      const start=(batch*3+channel)*size;
      for (let i=0;i<size;i++) data[start+i]=(rgba[4*i+channel]/127.5-1-shift[channel])/scale[channel];
    }
  }
  return data;
}

function layerDistance(tensor,weights) {
  const [,channels,height,width]=tensor.dims;
  const area=height*width;
  const {data}=tensor;
  let distance=0;
  for (let pixel=0;pixel<area;pixel++) {
    let normA=0,normB=0;
    for (let channel=0;channel<channels;channel++) {
      const i=channel*area+pixel;
      normA+=data[i]**2;
      normB+=data[channels*area+i]**2;
    }
    normA=Math.sqrt(normA)+1e-10;
    normB=Math.sqrt(normB)+1e-10;
    for (let channel=0;channel<channels;channel++) {
      const i=channel*area+pixel;
      const difference=data[i]/normA-data[channels*area+i]/normB;
      distance+=weights[channel]*difference**2;
    }
  }
  return distance/area;
}

export async function compareFaces(source,target,original,reconstructed,signal) {
  const {ort,model,weights}=await getLpips();
  signal?.throwIfAborted();
  const a=pixelEyes(source,original), b=pixelEyes(target,reconstructed);
  const frames=[faceFrame(source,original,a && b?a:null),faceFrame(target,reconstructed,a && b?b:null)];
  const tensor=new ort.Tensor('float32',lpipsInput(frames),[2,3,lpipsSize,lpipsSize]);
  const outputs=await model.run({image:tensor});
  signal?.throwIfAborted();
  let distance=0;
  for (const [index,layer] of weights.entries()) distance+=layerDistance(outputs['feature'+index],layer);
  if (!Number.isFinite(distance)) throw Error('LPIPS returned invalid face features.');
  distance=Math.max(0,distance);
  return {distance,similarity:1/(1+distance),original:frames[0].toDataURL('image/jpeg',.8),
    reconstruction:frames[1].toDataURL('image/jpeg',.8)};
}
