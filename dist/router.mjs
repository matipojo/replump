// Routes are URL fragments so direct links work on static hosting too.
export const stages=['upload','analyze','reconstruct','compare'];
export const sections=['overview','models','references','prompt','files','diagnostics'];
export const views=['sessions','settings','share',...sections.map(x=>'geek/'+x),'geek/references/crop'];
const sessionIdPattern=/^[a-zA-Z0-9_-]{1,128}$/;
export function parseRoute(hash){
  const p=String(hash||'').replace(/^#\/?/,'').split('/').filter(Boolean);
  if(!p.length)return null;
  const kind=p.shift();
  if(!['welcome','new','demo','session'].includes(kind))return null;
  const id=kind==='session'?p.shift():null;
  if(kind==='session'&&!sessionIdPattern.test(id||''))return null;
  const stage=kind==='welcome'?null:p.shift();
  if(kind!=='welcome'&&!stages.includes(stage))return null;
  const view=p.join('/');
  if(view&&!views.includes(view))return null;
  return {kind,id,stage,view:view||''};
}
export function routeHash({kind,id,stage,view=''}){
  return '#/'+[kind,kind==='session'?id:null,kind==='welcome'?null:stage,view].filter(Boolean).join('/');
}
export function parentRoute(route){
  if(!route?.view)return route;
  return {...route,view:route.view==='geek/references/crop'?'geek/references':''};
}
export const sameWorkspace=(a,b)=>!!a&&!!b&&a.kind===b.kind&&a.id===b.id;
