import {imageBox} from './region-metrics.mjs';

export function element(tag,className='',text) {
  const node=document.createElement(tag);
  if (className) node.className=className;
  if (text!==undefined) node.textContent=text;
  return node;
}

export function button(label,action) {
  const control=element('button','',label);
  control.type='button';
  control.onclick=action;
  return control;
}

export function annotationEditor(url,annotations,{facesOnly=false}={}) {
  const root=element('fieldset','annotation-editor');
  const tools=element('div','actions annotation-actions');
  const view=element('div','region-image');
  const image=element('img');
  image.src=url;
  image.alt=facesOnly?'Reconstruction with face regions':'Original with face and text regions';
  view.append(image);
  const fields=element('div','region-fields');
  const suggestions=annotations.suggestions ?? [];
  let selected=null, dragStart=null, showSuggestions=false;
  const textStatus=element('p','status');
  textStatus.setAttribute('role','status');
  const clearText=button('No readable text',()=>{
    annotations.text.length=0;
    suggestions.length=0;
    showSuggestions=false;
    textStatus.textContent='All text regions cleared for this image.';
    draw();
  });
  const toggleSuggestions=button('',()=>{
    showSuggestions=!showSuggestions;
    if (showSuggestions) selected=suggestions[0];
    draw();
  });
  root.append(tools,view,fields,textStatus);

  function list() {
    return [
      ...annotations.faces.map((value,index)=>({value,label:'Face '+(index+1),kind:'faces'})),
      ...annotations.text.map((value,index)=>({value,label:'Text '+(index+1),kind:'text'})),
      ...(showSuggestions?suggestions.map((value,index)=>({value,label:'Possible text '+(index+1),kind:'suggestion'})):[]),
    ];
  }

  function boxStyle(marker,box) {
    marker.style.left=100*box.x+'%';
    marker.style.top=100*box.y+'%';
    marker.style.width=100*box.width+'%';
    marker.style.height=100*box.height+'%';
  }

  function overlays() {
    for (const node of view.querySelectorAll('.region-marker')) node.remove();
    for (const {value,label,kind} of list()) {
      const marker=button(label,()=>{selected=value;draw()});
      marker.className='region-marker '+kind;
      marker.setAttribute('aria-pressed',selected===value);
      boxStyle(marker,value.box);
      view.append(marker);
    }
  }

  function add(kind) {
    if (kind==='text') textStatus.textContent='';
    selected={box:{x:.35,y:.35,width:.3,height:.3},...(kind==='text'?{text:''}:{})};
    annotations[kind].push(selected);
    draw();
    fields.querySelector('input')?.focus();
  }

  function draw() {
    clearText.disabled=!annotations.text.length && !suggestions.length;
    toggleSuggestions.hidden=!suggestions.length;
    toggleSuggestions.textContent=showSuggestions?'Hide possible text':'Review possible text ('+suggestions.length+')';
    toggleSuggestions.setAttribute('aria-expanded',showSuggestions);
    overlays();
    fields.replaceChildren();
    const entries=list();
    if (!entries.length) {
      fields.append(element('p','note','No regions marked.'));
      return;
    }
    if (!entries.some(entry=>entry.value===selected)) selected=entries[0].value;
    const {label,kind}=entries.find(entry=>entry.value===selected);
    const chooser=element('select');
    chooser.setAttribute('aria-label','Selected region');
    entries.forEach(({label,value},index)=>{
      chooser.append(new Option(label+(value.text?' · '+value.text.slice(0,45):''),index,false,selected===value));
    });
    chooser.onchange=()=>{selected=entries[Number(chooser.value)].value;draw()};
    const coordinates=element('div','region-coordinates');
    for (const [key,title] of [['x','Left'],['y','Top'],['width','Width'],['height','Height']]) {
      const input=element('input');
      input.type='number';
      input.min=key==='width' || key==='height'?'0.1':'0';
      input.max='100';
      input.step='0.1';
      input.value=(selected.box[key]*100).toFixed(1);
      input.onchange=()=>{
        const number=input.valueAsNumber/100;
        if (Number.isFinite(number)) {
          const next={...selected.box,[key]:number};
          const box=imageBox(next.x,next.y,next.x+next.width,next.y+next.height);
          if (box) {
            selected.box=box;
            delete selected.eyes;
          }
        }
        draw();
        coordinates.querySelector('[data-key="'+key+'"]')?.focus();
      };
      input.dataset.key=key;
      const label=element('label','',title+' (%)');
      label.append(input);
      coordinates.append(label);
    }
    const actions=element('div','region-selection');
    actions.append(chooser,button(kind==='suggestion'?'Dismiss suggestion':'Remove '+label.toLowerCase(),()=>{
      const regions=kind==='suggestion'?suggestions:annotations[kind];
      regions.splice(regions.indexOf(selected),1);
      selected=null;
      draw();
    }));
    fields.append(actions,coordinates);
    if (kind==='text' || kind==='suggestion') {
      const label=element('label','transcript-label','Exact text');
      const input=element('textarea');
      input.dir='auto';
      input.rows=2;
      input.value=selected.text;
      input.oninput=()=>{selected.text=input.value};
      label.append(input);
      fields.append(label);
    }
    if (kind==='suggestion') fields.append(button('Keep as text',()=>{
      if (!selected.text.trim()) {
        textStatus.textContent='Enter the text you can read before keeping this region.';
        return;
      }
      textStatus.textContent='';
      annotations.text.push(selected);
      suggestions.splice(suggestions.indexOf(selected),1);
      draw();
    }));
    overlays();
  }

  function point(event) {
    const area=view.getBoundingClientRect();
    return {x:(event.clientX-area.left)/area.width,y:(event.clientY-area.top)/area.height};
  }
  view.onpointerdown=event=>{
    if (!selected || root.disabled || event.button!==0 || event.target.closest('button')) return;
    dragStart=point(event);
    view.setPointerCapture(event.pointerId);
  };
  view.onpointerup=event=>{
    if (!dragStart) return;
    const end=point(event), start=dragStart;
    dragStart=null;
    if (Math.abs(end.x-start.x)<.009 || Math.abs(end.y-start.y)<.009) return;
    selected.box=imageBox(Math.min(start.x,end.x),Math.min(start.y,end.y),Math.max(start.x,end.x),Math.max(start.y,end.y)) ?? selected.box;
    delete selected.eyes;
    draw();
  };
  view.onpointercancel=()=>{dragStart=null};

  tools.append(button('Add face',()=>add('faces')));
  if (!facesOnly) tools.append(button('Add text',()=>add('text')),toggleSuggestions,clearText);
  tools.append(element('span','note','Select a region to edit its coordinates or draw a replacement box.'));
  draw();
  return root;
}
