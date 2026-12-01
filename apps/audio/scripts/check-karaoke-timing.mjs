import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source=fs.readFileSync(new URL('../src/karaokeTiming.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {shiftLineStart,retimeLine,anchorWordBounds,lineTimingIssues,correctLineOverlaps,playbackWords,stageLineIndex,lastLineAtPlayhead}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
const line={text:'お茶も入',start_ms:23629,end_ms:25190,words:[
 {text:'お',start_ms:23629,end_ms:24145,needs_review:false},
 {text:'茶',start_ms:24159,end_ms:24632,needs_review:true},
 {text:'も',start_ms:24632,end_ms:24772},
 {text:'入',start_ms:24772,end_ms:25190},
]};
const original=structuredClone(line);
for(const delta of [-1000,-200,-100,0,100,200,500,3000]){
 const shifted=shiftLineStart(line,line.start_ms+delta);
 assert.equal(shifted.start_ms,line.start_ms+delta);
 assert.equal(shifted.end_ms,line.end_ms+delta);
 assert.deepEqual(shifted.words,line.words.map(word=>({...word,start_ms:word.start_ms+delta,end_ms:word.end_ms+delta})));
 assert.deepEqual(shiftLineStart(shifted,line.start_ms),line,'Moving back restores exact word timings, gaps and flags');
}
assert.deepEqual(line,original,'The saved source is not mutated');
const partial={...line,words:[line.words[0],{text:'?',start_ms:null,end_ms:24632,needs_review:true},{text:'unknown',start_ms:null,end_ms:null}]};
assert.deepEqual(shiftLineStart(partial,23729).words,[{...line.words[0],start_ms:23729,end_ms:24245},{text:'?',start_ms:null,end_ms:24732,needs_review:true},{text:'unknown',start_ms:null,end_ms:null}]);
const resized=retimeLine(line,line.start_ms,line.start_ms+(line.end_ms-line.start_ms)*2);
assert.equal(resized.words[0].end_ms,line.start_ms+(line.words[0].end_ms-line.start_ms)*2,'End changes retain proportional retiming');
console.log('Karaoke timing passed: exact shifts in either direction, preserved word durations/gaps/unknown times/review flags, immutable source and end-only scaling.');

const cropped={...line,start_ms:23000,end_ms:26000};
const anchored=anchorWordBounds(cropped);
assert.equal(anchored.words[0].start_ms,23000);assert.equal(anchored.words.at(-1).end_ms,26000);
const cleared={...line,words:line.words.map(w=>({...w,start_ms:null,end_ms:null}))};
const uniform=playbackWords(cleared);
assert.equal(uniform.length,4);assert.equal(uniform[0].start_ms,line.start_ms);assert.equal(uniform.at(-1).end_ms,line.end_ms);
assert.ok(uniform.every(w=>Math.abs(w.end_ms-w.start_ms-(line.end_ms-line.start_ms)/4)<.001));
assert.ok(cleared.words.every(w=>w.start_ms===null&&w.end_ms===null),'Uniform playback does not write estimated alignment into the data');
const sequence={duration_ms:10000,lines:[{text:'a',start_ms:1000,end_ms:4000,words:[{text:'a',start_ms:1000,end_ms:4000}]},{text:'b',start_ms:3500,end_ms:5000,words:[{text:'b',start_ms:3500,end_ms:5000}]},{text:'c',start_ms:4800,end_ms:6000,words:[{text:'c',start_ms:4800,end_ms:6000}]}]};
assert.equal(lineTimingIssues(sequence).size,3);
const fixed=correctLineOverlaps(sequence);
assert.equal(lineTimingIssues(fixed).size,0);
assert.deepEqual(fixed.lines.map(l=>[l.start_ms,l.end_ms]),[[1000,3750],[3750,4900],[4900,6000]]);
assert.equal(sequence.lines[1].start_ms,3500,'Automatic correction is immutable and reversible');
assert.throws(()=>correctLineOverlaps({...sequence,duration_ms:5900}),/起止时间/);

const unfinished={...sequence,lines:sequence.lines.map(l=>({...l,end_ms:null}))};
assert.equal(lineTimingIssues(unfinished).size,0,'Missing ends are unfinished timing, not errors');
assert.deepEqual(anchorWordBounds(unfinished.lines[0]).words,sequence.lines[0].words,'Unsetting an end preserves known word alignment');
assert.deepEqual(correctLineOverlaps(unfinished),unfinished,'Auto-correction never fills unknown ends');
const mixed=structuredClone(sequence);mixed.lines[2]={text:'c',start_ms:6000,end_ms:null,words:[{text:'c',start_ms:6000,end_ms:7000}]};
const fixedMixed=correctLineOverlaps(mixed);
assert.equal(fixedMixed.lines[0].end_ms,3750);
assert.deepEqual(fixedMixed.lines[2],mixed.lines[2],'Unfinished rows stay untouched while other conflicts are corrected');
assert.equal(lineTimingIssues({...unfinished,lines:[{...unfinished.lines[0],start_ms:10000}]}).size,1,'An unknown end does not hide an out-of-range start');
assert.equal(lineTimingIssues({...unfinished,lines:[{...unfinished.lines[0],end_ms:500}]}).size,1,'An explicit reversed end remains invalid');

const shortGap=[{start_ms:1000,end_ms:2000},{start_ms:4999,end_ms:6000}];
assert.equal(stageLineIndex(shortGap,2000),0,'A gap below three seconds holds the previous lyric');
assert.equal(stageLineIndex(shortGap,4998),0);
assert.equal(stageLineIndex(shortGap,4999),1,'The next lyric activates exactly at its start');
assert.equal(stageLineIndex([{start_ms:1000,end_ms:2000},{start_ms:5000,end_ms:6000}],2000),-1,'Exactly three seconds remains an instrumental break');
assert.equal(stageLineIndex([{start_ms:1000,end_ms:2000},{start_ms:8000,end_ms:9000}],2001),-1,'The full gap length determines the break, not elapsed time');
assert.equal(stageLineIndex([{start_ms:2999,end_ms:4000}],0),0,'A short intro previews the first lyric');
assert.equal(stageLineIndex([{start_ms:3000,end_ms:4000}],0),-1);
assert.equal(stageLineIndex(shortGap,6000),-1,'The end of the final lyric retains playback-ended behavior');
assert.equal(lastLineAtPlayhead(shortGap,999),-1,'During the intro all timed lines are ahead');
assert.equal(lastLineAtPlayhead(shortGap,1000),0,'The new line is included at its exact start');
assert.equal(lastLineAtPlayhead(shortGap,4998),0,'In a gap the split is between the two lines');
assert.equal(lastLineAtPlayhead(shortGap,4999),1);
assert.equal(lastLineAtPlayhead(shortGap,6000),1,'In the outro all lines are before the playhead');
assert.equal(lastLineAtPlayhead(sequence.lines,3600),0,'Overlaps use the same first active line as the player');
assert.equal(lastLineAtPlayhead([{start_ms:null,end_ms:null},{start_ms:2000,end_ms:null}],2500),1,'An open-ended line is included once it starts');
