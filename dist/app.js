import {encodeReference} from './reference-encoding.mjs';
import {packageZip,readPackageZip} from './package-zip.mjs';
import {parseRoute,routeHash,parentRoute,sameWorkspace,sections} from './router.mjs';
import {workflowState,fitImage,comparisonLayout,sizeReduction,encodeComparison,chooseShareFile,wizardStage,comparisonPosition} from './workflow.mjs';
import {defaultModels,promptTitle,ensurePromptTitle,fileTitle,summaryOf,isRecentModel,saveSession,readSession,listSessions,clearSessions,deleteSession,addUsageCost,costLabel,pairCost,forkSession,restoreLegacyCosts} from './sessions.mjs';
import {clearRuns} from './research/assets/run-store.mjs';
import {analyzeRecipe,createRecipeTools,defaultRecipeInstructions as defaults,recipeContent,outputImage} from './image-recipe.mjs';
import {tokenPrices,groupModels,isBatchVariant} from './model-pricing.mjs';
import {cacheMode,cacheUsage,cacheSavings} from './prompt-cache.mjs';
import {authorizationUrl,attributionHeaders} from './openrouter.mjs';
const demoTitle='Demo - Two Young Children Playing with Building Bricks on a Living Room Rug';
const $=id=>document.getElementById(id), api='https://openrouter.ai/api/v1', prefix='raisin:', maxBytes=1000;
let cacheTotals=null,wizardOverride=null,wizardCurrent='upload',demoMode=false,demoSample=false,homeMode=false;
let phase='',uploading=false,comparisonViewed=false,shareState='',shareFile=null,sharePng=null,shareNativeFile=null,shareUrl='',shareGeneration=0;
let routeReady=false,routeApplying=false,routePending=null,routeView='',routeCurrent=null;
let activeSession=null,sessionItems=[],sessionBusy=false,sessionWrite=Promise.resolve(),sessionTimer=null;
const activeKey=prefix+'active-session';
let key=localStorage.getItem(prefix+'key')||sessionStorage.getItem(prefix+'key')||'', source=null, sourceBytes=0, dims=null, refs=[], output='', running=null, models=[], cost=0;
$('instructions').value=defaults;
const fmt=n=>n>=1024?(n/1024).toFixed(1)+' KB':n+' B';
function notice(id,msg,error=false){$(id).textContent=msg;$(id).classList.toggle('error',error);if(['compressStatus','restoreStatus'].includes(id)&&error){$('wizardErrors').textContent=msg;$('wizardErrors').hidden=false}}
const formatLogCosts=value=>String(value).replace(/\$([0-9]+\.[0-9]{3,})/g,(_,amount)=>'$'+Number(amount).toFixed(2));
function log(msg){msg=formatLogCosts(msg);if($('log').textContent==='Waiting for a new experiment.')$('log').textContent=''; $('log').textContent+=new Date().toLocaleTimeString('en-US')+' · '+msg+'\n';$('log').scrollTop=$('log').scrollHeight}
function budget(){return Math.max(100,Math.min(maxBytes,Number($('budget').value)||1000))}
function maxRefs(){return Math.max(0,Math.min(20,Number($('maxRefs').value)||0))}
function pack(){return {format:'raisin/1',dimensions:dims,prompt:$('prompt').value,references:refs.map(({name,box,data,bytes,width,height})=>({name,box,data,bytes,width,height}))}}
function count(){return new TextEncoder().encode(JSON.stringify({format:'raisin/1',dimensions:dims,prompt:$('prompt').value,references:refs.map(({name,box,bytes,width,height})=>({name,box,bytes,width,height}))})).length+refs.reduce((s,r)=>s+r.bytes,0)}
function renderCosts(){const a=activeSession;$('wizardCost').textContent=pairCost(a)==='—'?'':pairCost(a);$('analysisCost').textContent=costLabel(a?.analysisCost);$('reconstructionCost').textContent=costLabel(a?.reconstructionCost);$('totalCost').textContent=pairCost(a);$('totalCostLabel').textContent=a?.reconstructionAttempted?'Total session cost':'Total so far';$('costNote').textContent=(a?.parentSessionId?'Includes the reused analysis cost; it was not charged again. ':'')+'Reported provider charges in USD, rounded to cents. — unavailable or not run; ≥ incomplete; ~ recovered from rounded logs.'}
function renderFlow(){
  const hasPackage=!!refs.length&&!!$('prompt').value.trim(),hasOutput=!!output;
  let {steps,current}=workflowState({source:!!source,imported:!source&&hasPackage,uploading,phase,packageReady:hasPackage,output:hasOutput,comparisonViewed,shareState,interrupted:activeSession?.status==='interrupted',reconstructionInterrupted:activeSession?.status==='interrupted'&&activeSession?.reconstructionAttempted});
  if(demoSample){steps[1]={state:'done',label:'Demo result'};steps[2]={state:'done',label:'Demo result'};}
  // The current step describes the screen being viewed, not the next possible action.
  const stage=wizardStage({source:!!source,packageReady:hasPackage,output:hasOutput,phase,uploading,override:wizardOverride});
  current=routeView==='share'?4:['upload','analyze','reconstruct','compare'].indexOf(stage);
  const names=['Upload','Analyze','Reconstruct','Compare','Share'];
  steps.forEach((step,i)=>{const el=$('flowStep'+i);el.dataset.state=step.state;el.querySelector('.flow-status').textContent=step.label;$('flowAction'+i).setAttribute('aria-label',names[i]+': '+step.label);if(i===current)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current')});
  $('flowStageName').textContent=names[current];
  $('flowCounter').textContent='Step '+(current+1)+' of 5';
  const canCompare=!!source&&hasOutput&&!running&&!sessionBusy;
  $('flowAction3').disabled=!canCompare;$('flowAction4').disabled=!canCompare;$('shareComparison').disabled=!canCompare;
  const message=uploading?'Loading your image…':phase==='analysis'?($('compressStatus').textContent||'Analyzing image…'):phase==='reconstruction'?'Generating image · '+modelName($('imageModel').value)+'…':shareState==='working'?'Preparing the share image…':shareState==='done'?'Comparison is ready to share again.':hasOutput&&source?comparisonViewed?'Share the before-and-after image.':'Reconstruction complete · Compare the images, or share directly.':hasOutput?'Reconstruction complete · Original image unavailable for comparison.':hasPackage?activeSession?.status==='interrupted'&&activeSession?.reconstructionAttempted?'Reconstruction interrupted · Ready to retry.':'Analysis complete · Ready to reconstruct.':activeSession?.status==='interrupted'?'Analysis interrupted · Ready to retry.':source?'Image ready · Select a model and start analysis.':'Upload an image to start.';
  if($('flowMessage').textContent!==message)$('flowMessage').textContent=message;
}
function refresh(){renderCosts();renderFlow();const busy=!!running||sessionBusy;const packageReady=phase!=='analysis'&&!!refs.length&&!!$('prompt').value.trim();const total=packageReady?count():0;$('originalSize').textContent=sourceBytes?fmt(sourceBytes):'—';$('packageSize').textContent=packageReady?fmt(total):'—';$('ratio').textContent=sourceBytes&&packageReady?(sourceBytes/total).toLocaleString('en-US',{maximumFractionDigits:0})+':1':'—';const reduction=sourceBytes&&packageReady?sizeReduction(sourceBytes,total):null;$('ratioPercent').hidden=reduction===null;$('ratioPercent').textContent=reduction===null?'':Math.abs(reduction).toFixed(2)+'% '+(reduction<0?'size increase':'size reduction');$('ratioPercent').classList.toggle('negative',reduction!==null&&reduction<0);$('refCount').textContent=packageReady?refs.length:'—'; $('connection').textContent=key?'Connected to OpenRouter':'Not connected';$('connect').textContent=key?'Manage connection':'Connect to OpenRouter';$('compress').disabled=!source||busy;$('manual').disabled=!source||busy;$('restore').disabled=!refs.length||!$('prompt').value.trim()||busy;$('export').disabled=!refs.length&&!$('prompt').value.trim();$('download').disabled=!output;$('stop').hidden=!running;$('budgetHint').textContent='Up to '+budget().toLocaleString('en-US')+' bytes per file';$('comparison').hidden=!source||!output;$('slider').hidden=!source||!output;if(source&&output)updateComparisonAspect();$('compareLabels').hidden=!source||!output;$('comparisonInfo').textContent=source&&output?'Drag to compare':'After reconstruction';$('reset').disabled=busy;$('vision').disabled=busy;$('imageModel').disabled=busy;$('file').disabled=busy;$('import').disabled=busy;$('newSession').disabled=busy;for(const button of $('historyList').querySelectorAll('button'))button.disabled=busy;renderWizard()}
function renderRefs(){const el=$('refs');el.replaceChildren();if(!refs.length){const p=document.createElement('p');p.className='muted';p.textContent='The thumbnail and crops will appear here.';el.append(p)}refs.forEach((r,i)=>{const node=document.createElement('div');node.className='ref';const im=document.createElement('img');im.src=r.data;im.alt=r.name;const info=document.createElement('div');info.className='ref-info';const title=document.createElement('b');title.textContent=r.name;const meta=document.createElement('div');meta.textContent=r.width+'×'+r.height+' · '+r.bytes+' B';const remove=document.createElement('button');remove.className='quiet';remove.textContent='Remove';remove.hidden=demoSample;remove.onclick=()=>{if(running||sessionBusy||demoSample)return;refs.splice(i,1);renderRefs();saveSoon()};info.append(title,meta,remove);node.append(im,info);el.append(node)});refresh()}
function dataURL(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file)})}
function imgLoad(url){return new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('Unable to read image'));im.src=url})}
function canvas(w,h){const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h));return c}
function boxValid(b){let x=Number(b.x),y=Number(b.y),w=Number(b.width),h=Number(b.height);if(![x,y,w,h].every(Number.isFinite)||x<0||y<0||w<=0||h<=0||x+w>100.01||y+h>100.01)throw Error('The rectangle must fit within 0–100%');return{x,y,width:w,height:h}}
function region(b={x:0,y:0,width:100,height:100},limit=2048){b=boxValid(b);const x=source.width*b.x/100,y=source.height*b.y/100,w=source.width*b.width/100,h=source.height*b.height/100,scale=Math.min(1,limit/Math.max(w,h));const c=canvas(w*scale,h*scale);c.getContext('2d').drawImage(source,x,y,w,h,0,0,c.width,c.height);return c}
function blob(c,q){return new Promise((resolve,reject)=>c.toBlob(b=>b&&b.type==='image/webp'?resolve(b):reject(Error('This browser does not support WebP encoding')),'image/webp',q))}
function encode(box,name,cap=budget()){return encodeReference({box,name,cap,region,canvas,blob,dataURL})}
let uploadVersion=0,sourceFileName='';

