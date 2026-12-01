import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';
const source=fs.readFileSync(new URL('../src/mobileLyricTiming.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {mobileLyricLines,lyricTextLines,activeMobileLyric}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
assert.deepEqual(lyricTextLines('[Verse]\n原文\n\n[Chorus]\nAgain\nAgain'),['原文','Again','Again']);
const rows=mobileLyricLines({lyrics:'[offset:100]\n[00:01.00]First\n[00:02.00]\n[00:03.500][00:05.00]Again',lines:[],translations:[]},8);
assert.deepEqual(rows,[{text:'First',start_ms:900,end_ms:1900},{text:'Again',start_ms:3400,end_ms:4900},{text:'Again',start_ms:4900,end_ms:8000}]);
assert.equal(activeMobileLyric(rows,0),-1);
assert.equal(activeMobileLyric(rows,1000),0);
assert.equal(activeMobileLyric(rows,2000),-1); // Explicit LRC end markers preserve interludes.
assert.equal(activeMobileLyric(rows,5000),2);
assert.equal(activeMobileLyric(rows,8000),-1);
const plain=mobileLyricLines({lyrics:'One\nTwo',lines:[],translations:[]},100);
assert.ok(plain.every(row=>row.start_ms===null)); // Never invent timing from duration.
const aligned=[{text:'Recognized original',start_ms:100,end_ms:500},{text:'Unknown timing',start_ms:null,end_ms:null}];
assert.deepEqual(mobileLyricLines({lyrics:'Other input',lines:aligned,translations:[]},2),aligned);
assert.equal(activeMobileLyric(aligned,250),0);
assert.equal(activeMobileLyric(aligned,700),-1);
console.log('Lyric timing passed: aligned timestamps, unknown timing, LRC offsets/repeated timestamps/end markers, interludes and plain-text fallback.');
