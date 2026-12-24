import {element} from './annotations.mjs';
import {appendEvents,readEvents,onEventsChanged} from './storage.mjs';

export function publishRunEvents(events) {
  try {
    appendEvents(events);
    return true;
  } catch {
    return false;
  }
}

function eventItem(event) {
  const item=element('li','run-event');
  const title=event.experimentName || 'Research run';
  const state=event.status.replaceAll('-',' ');
  item.append(element('strong','',title+' · '+state),
    element('span','note',event.completed+'/'+event.total+' scored · '+new Date(event.createdAt).toLocaleString()+
      (event.pendingFaceReview?' · face review pending':'')+' · '+event.runId.slice(0,8)));
  return item;
}

export function watchRunEvents(panel,list,feedback) {
  let stop=null;
  function draw() {
    const events=readEvents();
    list.replaceChildren(...events.toReversed().map(eventItem));
    feedback.textContent=events.length?'':'No runs in this browser yet.';
  }

  panel.ontoggle=()=>{
    stop?.();
    stop=null;
    if (!panel.open) return;
    draw();
    stop=onEventsChanged(draw);
  };
}
