import {element} from './annotations.mjs';

const eventsUrl='/research/api/events';
const types=['run.started','experiment.finished','run.finished'];

export async function publishRunEvents(events) {
  const queue=events.map(event=>({id:crypto.randomUUID(),...event}));
  for (let offset=0;offset<queue.length;offset+=50) {
    const body=JSON.stringify({events:queue.slice(offset,offset+50)});
    let saved=false;
    for (let attempt=0;attempt<2 && !saved;attempt++) {
      try {
        const response=await fetch(eventsUrl,{
          method:'POST',headers:{'Content-Type':'application/json'},body,
          signal:AbortSignal.timeout(6000),
        });
        saved=response.ok;
        if (response.status>=400 && response.status<500) break;
      } catch {
        // A retry reuses the event IDs so delivery stays idempotent.
      }
    }
    if (!saved) return false;
  }
  return true;
}

export function watchRunEvents(panel,list,feedback) {
  let connection=null, generation=0, cursor=0;
  function append(event) {
    if (event.sequence<=cursor) return;
    cursor=event.sequence;
    const item=element('li','run-event');
    const title=event.experimentName || 'Research run';
    const state=event.status.replaceAll('-',' ');
    item.append(element('strong','',title+' · '+state),
      element('span','note',event.completed+'/'+event.total+' scored · '+new Date(event.createdAt).toLocaleString()+
        (event.pendingFaceReview?' · face review pending':'')+' · '+event.runId.slice(0,8)));
    list.prepend(item);
    while (list.children.length>50) list.lastElementChild.remove();
  }

  panel.ontoggle=async()=>{
    generation+=1;
    const task=generation;
    connection?.close();
    connection=null;
    if (!panel.open) return;
    feedback.textContent='Loading run events…';
    try {
      const response=await fetch(eventsUrl);
      if (!response.ok) throw Error('Run events could not be loaded.');
      const {events}=await response.json();
      if (task!==generation) return;
      cursor=0;
      list.replaceChildren();
      events.forEach(append);
      connection=new EventSource(eventsUrl+'?after='+cursor);
      for (const type of types) connection.addEventListener(type,message=>{append(JSON.parse(message.data));});
      connection.onopen=()=>{feedback.textContent=list.children.length?'Listening for run events.':'Listening for the first run.'};
      connection.onerror=()=>{if(task===generation) feedback.textContent='Reconnecting to run events…'};
    } catch (error) {
      if (task===generation) feedback.textContent=error.message;
    }
  };
}
