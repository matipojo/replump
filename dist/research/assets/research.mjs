import {defaultModels,isRecentModel} from '../../sessions.mjs';
import {isBatchVariant} from '../../model-pricing.mjs';
import {defaultRecipeInstructions} from '../../image-recipe.mjs';
import {countWords,outputNote} from './methods.mjs';
import {makeExperiment,requestModel,bytes,imageFrom,canvas} from './experiment.mjs';
import {imageWinners,datasetRanking} from './similarity.mjs';
import {annotationEditor,element as node} from './annotations.mjs';
import {evaluateRegions,inspectOriginal} from './region-evaluation.mjs';
import {metricRanking,metricWinners} from './region-metrics.mjs';
import {faceDetails,textDetails,percent} from './region-results.mjs';
import {renderResearchReport} from './report.mjs';
import {publishRunEvents} from './run-events.mjs';
import {loadExperiments} from './storage.mjs';

const $=id=>document.getElementById(id);
const label=id=>runOptions.labels[id];
const size=value=>value>=1000?(value/1000).toFixed(2)+' KB':value+' B';
const dimensions=image=>image.width+' × '+image.height;
let experiments=[], enabled=[], catalog=[], rows=[], runMethods=[], runOptions=null, controller=null;
let loading=false, starting=false, preparing=false, prepared=false, exporting=false;
const needsAnalysis=()=>enabled.some(({options})=>options.includeDescription || options.includeReferences);
const needsWork=result=>!result.score || !result.evaluation?.complete ||
  Boolean(result.evaluation.faceError || result.evaluation.textError);

function status(message,error=false) {
  const destination=$(controller || starting?'run-status':'status');
  destination.textContent=message;
  destination.classList.toggle('error',error);
}

function currentKey() {
  try { return localStorage.getItem('raisin:key') || sessionStorage.getItem('raisin:key') || ''; }
  catch { return ''; }
}

function refreshControls() {
  const busy=loading || starting || preparing || exporting || Boolean(controller);
  const needsAnalysisModel=needsAnalysis();
  $('review').disabled=preparing || starting || exporting || Boolean(controller) || !$('images').files.length;
  $('run').disabled=busy || !prepared || !enabled.length || !$('generation').value ||
    (needsAnalysisModel && !$('analysis').value) || !currentKey();
  $('images').disabled=preparing || starting || exporting || Boolean(controller);
  $('stop').hidden=!controller;
  $('retry').hidden=busy || !prepared || !rows.some(row=>row.results.some(needsWork)) || !currentKey();
  for (const row of rows) if (row.editor) row.editor.disabled=starting || Boolean(controller) || Boolean(row.results.length);
  $('analysis').disabled=busy || !needsAnalysisModel || !catalog.length;
  $('generation').disabled=busy || !catalog.length;
  $('export-report').disabled=busy || !runOptions || !rows.some(row=>row.results.length);
}

function refreshSettings() {
  experiments=loadExperiments();
  enabled=experiments.filter(item=>item.enabled);
  $('enabled').replaceChildren(...enabled.map(({name})=>node('span','tag',name)));
  if (!enabled.length) $('enabled').append(node('span','note','Enable an experiment in settings.'));
  refreshControls();
}

function modelOptions(select,models,defaultId,unavailable) {
  const before=select.value;
  select.replaceChildren();
  if (!models.length) {
    select.append(new Option(unavailable,''));
    return;
  }
  const sorted=models.toSorted((a,b)=>a.name.localeCompare(b.name));
  for (const model of sorted) select.append(new Option(model.name,model.id));
  const preferred=models.find(model=>model.id===before) || models.find(model=>model.id===defaultId);
  select.value=preferred?.id || sorted[0].id;
}

async function loadModels() {
  const key=currentKey();
  loading=true;
  refreshControls();
  try {
    if (!key) throw Error('Connect OpenRouter to load models.');
    const response=await requestModel({operation:'catalog'},key);
    catalog=(response.data || []).filter(model=>!isBatchVariant(model) && isRecentModel(model));
    const input=catalog.filter(model=>model.architecture?.input_modalities?.includes('image'));
    const analysis=input.filter(model=>model.architecture?.output_modalities?.includes('text') &&
      model.supported_parameters?.includes('tools'));
    const generations=input.filter(model=>model.architecture?.output_modalities?.includes('image'));
    modelOptions($('analysis'),analysis,defaultModels.vision,'No compatible analysis models');
    modelOptions($('generation'),generations,defaultModels.imageModel,'No compatible reconstruction models');
    $('connection').hidden=true;
    status('');
  } catch (error) {
    catalog=[];
    modelOptions($('analysis'),[],'','Analysis models unavailable');
    modelOptions($('generation'),[],'','Reconstruction models unavailable');
    $('connection').hidden=false;
    status(error.message,Boolean(key));
  } finally {
    loading=false;
    refreshControls();
  }
}

