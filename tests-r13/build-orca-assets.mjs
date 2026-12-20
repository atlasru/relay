// Deterministic source asset builder. Sharp is a build-time renderer, not a
// Relay dependency. Pass its installed dist/index.mjs when regenerating.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {VIEW,BODY,PATCH,BELLY,SADDLE,FLIPPER} from '../ui-r13/orca-shape.mjs';
const r=resolve(dirname(fileURLToPath(import.meta.url)),'..'), icons=join(r,'src-tauri-r13','icons');
assert(process.argv[2],'Usage: node tests-r13/build-orca-assets.mjs <sharp dist/index.mjs>');
const sharp=(await import(pathToFileURL(resolve(process.argv[2])).href)).default;
const defs='<linearGradient id="skin" x1="0" x2=".16" y1="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#668093"/><stop offset=".52" stop-color="#506678"/><stop offset="1" stop-color="#2a3a52"/></linearGradient><linearGradient id="flip" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#35495d"/><stop offset="1" stop-color="#172d44"/></linearGradient>';
const subject=`<path d="${BODY}" fill="url(#skin)" stroke="#94aabb" stroke-width=".8"/><path d="${SADDLE}" fill="#7b929d" opacity=".5"/><path d="${BELLY}" fill="#e6eefb"/><path d="${FLIPPER}" fill="url(#flip)"/><path d="${PATCH}" fill="#f5f9ff"/><path d="M281 70q2-1.8 3.5.3" fill="none" stroke="#b5c7d4" stroke-width="1.5" stroke-linecap="round"/>`;
const w=88,h=27, shade=' .,:;irx+%#@';
const data=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${VIEW}" preserveAspectRatio="none"><defs>${defs}</defs>${subject}</svg>`)).ensureAlpha().raw().toBuffer();
assert.equal(data.length,w*h*4);
const rows=[];
for(let y=0;y<h;y++){
  let row='';
  for(let x=0;x<w;x++){
    const i=(y*w+x)*4,a=data[i+3]/255,l=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
    const noise=((x*17+y*23+x*y*7)%19-9)*.0024;
    const density=(l/255*.81+.19+noise)*a;
    row+=a<.17?' ':shade[Math.max(1,Math.min(shade.length-1,Math.floor(density*(shade.length-1))))];
  }
  rows.push(row.trimEnd());
}
assert(rows.join('').match(/[@%#]/g).length>=9);
await writeFile(join(r,'ui-r13','orca-art.mjs'),'// Generated from the original Relay orca geometry. Rebuild with build-orca-assets.mjs.\nexport const ART='+JSON.stringify(rows,null,2)+';\n');

const iconDefs='<linearGradient id="tile" x1="0" x2="1" y1="0" y2="1"><stop stop-color="#237dec"/><stop offset=".52" stop-color="#1265cf"/><stop offset="1" stop-color="#0a4ba7"/></linearGradient><linearGradient id="whale" x1="0" x2=".12" y1="0" y2="1"><stop stop-color="#1d3650"/><stop offset=".64" stop-color="#0e2339"/><stop offset="1" stop-color="#102944"/></linearGradient><clipPath id="tile-mask"><rect x="16" y="16" width="480" height="480" rx="112"/></clipPath><radialGradient id="edge"><stop stop-color="#81bfff" stop-opacity=".38"/><stop offset="1" stop-color="#81bfff" stop-opacity="0"/></radialGradient>';
const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><defs>${iconDefs}</defs><rect x="16" y="16" width="480" height="480" rx="112" fill="url(#tile)"/><circle cx="134" cy="106" r="159" fill="url(#edge)" clip-path="url(#tile-mask)"/><rect x="16.5" y="16.5" width="479" height="479" rx="111" fill="none" stroke="#b1d5ff" stroke-opacity=".34" stroke-width="2.5"/><g transform="translate(30 152) scale(1.425)"><path d="${BODY}" fill="url(#whale)" stroke="#0b1d32" stroke-width="2.7" stroke-linejoin="round"/><path d="${SADDLE}" fill="#8daac5" opacity=".34"/><path d="${BELLY}" fill="#d9ecff"/><path d="${PATCH}" fill="#f2f8ff"/><path d="${FLIPPER}" fill="#0d2237"/></g></svg>`;
const art=Buffer.from(svg);
const iconPng=await sharp(art).ensureAlpha().png().toBuffer();
await writeFile(join(icons,'icon.png'),iconPng);
await writeFile(join(icons,'orca-icon.svg'),svg+'\n');
const sizes=[16,20,24,32,40,48,64,128,256];
const head=Buffer.alloc(6+16*sizes.length);
head.writeUInt16LE(1,2);
head.writeUInt16LE(sizes.length,4);
const payloads=[];
let pos=head.length;
for(let i=0;i<sizes.length;i++){
  const size=sizes[i],png=await sharp(art).resize(size,size).ensureAlpha().png().toBuffer(), at=6+16*i;
  head[at]=size===256?0:size;head[at+1]=head[at];head.writeUInt16LE(1,at+4);head.writeUInt16LE(32,at+6);
  head.writeUInt32LE(png.length,at+8);head.writeUInt32LE(pos,at+12);
  pos+=png.length;payloads.push(png);
}
const out=Buffer.concat([head,...payloads]);
await writeFile(join(icons,'icon.ico'),out);
console.log({rows:h,columns:w,iconPng:iconPng.length,icoBytes:out.length,sizes});

