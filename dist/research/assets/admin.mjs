import {defaultRecipeInstructions} from '../../image-recipe.mjs';
import {checksThumbnail,cropSelections,descriptionPresets,descriptionInstructions,outputSizes,selectsCrops,parseExperiments,newExperimentOptions,optionLimits} from './methods.mjs';
import {button,element} from './annotations.mjs';
import {watchRunEvents} from './run-events.mjs';
import {loadExperiments,saveExperiments} from './storage.mjs';

const $=id=>document.getElementById(id);
const form=$('settings'), options=$('method-options'), save=$('save'), status=$('status');
const jsonText=$('settings-json'), jsonStatus=$('json-status');
let entries=[];

function message(node,text,error=false) {
  node.textContent=text;
  node.classList.toggle('error',error);
}

function labeled(title,control,className='setting-field') {
  const row=element('label',className);
  row.append(element('span','',title),control);
  return row;
}

function checkbox(checked) {
  const control=element('input');
  control.type='checkbox';
  control.checked=checked;
  return control;
}

function numberInput(key,value,divisor=1) {
  const input=element('input');
  const limits=optionLimits[key];
  input.type='number';
  input.min=limits.min/divisor;
  input.max=limits.max/divisor;
  input.step=1/divisor;
  input.value=value/divisor;
  input.required=true;
  return input;
}

function choice(items,value) {
  const select=element('select');
  for (const item of items) {
    const option=element('option','',item.label);
    option.value=item.id;
    select.append(option);
  }
  select.value=value;
  return select;
}

function updateOrder() {
  for (const [index,entry] of entries.entries()) {
    entry.up.disabled=index===0;
    entry.down.disabled=index===entries.length-1;
    options.append(entry.root);
  }
  $('empty-experiments').hidden=Boolean(entries.length);
}

function card(experiment,{open=false}={}) {
  const config=experiment.options;
  const root=element('details','method-card experiment-card');
  root.open=open;
  const name=element('input');
  name.type='text';
  name.value=experiment.name;
  name.maxLength=120;
  name.required=true;
  name.dir='auto';
  const enabled=checkbox(experiment.enabled);
  const description=checkbox(config.includeDescription), references=checkbox(config.includeReferences);
  const thumbnail=checkbox(config.includeThumbnail);
  const thumbnailBytes=numberInput('thumbnailBytes',config.thumbnailBytes,1000);
  const referenceBytes=numberInput('referenceBytes',config.referenceBytes,1000);
  const referenceCount=numberInput('referenceCount',config.referenceCount);
  const preset=choice(descriptionPresets,config.preset);
  const cropSelection=choice(cropSelections,config.cropSelection);
  const selectionField=labeled('Crop selection',cropSelection);
  const outputSize=choice(outputSizes,config.outputSize);
  const checkThumbnail=checkbox(config.checkThumbnail);
  const checkField=labeled('Check for thumbnail misreadings',checkThumbnail,'setting-toggle');
  const customPrompt=element('textarea');
  customPrompt.rows=6;
  customPrompt.maxLength=optionLimits.customPromptLength;
  customPrompt.dir='auto';
  customPrompt.value=config.customPrompt;
  const customField=labeled('Custom description prompt',customPrompt);
  const promptPreview=element('details','preset-preview');
  const presetText=element('div','setting-prompt');
  presetText.dir='auto';
  promptPreview.append(element('summary','','Preview preset prompt'),presetText);

  const title=element('strong');
  title.dir='auto';
  const summaryBudget=element('span','note');
  const summary=element('summary','experiment-summary');
  summary.append(title,summaryBudget);
  const descriptionFields=element('div','setting-group');
  descriptionFields.append(labeled('Description preset',preset),checkField,customField,promptPreview);
  const referenceFields=element('div','setting-group reference-options');
  referenceFields.append(labeled('Maximum size per crop (KB)',referenceBytes),labeled('Maximum crops',referenceCount),selectionField);
  const fields=element('div','experiment-fields');
  const main=element('div','experiment-primary');
  main.append(labeled('Experiment name',name),labeled('Thumbnail budget (KB)',thumbnailBytes));
  fields.append(main,labeled('Include in research runs',enabled,'setting-toggle'),
    labeled('Include thumbnail',thumbnail,'setting-toggle'),
    labeled('Include a description',description,'setting-toggle'),descriptionFields,
    labeled('Include reference crops',references,'setting-toggle'),referenceFields,
    labeled('Output size',outputSize));
  const controls=element('div','experiment-controls');
  const up=button('Move up',()=>move(-1)), down=button('Move down',()=>move(1));
  controls.append(up,down,button('Duplicate',()=>{
    const current=value();
    const copy=card({...current,id:crypto.randomUUID(),name:current.name.slice(0,115)+' copy'},{open:true});
    entries.splice(entries.indexOf(entry)+1,0,copy);
    updateOrder();
    copy.root.querySelector('input').focus();
  }),button('Remove',()=>{
    entries.splice(entries.indexOf(entry),1);
    root.remove();
    updateOrder();
  }));
  fields.append(controls);
  root.append(summary,fields);

  function move(direction) {
    const index=entries.indexOf(entry);
    const next=index+direction;
    if (next<0 || next>=entries.length) return;
    entries.splice(index,1);
    entries.splice(next,0,entry);
    updateOrder();
    (direction<0?up:down).focus();
  }

  function referenceValue(key,value) {
    const {min,max}=optionLimits[key];
    return references.checked || Number.isInteger(value) && value>=min && value<=max?value:config[key];
  }

  function value() {
    return {id:experiment.id,name:name.value,enabled:enabled.checked,options:{
      includeThumbnail:thumbnail.checked,thumbnailBytes:Math.round(thumbnailBytes.valueAsNumber*1000),
      includeDescription:description.checked,preset:preset.value,customPrompt:customPrompt.value,
      includeReferences:references.checked,
      referenceBytes:referenceValue('referenceBytes',Math.round(referenceBytes.valueAsNumber*1000)),
      referenceCount:referenceValue('referenceCount',referenceCount.valueAsNumber),
      cropSelection:cropSelection.value,checkThumbnail:checkThumbnail.checked,outputSize:outputSize.value,
    }};
  }

  function refresh() {
    title.textContent=name.value.trim() || 'Unnamed experiment';
    summaryBudget.textContent=(thumbnail.checked?(thumbnailBytes.value || '—')+' KB':'No thumbnail')+' · '+(enabled.checked?'Enabled':'Disabled');
    descriptionFields.hidden=!description.checked;
    preset.disabled=!description.checked;
    const custom=description.checked && preset.value==='custom';
    checkField.hidden=!checksThumbnail({...value().options,checkThumbnail:true});
    customField.hidden=!custom;
    customPrompt.disabled=!custom;
    customPrompt.required=custom;
    promptPreview.hidden=custom;
    if (!custom) presetText.textContent=descriptionInstructions(value().options,defaultRecipeInstructions);
    referenceFields.hidden=!references.checked;
    selectionField.hidden=!selectsCrops(value().options);
    referenceBytes.disabled=referenceCount.disabled=!references.checked;
  }

  name.oninput=thumbnailBytes.oninput=refresh;
  checkThumbnail.onchange=thumbnail.onchange=enabled.onchange=description.onchange=references.onchange=preset.onchange=refresh;
  const entry={root,up,down,value};
  refresh();
  return entry;
}