function picture(url,alt,message,error=false) {
  const el=node('div','picture');
  if (url) {
    const image=node('img');
    image.src=url;
    image.alt=alt;
    image.loading='lazy';
    image.decoding='async';
    el.append(image);
  } else {
    el.append(node('span',error?'error':'note',message));
  }
  return el;
}

function inputDetails(inputs) {
  const images=inputs.webp?[inputs.webp,...inputs.references]:inputs.references;
  const text=inputs.prompt;
  const promptBytes=bytes(text);
  const all=promptBytes+images.reduce((sum,image)=>sum+image.bytes,0);
  const details=node('details','inputs');
  details.dataset.detail='inputs';
  details.append(node('summary','',size(all)+' inputs'));
  if (text) {
    details.append(node('p','note',countWords(text)+' words · '+size(promptBytes)+' text'));
    const prompt=node('p','prompt',text);
    prompt.dir='auto';
    details.append(prompt);
  } else {
    details.append(node('p','note','No descriptive text'));
  }
  const refs=node('div','refs');
  for (const image of images) {
    const figure=node('figure');
    const thumbnail=node('img');
    thumbnail.src=image.data;
    thumbnail.alt=image.name;
    thumbnail.loading='lazy';
    figure.append(thumbnail,node('figcaption','',image.name),
      node('figcaption','',size(image.bytes)+' · '+dimensions(image)));
    if (image.box && image!==inputs.webp) {
      const {x,y,width,height}=image.box;
      figure.append(node('figcaption','',x+'%, '+y+'% · '+width+'% × '+height+'%'));
    }
    refs.append(figure);
  }
  details.append(refs);
  return details;
}

function makeCell(title,url,alt,message,winner=false,error=false) {
  const el=node('article',winner?'cell winner':'cell');
  const heading=node('div','cell-heading');
  heading.append(node('h3','',title));
  if (winner) heading.append(node('span','winner-label','Best whole-image SSIM'));
  el.append(heading,picture(url,alt,message,error));
  return el;
}

function formatWinners(winners) {
  return winners.map(label).join(' and ');
}

function drawRow(row) {
  const winners=imageWinners(row.results);
  const heading=node('div','panel-heading');
  heading.append(node('h3','row-title',row.file.name));
  const winnersList=node('div','winner-list');
  for (const [metric,methods] of [['Whole-image SSIM',winners],['Faces',metricWinners(row.results,'faceScore')],['Reviewed text',metricWinners(row.results,'textScore')]]) {
    if (methods.length) winnersList.append(node('p','winner-label',metric+(methods.length===1?' winner · ':' joint winners · ')+formatWinners(methods)));
  }
  heading.append(winnersList);
  if (row.error) heading.append(node('p','error',row.error));
  else if (row.results.some(result=>result.error)) heading.append(node('p','note','Comparison incomplete'));

  const original=makeCell('Original',row.original,row.file.name,'');
  original.append(node('div','cell-data note',size(row.file.size)+(row.dimensions?' · '+dimensions(row.dimensions):'')));

  const comparison=node('div','comparison');
  comparison.style.setProperty('--columns',row.results.length+1);
  comparison.append(original);
  const openDetails=new Set(Array.from(row.element.querySelectorAll('article[data-method] details[open][data-detail]'),
    item=>item.closest('article').dataset.method+':'+item.dataset.detail));
  for (const result of row.results) {
    const cell=makeCell(label(result.method),result.output?.url,label(result.method)+' reconstruction of '+row.file.name,
      result.error || result.progress || 'Waiting',winners.includes(result.method),Boolean(result.error));
    cell.dataset.method=result.method;
    if (result.input || result.score) {
      const data=node('div','cell-data');
      if (result.score) {
        const scores=node('div','metrics');
        scores.append(node('span','', 'SSIM '+result.score.ssim.toFixed(4)),node('span','', 'ΔE OK '+result.score.deltaE.toFixed(2)));
        if (Number.isFinite(result.faceScore)) scores.append(node('span','','Faces '+percent(result.faceScore)));
        if (Number.isFinite(result.textScore)) scores.append(node('span','','CER '+percent(result.textScore)));
        data.append(scores,node('p','note',size(result.output.bytes)+' output · '+dimensions(result.output)+
          outputNote(runOptions.methodOptions[result.method],result.cost)));
      }
      if (result.input) data.append(inputDetails(result.input));
      if (result.evaluation?.complete) {
        const redraw=()=>{drawRow(row);drawAggregate()};
        const face=faceDetails(row,result,redraw);
        const text=textDetails(row,result);
        if (face) data.append(face);
        if (text) data.append(text);
      }
      for (const detail of data.querySelectorAll('details[data-detail]')) {
        detail.open=openDetails.has(result.method+':'+detail.dataset.detail);
      }
      cell.append(data);
    }
    comparison.append(cell);
  }
  const scroller=node('div','scroll');
  scroller.tabIndex=0;
  scroller.setAttribute('role','region');
  scroller.setAttribute('aria-label','Side-by-side results for '+row.file.name);
  scroller.append(comparison);
  const previousScroll=row.element.querySelector('.scroll')?.scrollLeft || 0;
  row.element.replaceChildren(heading,scroller);
  scroller.scrollLeft=previousScroll;
}

