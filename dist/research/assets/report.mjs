import {checksThumbnail,cropSelections,descriptionInstructions,descriptionPresets,outputNote,outputSizes,selectsCrops} from './methods.mjs';
import {datasetRanking,imageWinners} from './similarity.mjs';
import {metricRanking,metricWinners} from './region-metrics.mjs';

const encode=new TextEncoder();
const esc=value=>String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const percent=value=>(value*100).toFixed(1)+'%';
const bytes=value=>value>=1000?(value/1000).toFixed(2)+' KB':value+' B';
const dimensions=value=>value?.width && value?.height?value.width+' × '+value.height:'';
const label=(id,run)=>run.labels[id] ?? id;
const winners=(ids,run)=>ids.map(id=>label(id,run)).join(' / ');

export function promptExcerpt(prompt) {
  const lines=[];
  for (const original of String(prompt ?? '').trim().replace(/\r\n?/g,'\n').split('\n')) {
    const chars=Array.from(original);
    while (chars.length>100) {
      const space=chars.lastIndexOf(' ',100);
      lines.push(chars.splice(0,space>75?space:100).join('').trimEnd());
      if (chars[0]===' ') chars.shift();
    }
    lines.push(chars.join(''));
  }
  if (lines.length<=9) return [{label:'',lines}];
  const middle=Math.floor((lines.length-3)/2);
  return [
    {label:'Beginning',lines:lines.slice(0,3)},
    {label:'Middle',lines:lines.slice(middle,middle+3)},
    {label:'End',lines:lines.slice(-3)},
  ];
}

function excerpt(prompt) {
  if (!prompt?.trim()) return '';
  return promptExcerpt(prompt).map(section=>
    (section.label?'<small class="excerpt-label">'+esc(section.label)+'</small>':'')+
    '<pre dir="auto">'+esc(section.lines.join('\n'))+'</pre>'
  ).join('');
}

function image(url,alt) {
  return /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(url ?? '')?
    '<img alt="'+esc(alt)+'" src="'+url+'">':'<div class="placeholder">'+esc(alt)+'</div>';
}

function scoreTable(title,rows,columns,run) {
  const header=['Rank','Method',...columns.map(([name])=>name),'Wins','Win rate'].map(name=>'<th scope="col">'+esc(name)+'</th>').join('');
  const body=rows.ranking.map(row=>{
    const values=columns.map(([,value])=>value(row));
    const wins=Number.isInteger(row.wins)?row.wins:row.wins.toFixed(2);
    return '<tr>'+[row.rank,label(row.method,run),...values,wins,percent(row.winRate)].map(value=>'<td>'+esc(value)+'</td>').join('')+'</tr>';
  }).join('');
  const leaders=winners(rows.ranking.filter(row=>row.rank===1).map(row=>row.method),run);
  const detail=body?'<p class="leader">'+esc(leaders)+'</p><p class="note">'+rows.complete+
    ' comparable images</p><table><thead><tr>'+header+'</tr></thead><tbody>'+body+'</tbody></table>':
    '<p class="note">No complete comparison for this metric.</p>';
  return '<section class="ranking"><h3>'+esc(title)+'</h3>'+detail+'</section>';
}

function rankings(rows,run) {
  return '<div class="rankings">'+[
    scoreTable('Whole-image SSIM',datasetRanking(rows,run.enabled),[
      ['SSIM',row=>row.ssim.toFixed(4)],['ΔE OK',row=>row.deltaE.toFixed(2)],
    ],run),
    scoreTable('Faces',metricRanking(rows,run.enabled,'faceScore'),[['Face fidelity',row=>percent(row.score)]],run),
    scoreTable('Reviewed text',metricRanking(rows,run.enabled,'textScore'),[['CER',row=>percent(row.score)]],run),
  ].join('')+'</div>';
}