// The comparison is drawn locally; the original is never uploaded by this feature.
function discardShare(){
  shareGeneration++;
  if(shareUrl)URL.revokeObjectURL(shareUrl);
  shareUrl='';shareFile=null;sharePng=null;shareNativeFile=null;
  $('sharePreview').removeAttribute('src');$('sharePreview').hidden=true;
  $('shareDownload').disabled=true;$('shareCopy').disabled=true;$('shareNative').disabled=true;$('shareNative').hidden=true;
}
async function shareImage(url){
  if(url.startsWith('data:'))return imgLoad(url);
  const response=await fetch(url,{referrerPolicy:'no-referrer'});
  if(!response.ok)throw Error('The reconstructed image could not be loaded for sharing.');
  const image=await response.blob();if(!image.type.startsWith('image/'))throw Error('The reconstructed image is unavailable.');
  return imgLoad(await dataURL(image));
}
async function buildComparison(original,reconstructed){
  const l=comparisonLayout(original.naturalWidth||original.width,original.naturalHeight||original.height);
  const c=canvas(l.width,l.height),ctx=c.getContext('2d'),top=l.padding+l.labelHeight;
  ctx.fillStyle='#10131c';ctx.fillRect(0,0,c.width,c.height);
  for(const [i,image] of [original,reconstructed].entries()){
    const left=l.padding+i*(l.panelWidth+l.gap);
    ctx.fillStyle='#1b202b';ctx.fillRect(left,top,l.panelWidth,l.panelHeight);
    const f=fitImage(image.naturalWidth||image.width,image.naturalHeight||image.height,l.panelWidth,l.panelHeight);
    ctx.drawImage(image,left+f.x,top+f.y,f.width,f.height);
    ctx.fillStyle=i?'#67e2c1':'#f1f4fa';ctx.font='600 22px Arial, sans-serif';ctx.textBaseline='middle';
    ctx.fillText(i?'Reconstructed':'Original',left+3,l.padding+l.labelHeight/2);
  }
  ctx.textAlign='right';ctx.fillStyle='#c7b4ff';ctx.font='600 19px Arial, sans-serif';
  ctx.fillText('RePlump',c.width-l.padding,c.height-l.padding-l.footerHeight/2);
  try{const logo=await imgLoad('brand.svg');const textWidth=ctx.measureText('RePlump').width;ctx.drawImage(logo,c.width-l.padding-textWidth-47,c.height-l.padding-l.footerHeight/2-10,39,20)}catch{}
  return encodeComparison(c);
}
function markShareCompleted(message){
  shareState='done';comparisonViewed=true;notice('shareStatus',message);renderFlow();saveSoon();
}
function canShareImage(file){
  try{return typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&navigator.canShare({files:[file]})}catch{return false}
}
async function openShare(){
  if(!source||!output||running||sessionBusy||$('shareDialog').open)return;
  comparisonViewed=true;discardShare();const generation=shareGeneration;
  shareState='working';$('shareLoading').hidden=false;$('shareLoading').textContent='Preparing your comparison…';notice('shareStatus','');$('shareDialog').showModal();renderFlow();
  try{
    const original=source,reconstructed=await shareImage(output);
    const {preferred:file,png}=await buildComparison(original,reconstructed);
    if(generation!==shareGeneration||!$('shareDialog').open)return;
    shareFile=file;sharePng=png;shareUrl=URL.createObjectURL(file);$('sharePreview').src=shareUrl;$('sharePreview').hidden=false;$('shareLoading').hidden=true;
    $('shareDownload').disabled=false;$('shareDownloadLabel').textContent=file.type==='image/webp'?'Download WebP':'Download PNG';
    const copySupported=typeof ClipboardItem!=='undefined'&&typeof navigator.clipboard?.write==='function'&&(!ClipboardItem.supports||ClipboardItem.supports('image/png'));
    $('shareCopy').disabled=!copySupported;
    shareNativeFile=chooseShareFile(file,png,canShareImage);const nativeSupported=!!shareNativeFile;$('shareNative').hidden=!nativeSupported;$('shareNative').disabled=!nativeSupported;
    shareState='ready';const format=file.type==='image/webp'?'WebP · Quality 95':'PNG';notice('shareStatus',format+' · '+fmt(file.size)+' · '+(nativeSupported?'Choose an app that accepts image files.':copySupported?'Download or copy the image to share it in any app.':'Download the image to share it in another app.'));
  }catch(e){if(generation===shareGeneration){$('shareLoading').textContent='Preview unavailable';shareState='';notice('shareStatus',e.message,true)}}
  finally{renderFlow();saveSoon()}
}
$('flowAction3').onclick=()=>{if(output&&!running&&!sessionBusy)navigate({...currentRoute(),stage:'compare',view:''})};
$('flowAction4').onclick=$('shareComparison').onclick=()=>navigate({...currentRoute(),stage:'compare',view:'share'});
$('shareDialog').addEventListener('close',()=>{discardShare();if(shareState!=='done')shareState='';renderFlow();saveSoon()});
$('shareDownload').onclick=()=>{if(!shareFile||!shareUrl)return;download(shareUrl,shareFile.name);markShareCompleted('Comparison downloaded.')};
$('shareCopy').onclick=async()=>{if(!sharePng)return;try{await navigator.clipboard.write([new ClipboardItem({'image/png':sharePng})]);markShareCompleted('Image copied to clipboard.')}catch(e){notice('shareStatus','Copy unavailable. Download the image instead.',true)}};
$('shareNative').onclick=async()=>{if(!shareNativeFile||!canShareImage(shareNativeFile))return;try{await navigator.share({files:[shareNativeFile]});markShareCompleted('Image passed to the device share menu.')}catch(e){if(e.name!=='AbortError')notice('shareStatus','Sharing was unavailable. Download or copy the image instead.',true)}};

