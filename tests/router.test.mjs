import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRoute,routeHash,parentRoute,sameWorkspace,sections} from '../dist/router.mjs';
test('every screen, including each technical section, round trips with its session ID',()=>{
  for(const kind of ['new','demo','session'])for(const stage of ['upload','analyze','reconstruct','compare'])for(const view of ['', 'sessions','settings','share', ...sections.map(s=>'geek/'+s),'geek/references/crop']){
    const route={kind,id:kind==='session'?'session-id-1':null,stage,view};assert.deepEqual(parseRoute(routeHash(route)),route);
  }
  assert.deepEqual(parseRoute('#/welcome/settings'),{kind:'welcome',id:null,stage:null,view:'settings'});
});
test('nested manual crop closes to references; overlays return to the same stage and session',()=>{
  const route=parseRoute('#/session/abc/analyze/geek/references/crop');
  assert.equal(routeHash(parentRoute(route)),'#/session/abc/analyze/geek/references');
  assert.equal(routeHash(parentRoute(parentRoute(route))),'#/session/abc/analyze');
  assert.ok(sameWorkspace(route,parseRoute('#/session/abc/compare/share')));
  assert.ok(!sameWorkspace(route,parseRoute('#/session/def/analyze')));
});
test('invalid routes are rejected rather than accessing unexpected records',()=>{
  for(const value of ['#/session/../compare','#/session/abc/unknown','#/session/abc/analyze/geek/other','#/demo/compare/bogus',''])assert.equal(parseRoute(value),null);
});
