import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';

const [sharpPath,framesDir,outPath]=process.argv.slice(2);
assert(sharpPath&&framesDir&&outPath,'Usage: node encode-visual-review.mjs <sharp dist/index.mjs> <frames folder> <output.gif>');
const sharp=(await import(pathToFileURL(resolve(sharpPath)).href)).default;
const entries=JSON.parse(await readFile(join(framesDir,'timing.json'),'utf8'));
assert(entries.length>=14&&entries.length<=155);
const files=entries.map(({name})=>{assert(/^\d{3}\.jpg$/.test(name));return resolve(framesDir,name);});
const delay=entries.map(({ms})=>{assert(Number.isFinite(ms));return Math.round(Math.max(33,Math.min(1200,ms))/10)*10;});
sharp.concurrency(2);
const buf=await sharp(files,{join:{animated:true},limitInputPixels:1024*640*155})
 .gif({loop:0,delay,colours:128,effort:3,dither:0,interFrameMaxError:3,interPaletteMaxError:3}).toBuffer();
assert(buf.length>100&&buf.length<5*1024*1024);
const meta=await sharp(buf,{animated:true}).metadata();
assert(meta.pages>=14&&meta.pageHeight<=640&&meta.width<=1024);
const duration=meta.delay.reduce((n,ms)=>n+ms,0);
assert(duration>=3000&&duration<=9500);
await writeFile(outPath,buf);
console.log({path:resolve(outPath),frames:meta.pages,width:meta.width,height:meta.pageHeight,durationMs:duration,bytes:buf.length});

