import {mkdir,readdir,readFile} from 'node:fs/promises';
import {extname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const root=fileURLToPath(new URL('..',import.meta.url));
const types={
  '.css':'text/css; charset=utf-8',
  '.html':'text/html; charset=utf-8',
  '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8',
  '.onnx':'application/octet-stream',
  '.svg':'image/svg+xml',
  '.txt':'text/plain; charset=utf-8',
  '.webp':'image/webp',
};

async function collect(directory,skip=new Set(),base='') {
  const folder=resolve(root,directory);
  const assets={};
  const entries=await readdir(resolve(folder,base),{withFileTypes:true});
  for (const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))) {
    if (skip.has(entry.name)) continue;
    const relative=base?base+'/'+entry.name:entry.name;
    if (entry.isDirectory()) {
      Object.assign(assets,await collect(directory,skip,relative));
      continue;
    }
    const type=types[extname(relative)];
    if (!type || !entry.isFile()) throw Error('Unsupported asset: '+relative);
    assets[relative]=[type,(await readFile(resolve(folder,relative))).toString('base64')];
  }
  return assets;
}

const publicAssets=await collect('dist',new Set(['server','.openai']));
const researchAssets=await collect('research');
await mkdir(resolve(root,'dist/server'),{recursive:true});
await build({
  absWorkingDir:root,
  entryPoints:['worker/index.mjs'],
  outfile:'dist/server/index.js',
  bundle:true,format:'esm',platform:'browser',target:'es2022',charset:'utf8',
  plugins:[{
    name:'replump-assets',
    setup(builder) {
      builder.onResolve({filter:/^replump:assets$/},()=>({path:'assets',namespace:'replump'}));
      builder.onLoad({filter:/.*/,namespace:'replump'},()=>({
        contents:'export const publicAssets='+JSON.stringify(publicAssets)+';\nexport const researchAssets='+JSON.stringify(researchAssets)+';',
        loader:'js',
      }));
    },
  }],
});