function methodCards(run,fullPrompt) {
  return '<div class="method-grid">'+run.experiments.map(({id,options})=>{
    const preset=descriptionPresets.find(item=>item.id===options.preset);
    const prompt=options.includeDescription?descriptionInstructions(options,fullPrompt):'';
    const crops=options.includeReferences?options.referenceCount+' × up to '+bytes(options.referenceBytes):'Off';
    return '<section class="method"><div class="eyeline"><span>'+
      (run.enabled.includes(id)?'Enabled':'Disabled')+'</span></div><h3>'+esc(label(id,run))+'</h3><dl>'+
      '<dt>Thumbnail budget</dt><dd>'+esc(options.includeThumbnail===false?'Not sent':bytes(options.thumbnailBytes))+'</dd>'+
      '<dt>Description</dt><dd>'+esc(options.includeDescription?preset.label:'Off')+'</dd>'+
      '<dt>Reference crops</dt><dd>'+esc(crops)+'</dd>'+
      (selectsCrops(options)?'<dt>Crop selection</dt><dd>'+esc((cropSelections.find(item=>item.id===options.cropSelection) ?? cropSelections[0]).label)+'</dd>':'')+
      (checksThumbnail(options)?'<dt>Thumbnail misreadings</dt><dd>Checked</dd>':'')+
      '<dt>Output size</dt><dd>'+esc(outputSizes.find(item=>item.id===options.outputSize)?.label ?? outputSizes[0].label)+'</dd></dl>'+
      (prompt?'<h4>Description instructions</h4>'+excerpt(prompt):'')+'</section>';
  }).join('')+'</div>';
}

function figure(url,alt,caption) {
  return '<figure>'+image(url,alt)+'<figcaption dir="auto">'+esc(caption)+'</figcaption></figure>';
}

function faceEvidence(result) {
  const state=result.evaluation?.face;
  const error=result.evaluation?.faceError;
  if (error) return '<p class="note">'+esc(error)+'</p>';
  if (!state?.pairs.length) return '';
  return '<h4>Face comparisons</h4>'+state.pairs.map((pair,index)=>{
    const score=pair.match?'LPIPS '+pair.match.distance.toFixed(4):pair.error || 'No matched face';
    const detail=pair.review?'Review pending · '+score:score;
    return '<div class="evidence"><p>Face '+(index+1)+' · '+esc(detail)+'</p><div class="pairs">'+
      figure(pair.match?.original ?? pair.original,'Original face','Original')+
      figure(pair.match?.reconstruction,'Reconstructed face',pair.target===null?'Missing':'Reconstruction')+'</div></div>';
  }).join('');
}

function textEvidence(result) {
  const state=result.evaluation?.text;
  const error=result.evaluation?.textError;
  if (error) return '<p class="note">'+esc(error)+'</p>';
  if (!state) return '';
  const pairs=state.pairs.map((pair,index)=>
    '<div class="evidence"><p>Text '+(index+1)+' · '+pair.errors+' edits · '+percent(pair.placement)+' position overlap</p><div class="pairs">'+
    figure(pair.originalCrop,'Original text',pair.expected)+figure(pair.outputCrop,'Reconstructed text',pair.actual || 'No recognized text')+'</div></div>'
  ).join('');
  const unverified=state.unverifiedText.map((text,index)=>figure(state.unverifiedCrops?.[index],'Unverified OCR',text)).join('');
  return '<h4>Text comparisons</h4><p class="note">'+state.errors+' edits / '+state.count+' original characters · '+state.exact+' exact regions</p>'+
    pairs+(unverified?'<h4>Unverified OCR</h4><div class="pairs">'+unverified+'</div>':'');
}

