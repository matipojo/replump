import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const js=fs.readFileSync(new URL('../dist/app.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
test('English interface and English generated description instruction',()=>{
  assert.match(html,/<html lang="en" dir="ltr">/);
  assert.match(js,/Return just the reconstruction prompt in English/);
  assert(!/[\u0590-\u05ff]/u.test(html+js));
});
test('Full-resolution WebP comparison removed, internal crop encoding retained',()=>{
  assert(!html.includes('WebP comparison'));
  assert(!js.includes('scheduleWebp'));
  assert.match(js,/function blob\(c,q\)/);
});