function rankingTable(title,{complete,ranking},sampleSize,columns,values) {
  const section=node('section','metric-ranking');
  section.append(node('h4','',title));
  if (!sampleSize) {
    section.append(node('p','note','No applicable images in this dataset.'));
    return section;
  }
  if (!ranking.length) {
    section.append(node('p','note','Waiting for scores from every enabled method on at least one image.'));
    return section;
  }
  const winners=ranking.filter(entry=>entry.rank===1).map(entry=>entry.method);
  section.append(node('p','winner-label',(winners.length===1?'Winner · ':'Joint winners · ')+formatWinners(winners)));
  const sample=complete+' of '+sampleSize+' applicable images scored by every enabled method.';
  section.append(node('p','note',sample+(complete<sampleSize?' Rankings are provisional.':'')));

  const table=node('table'), header=node('tr');
  for (const title of ['Rank','Method',...columns,'Wins','Win rate']) {
    const cell=node('th','',title);
    cell.scope='col';
    header.append(cell);
  }
  const head=node('thead'), body=node('tbody');
  head.append(header);
  for (const entry of ranking) {
    const line=node('tr');
    for (const value of [entry.rank,label(entry.method),...values(entry),
      Number.isInteger(entry.wins)?entry.wins:entry.wins.toFixed(2),percent(entry.winRate)]) {
      line.append(node('td','',value));
    }
    body.append(line);
  }
  table.append(head,body);
  const scroll=node('div','scroll');
  scroll.tabIndex=0;
  scroll.setAttribute('role','region');
  scroll.setAttribute('aria-label',title+' ranking table');
  scroll.append(table);
  section.append(scroll);
  return section;
}

function drawAggregate() {
  const aggregate=$('aggregate');
  aggregate.hidden=rows.length<2;
  if (aggregate.hidden) return;
  const faces=rows.filter(row=>row.annotations.faces.length);
  const text=rows.filter(row=>row.annotations.text.some(region=>region.text.trim()));
  aggregate.replaceChildren(node('h3','','Dataset rankings'),
    rankingTable('Whole-image SSIM',datasetRanking(rows,runMethods),rows.length,['Mean SSIM','Mean ΔE OK'],
      entry=>[entry.ssim.toFixed(4),entry.deltaE.toFixed(2)]),
    rankingTable('Faces',metricRanking(faces,runMethods,'faceScore'),faces.length,['Mean face fidelity'],
      entry=>[percent(entry.score)]),
    rankingTable('Reviewed text',metricRanking(text,runMethods,'textScore'),text.length,['Mean CER'],
      entry=>[percent(entry.score)]));
}

function clearResults(row) {
  for (const result of row.results) if (result.output) URL.revokeObjectURL(result.output.url);
  row.results=[];
  row.derived={};
}

