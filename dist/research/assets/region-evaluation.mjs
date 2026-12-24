import {imageFrom} from './experiment.mjs';
import {compareFaces,detectFaces,facePreview,scanTextRegions,regionPreview} from './browser-vision.mjs';
import {matchRegions,textAccuracy} from './region-metrics.mjs';

export async function inspectOriginal(url,signal) {
  const image=await imageFrom(url);
  const [faces,text]=await Promise.allSettled([detectFaces(image,signal),scanTextRegions(image,signal)]);
  signal?.throwIfAborted();
  return {
    faces:faces.value ?? [],text:text.value?.confirmed ?? [],suggestions:text.value?.suggestions ?? [],
    issues:[faces.reason?'Original face detection unavailable: '+faces.reason.message:'',
      text.reason?'Original text recognition unavailable: '+text.reason.message:''].filter(Boolean),
  };
}

function updateFaceScore(result) {
  const pairs=result.evaluation.face.pairs;
  result.faceScore=pairs.length && pairs.every(pair=>!pair.review && !pair.error)
    ?pairs.reduce((sum,pair)=>sum+(pair.match?.similarity ?? 0),0)/pairs.length
    :null;
}

async function scorePair(source,target,original,face,signal) {
  if (!face) return {original:facePreview(source,original)};
  try {
    return {match:await compareFaces(source,target,original,face,signal)};
  } catch (error) {
    signal?.throwIfAborted();
    return {error:'Face similarity unavailable: '+error.message,original:facePreview(source,original)};
  }
}

async function evaluateFaces(row,result,source,target,candidates,signal) {
  const {matches}=matchRegions(row.annotations.faces,candidates);
  const pairs=[];
  for (const [index,original] of row.annotations.faces.entries()) {
    signal?.throwIfAborted();
    const suggested=matches[index];
    const details=await scorePair(source,target,original,candidates[suggested?.target],signal);
    pairs.push({...details,target:suggested?.target ?? null,review:!suggested || suggested.review});
  }
  result.evaluation.face={candidates,pairs,candidatePreviews:candidates.map(face=>facePreview(target,face))};
  updateFaceScore(result);
}

async function evaluateText(known,target,source,signal) {
  const originals=known.filter(region=>region.text.trim());
  if (!originals.length) return null;
  const {confirmed:output}=await scanTextRegions(target,signal);
  const accuracy=textAccuracy(originals,output);
  const {unmatched}=accuracy;
  accuracy.pairs.forEach((pair,index)=>{
    pair.originalCrop=regionPreview(source,originals[index].box);
    if (pair.outputBox) pair.outputCrop=regionPreview(target,pair.outputBox);
  });
  accuracy.unverifiedCrops=unmatched.map(index=>regionPreview(target,output[index].box));
  return accuracy;
}

export async function evaluateRegions(row,result,signal) {
  result.evaluation ??= {};
  const [source,target]=await Promise.all([imageFrom(row.original),imageFrom(result.output.url)]);
  if (row.annotations.faces.length && !result.evaluation.face) {
    try {
      const candidates=await detectFaces(target,signal);
      await evaluateFaces(row,result,source,target,candidates,signal);
      delete result.evaluation.faceError;
    } catch (error) {
      signal?.throwIfAborted();
      result.evaluation.faceError='Face detection unavailable: '+error.message;
    }
  }
  if (row.annotations.text.some(region=>region.text.trim()) && !result.evaluation.text) {
    try {
      const accuracy=await evaluateText(row.annotations.text,target,source,signal);
      result.evaluation.text=accuracy;
      result.textScore=accuracy?.cer ?? null;
      delete result.evaluation.textError;
    } catch (error) {
      signal?.throwIfAborted();
      result.evaluation.textError='Text recognition unavailable: '+error.message;
    }
  }
  result.evaluation.complete=true;
}

export async function confirmFace(row,result,index,targetIndex) {
  const {candidates,pairs}=result.evaluation.face;
  if (targetIndex!==null && (!candidates[targetIndex] || pairs.some((pair,i)=>i!==index && pair.target===targetIndex))) {
    throw Error('This reconstructed face is already matched to another face.');
  }
  const [source,target]=await Promise.all([imageFrom(row.original),imageFrom(result.output.url)]);
  const details=await scorePair(source,target,row.annotations.faces[index],candidates[targetIndex]);
  pairs[index]={...details,target:targetIndex,review:false};
  updateFaceScore(result);
}

export async function reviseFaces(row,result,candidates) {
  const [source,target]=await Promise.all([imageFrom(row.original),imageFrom(result.output.url)]);
  await evaluateFaces(row,result,source,target,candidates);
  delete result.evaluation.faceError;
}