function resultCard(result,run) {
  const input=result.input;
  const images=input?[input.webp,...input.references].filter(Boolean):[];
  const inputSize=input?images.reduce((sum,file)=>sum+file.bytes,encode.encode(input.prompt).byteLength):null;
  const status=result.error || (result.score?'Scored':result.progress || 'Pending');
  const scores=[
    ['SSIM',result.score?.ssim,value=>value.toFixed(4)],
    ['ΔE OK',result.score?.deltaE,value=>value.toFixed(2)],
    ['Face fidelity',result.faceScore,percent],
    ['CER',result.textScore,percent],
  ].filter(([,value])=>Number.isFinite(value)).map(([name,value,format])=>
    '<div><dt>'+esc(name)+'</dt><dd>'+esc(format(value))+'</dd></div>'
  ).join('');
  const summary=result.output?bytes(result.output.bytes)+' · '+dimensions(result.output)+
    outputNote(run.experiments.find(item=>item.id===result.method)?.options,result.cost):status;
  return '<article class="result"><h3>'+esc(label(result.method,run))+'</h3>'+
    figure(result.preview,'Reconstruction',summary)+
    '<p class="note">'+esc(status)+'</p>'+
    (scores?'<dl class="metrics">'+scores+'</dl>':'')+
    (input?'<h4>Inputs · '+esc(bytes(inputSize))+'</h4><div class="inputs">'+images.map(file=>
      figure(file.data,file.name,file.name+' · '+bytes(file.bytes)+' · '+dimensions(file))+
      (file.box?'<small class="note">'+esc(file.box.x+'%, '+file.box.y+'% · '+file.box.width+'% × '+file.box.height+'%')+'</small>':'')
    ).join('')+'</div>':'')+
    (input?.prompt?'<h4>Reconstruction prompt</h4>'+excerpt(input.prompt):'')+
    faceEvidence(result)+textEvidence(result)+'</article>';
}

function imageRecord(row,run) {
  const metrics=[
    ['Whole-image SSIM',imageWinners(row.results)],
    ['Faces',metricWinners(row.results,'faceScore')],
    ['Reviewed text',metricWinners(row.results,'textScore')],
  ].filter(([,ids])=>ids.length);
  return '<section class="image-record"><div class="image-header"><h2 dir="auto">'+esc(row.file.name)+'</h2><div class="wins">'+
    metrics.map(([metric,ids])=>'<span>'+esc(metric)+' · '+esc(winners(ids,run))+'</span>').join('')+
    '</div></div><div class="comparison"><article class="result"><h3>Original</h3>'+
    figure(row.preview,'Original',bytes(row.file.size)+' · '+dimensions(row.dimensions))+
    '<p class="note">'+row.annotations.faces.length+' face regions · '+row.annotations.text.filter(region=>region.text.trim()).length+' reviewed text regions</p>'+
    (row.error?'<p class="note">'+esc(row.error)+'</p>':'')+'</article>'+
    row.results.map(result=>resultCard(result,run)).join('')+'</div></section>';
}

