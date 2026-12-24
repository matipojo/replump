import test from 'node:test';
import assert from 'node:assert/strict';
import {zipEntries,unzipEntries,packageZip,readPackageZip,crc32} from '../dist/package-zip.mjs';
import fs from 'node:fs';
test('ZIP contains prompt, manifest and the actual reference bytes, with a portable round trip',async()=>{
  const image=fs.readFileSync(new URL('../dist/demo/references/full.webp',import.meta.url));
  const pack={format:'raisin/1',dimensions:{width:1728,height:2304},prompt:'Title: Example\n\nHello!',references:[{name:'full.webp',box:{x:0,y:0,width:100,height:100},width:68,height:91,bytes:image.length,data:'data:image/webp;base64,'+image.toString('base64')}]};
  const zip=await packageZip(pack),bytes=new Uint8Array(await zip.arrayBuffer());
  assert.equal(zip.type,'application/zip');assert.deepEqual([...bytes.slice(0,4)],[80,75,3,4]);
  const files=await unzipEntries(bytes);assert.deepEqual([...files.keys()],['manifest.json','prompt.txt','references/full.webp']);
  assert.deepEqual(Buffer.from(files.get('references/full.webp')),image);
  assert.deepEqual(await readPackageZip(bytes),pack);
});
test('ZIP rejects traversal names and corrupted content',async()=>{
  await assert.rejects(zipEntries([['../secret',new Uint8Array([1])]]));
  const z=await zipEntries([['references/test.webp',new Uint8Array([1,2,3])]]);
  const bytes=new Uint8Array(await z.arrayBuffer());bytes[30+'references/test.webp'.length]^=1;
  await assert.rejects(unzipEntries(bytes),/integrity/);
  assert.equal(crc32(new TextEncoder().encode('123456789')),0xcbf43926);
});