function modelName(id){
  return models.find(m=>m.id===id)?.name||id||'';
}
function historyNotice(message,error=false){
  $('historyStatus').textContent=message;$('historyStatus').classList.toggle('error',error);
}
function renderHistory(){
  const list=$('historyList');list.replaceChildren();
  const demoCard=document.createElement('div');demoCard.className='session-card demo-session-card';
  const demoButton=document.createElement('button');demoButton.type='button';demoButton.className='session-item'+(demoSample?' active':'');demoButton.disabled=!!running||sessionBusy;demoButton.setAttribute('aria-current',demoSample?'true':'false');
  const demoName=document.createElement('strong');demoName.textContent=demoTitle;demoName.title=demoTitle;
  const demoMetadata=document.createElement('small');demoMetadata.textContent='229:1 · 99.6% smaller';
  const demoCost=document.createElement('small');demoCost.className='session-total';demoCost.textContent='Total: $0.14';
  demoButton.append(demoName,demoMetadata,demoCost);demoButton.onclick=()=>navigate({kind:'demo',stage:'compare',view:''});demoCard.append(demoButton);list.append(demoCard);
  for(const item of sessionItems){
    const b=document.createElement('button');b.type='button';b.className='session-item'+(activeSession?.id===item.id?' active':'');
    b.disabled=!!running||sessionBusy;b.setAttribute('aria-current',activeSession?.id===item.id?'true':'false');
    const title=document.createElement('strong');title.textContent=item.title;title.title=item.title;
    const labeled=(label,value)=>{const el=document.createElement('small');el.append(document.createTextNode(label+' '));const bold=document.createElement('b');bold.textContent=value;el.append(bold);return el};
    const detail=labeled('Analysis:',item.analysisModel||'Not analyzed');
    const restored=labeled('Reconstruction:',item.reconstructionModel||'Not reconstructed');
    const date=document.createElement('small');date.textContent=new Date(item.createdAt).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'})+(item.status==='draft'?' · Draft':item.status==='analyzing'?' · Analyzing':item.status==='reconstructing'?' · Reconstructing':item.status==='interrupted'?' · Interrupted':'');
    const analysisCost=labeled('Analysis cost:',costLabel(item.analysisCost));const reconstructionCost=labeled('Reconstruction cost:',costLabel(item.reconstructionCost));const total=labeled('Total:',pairCost(item));total.className='session-total';b.append(title,detail,restored,date,analysisCost,reconstructionCost,total);b.onclick=()=>navigate({kind:'session',id:item.id,stage:'upload',view:''},true);
    const card=document.createElement('div');card.className='session-card';const remove=document.createElement('button');remove.type='button';remove.className='quiet session-delete';remove.setAttribute('aria-label','Delete '+item.title);remove.textContent='Delete';remove.disabled=!!running||sessionBusy;remove.onclick=()=>void removeSession(item);card.append(b,remove);list.append(card);
  }
}
async function removeSession(item){
  if(running||sessionBusy||!confirm('Delete this locally stored session? This cannot be undone.'))return;
  sessionBusy=true;refresh();
  try{
    await sessionWrite;await deleteSession(item.id);
    sessionItems=sessionItems.filter(x=>x.id!==item.id);
    if(activeSession?.id===item.id){detachSession();clearWorkspace();demoMode=true;}
    renderHistory();historyNotice('Session deleted.');
  }catch(e){historyNotice('Could not delete session: '+e.message,true)}finally{sessionBusy=false;refresh()}
}
function rememberActive(id){
  try{id?localStorage.setItem(activeKey,id):localStorage.removeItem(activeKey)}catch{}
}
function snapshotSession(){
  if(!activeSession)return null;
  const title=promptTitle($('prompt').value,activeSession.title);
  activeSession.title=title;
  return {...activeSession,sourceUrl:source?$('original').src:'',sourceName:sourceFileName,sourceBytes,dims:structuredClone(dims),refs:structuredClone(refs),output,prompt:$('prompt').value,instructions:$('instructions').value,
    crop:{box:readBox(),name:$('cropName').value},selectedVision:$('vision').value,selectedImageModel:$('imageModel').value,budget:$('budget').value,maxRefs:$('maxRefs').value,slider:$('slider').value,comparisonViewed,shareCompleted:shareState==='done',
    log:$('log').textContent,compressStatus:$('compressStatus').textContent,compressError:$('compressStatus').classList.contains('error'),restoreStatus:$('restoreStatus').textContent,restoreError:$('restoreStatus').classList.contains('error')};
}
function saveActive(){
  clearTimeout(sessionTimer);
  const record=snapshotSession();
  if(!record)return sessionWrite;
  const summary=summaryOf(record),i=sessionItems.findIndex(x=>x.id===record.id);
  if(i<0)sessionItems.unshift(summary);else sessionItems[i]=summary;
  sessionItems.sort((a,b)=>b.createdAt-a.createdAt);renderHistory();
  sessionWrite=sessionWrite.catch(()=>{}).then(()=>saveSession(record)).then(()=>{
    historyNotice('Saved locally on this device.');if(running)syncRoute();
  }).catch(e=>historyNotice('Unable to save session: '+e.message,true));
  return sessionWrite;
}
function saveSoon(){
  if(!activeSession||running||sessionBusy)return;
  // Start IDB writes immediately so a mobile refresh does not lose a pending edit.
  void saveActive();
}
function beginSession(model='',status='ready',title=fileTitle(sourceFileName)){
  activeSession={id:crypto.randomUUID(),title,createdAt:Date.now(),analysisModel:modelName(model),reconstructionModel:'',status,analysisCost:null,reconstructionCost:null,reconstructionAttempted:false,analysisLog:''};
  rememberActive(activeSession.id);renderHistory();
}
function detachSession(){
  clearTimeout(sessionTimer);activeSession=null;rememberActive('');renderHistory();
}
function clearOutput(){
  comparisonViewed=false;shareState='';discardShare();output='';$('reconstructed').removeAttribute('src');$('compareResult').removeAttribute('src');$('reconstructed').hidden=true;$('resultEmpty').hidden=false;
  $('slider').value=50;$('slider').oninput();notice('restoreStatus','');
}
function clearWorkspace(){
  demoSample=false;wizardOverride=null;for(const [id,value] of [['cx',0],['cy',0],['cw',30],['ch',30],['cropName','Detail']])$(id).value=value;++uploadVersion;source=null;sourceBytes=0;dims=null;refs=[];sourceFileName='';
  $('file').value='';$('prompt').value='';$('original').removeAttribute('src');$('compareOriginal').removeAttribute('src');$('original').hidden=true;$('empty').hidden=false;$('sourceInfo').textContent='No image selected';
  clearOutput();notice('compressStatus','');$('log').textContent='Waiting for a new experiment.';renderRefs();
}
function setSelectedModel(id,wanted){
  if([...$(id).options].some(option=>option.value===wanted))$(id).value=wanted;
  else if([...$(id).options].some(option=>option.value===defaultModels[id]))$(id).value=defaultModels[id];
  updateModelPrice(id);
}
async function openSession(id){
  wizardOverride=null;
  if(running||sessionBusy)return;if(activeSession?.id===id){refresh();return;}
  sessionBusy=true;refresh();
  try{
    await saveActive();
    const stored=await readSession(id);const record=stored&&restoreLegacyCosts(stored);if(!record)throw Error('Session not found');
    let loadedImage=null;try{if(record.sourceUrl)loadedImage=await imgLoad(record.sourceUrl)}catch(e){historyNotice('Original image could not be loaded; other session data is available.',true)}
    clearWorkspace();
    activeSession={...summaryOf(record),analysisLog:record.analysisLog||(record.log||'').split('Reconstruction prompt received')[0],status:['analyzing','reconstructing'].includes(record.status)?'interrupted':record.status};
    rememberActive(id);
    source=loadedImage;sourceBytes=loadedImage?(record.sourceBytes||0):0;dims=record.dims;refs=record.refs||[];
    $('prompt').value=record.prompt||'';$('instructions').value=record.instructions&&record.instructions.replace(/\s+/g,' ').trim()!==defaults.replace(/\s+/g,' ').trim()?record.instructions:defaults;
    $('budget').value=record.budget??1000;$('maxRefs').value=record.maxRefs??6;
    if(record.crop?.box){for(const [id,field] of [['cx','x'],['cy','y'],['cw','width'],['ch','height']])$(id).value=record.crop.box[field];$('cropName').value=record.crop.name||'Detail';drawBox()}
    setSelectedModel('vision',record.selectedVision);setSelectedModel('imageModel',record.selectedImageModel);
    $('log').textContent=formatLogCosts(record.log||'Waiting for a new experiment.');
    if(source){
      sourceFileName=record.sourceName||'image';$('original').src=record.sourceUrl;$('compareOriginal').src=record.sourceUrl;$('original').hidden=false;$('empty').hidden=true;
      $('sourceInfo').textContent=sourceFileName+' · '+source.width+'×'+source.height+' · '+fmt(sourceBytes);

    }else $('sourceInfo').textContent='Imported image recipe · no original image';
    if(record.output)showResult(record.output);comparisonViewed=!!record.comparisonViewed;shareState=record.shareCompleted?'done':'';
    $('slider').value=record.slider??50;$('slider').oninput();
    notice('compressStatus',record.compressStatus||'',!!record.compressError);notice('restoreStatus',record.restoreStatus||'',!!record.restoreError);
    if(activeSession.status==='interrupted')notice('compressStatus','Previous run was interrupted. Start a new analysis or reconstruct from existing references.');
    renderRefs();renderHistory();
  }catch(e){historyNotice('Unable to open session: '+e.message,true)}
  finally{sessionBusy=false;refresh()}
}
async function initHistory(){
  try{
    sessionItems=await listSessions();for(let i=0;i<sessionItems.length;i++){if(Object.hasOwn(sessionItems[i],'analysisCost'))continue;const old=await readSession(sessionItems[i].id);if(old){const record=restoreLegacyCosts(old);await saveSession(record);sessionItems[i]=summaryOf(record)}}renderHistory();

  }catch(e){historyNotice('Unable to load history: '+e.message,true)}
}
async function loadNew(){
  if(running||sessionBusy)return;
  sessionBusy=true;refresh();try{await saveActive();detachSession();clearWorkspace()}finally{sessionBusy=false;refresh()}
}
$('newSession').onclick=()=>navigate({kind:'new',stage:'upload',view:''});
async function loadFile(file){
  if(!file||running||sessionBusy)return;
  if(!file.type.startsWith('image/'))throw Error('Please select an image file');
  sessionBusy=true;uploading=true;refresh();
  try{
    const url=await dataURL(file),image=await imgLoad(url);await saveActive();detachSession();clearWorkspace();
    const version=uploadVersion;source=image;sourceBytes=file.size;dims={width:source.width,height:source.height};
    $('original').src=url;$('original').hidden=false;$('empty').hidden=true;$('compareOriginal').src=url;
    $('sourceInfo').textContent=file.name+' · '+source.width+'×'+source.height+' · '+fmt(file.size);sourceFileName=file.name;
    beginSession('','draft');await saveActive();const fullRef=await encode({x:0,y:0,width:100,height:100},'full.webp');if(version!==uploadVersion)return;
    refs.push(fullRef);renderRefs();log('Created composition reference: '+refs[0].bytes+' bytes');await saveActive();
  }finally{uploading=false;sessionBusy=false;refresh()}
}
$('file').onchange=()=>loadFile($('file').files[0]).catch(e=>notice('compressStatus',e.message,true));
$('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('drag')};$('drop').ondragleave=()=>$('drop').classList.remove('drag');$('drop').ondrop=e=>{e.preventDefault();$('drop').classList.remove('drag');loadFile(e.dataTransfer.files[0]).catch(x=>notice('compressStatus',x.message,true))};
$('prompt').oninput=()=>{refresh();saveSoon()};$('budget').onchange=()=>{refresh();saveSoon()};$('instructions').oninput=saveSoon;$('maxRefs').onchange=saveSoon;
function download(data,name){const a=document.createElement('a');a.href=data;a.download=name;a.click()}
$('export').onclick=async()=>{try{const zip=await packageZip(pack());const url=URL.createObjectURL(zip);download(url,'replump-image-recipe.zip');setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){notice('compressStatus',e.message,true)}};
$('import').onchange=async()=>{
  if(running||sessionBusy)return;const f=$('import').files[0];if(!f)return;
  sessionBusy=true;refresh();
  try{
    const raw=new Uint8Array(await f.arrayBuffer());const p=raw[0]===80&&raw[1]===75?await readPackageZip(raw):JSON.parse(new TextDecoder().decode(raw));
    if(p.format!=='raisin/1'||typeof p.prompt!=='string'||!Array.isArray(p.references)||p.references.length>21)throw Error('Invalid image recipe file');
    const valid=[];for(const r of p.references){
      if(typeof r.name!=='string'||!/^data:image\/webp;base64,[a-zA-Z0-9+/=]+$/.test(r.data))throw Error('Invalid reference');
      const bytes=atob(r.data.split(',')[1]).length;if(bytes>1000)throw Error('Reference exceeds 1,000 bytes');
      const im=await imgLoad(r.data);valid.push({name:r.name.slice(0,100),box:boxValid(r.box),data:r.data,bytes,width:im.width,height:im.height});
    }
    await saveActive();detachSession();clearWorkspace();dims=p.dimensions;refs=valid;$('prompt').value=p.prompt;
    $('sourceInfo').textContent='Imported image recipe · no original image';beginSession('','ready',promptTitle(p.prompt,fileTitle(f.name)));
    renderRefs();log('Image recipe imported');await saveActive();
  }catch(e){notice('compressStatus',e.message,true)}finally{sessionBusy=false;refresh()}
};
function storeKey(k,remember){const was=key;key=k;localStorage.removeItem(prefix+'key');sessionStorage.removeItem(prefix+'key');if(k)(remember?localStorage:sessionStorage).setItem(prefix+'key',key);$('remember').checked=k?remember:true;if(!k){homeMode=false;demoMode=false;routeView='';closeViews();refresh()}else if(!was){homeMode=false;demoMode=true;routeView='';closeViews();refresh()}else refresh()}
$('remember').checked=key?!!localStorage.getItem(prefix+'key'):true;$('remember').onchange=()=>{if(key)storeKey(key,$('remember').checked);renderConnection()};$('settings').onclick=$('connect').onclick=()=>navigate({...currentRoute(),view:'settings'});$('logout').onclick=()=>{if(running||sessionBusy)return;storeKey('',false);$('apiInput').value='';notice('keyStatus','Disconnected. The key was removed from this device.');};$('reset').onclick=async()=>{if(running||sessionBusy||!confirm('Delete your API key, all saved sessions and all research runs?'))return;try{clearTimeout(sessionTimer);await sessionWrite;await clearSessions();await clearRuns();for(const s of [localStorage,sessionStorage])for(const k of Object.keys(s))if(k.startsWith(prefix))s.removeItem(k);history.replaceState(null,'',location.pathname);location.reload()}catch(e){notice('keyStatus','Unable to clear local sessions: '+e.message,true)}};
async function request(path,body,signal){const r=await fetch(api+path,{method:body?'POST':'GET',headers:{...attributionHeaders,...(key?{Authorization:'Bearer '+key}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal});const j=await r.json();if(!r.ok||j.error)throw Error(j.error?.message||'OpenRouter: '+r.status);return j}
$('saveKey').onclick=async()=>{const k=$('apiInput').value.trim();if(!k)return notice('keyStatus','Enter an API key',true);try{const r=await fetch(api+'/key',{headers:{Authorization:'Bearer '+k}});if(!r.ok)throw Error('Key verification failed');storeKey(k,$('remember').checked);$('apiInput').value='';notice('keyStatus','Connection successful');loadModels()}catch(e){notice('keyStatus',e.message,true)}};
const b64=a=>btoa(String.fromCharCode(...a)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
$('oauth').onclick=async()=>{try{const verifier=b64(crypto.getRandomValues(new Uint8Array(32))),state=b64(crypto.getRandomValues(new Uint8Array(16)));sessionStorage.setItem(prefix+'oauth',JSON.stringify({verifier,state,remember:$('remember').checked,returnHash:location.hash}));const challenge=b64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));const callback=new URL(location.pathname,location.origin);callback.searchParams.set('state',state);location.href=authorizationUrl(callback.href,challenge).href}catch(e){notice('keyStatus',e.message,true)}};
async function callback(){const u=new URL(location.href),code=u.searchParams.get('code');if(!code)return;let saved;try{saved=JSON.parse(sessionStorage.getItem(prefix+'oauth'));sessionStorage.removeItem(prefix+'oauth');history.replaceState(null,'',location.pathname+(saved?.returnHash||''));if(!saved||saved.state!==u.searchParams.get('state'))throw Error('Sign-in state verification failed');const r=await fetch(api+'/auth/keys',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,code_verifier:saved.verifier,code_challenge_method:'S256'})});const j=await r.json();if(!r.ok||!j.key)throw Error(j.error?.message||'Sign-in failed');storeKey(j.key,saved.remember);const target=parseRoute(location.hash);if(target?.kind==='welcome')history.replaceState(null,'',routeHash({kind:'new',stage:'upload',view:''}));else if(target?.view==='settings')history.replaceState(null,'',routeHash({...target,view:''}));notice('keyStatus','Signed in successfully')}catch(e){notice('keyStatus',e.message,true)}}
function updateModelPrice(id){
  const model=models.find(m=>m.id===$(id).value);
  const target=$(id+'Price');
  target.textContent=model?tokenPrices(model)+' · input/output · USD per 1M tokens':'Input/output · USD per 1M tokens';
  if(id==='imageModel')target.textContent+=' · Image charges may be separate.';
}
function populate(id,arr,preferred){
  const el=$(id),old=el.value;el.replaceChildren();
  if(!arr.length){el.add(new Option('No compatible models found',''));updateModelPrice(id);return}
  const groups=groupModels(arr);
  for(const group of groups){
    const optgroup=document.createElement('optgroup');
    optgroup.label=group.label;
    for(const m of group.models)optgroup.append(new Option(m.name+' · '+tokenPrices(m),m.id));
    el.append(optgroup);
  }
  el.value=arr.some(m=>m.id===old)?old:arr.find(m=>m.id===preferred)?.id||groups[0].models[0].id;
  updateModelPrice(id);
}
for(const id of ['vision','imageModel'])$(id).onchange=()=>{updateModelPrice(id);refresh();saveSoon()};
async function loadModels(){try{const j=await request('/models');models=(j.data||[]).filter(m=>!isBatchVariant(m)&&isRecentModel(m));const vision=models.filter(m=>m.architecture?.input_modalities?.includes('image')&&m.supported_parameters?.includes('tools')&&m.architecture?.output_modalities?.includes('text'));const image=models.filter(m=>m.architecture?.input_modalities?.includes('image')&&m.architecture?.output_modalities?.includes('image'));populate('vision',vision,defaultModels.vision);populate('imageModel',image,defaultModels.imageModel)}catch(e){for(const id of ['vision','imageModel']){$(id).replaceChildren(new Option('Unable to load models',''));updateModelPrice(id)}notice('compressStatus','Unable to load the model catalog. Try reconnecting.',true)}}
const runSingleTool=createRecipeTools({
  source:()=>source, dimensions:()=>dims, refs:()=>refs, budget, maxRefs,
  canvas, boxValid, region, encode, onReferencesChanged:renderRefs
});
function start(stage){wizardOverride=null;phase=stage;if(running)throw Error('A run is already active');running=new AbortController();cost=0;cacheTotals=null;refresh();return running.signal}
function finish(){running=null;phase='';refresh();window.scrollTo({top:0,behavior:'smooth'})}
function charge(j,model,turn){
  const metrics=cacheUsage(j.usage);
  if(activeSession){const field=model?'analysisCost':'reconstructionCost';activeSession[field]=addUsageCost(activeSession[field],metrics.cost);renderCosts();}
  if(metrics.cost!==null){
    cost+=metrics.cost;
    log('Round cost $'+metrics.cost.toFixed(6)+' · Total $'+cost.toFixed(6));
  }
  if(!model)return;
  if(!cacheTotals)cacheTotals={input:0,read:0,write:0,estimatedSavings:0,estimatedRounds:0,rounds:0,reported:0};
  const t=cacheTotals;t.rounds++;
  if(metrics.read===null){
    log('Round '+turn+' · Provider did not report prompt cache usage');
  }else{
    t.reported++;t.input+=metrics.input??0;t.read+=metrics.read;t.write+=metrics.write??0;
    const percent=metrics.hitRate===null?'':' ('+metrics.hitRate.toFixed(1)+'%)';
    log('Round '+turn+' · '+(j.provider?j.provider+' · ':'')+'Cache '+(metrics.read>0?'HIT':'MISS')+' · '+metrics.read.toLocaleString('en-US')+' / '+(metrics.input?.toLocaleString('en-US')??'?')+' tokens'+percent+(metrics.write!==null?' · Written: '+metrics.write.toLocaleString('en-US'):''));
  }
  const estimate=cacheSavings(metrics,models.find(m=>m.id===model)?.pricing,model);
  if(estimate!==null){
    t.estimatedSavings+=estimate;t.estimatedRounds++;
    log('Cache impact this round (catalog estimate): '+(estimate>=0?'Savings $':'Extra cost $')+Math.abs(estimate).toFixed(6));
  }
  if(t.reported){
    log('Total cached · '+t.read.toLocaleString('en-US')+' cached tokens'+(t.input>0?' ('+(100*t.read/t.input).toFixed(1)+'%)':'')+' · Reported writes: '+t.write.toLocaleString('en-US')+(t.reported<t.rounds?' · Partial reporting':''));
  }
  if(t.estimatedRounds){
    log('Estimated total impact: '+(t.estimatedSavings>=0?'Savings $':'Extra cost $')+Math.abs(t.estimatedSavings).toFixed(6)+(t.estimatedRounds<t.rounds?' · Partial':'')+' · Not the actual bill');
  }
}
function needKey(){if(!key){navigate({...currentRoute(),view:'settings'});return false}return true}
$('stop').onclick=()=>running?.abort();
$('compress').onclick=async()=>{if(running||sessionBusy)return;if(!needKey())return;if(!$('vision').value)return notice('compressStatus','Select a compatible analysis model',true);const model=$('vision').value,sessionId=crypto.randomUUID();const signal=start('analysis');try{await saveActive();clearOutput();$('prompt').value='';refs=[];$('log').textContent='Waiting for a new experiment.';notice('compressStatus','Analyzing the image…');if(activeSession?.status==='draft'){activeSession.analysisModel=modelName(model);activeSession.status='analyzing'}else beginSession(model,'analyzing');await saveActive();log('Prompt Caching · '+(cacheMode(model)==='claude'?'Claude · cache_control, TTL 5 minutes':cacheMode(model)==='qwen'?'Qwen · cache_control, TTL 5 minutes':'Automatic caching when supported by the provider')+' · Sticky routing throughout this run');refs=[await encode({x:0,y:0,width:100,height:100},'full.webp')];renderRefs();$('prompt').value='';notice('compressStatus','Analyzing the image…');const result=await analyzeRecipe({
  request, model, sessionId, signal, runSingleTool, dimensions:dims, maxReferences:maxRefs(),
  instructions:$('instructions').value, flat:region(undefined,1800).toDataURL('image/png'),
  returnInstruction:'Return just the reconstruction prompt in English after tools.',
  onResponse:(j,turn)=>charge(j,model,turn),
  onOperation:(name,count)=>log(name+' · '+count+' operation'+(count===1?'':'s')),
  onBatch:({succeeded,requested})=>log('Batch complete · '+succeeded+'/'+requested+' succeeded'),
  onRound:async turn=>{notice('compressStatus','Measuring and cropping · Round '+turn);renderFlow();await saveActive()}
});$('prompt').value=ensurePromptTitle(result,fileTitle(sourceFileName));activeSession.title=promptTitle($('prompt').value,activeSession.title);activeSession.status='ready';notice('compressStatus','Compression complete');log('Reconstruction prompt received');activeSession.analysisLog=$('log').textContent}catch(e){notice('compressStatus',e.name==='AbortError'?'Run stopped':e.message,true);log(e.message);if(activeSession){activeSession.status='interrupted';activeSession.analysisCost=addUsageCost(activeSession.analysisCost,null)}}finally{await saveActive();finish();renderRefs()}};
async function persistentOutput(url,signal){if(!/^https:\/\//.test(url))return url;try{const res=await fetch(url,{signal,referrerPolicy:'no-referrer'});if(!res.ok)throw Error('Could not save remote image');const file=await res.blob();if(!/^image\/(png|jpeg|webp)$/.test(file.type))throw Error('Unsupported remote image type');return await dataURL(file)}catch(e){if(signal.aborted)throw e;log('Remote image could not be copied locally; saved its URL.');return url}}
function showResult(url){comparisonViewed=false;shareState='';discardShare();if(!/^data:image\/(png|jpeg|webp);base64,/.test(url)&&!/^https:\/\//.test(url))throw Error('Unsupported reconstruction image format');output=url;$('reconstructed').src=url;$('reconstructed').hidden=false;$('resultEmpty').hidden=true;$('compareResult').src=url;refresh()}
$('restore').onclick=async()=>{if(running||sessionBusy)return;if(!needKey())return;if(!$('imageModel').value)return notice('restoreStatus','Select a compatible reconstruction model',true);const chosenModel=$('imageModel').value;const signal=start('reconstruction');try{if(!activeSession)beginSession('','ready',promptTitle($('prompt').value,fileTitle(sourceFileName)));if(activeSession.reconstructionAttempted||activeSession.reconstructionModel||output){
await saveActive();const parent=activeSession;activeSession=forkSession(parent,crypto.randomUUID(),Date.now());rememberActive(activeSession.id);clearOutput();$('log').textContent=formatLogCosts(activeSession.analysisLog||'');log('Reusing the existing analysis; no new analysis request.');
}activeSession.reconstructionAttempted=true;activeSession.reconstructionModel=modelName(chosenModel);activeSession.status='reconstructing';renderCosts();notice('restoreStatus','Generating a new image…');await saveActive();const content=recipeContent(pack());const m=models.find(m=>m.id===chosenModel);const modalities=m?.architecture?.output_modalities?.includes('text')?['image','text']:['image'];const j=await request('/chat/completions',{model:chosenModel,messages:[{role:'user',content}],modalities},signal);charge(j);const url=outputImage(j);if(!url)throw Error('The model did not return an image. Try another model.');showResult(await persistentOutput(url,signal));activeSession.reconstructionModel=modelName(chosenModel);activeSession.status='ready';notice('restoreStatus','Reconstruction complete');log('Reconstruction used a separate request with only the image recipe')}catch(e){notice('restoreStatus',e.name==='AbortError'?'Run stopped':e.message,true);log(e.message);if(activeSession){activeSession.status=output?'ready':'interrupted';activeSession.reconstructionCost=addUsageCost(activeSession.reconstructionCost,null)}}finally{await saveActive();finish()}};
$('download').onclick=()=>download(output,'raisin-reconstruction.png');
const slider=$('slider'),compareOriginal=$('compareOriginal'),compareHandle=$('compareHandle'),comparison=$('comparison');
function updateComparisonAspect(){
  // The loaded source is available before the on-screen img finishes decoding.
  const width=source?.naturalWidth||compareOriginal.naturalWidth,height=source?.naturalHeight||compareOriginal.naturalHeight;
  if(width&&height)$('compareWrap').style.setProperty('--image-ratio',String(width/height));
}
compareOriginal.addEventListener('load',updateComparisonAspect);
slider.oninput=event=>{
  if(event&&source&&output&&!comparisonViewed){comparisonViewed=true;renderFlow()}
  const v=Number(slider.value);
  if(event&&demoSample)sessionStorage.setItem(prefix+'demo-slider',String(v));
  $('compareResult').style.clipPath='inset(0 '+(100-v)+'% 0 0)';
  comparison.style.setProperty('--split',v+'%');
  slider.setAttribute('aria-valuetext',v+'% reconstruction, '+(100-v)+'% original');
  if(!event)saveSoon();
};
slider.onchange=saveSoon;
let comparisonDrag=null;
compareHandle.addEventListener('pointerdown',event=>{
  if(!event.isPrimary||event.button!==0)return;
  const bounds=comparison.getBoundingClientRect();
  if(!bounds.width)return;
  comparisonDrag={id:event.pointerId,x:event.clientX,value:Number(slider.value),width:bounds.width};
  compareHandle.setPointerCapture(event.pointerId);
  compareHandle.classList.add('dragging');
});
compareHandle.addEventListener('pointermove',event=>{
  if(comparisonDrag?.id!==event.pointerId)return;
  const value=comparisonPosition(comparisonDrag.value,event.clientX-comparisonDrag.x,comparisonDrag.width);
  if(Number(slider.value)!==value){slider.value=String(value);slider.dispatchEvent(new Event('input',{bubbles:true}));}
});
function finishComparisonDrag(event){
  if(comparisonDrag?.id!==event.pointerId)return;
  comparisonDrag=null;
  compareHandle.classList.remove('dragging');
  if(compareHandle.hasPointerCapture(event.pointerId))compareHandle.releasePointerCapture(event.pointerId);
  slider.dispatchEvent(new Event('change',{bubbles:true}));
}
for(const event of ['pointerup','pointercancel','lostpointercapture'])compareHandle.addEventListener(event,finishComparisonDrag);
const readBox=()=>({x:Number($('cx').value),y:Number($('cy').value),width:Number($('cw').value),height:Number($('ch').value)});
function drawBox(){const b=readBox(),s=$('cropBox').style;s.left=b.x+'%';s.top=b.y+'%';s.width=b.width+'%';s.height=b.height+'%'}
for(const id of ['cx','cy','cw','ch'])$(id).oninput=()=>{drawBox();saveSoon()};
$('cropName').oninput=saveSoon;
$('manual').onclick=()=>navigate({...currentRoute(),view:'geek/references/crop'});
let anchor=null;function pos(e){const r=$('cropArea').getBoundingClientRect();return{x:Math.max(0,Math.min(100,(e.clientX-r.left)*100/r.width)),y:Math.max(0,Math.min(100,(e.clientY-r.top)*100/r.height))}}
$('cropArea').onpointerdown=e=>{e.preventDefault();anchor=pos(e);$('cropArea').setPointerCapture(e.pointerId)};
$('cropArea').onpointermove=e=>{if(!anchor)return;const p=pos(e);$('cx').value=Math.floor(Math.min(anchor.x,p.x));$('cy').value=Math.floor(Math.min(anchor.y,p.y));$('cw').value=Math.max(1,Math.floor(Math.abs(anchor.x-p.x)));$('ch').value=Math.max(1,Math.floor(Math.abs(anchor.y-p.y)));drawBox()};$('cropArea').onpointerup=()=>{anchor=null;saveSoon()};$('cropArea').onpointercancel=()=>anchor=null;
$('addCrop').onclick=async()=>{if(running||sessionBusy)return;sessionBusy=true;refresh();$('addCrop').disabled=true;try{if(refs.length-1>=maxRefs())throw Error('Maximum crops reached');const r=await encode(boxValid(readBox()),($('cropName').value.trim()||'detail')+'_'+refs.length+'.webp');refs.push(r);renderRefs();$('cropDialog').close();log('Manual reference added · '+r.bytes+' B');await saveActive()}catch(e){notice('cropStatus',e.message,true)}finally{sessionBusy=false;$('addCrop').disabled=false;refresh()}};

// Keep the same controls, data, and event handlers in the focused wizard and
// in Geek Info. Reparenting happens once, so edits are always live.
function setupWizard(){
  const append=(target,...elements)=>$(target).append(...elements.map(x=>$(x)));
  $('analysisFields').before($('visionLabel'));
  append('geekOverview','geekStats','geekCosts','sourceInfo');
  append('geekModels','analysisFields','geekInstructions');
  for(const [id,label,price] of [['geekAnalysisName','Selected analysis model','visionPrice'],['geekReconstructionName','Selected reconstruction model','imageModelPrice']]){
    const row=document.createElement('div'),name=document.createElement('b');
    row.append(document.createTextNode(label));name.id=id;row.append(name,$(price));$('geekModelNames').append(row);
  }
  for(const [id,label] of [['geekUsedAnalysis','Session analysis model'],['geekUsedReconstruction','Session reconstruction model']]){
    const row=document.createElement('div'),name=document.createElement('b');row.append(document.createTextNode(label));name.id=id;row.append(name);$('geekModelNames').append(row);
  }
  const manualRow=document.createElement('div');manualRow.className='actions';manualRow.append($('manual'));
  append('geekReferences','refsHeading','refs');$('geekReferences').append(manualRow);
  append('geekPrompt','promptLabel');
  append('geekFiles','packageActions');$('packageActions').append($('download'));$('download').textContent='Save reconstructed image';
  append('geekDiagnostics','geekLog');
  $('brandHome').onclick=e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();navigate({kind:'welcome',view:''})};
  $('welcomeConnect').onclick=()=>key?navigate({kind:'new',stage:'upload',view:''}):navigate({...currentRoute(),view:'settings'});
  $('sessionsOpen').onclick=()=>navigate({...currentRoute(),view:'sessions'});
  $('historyClose').onclick=dismissView;
  $('runSettings').onclick=()=>navigate({...currentRoute(),view:'geek/models'});
  $('demoStart').onclick=$('accountDemo').onclick=()=>navigate({kind:'demo',stage:'compare',view:''});
  $('demoNew').onclick=()=>$('newSession').click();
  $('geekOpen').onclick=()=>navigate({...currentRoute(),view:'geek/overview'});
  $('refsQuick').onclick=()=>navigate({...currentRoute(),view:'geek/references'});
  $('promptQuick').onclick=()=>navigate({...currentRoute(),view:'geek/prompt'});
  $('geekClose').onclick=dismissView;
  for(const button of $('geekNav').querySelectorAll('[data-geek]'))button.onclick=()=>navigate({...currentRoute(),view:'geek/'+button.dataset.geek});
  $('flowAction0').onclick=()=>{if(!running&&!sessionBusy){if(wizardCurrent==='upload')$('file').click();else navigate({kind:'new',stage:'upload',view:''})}};
  $('flowAction1').onclick=()=>{if(source&&!running&&!sessionBusy)navigate({...currentRoute(),stage:'analyze',view:''})};
  $('flowAction2').onclick=()=>{if(refs.length&&$('prompt').value.trim()&&!running&&!sessionBusy)navigate({...currentRoute(),stage:'reconstruct',view:''})};
  $('wizardPrimary').onclick=()=>{
    if(running||sessionBusy)return;
    if(wizardCurrent==='upload')$('file').click();
    else if(wizardCurrent==='analyze')$('compress').click();
    else if(wizardCurrent==='reconstruct')$('restore').click();
    else if(source&&output)$('shareComparison').click();
    else if(output)$('download').click();
  };
  $('wizardStop').onclick=()=>$('stop').click();
  $('drop').addEventListener('click',e=>{if(wizardCurrent!=='upload'&&e.target!==$('file'))e.preventDefault()});
}
async function loadDemo(){
  if(running||sessionBusy)return;
  sessionBusy=true; $('demoStart').disabled=true;
  try{
    const [a,b]=await Promise.all(['original','reconstructed'].map(async name=>{
      const response=await fetch('demo/'+name+'.webp');if(!response.ok)throw Error('Demo image unavailable');return response.blob();
    }));
    const [original,restored]=await Promise.all([dataURL(a),dataURL(b)]);
    const image=await imgLoad(original);
    const promptResponse=await fetch('demo/prompt.txt');if(!promptResponse.ok)throw Error('Demo prompt unavailable');
    const demoPrompt=await promptResponse.text();
    const boxes=[['full.webp',0,0,100,100],['boy_face_1.webp',27,32.5,18.5,16],['girl_face_2.webp',64,25,18,15],['girl_shirt_3.webp',62,43,18,12],['boy_pajamas_4.webp',8,44,35,31],['bricks_right_5.webp',53,62,39,25],['bricks_left_6.webp',23,76.5,21,13]];
    const demoRefs=await Promise.all(boxes.map(async ([name,x,y,width,height])=>{
      const response=await fetch('demo/references/'+name);if(!response.ok)throw Error('Demo reference unavailable');
      const blob=await response.blob(),data=await dataURL(blob),image=await imgLoad(data);
      return {name,box:{x,y,width,height},data,bytes:blob.size,width:image.width,height:image.height};
    }));
    await saveActive();detachSession();clearWorkspace();
    demoSample=true;demoMode=true;source=image;sourceBytes=a.size;dims={width:1728,height:2304};sourceFileName='Children playing with building blocks';refs=demoRefs;$('prompt').value=demoPrompt;renderRefs();
    $('original').src=original;$('compareOriginal').src=original;$('original').hidden=false;$('empty').hidden=true;
    $('sourceInfo').textContent='Demo display copy · '+image.width+'×'+image.height;
    showResult(restored);$('slider').value=sessionStorage.getItem(prefix+'demo-slider')||50;$('slider').oninput();
    $('log').textContent='Pre-recorded example. No AI request was made by the demo.';renderHistory();
  }catch(e){notice('keyStatus',e.message,true)}finally{sessionBusy=false;$('demoStart').disabled=false;refresh();window.scrollTo(0,0)}
}
function renderConnection(){
  const welcome=homeMode||(!key&&!demoMode);
  $('welcomeScreen').hidden=!welcome;$('appShell').hidden=welcome;
  document.body.dataset.welcome=String(welcome);
  document.body.dataset.connected=String(!!key);
  const host='settingsConnection';
  if($('connectionForm').parentElement!==$(host))$(host).append($('connectionForm'));
  $('connectionForm').hidden=false;
  $('accountStatus').hidden=!key;$('connectionOptions').hidden=!!key;$('connectedOptions').hidden=!key;
  $('accountAppSettings').hidden=!key||welcome;
  $('accountTrust').hidden=!!key;
  $('accountDemo').textContent=demoSample?'Back to the demo':'See the demo';
  $('logout').disabled=!!running||sessionBusy;
  $('remember').disabled=!!running||sessionBusy;
  $('reset').disabled=!!running||sessionBusy;
  $('settings').setAttribute('aria-label',key?'Settings · Connected to OpenRouter':'Settings · Not connected');$('settingsTitle').textContent=key?'Settings':'OpenRouter';$('accountHeading').textContent=key?'Your OpenRouter account':'Connect to generate';$('accountDescription').textContent=key?'Manage your connection on this device.':'Use your OpenRouter account to analyze and recreate images with the AI models you choose.';$('rememberDescription').textContent=$('remember').checked?'Stay connected the next time you visit.':'Connection lasts only for this browser tab.';
}
function renderWizard(){
  renderConnection();
  const packageReady=phase!=='analysis'&&!!refs.length&&!!$('prompt').value.trim();
  const stage=wizardStage({source:!!source,packageReady,output:!!output,phase,uploading,override:wizardOverride});
  const changedStage=stage!==wizardCurrent;wizardCurrent=stage;
  document.body.dataset.demoSample=String(demoSample);document.body.dataset.wizardStage=stage;document.body.dataset.wizardSource=String(!!source);
  $('analysisPanel').hidden=stage==='compare'||(stage==='reconstruct'&&!source);
  $('reconstructionPanel').hidden=stage==='upload'||stage==='analyze';
  $('wizardTitle').textContent=stage==='upload'?'Upload an image':demoSample?promptTitle($('prompt').value,'Children playing with building blocks'):activeSession?.title||fileTitle(sourceFileName)||'Image';
  $('prompt').placeholder='The generated image description will appear here…';$('prompt').readOnly=demoSample;$('demoNote').hidden=!demoSample;$('demoDataNote').hidden=!demoSample;$('demoRefsNote').hidden=true;
  const busy=!!running||sessionBusy;
  for(const id of ['prompt','instructions','budget','maxRefs'])$(id).disabled=busy;
  $('flowAction0').disabled=busy;
  $('flowAction1').disabled=!source||busy;
  $('flowAction2').disabled=!packageReady||busy;
  $('flowAction3').disabled=!output||busy;
  $('flowMessage').hidden=!phase&&!uploading&&activeSession?.status!=='interrupted';
  $('wizardSummary').hidden=!packageReady||stage==='analyze'||stage==='upload'||!sourceBytes;
  $('wizardRatio').textContent=$('ratio').textContent;$('wizardReduction').textContent=$('ratioPercent').textContent;
  $('wizardOriginalSize').textContent=$('originalSize').textContent;$('wizardPackageSize').textContent=$('packageSize').textContent;
  $('refsQuick').hidden=!refs.length;$('refsQuickCount').textContent=refs.length;
  $('promptQuick').hidden=!$('prompt').value.trim();
  const primary=$('wizardPrimary');primary.disabled=busy||(stage==='analyze'&&$('compress').disabled)||(stage==='reconstruct'&&$('restore').disabled);
  primary.textContent=uploading?'Loading image…':phase==='analysis'?'Analyzing…':phase==='reconstruction'?'Reconstructing…':stage==='upload'?'Choose image':stage==='analyze'?'Analyze image':stage==='reconstruct'?'Reconstruct image':source?'Share comparison':'Save reconstructed image';
  if(!key&&!busy&&['analyze','reconstruct'].includes(stage))primary.textContent='Connect to OpenRouter';
  if(demoSample){
    $('originalSize').textContent='3191.7 KB';$('packageSize').textContent='13.9 KB';$('ratio').textContent='229:1';$('ratioPercent').hidden=false;$('ratioPercent').textContent='99.6% smaller';$('refCount').textContent='7';
    $('analysisCost').textContent='$0.08';$('reconstructionCost').textContent='$0.06';$('totalCost').textContent='$0.14';$('totalCostLabel').textContent='Total session cost';$('costNote').textContent='Reported costs of the original run; no charge for viewing the demo.';
    $('wizardSummary').hidden=false;$('wizardRatio').textContent='229:1';$('wizardReduction').textContent='99.6% smaller';$('wizardOriginalSize').textContent='3191.7 KB';$('wizardPackageSize').textContent='13.9 KB';$('wizardCost').textContent='$0.14';$('flowAction1').disabled=true;$('flowAction2').disabled=true;$('manual').disabled=true;$('refsQuick').hidden=false;$('refsQuickCount').textContent='7';$('flowMessage').hidden=true;
  }
  $('wizardStop').hidden=!running;
  const analysisError=$('compressStatus').classList.contains('error')?$('compressStatus').textContent:'';
  const restoreError=$('restoreStatus').classList.contains('error')?$('restoreStatus').textContent:'';
  $('wizardErrors').textContent=stage==='reconstruct'?restoreError:stage==='compare'?'':analysisError;
  $('wizardErrors').hidden=!$('wizardErrors').textContent;
  // These labels describe the currently selected models, while the session
  // model identities remain available in the history.
  $('geekAnalysisName').textContent=modelName($('vision').value)||'Not selected';
  $('geekReconstructionName').textContent=modelName($('imageModel').value)||'Not selected';
  $('geekUsedAnalysis').textContent=demoSample?'Not provided':activeSession?.analysisModel||'Not analyzed';
  $('geekUsedReconstruction').textContent=demoSample?'Not provided':activeSession?.reconstructionModel||'Not reconstructed';
  if(changedStage&&!routeApplying&&!$('appShell').hidden&&!document.querySelector('dialog[open]')){
    window.scrollTo({top:0,behavior:'instant'});
    $('wizardTitle').focus({preventScroll:true});
  }
  $('geekSubtitle').textContent=demoSample?'Demo example':activeSession?.title||'Technical details';
  if(!sessionBusy&&!running){if(routePending&&!routeApplying)queueMicrotask(drainRoute);else syncRoute()}
}
// Navigation operates on the URL; no AI requests are started by visiting a route.
function currentRoute(){
  if(homeMode||(!key&&!demoMode))return {kind:'welcome',id:null,stage:null,view:routeView};
  return {kind:demoSample?'demo':activeSession?'session':'new',id:demoSample?null:activeSession?.id||null,stage:wizardCurrent,view:routeView};
}
function writeRoute(route,replace=false){
  const hash=routeHash(route);
  if(location.hash===hash)return;
  const previous=location.hash;
  history[replace?'replaceState':'pushState']({replump:true,parent:replace?history.state?.parent||null:previous||null},'',hash);
}
function syncRoute(){
  if(!routeReady||routeApplying||routePending)return;
  const route=currentRoute();
  writeRoute(route);routeCurrent=route;
}
function navigate(route,autoStage=false){
  route={id:null,...route};writeRoute(route);routePending={route,autoStage};void drainRoute();
}
function dismissView(){
  const route=currentRoute(),parent=parentRoute(route);
  if(!route.view)return;
  if(history.state?.replump&&history.state.parent===routeHash(parent))history.back();
  else{writeRoute(parent,true);routePending={route:parent};void drainRoute()}
}
function restoreModelControls(){
  $('analysisPanel').insertBefore($('visionLabel'),$('analysisActions'));
  $('reconstructionPanel').insertBefore($('imageModelLabel'),$('reconstructionActions'));
}
function closeViews(keep=''){
  const geek=keep.startsWith('geek/');
  for(const [id,on] of [['cropDialog',keep==='geek/references/crop'],['shareDialog',keep==='share'],['dialog',keep==='settings'],['historyDialog',keep==='sessions'],['geekDialog',geek]]){
    if(!on&&$(id).open)$(id).close();
  }
  if(!geek)restoreModelControls();
}
function showView(view){
  routeView=view;closeViews(view);
  if(view==='sessions'){renderHistory();if(!$('historyDialog').open)$('historyDialog').showModal();$('historyClose').focus()}
  else if(view==='settings'){if(!$('dialog').open)$('dialog').showModal();renderConnection()}
  else if(view==='share')void openShare();
  else if(view.startsWith('geek/')){
    const section=view.split('/')[1];
    $('geekModels').append($('visionLabel'),$('imageModelLabel'));
    for(const name of sections){
      const id='geek'+name[0].toUpperCase()+name.slice(1);
      $(id).hidden=name!==section;
    }
    for(const button of $('geekNav').querySelectorAll('[data-geek]')){
      const active=button.dataset.geek===section;
      button.setAttribute('aria-current',active?'page':'false');
    }
    if(!$('geekDialog').open)$('geekDialog').showModal();
    requestAnimationFrame(()=>$('geekNav').querySelector('[aria-current=page]')?.scrollIntoView({block:'nearest',inline:'nearest'}));
    $('geekDialog').scrollTop=0;
    if(view==='geek/references/crop'&&!$('cropDialog').open){
      $('cropImage').src=$('original').src;$('cropDialog').showModal();drawBox();notice('cropStatus','');
    }
  }
}
async function drainRoute(){
  if(routeApplying||!routePending)return;
  const next=routePending;
  const here=currentRoute();
  if((running||sessionBusy)&&!sameWorkspace(here,next.route)){
    $('routeNotice').textContent='Navigation will continue when the current operation finishes.';$('routeNotice').hidden=false;return;
  }
  routePending=null;routeApplying=true;
  let requested=next.route;
  try{
    const workspaceChanged=!sameWorkspace(here,requested);
    if(workspaceChanged&&!running&&!sessionBusy){
      routeView='';closeViews();
      if(requested.kind==='demo')await loadDemo();
      else if(requested.kind==='session'){
        demoMode=true;
        await openSession(requested.id);
        if(activeSession?.id!==requested.id){
          await loadNew();$('routeNotice').textContent='This session is not available on this device.';$('routeNotice').hidden=false;
          requested={kind:'new',stage:'upload',view:'',id:null};
        }
      }else if(requested.kind==='new'){demoMode=true;await loadNew()}
      else if(requested.kind==='welcome'){
        await saveActive();detachSession();clearWorkspace();demoMode=false;homeMode=true;
      }
    }
    if(requested.kind!=='welcome'){demoMode=true;homeMode=false;}else homeMode=true;
    if(!running&&!sessionBusy){
      const packageReady=!!refs.length&&!!$('prompt').value.trim();
      wizardOverride=null;
      if(!next.autoStage){
        if(requested.stage==='analyze'&&source&&!demoSample)wizardOverride='analyze';
        if(requested.stage==='reconstruct'&&packageReady&&!demoSample)wizardOverride='reconstruct';
        if(requested.stage==='compare'&&output){comparisonViewed=true;}
      }
    }
    let view=requested.view;
    if(view==='share'&&(!source||!output||running))view='';
    if(view==='geek/references/crop'&&(!source||demoSample||running))view='geek/references';
    if(requested.kind==='welcome'&&view!=='settings')view='';
    routeView=view;refresh();showView(view);renderConnection();
    if(routePending)return;
    const actual=currentRoute();writeRoute(actual,true);routeCurrent=actual;
    if(!actual.view&&actual.kind!=='welcome'&&(workspaceChanged||here.stage!==actual.stage)){
      $('wizardTitle').focus({preventScroll:true});
    }
    if($('routeNotice').textContent.startsWith('Navigation will'))$('routeNotice').hidden=true;
    window.scrollTo({top:0,behavior:'instant'});saveSoon();
  }finally{routeApplying=false;if(routePending)queueMicrotask(drainRoute)}
}
async function initRouter(){
  history.scrollRestoration='manual';
  const initial=parseRoute(location.hash);
  const last=localStorage.getItem(activeKey);
  routeReady=true;
  const route=initial||(key&&last&&sessionItems.some(x=>x.id===last)?{kind:'session',id:last,stage:'upload',view:''}:key?{kind:'new',id:null,stage:'upload',view:''}:{kind:'welcome',id:null,stage:null,view:''});
  writeRoute(route,true);routePending={route,autoStage:!initial};await drainRoute();
  const fromHistory=()=>{
    const route=parseRoute(location.hash)||{kind:key?'new':'welcome',id:null,stage:key?'upload':null,view:''};
    if(!routeApplying&&!routePending&&routeCurrent&&routeHash(route)===routeHash(routeCurrent))return;
    if(routePending&&routeHash(routePending.route)===routeHash(route))return;
    routePending={route};void drainRoute();
  };
  window.addEventListener('popstate',fromHistory);
  window.addEventListener('hashchange',fromHistory);
}
for(const [id,view] of [['historyDialog','sessions'],['dialog','settings'],['shareDialog','share'],['geekDialog','geek/'],['cropDialog','geek/references/crop']]){
  $(id).addEventListener('close',()=>{
    if(id==='dialog')renderConnection();
    if(!$(id).open&&!routeApplying&&(view==='geek/'?routeView.startsWith(view):routeView===view))dismissView();
  });
}
setupWizard();

await callback();refresh();await loadModels();await initHistory();await initRouter();refresh();
