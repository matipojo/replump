import {legacyExperiments,parseExperiments} from './methods.mjs';

// The app's "delete all local sessions" action clears every key with this prefix.
const settingsKey='raisin:research:experiments';
const eventsKey='raisin:research:events';
const eventLimit=50;

const comparison=(id,name,text,crops)=>({id,name,enabled:true,options:{
  includeThumbnail:true,thumbnailBytes:10000,includeDescription:text,preset:'text',customPrompt:'',
  includeReferences:crops,referenceBytes:3000,referenceCount:6,cropSelection:'detail',checkThumbnail:false,outputSize:'default',
}});

export const defaultExperiments=()=>[
  comparison('signage-10k-webp','10 KB WebP only',false,false),
  comparison('signage-10k-text','10 KB WebP + text transcription',true,false),
  comparison('signage-10k-crops','10 KB WebP + reference crops',false,true),
  comparison('signage-10k-text-crops','10 KB WebP + text transcription + reference crops',true,true),
  ...legacyExperiments().map(item=>({...item,enabled:false})),
];

export function loadExperiments() {
  const saved=localStorage.getItem(settingsKey);
  return saved?parseExperiments(JSON.parse(saved)):defaultExperiments();
}

export function saveExperiments(value) {
  const experiments=parseExperiments(value);
  localStorage.setItem(settingsKey,JSON.stringify(experiments));
  return experiments;
}

export function readEvents() {
  try { return JSON.parse(localStorage.getItem(eventsKey)) || []; }
  catch { return []; }
}

export function appendEvents(events) {
  const saved=readEvents();
  let sequence=saved.at(-1)?.sequence || 0;
  const createdAt=new Date().toISOString();
  const added=events.map(event=>({...event,sequence:++sequence,createdAt}));
  localStorage.setItem(eventsKey,JSON.stringify([...saved,...added].slice(-eventLimit)));
}

// Storage events fire in other tabs, so settings can follow a run in the research tab.
export function onEventsChanged(callback) {
  const listener=event=>{if(event.key===eventsKey || event.key===null) callback()};
  addEventListener('storage',listener);
  return ()=>removeEventListener('storage',listener);
}
