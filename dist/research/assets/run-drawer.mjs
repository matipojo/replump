import {costLabel} from '../../sessions.mjs';
import {button,element} from './annotations.mjs';
import {listRuns,totalCost} from './run-store.mjs';

const $=id=>document.getElementById(id);
const stateLabels={incomplete:'Incomplete',stopped:'Stopped',failed:'Failed',running:'Interrupted'};

function labeled(label,value,className='') {
  const line=element('small',className,label+' ');
  line.append(element('b','',value));
  return line;
}

export function runDrawer({onOpen,onDelete,onNew}) {
  const dialog=$('runs-dialog'), list=$('runs-list'), feedback=$('runs-status');
  let items=[], active='', busy=false;

  function notice(message,error=false) {
    feedback.textContent=message;
    feedback.classList.toggle('error',error);
  }

  function card(item) {
    const current=item.id===active;
    const open=button('',()=>{dialog.close();void onOpen(item.id)});
    open.className=current?'session-item active':'session-item';
    open.disabled=busy;
    open.setAttribute('aria-current',current);
    const title=element('strong','',item.title);
    title.title=item.title;
    title.dir='auto';
    const running=current && busy && item.status==='running';
    const state=running?'Running':stateLabels[item.status];
    const date=new Date(item.createdAt).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'});
    open.append(title,labeled('Experiments:',item.experiments.join(', ')),
      labeled('Analysis:',item.analysisModel || 'Not used'),labeled('Reconstruction:',item.reconstructionModel),
      element('small','',date+(state?' · '+state:'')),labeled('Scored:',item.scored+' of '+item.total),
      labeled('Analysis cost:',costLabel(item.costs.analysis)),labeled('Reconstruction cost:',costLabel(item.costs.reconstruction)),
      labeled('Total:',costLabel(totalCost(item.costs)),'session-total'));
    const remove=button('Delete',async()=>{
      if (!confirm('Delete this run and its images from this browser? This cannot be undone.')) return;
      try {
        await onDelete(item.id);
        await refresh();
        notice('Run deleted.');
      } catch (error) {
        notice('Could not delete the run: '+error.message,true);
      }
    });
    remove.className='session-delete';
    remove.disabled=busy;
    remove.setAttribute('aria-label','Delete '+item.title);
    const root=element('div','session-card');
    root.append(open,remove);
    return root;
  }

  function draw() {
    $('new-run').disabled=busy;
    list.replaceChildren(...items.map(card));
    if (!items.length) list.append(element('p','note','No runs yet.'));
  }

  async function refresh() {
    try {
      items=await listRuns();
      notice('Saved locally on this device.');
    } catch (error) {
      notice('Unable to load runs: '+error.message,true);
    }
    draw();
  }

  $('runs-open').onclick=()=>{dialog.showModal();void refresh()};
  $('runs-close').onclick=()=>dialog.close();
  $('new-run').onclick=()=>{dialog.close();onNew()};
  return {
    refresh:()=>dialog.open?refresh():undefined,
    state(id,working) {
      if (id===active && working===busy) return;
      active=id;
      busy=working;
      if (dialog.open) draw();
    },
  };
}
