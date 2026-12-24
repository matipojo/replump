// Small, dependency-free ZIP archives. WebP is already compressed; use Deflate
// for text when the browser supports it and otherwise write standard stored entries.
const utf8=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true});
const MAX_ARCHIVE=4*1024*1024,MAX_ENTRY=1024*1024;
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
export function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0}
const validName=n=>n==='manifest.json'||n==='prompt.txt'||/^references\/[a-zA-Z0-9_.-]+\.webp$/.test(n);
const buffer=n=>{const bytes=new Uint8Array(n);const v=new DataView(bytes.buffer);return {bytes,u16:(o,x)=>v.setUint16(o,x,true),u32:(o,x)=>v.setUint32(o,x,true)}};
async function transform(bytes,kind,limit=MAX_ENTRY){
  const ctor=kind==='compress'?globalThis.CompressionStream:globalThis.DecompressionStream;
  if(!ctor)throw Error('Deflate not supported');
  const reader=new Blob([bytes]).stream().pipeThrough(new ctor('deflate-raw')).getReader();
  const parts=[];let length=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>limit)throw Error('ZIP entry exceeds size limit');parts.push(value)}}finally{await reader.cancel().catch(()=>{})}
  const result=new Uint8Array(length);let offset=0;for(const p of parts){result.set(p,offset);offset+=p.length}return result;
}
export async function zipEntries(entries){
  if(entries.length>25)throw Error('Too many ZIP entries');
  const locals=[],centrals=[],names=new Set();let offset=0,centralLength=0;
  for(const [name,raw] of entries){
    if(!validName(name)||names.has(name)||raw.length>MAX_ENTRY)throw Error('Invalid ZIP entry');names.add(name);
    const nameBytes=utf8.encode(name),crc=crc32(raw);
    let data=raw,method=0;if(!name.endsWith('.webp'))try{const compressed=await transform(raw,'compress');if(compressed.length<raw.length){data=compressed;method=8}}catch{}
    const l=buffer(30);l.u32(0,0x04034b50);l.u16(4,20);l.u16(6,0x800);l.u16(8,method);l.u16(12,33);l.u32(14,crc);l.u32(18,data.length);l.u32(22,raw.length);l.u16(26,nameBytes.length);
    const c=buffer(46);c.u32(0,0x02014b50);c.u16(4,20);c.u16(6,20);c.u16(8,0x800);c.u16(10,method);c.u16(14,33);c.u32(16,crc);c.u32(20,data.length);c.u32(24,raw.length);c.u16(28,nameBytes.length);c.u32(42,offset);
    locals.push(l.bytes,nameBytes,data);centrals.push(c.bytes,nameBytes);offset+=l.bytes.length+nameBytes.length+data.length;centralLength+=c.bytes.length+nameBytes.length;
  }
  const e=buffer(22);e.u32(0,0x06054b50);e.u16(8,entries.length);e.u16(10,entries.length);e.u32(12,centralLength);e.u32(16,offset);
  return new Blob([...locals,...centrals,e.bytes],{type:'application/zip'});
}
export async function unzipEntries(bytes){
  if(bytes.length<22||bytes.length>MAX_ARCHIVE)throw Error('Invalid ZIP size');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=o=>view.getUint16(o,true),u32=o=>view.getUint32(o,true);
  let end=bytes.length-22;while(end>=Math.max(0,bytes.length-65557)&&u32(end)!==0x06054b50)end--;
  if(end<0||u32(end)!==0x06054b50||end+22+u16(end+20)!==bytes.length||u16(end+4)||u16(end+6))throw Error('Invalid ZIP directory');
  const amount=u16(end+10),size=u32(end+12),start=u32(end+16);
  if(amount>25||amount!==u16(end+8)||start+size!==end)throw Error('Invalid ZIP directory');
  const files=new Map();let offset=start,total=0;
  for(let i=0;i<amount;i++){
    if(offset+46>end||u32(offset)!==0x02014b50)throw Error('Invalid ZIP record');
    const flags=u16(offset+8),method=u16(offset+10),crc=u32(offset+16),compressed=u32(offset+20),raw=u32(offset+24),nameLength=u16(offset+28),extra=u16(offset+30),comment=u16(offset+32),loc=u32(offset+42);
    const next=offset+46+nameLength+extra+comment;
    if(next>end||flags&1||![0,8].includes(method)||raw>MAX_ENTRY||loc+30>start||u32(loc)!==0x04034b50||u16(loc+8)!==method)throw Error('Unsupported ZIP entry');
    const name=decode.decode(bytes.subarray(offset+46,offset+46+nameLength));
    if(!validName(name)||files.has(name))throw Error('Invalid ZIP entry name');
    const localNameLength=u16(loc+26),dataStart=loc+30+localNameLength+u16(loc+28);
    if(dataStart+compressed>start||decode.decode(bytes.subarray(loc+30,loc+30+localNameLength))!==name)throw Error('Invalid ZIP data');
    const payload=bytes.subarray(dataStart,dataStart+compressed),data=method===8?await transform(payload,'decompress',raw):payload;
    if(data.length!==raw||crc32(data)!==crc||(total+=raw)>MAX_ARCHIVE)throw Error('ZIP integrity check failed');
    files.set(name,data);offset=next;
  }
  if(offset!==end)throw Error('Invalid ZIP directory length');return files;
}
const fromData=data=>Uint8Array.from(atob(data.split(',')[1]),c=>c.charCodeAt(0));
const toData=bytes=>'data:image/webp;base64,'+btoa(String.fromCharCode(...bytes));
export async function packageZip(pack){
  const entries=pack.references.map(({name,data,...meta},i)=>{const safe=name.replace(/[^\w.-]/g,'_').replace(/\.webp$/i,'')+'.webp';return {name:safe,data:fromData(data),meta:{...meta,name:safe}}});
  const files=new Set();for(const e of entries){if(files.has(e.name))throw Error('Duplicate reference name');files.add(e.name)}
  const manifest={format:'replump/zip-1',dimensions:pack.dimensions,references:entries.map(e=>e.meta)};
  return zipEntries([['manifest.json',utf8.encode(JSON.stringify(manifest))],['prompt.txt',utf8.encode(pack.prompt)],...entries.map(e=>['references/'+e.name,e.data])]);
}
export async function readPackageZip(bytes){
  const files=await unzipEntries(bytes);
  const manifest=JSON.parse(decode.decode(files.get('manifest.json'))),prompt=decode.decode(files.get('prompt.txt'));
  if(manifest.format!=='replump/zip-1'||!Array.isArray(manifest.references)||manifest.references.length>21)throw Error('Invalid RePlump ZIP');
  const seen=new Set();
  const references=manifest.references.map(r=>{const name='references/'+r.name,bytes=files.get(name);if(!bytes||bytes.length>1000||seen.has(name))throw Error('Invalid reference in ZIP');seen.add(name);return {...r,data:toData(bytes)}});
  if(files.size!==references.length+2)throw Error('Unexpected files in ZIP');
  return {format:'raisin/1',dimensions:manifest.dimensions,prompt,references};
}
