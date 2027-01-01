// Rebuild only from the lock file: npm ci --ignore-scripts --no-audit --no-fund
import {build} from 'esbuild';
import {readFile, writeFile,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const here=dirname(fileURLToPath(import.meta.url)),ui=resolve(here,'../../ui-r13');
const sha=data=>createHash('sha256').update(data).digest('hex');
const result=await build({absWorkingDir:here,entryPoints:['entry.mjs'],bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'none',write:false,metafile:true});
const data=result.outputFiles[0].contents;
// Preserve all runtime dependency notices, including tree-shaken runtime deps.
const lock=JSON.parse(await readFile(join(here,'package-lock.json'),'utf8'));
const licenses=[];
for(const [path,pkg] of Object.entries(lock.packages).sort(([a],[b])=>a<b?-1:a>b?1:0)){
  if(!path||path==='node_modules/esbuild'||path.startsWith('node_modules/@esbuild/'))continue;
  if(pkg.license!=='MIT'||!pkg.resolved?.startsWith('https://registry.npmjs.org/')||!pkg.integrity?.startsWith('sha512-'))throw Error('Unexpected package provenance: '+path);
  const dir=join(here,path),names=await readdir(dir),license=names.find(n=>/^license(?:\.txt|\.md)?$/i.test(n));
  if(!license)throw Error('License missing: '+path);
  const body=(await readFile(join(dir,license),'utf8')).replace(/\r\n/g,'\n').trimEnd();
  licenses.push(`--- ${path.replace(/^node_modules\//,'')} ${pkg.version} (${pkg.license}) ---\n${body}`);
}
const notices='CodeMirror 6 and runtime dependencies (original license notices)\n\n'+licenses.join('\n\n')+'\n';
await writeFile(join(ui,'workspace-codemirror.vendor.mjs'),data);
await writeFile(join(ui,'workspace-codemirror-LICENSES.txt'),notices,'utf8');
console.log(`Bundle: ${data.length} bytes, SHA-256 ${sha(data)}`);
console.log(`Notices: ${licenses.length} packages, SHA-256 ${sha(notices)}`);