async function reviewOriginals() {
  if (prepared) {
    $('review-panel').scrollIntoView({block:'start',behavior:'smooth'});
    return;
  }
  preparing=true;
  prepared=false;
  refreshControls();
  const files=Array.from($('images').files);
  for (const row of rows) {
    clearResults(row);
    URL.revokeObjectURL(row.original);
  }
  rows=[];
  $('reviews').replaceChildren();
  $('outcome').hidden=true;
  $('review-panel').hidden=false;
  $('run-status').textContent='';

  try {
    for (const [index,file] of files.entries()) {
      status('Reviewing original '+(index+1)+' of '+files.length+'…');
      const original=URL.createObjectURL(file);
      let annotations;
      try {
        annotations=await inspectOriginal(original);
      } catch (error) {
        annotations={faces:[],text:[],issues:[error.message]};
      }
      const row={file,original,annotations,derived:{},results:[],element:node('section','panel image-row')};
      const review=node('details','original-review');
      review.open=index===0;
      review.append(node('summary','',file.name));
      for (const issue of annotations.issues) review.append(node('p','error',issue));
      row.editor=annotationEditor(original,annotations);
      review.append(row.editor);
      $('reviews').append(review);
      rows.push(row);
    }
    prepared=true;
    status('Review the regions below, then run the experiment.');
    $('review-panel').scrollIntoView({block:'start',behavior:'smooth'});
  } finally {
    preparing=false;
    refreshControls();
  }
}

function startResults() {
  for (const row of rows) {
    clearResults(row);
    row.results=runMethods.map(method=>({method}));
  }
  $('results').replaceChildren(...rows.map(row=>row.element));
  for (const row of rows) drawRow(row);
  $('outcome').hidden=false;
  drawAggregate();
}

async function reportPreview(url) {
  if (!url) return '';
  try {
    const source=await imageFrom(url);
    const scale=Math.min(1,1000/Math.max(source.width,source.height));
    const frame=canvas(source.width*scale,source.height*scale);
    frame.getContext('2d').drawImage(source,0,0,frame.width,frame.height);
    return frame.toDataURL('image/webp',.86);
  } catch {
    return '';
  }
}

async function exportReport() {
  const run=structuredClone(runOptions);
  const snapshot=rows.map(({file,dimensions,annotations,original,results,error})=>({
    file:{name:file.name,size:file.size},dimensions,original,error,
    annotations:structuredClone(annotations),results:structuredClone(results),
  }));
  const feedback=$('report-status');
  exporting=true;
  refreshControls();
  feedback.textContent='Preparing report…';
  feedback.classList.remove('error');
  try {
    for (const row of snapshot) {
      row.preview=await reportPreview(row.original);
      for (const result of row.results) result.preview=await reportPreview(result.output?.url);
    }
    const html=renderResearchReport(snapshot,run,defaultRecipeInstructions);
    const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
    const download=node('a');
    download.href=url;
    download.download='replump-research-'+run.startedAt.slice(0,19).replaceAll(':','-')+'.html';
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    feedback.textContent='HTML report downloaded.';
  } catch (error) {
    feedback.textContent=error.message;
    feedback.classList.add('error');
  } finally {
    exporting=false;
    refreshControls();
  }
}

