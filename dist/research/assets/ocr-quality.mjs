import {editDistance,intersectionOverUnion} from './region-metrics.mjs';

const textCharacters=/[\p{L}\p{N}]/gu;

function lettersAndNumbers(text) {
  return text.normalize('NFKC').toLowerCase().match(textCharacters) ?? [];
}

function matchingReadings(a,b) {
  const left=lettersAndNumbers(a), right=lettersAndNumbers(b);
  if (!left.length || !right.length) return false;
  const length=Math.min(left.length,right.length);
  // One character can change on a long sign; short strings need exact agreement.
  return editDistance(left,right)<=(length>=4?Math.max(1,Math.floor(length*.12)):0);
}

function confidenceForConfirmation(length) {
  if (length===1) return 88;
  if (length<=3) return 73;
  return 64;
}

export function readableOcrCandidate(line) {
  const length=lettersAndNumbers(line.text).length;
  if (!length) return false;
  const threshold=length===1?77:length<=3?60:48;
  return line.confidence>=threshold && line.words.some(word=>
    lettersAndNumbers(word.text).length && word.confidence>=threshold
  );
}

export function agreesWithOcrCrop(reading,verification) {
  const length=Math.min(lettersAndNumbers(reading.text).length,lettersAndNumbers(verification.text).length);
  const threshold=confidenceForConfirmation(length);
  return reading.confidence>=threshold-12 && verification.confidence>=threshold &&
    matchingReadings(reading.text,verification.text);
}

export function groupOcrReadings(readings) {
  const groups=[];
  for (const reading of readings.toSorted((a,b)=>b.confidence-a.confidence)) {
    const group=groups.find(([best])=>intersectionOverUnion(best.box,reading.box)>=.45);
    if (group) group.push(reading);
    else groups.push([reading]);
  }
  return groups;
}

export function hasMatchingScan(reading,alternatives) {
  return alternatives.some(other=>other.scan!==reading.scan && agreesWithOcrCrop(reading,other));
}

export function worthReviewing(reading) {
  const length=lettersAndNumbers(reading.text).length;
  return length>0 && reading.confidence>=Math.max(68,confidenceForConfirmation(length));
}

export function readableSceneText(reading) {
  const length=lettersAndNumbers(reading.text).length;
  return length>0 && reading.confidence>=confidenceForConfirmation(length);
}

export function distinctTextRegions(regions,alreadyKept=[]) {
  const result=[];
  const overlap=(a,b)=>{
    const width=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x));
    const height=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
    return width*height/Math.min(a.width*a.height,b.width*b.height);
  };
  for (const region of regions.toSorted((a,b)=>b.box.width*b.box.height-a.box.width*a.box.height)) {
    if (!alreadyKept.some(other=>overlap(other.box,region.box)>.8) &&
        !result.some(other=>intersectionOverUnion(other.box,region.box)>.47 || overlap(other.box,region.box)>.8)) {
      result.push(region);
    }
  }
  return result;
}
