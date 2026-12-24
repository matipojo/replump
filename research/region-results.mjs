import {annotationEditor,button,element} from './annotations.mjs';
import {confirmFace,reviseFaces} from './region-evaluation.mjs';

export const percent=value=>(value*100).toFixed(1)+'%';

function thumbnail(url,label,caption) {
  const figure=element('figure');
  if (url) {
    const image=element('img');
    image.src=url;
    image.alt=label;
    image.loading='lazy';
    figure.append(image);
  }
  figure.append(element('figcaption','note',label));
  if (caption!==undefined) {
    const text=element('p','region-transcript',caption || 'No text recognized');
    text.dir='auto';
    figure.append(text);
  }
  return figure;
}

function disclosure(title,kind) {
  const details=element('details','inputs region-results');
  details.dataset.detail=kind;
  details.append(element('summary','',title));
  return details;
}

export function faceDetails(row,result,onChange) {
  if (!row.annotations.faces.length) return null;
  const state=result.evaluation?.face;
  const error=result.evaluation?.faceError;
  const value=Number.isFinite(result.faceScore)?percent(result.faceScore):'Review pending';
  const details=disclosure('Face fidelity · '+value,'faces');
  const feedback=element('p','status');
  feedback.setAttribute('role','status');

  async function update(action) {
    if (result.reviewing) return;
    result.reviewing=true;
    feedback.textContent='Scoring matches…';
    feedback.classList.remove('error');
    try {
      await action();
      onChange();
    } catch (error) {
      feedback.textContent=error.message;
      feedback.classList.add('error');
    } finally {
      result.reviewing=false;
    }
  }

  if (error) details.append(element('p','error',error));
  if (state) {
    for (const [index,pair] of state.pairs.entries()) {
      const section=element('section','region-pair');
      const heading='Face '+(index+1);
      section.append(element('h4','',heading));
      if (pair.review) section.append(element('p','note','Confirm the proposed match or choose a different face.'));
      if (pair.error) section.append(element('p','error',pair.error));
      const crops=element('div','paired-crops');
      const original=thumbnail(pair.match?.original ?? pair.original,'Original');
      const target=thumbnail(pair.match?.reconstruction ?? state.candidatePreviews[pair.target],
        pair.target===null?'No match':'Reconstruction');
      crops.append(original,target);
      section.append(crops);
      if (pair.match) section.append(element('p','note','LPIPS '+pair.match.distance.toFixed(4)));
      const controls=element('div','region-selection');
      const select=element('select');
      select.setAttribute('aria-label',heading+' match');
      select.append(new Option('Missing face','',false,pair.target===null));
      state.candidates.forEach((_,candidate)=>{
        const option=new Option('Reconstructed face '+(candidate+1),candidate,false,pair.target===candidate);
        option.disabled=state.pairs.some((other,i)=>i!==index && other.target===candidate);
        select.append(option);
      });
      select.onchange=()=>{
        const next=select.value===''?null:Number(select.value);
        crops.replaceChildren(original,thumbnail(state.candidatePreviews[next],next===null?'Missing face':'Proposed match'));
      };
      controls.append(select,button('Confirm',()=>update(()=>confirmFace(row,result,index,select.value===''?null:Number(select.value)))));
      section.append(controls);
      details.append(section);
    }
  }
  if (state || error) {
    const edit=element('details','region-edit');
    edit.dataset.detail='edit-faces';
    edit.append(element('summary','','Edit reconstructed face boxes'));
    const work={faces:structuredClone(state?.candidates ?? []),text:[]};
    edit.append(annotationEditor(result.output.url,work,{facesOnly:true}));
    edit.append(button('Recalculate face matches',()=>update(()=>reviseFaces(row,result,work.faces))));
    details.append(edit);
  }
  details.append(feedback);
  return details;
}

export function textDetails(row,result) {
  if (!row.annotations.text.some(region=>region.text.trim())) return null;
  const error=result.evaluation?.textError;
  const accuracy=result.evaluation?.text;
  const details=disclosure('Reviewed text'+(accuracy?' · '+percent(accuracy.cer)+' CER':''),'text');
  if (error) details.append(element('p','error',error));
  if (!accuracy) return details;
  details.append(element('p','note',accuracy.errors+' edits / '+accuracy.count+' original characters · '+accuracy.exact+' of '+accuracy.pairs.length+' regions exact'));
  for (const [index,pair] of accuracy.pairs.entries()) {
    const part=element('section','region-pair');
    const crops=element('div','paired-crops');
    crops.append(thumbnail(pair.originalCrop,'Original',pair.expected),
      thumbnail(pair.outputCrop,'Reconstruction',pair.actual));
    part.append(element('h4','','Text '+(index+1)+' · '+pair.errors+' edits'),crops,
      element('p','note','Position overlap '+percent(pair.placement)));
    details.append(part);
  }
  accuracy.unverifiedText.forEach((text,index)=>details.append(thumbnail(accuracy.unverifiedCrops[index],'Unverified OCR',text)));
  return details;
}