function fill(experiments) {
  for (const entry of entries) entry.root.remove();
  entries=experiments.map((experiment,index)=>card(experiment,{open:index===0}));
  updateOrder();
}

function configuredDraft() {
  return parseExperiments(entries.map(entry=>entry.value()));
}

function exportDraft() {
  return JSON.stringify({experiments:configuredDraft()},null,2);
}

$('add-experiment').onclick=()=>{
  const entry=card({id:crypto.randomUUID(),name:'Experiment '+(entries.length+1),enabled:true,
    options:{...newExperimentOptions}},{open:true});
  entries.push(entry);
  updateOrder();
  entry.root.querySelector('input').focus();
};

$('load-json').onclick=()=>{
  try {
    const imported=parseExperiments(JSON.parse(jsonText.value));
    fill(imported);
    message(jsonStatus,'Loaded '+imported.length+' experiments into the draft. Save to use them in Research.');
  } catch (error) {
    message(jsonStatus,error.message,true);
  }
};

$('show-json').onclick=()=>{
  try {
    jsonText.value=exportDraft();
    message(jsonStatus,'Current draft JSON is ready.');
  } catch (error) {
    message(jsonStatus,error.message,true);
  }
};

$('download-json').onclick=()=>{
  try {
    const url=URL.createObjectURL(new Blob([exportDraft()],{type:'application/json'}));
    const download=element('a');
    download.href=url;
    download.download='replump-experiments.json';
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  } catch (error) {
    message(jsonStatus,error.message,true);
  }
};

$('example-json').onclick=()=>{
  jsonText.value=JSON.stringify({experiments:[
    {name:'10 KB · image only',options:{thumbnailBytes:10000}},
    {name:'10 KB · text only',options:{thumbnailBytes:10000,includeDescription:true,preset:'text'}},
    {name:'10 KB · reference crops',options:{thumbnailBytes:10000,includeReferences:true,referenceBytes:3000,referenceCount:6}},
    {name:'10 KB · text and reference crops',options:{thumbnailBytes:10000,includeDescription:true,preset:'text',
      includeReferences:true,referenceBytes:3000,referenceCount:6}},
  ]},null,2);
  message(jsonStatus,'Example ready. Load it into the editor to preview the experiments.');
};

function load() {
  try {
    fill(loadExperiments());
    options.disabled=save.disabled=$('json-actions').disabled=false;
    message(status,'');
  } catch (error) {
    message(status,error.message,true);
  }
}

form.onsubmit=event=>{
  event.preventDefault();
  let experiments;
  try {
    experiments=configuredDraft();
  } catch (error) {
    message(status,error.message,true);
    return;
  }
  options.disabled=save.disabled=$('json-actions').disabled=true;
  message(status,'Saving experiments…');
  try {
    const saved=saveExperiments(experiments);
    const active=saved.filter(item=>item.enabled).length;
    message(status,'Saved '+saved.length+' experiments. '+active+' enabled for Research.');
  } catch (error) {
    message(status,error.message,true);
  } finally {
    options.disabled=save.disabled=$('json-actions').disabled=false;
  }
};

watchRunEvents($('run-events'),$('events-list'),$('events-status'));
load();