const styles=`
  :root { color:#192337; background:#f2f4fa; font:16px/1.48 system-ui,sans-serif; --line:#dce2ec; --muted:#5b6780; --accent:#3d357e }
  * { box-sizing:border-box }
  body { margin:0 }
  main { max-width:1450px; margin:auto; padding:32px; }
  header { color:#fff; background:#27244a; padding:28px; border-radius:16px }
  h1,h2,h3,h4,p,figure,dl { margin:0 }
  h1 { font-size:2.45rem; line-height:1.12 }
  h2 { margin:0 0 .6rem; font-size:1.45rem; overflow-wrap:anywhere }
  h3 { font-size:1.02rem; }
  h4 { font-size:.9rem; margin:.7rem 0 .3rem }
  header p { color:#e0ddfa; margin-top:.6rem }
  section,article,figure { min-width:0 }
  .block,.image-record { margin-top:1.5rem }
  .rankings,.method-grid,.comparison { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr)); gap:.75rem }
  .ranking,.method,.result { background:#fff; border:1px solid var(--line); border-radius:12px; padding:.8rem; overflow-wrap:anywhere }
  .ranking { overflow-x:auto }
  .leader { color:#257563; font-weight:750; margin-top:.3rem }
  .note,small,figcaption { color:var(--muted); font-size:.85rem; margin-top:.25rem }
  table { width:100%; border-collapse:collapse; font-size:.83rem; margin-top:.55rem; font-variant-numeric:tabular-nums; }
  th,td { text-align:left; padding:.38rem .28rem; border-bottom:1px solid var(--line) }
  tr:last-child td { border-bottom:0 }
  .eyeline { font-size:.78rem; color:var(--muted); display:flex; justify-content:space-between; gap:.4rem; margin-bottom:.35rem }
  .method dl { display:grid; grid-template-columns:1fr auto; gap:.28rem .55rem; margin-top:.7rem; font-size:.88rem }
  dt { color:var(--muted) }
  dd { margin:0; font-weight:650 }
  pre { white-space:pre-wrap; overflow-wrap:anywhere; padding:.54rem; margin:.2rem 0 .45rem; background:#f2f4fb; border-radius:6px; font:.79rem/1.4 ui-monospace,monospace }
  .excerpt-label { color:var(--accent); font-weight:650 }
  .image-header { display:flex; justify-content:space-between; gap:.5rem; flex-wrap:wrap }
  .wins { display:flex; gap:.3rem; flex-wrap:wrap; margin-bottom:.6rem }
  .wins span { color:#175f4e; background:#e2f2eb; padding:.24rem .45rem; border-radius:6px; font-weight:650; font-size:.83rem }
  .result > figure { margin-top:.45rem }
  img,.placeholder { display:block; max-width:100%; width:100%; height:clamp(110px,15vw,230px); object-fit:contain; background:#f1f3f7; border-radius:8px; }
  .placeholder { display:grid; place-items:center; color:var(--muted); font-size:.86rem }
  .metrics { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.35rem; margin-top:.55rem; font-size:.82rem }
  .metrics div { background:#f2f2fb; border-radius:6px; padding:.3rem .42rem }
  .pairs,.inputs { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.36rem }
  .pairs img,.pairs .placeholder,.inputs img { height:75px; }
  .inputs small { margin:0 }
  .evidence { margin-top:.4rem; border-top:1px solid var(--line); font-size:.85rem; padding-top:.35rem }
  .evidence p { margin-bottom:.22rem }
  @media(max-width:600px) { main { padding:12px } header { padding:16px } h1 { font-size:1.65rem } }
  @media print {
    :root { background:#fff; font-size:11px }
    main { padding:0 }
    header { color:#192337; background:#fff; border:1px solid var(--line) }
    header p { color:var(--muted) }
    .comparison { grid-template-columns:repeat(4,minmax(0,1fr)); gap:5px }
    .rankings,.method-grid { grid-template-columns:repeat(3,minmax(0,1fr)); gap:5px }
    .image-record { break-before:page }
    img,.placeholder { height:120px }
    figure,tr,.evidence,pre { break-inside:avoid }
  }
`;

export function renderResearchReport(rows,run,fullPrompt) {
  const date=new Date(run.startedAt).toLocaleString();
  const model=run.imageModel+(run.analysisModel?' · Analysis: '+run.analysisModel:'');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<title>RePlump research report</title><style>'+styles+'</style></head><body><main>'+
    '<header><h1>RePlump research report</h1><p>'+esc(date)+' · '+rows.length+' images · '+run.enabled.length+
    ' experiments</p><p>Reconstruction: '+esc(model)+'</p></header>'+
    '<section class="block"><h2>Rankings</h2>'+rankings(rows,run)+'</section>'+
    '<section class="block"><h2>Experiment configurations</h2>'+methodCards(run,fullPrompt)+'</section>'+
    rows.map(row=>imageRecord(row,run)).join('')+
    '<section class="block"><h2>Scoring</h2><p class="note">SSIM compares structure over the whole image at a 256-pixel long edge. Small signs and logos can have little influence on that score. Character error rate measures the reviewed text regions. Unpaired OCR readings appear separately for inspection. Higher SSIM and face fidelity are better. Lower ΔE OK, LPIPS and character error rate are better. Rankings use images scored by every enabled method for that metric. Input sizes use the original encoded files and UTF-8 prompt bytes. Preview images are resized for the report.</p></section>'+
    '</main></body></html>';
}
