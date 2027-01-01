import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileKind,collectListedFiles,matchListedFiles,isListedPath} from '../ui-r13/workspace-explorer.mjs';
const file=path=>({name:path.split('/').at(-1),path,directory:false});
const dir=path=>({...file(path),directory:true});
const listed=(children,extra={})=>({children,...extra});
test('original format families cover the editor languages and common build files',()=>{
 for(const [name,kind] of Object.entries({'Main.cs':'csharp','App.xaml':'xml','project.csproj':'xml','main.ts':'ts','main.js':'js','main.rs':'rust','main.py':'python','go.mod':'text','main.go':'go','query.sql':'sql','script.lua':'lua','native.cxx':'cpp','main.rb':'ruby','main.swift':'swift','Containerfile':'container','Dockerfile':'container','package.json':'package','appsettings.json':'json','README.md':'markdown','config.toml':'config','constructor':'text','__proto__':'text'}))assert.equal(fileKind(name),kind,name);
});
test('quick index only traverses known cached listings, including collapsed folders',()=>{
 const dirs=new Map([['.',listed([dir('src'),dir('cold'),file('README.md')])],['src',listed([dir('src/deep'),file('src/Main.cs')],{expanded:false})],['src/deep',listed([file('src/deep/Example.cs')],{expanded:false})],['stale',listed([file('stale/old.cs')])]]);
 const index=collectListedFiles(dirs);assert.equal(index.partial,true);assert.deepEqual(index.rows.map(r=>r.path),['src/deep/Example.cs','src/Main.cs','README.md']);
 assert.equal(isListedPath('src/deep/Example.cs',dirs),true);assert.equal(isListedPath('src/deep',dirs,true),true);assert.equal(isListedPath('cold/hidden.cs',dirs),false);assert.equal(isListedPath('stale/old.cs',dirs),false);
 assert.equal(matchListedFiles(index.rows,'src main.cs').rows[0].path,'src/Main.cs');assert.equal(matchListedFiles(index.rows,'cold').total,0);
 dirs.get('src').error=true;assert.deepEqual(collectListedFiles(dirs).rows.map(r=>r.path),['README.md']);
 assert.equal(isListedPath('src/Main.cs',dirs),false);assert.equal(collectListedFiles(dirs,1).partial,true);
});