async function runRows() {
  controller=new AbortController();
  const {signal}=controller;
  const key=currentKey();
  refreshControls();
  const total=rows.length*runMethods.length;
  const completed=()=>rows.reduce((sum,row)=>sum+row.results.filter(result=>result.score).length,0);
  const {runId}=runOptions;
  publishRunEvents([{type:'run.started',runId,completed:completed(),total,status:'running'}]);
  const awaitingReview=result=>Boolean(result.evaluation?.face?.pairs.some(pair=>pair.review));
  let finalStatus='failed';
  try {
    for (const [index,row] of rows.entries()) {
      if (!row.results.some(needsWork)) continue;
      signal.throwIfAborted();
      let experiment;
      try {
        experiment=await makeExperiment(row,{...runOptions,key},signal);
        row.error='';
      } catch (error) {
        signal.throwIfAborted();
        row.error=error.message;
        for (const result of row.results.filter(result=>!result.score)) result.error=error.message;
        drawRow(row);
        continue;
      }
      for (const result of row.results) {
        if (!needsWork(result)) continue;
        signal.throwIfAborted();
        const progress=message=>{
          result.progress=message;
          status(completed()+' of '+total+' scored · image '+(index+1)+' of '+rows.length+' · '+label(result.method)+' · '+message);
          drawRow(row);
        };
        result.error='';
        try {
          if (!result.score) {
            result.input ??=await experiment.inputs(result.method,signal,progress);
            signal.throwIfAborted();
            if (!result.modelOutput) {
              progress('Generating reconstruction');
              result.modelOutput=await experiment.reconstruct(result.method,result.input,signal);
              result.cost=result.modelOutput.cost;
            }
            progress('Scoring whole image');
            Object.assign(result,await experiment.score(result.modelOutput.url,signal));
            delete result.modelOutput;
          }
          progress('Scoring faces and text');
          await evaluateRegions(row,result,signal);
        } catch (error) {
          if (signal.aborted) {
            result.progress='Stopped';
            throw signal.reason;
          }
          result.error=error.message;
        } finally {
          drawRow(row);
          drawAggregate();
        }
      }
    }
    const count=completed();
    const pending=rows.some(row=>row.results.some(awaitingReview));
    const incomplete=rows.some(row=>row.results.some(needsWork));
    finalStatus=incomplete?'incomplete':'completed';
    status(count+' of '+total+' reconstructions scored for the whole image.'+
      (pending?' Confirm the face matches marked for review.':'')+
      (incomplete?' Review errors and resume incomplete results.':''),incomplete);
  } catch (error) {
    if (signal.aborted) finalStatus='stopped';
    status(signal.aborted?'Stopped. '+completed()+' of '+total+' reconstructions scored.':error.message,!signal.aborted);
  } finally {
    $('stop').disabled=true;
    const finish=runMethods.map(experimentId=>{
      const results=rows.map(row=>row.results.find(result=>result.method===experimentId)).filter(Boolean);
      const complete=results.length===rows.length && !results.some(needsWork);
      return {type:'experiment.finished',runId,experimentId,
        experimentName:runOptions.experiments.find(item=>item.id===experimentId).name,
        completed:results.filter(result=>result.score).length,total:rows.length,
        status:complete?'completed':finalStatus,pendingFaceReview:results.some(awaitingReview)};
    });
    finish.push({type:'run.finished',runId,completed:completed(),total,status:finalStatus,
      pendingFaceReview:rows.some(row=>row.results.some(awaitingReview))});
    if (!publishRunEvents(finish)) $('run-status').textContent+=' Run events could not be saved in this browser.';
    controller=null;
    refreshControls();
  }
}

$('images').onchange=()=>{
  prepared=false;
  $('review-panel').hidden=true;
  const count=$('images').files.length;
  $('selection').textContent=count?(count===1?'1 image selected':count+' images selected'):'Choose a single image or a dataset.';
  refreshControls();
};
$('review').onclick=reviewOriginals;
$('analysis').onchange=$('generation').onchange=refreshControls;
$('reload-models').onclick=loadModels;
$('export-report').onclick=exportReport;
$('stop').onclick=()=>{
  controller?.abort();
  $('stop').disabled=true;
};
$('retry').onclick=()=>{
  $('stop').disabled=false;
  void runRows();
};

$('experiment').onsubmit=async event=>{
  event.preventDefault();
  if ($('run').disabled) return;
  starting=true;
  refreshControls();
  try {
    refreshSettings();
    if (!enabled.length) return;
    const analysisModel=$('analysis').value;
    const imageModel=$('generation').value;
    if (!imageModel || needsAnalysis() && !analysisModel) {
      throw Error('Select a compatible model before running.');
    }
    const textOutput=catalog.find(model=>model.id===imageModel)?.architecture?.output_modalities?.includes('text');
    const snapshot=structuredClone(experiments);
    runMethods=enabled.map(({id})=>id);
    const methodOptions=Object.fromEntries(snapshot.map(({id,options})=>[id,options]));
    const labels=Object.fromEntries(snapshot.map(({id,name},index)=>[
      id,snapshot.filter(item=>item.name===name).length===1?name:name+' · '+(index+1),
    ]));
    runOptions={analysisModel,imageModel,textOutput,methodOptions,labels,experiments:snapshot,
      enabled:[...runMethods],runId:crypto.randomUUID(),startedAt:new Date().toISOString()};
    $('report-status').textContent='';
    startResults();
    $('stop').disabled=false;
    await runRows();
  } catch (error) {
    status(error.message,true);
  } finally {
    starting=false;
    refreshControls();
  }
};

try {
  refreshSettings();
  await loadModels();
} catch (error) {
  status(error.message,true);
}
