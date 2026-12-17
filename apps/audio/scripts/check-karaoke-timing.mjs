import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source=fs.readFileSync(new URL('../src/karaokeTiming.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {wordGlyphs,toggleWordBoundary,setLineStart,shiftLine,retimeLine,anchorWordBounds,lineTimingIssues,correctLineOverlaps,fillMissingWordTimes,playbackWords,stageLineIndex,lastLineAtPlayhead}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
const line={text:'お茶も入',start_ms:23629,end_ms:25190,words:[
 {text:'お',start_ms:23629,end_ms:24145,needs_review:false},
 {text:'茶',start_ms:24159,end_ms:24632,needs_review:true},
 {text:'も',start_ms:24632,end_ms:24772},
 {text:'入',start_ms:24772,end_ms:25190},
]};
const original=structuredClone(line);
const phrase='  e\u0301👩‍🎤　夜 _ ';
assert.deepEqual(wordGlyphs(phrase),['  e\u0301','👩‍🎤','　夜',' _ ']);
const oneWord={text:phrase,start_ms:1590,end_ms:1992,needs_review:false};
const rest={text:'风',start_ms:2120,end_ms:2400,needs_review:false};
const split=toggleWordBoundary([oneWord,rest],0,2);
assert.deepEqual(split.map(w=>[w.text,w.start_ms,w.end_ms]),[['  e\u0301👩‍🎤',1590,1791],['　夜 _ ',1791,1992],['风',2120,2400]]);
assert.equal(split[2],rest);
assert.equal(toggleWordBoundary(split,0,2)[0].text,phrase,'Separators never enter lyric text or delete a literal underscore');
const merged=toggleWordBoundary(split,1,2);
assert.deepEqual([merged[1].text,merged[1].start_ms,merged[1].end_ms],['　夜 _ 风',1791,2400]);
assert.deepEqual(toggleWordBoundary([{...oneWord,start_ms:null,end_ms:null}],0,1).map(w=>[w.start_ms,w.end_ms]),[[null,null],[null,null]]);
const tiny=[{...oneWord,end_ms:1591}];
assert.equal(toggleWordBoundary(tiny,0,2),tiny,'Do not create zero-duration words');
for(const delta of [-1000,-200,-100,0,100,200,500,3000]){
 const shifted=shiftLine(line,delta);
 assert.equal(shifted.start_ms,line.start_ms+delta);
 assert.equal(shifted.end_ms,line.end_ms+delta);
 assert.deepEqual(shifted.words,line.words.map(word=>({...word,start_ms:word.start_ms+delta,end_ms:word.end_ms+delta})));
 assert.deepEqual(shiftLine(shifted,-delta),line,'Moving back restores exact word timings, gaps and flags');
}
assert.deepEqual(line,original,'The saved source is not mutated');
const partial={...line,words:[line.words[0],{text:'?',start_ms:null,end_ms:24632,needs_review:true},{text:'unknown',start_ms:null,end_ms:null}]};
assert.deepEqual(setLineStart(partial,23729).words,[{...line.words[0],start_ms:23729,end_ms:24245},{text:'?',start_ms:null,end_ms:24732,needs_review:true},{text:'unknown',start_ms:null,end_ms:null}]);
for(const delta of [-500,100]){
 const moved=setLineStart(line,line.start_ms+delta);
 assert.equal(moved.end_ms,line.end_ms);
 assert.deepEqual(moved.words.map(w=>[w.start_ms,w.end_ms]),line.words.map((w,i)=>[w.start_ms+delta,i===line.words.length-1?line.end_ms:w.end_ms+delta]));
}
const openLine={...line,end_ms:null};
assert.deepEqual(setLineStart(openLine,line.start_ms+100),shiftLine(openLine,100));
assert.deepEqual(setLineStart({...line,start_ms:null},line.start_ms),line);
const compressed=setLineStart(line,line.end_ms-4);
assert.deepEqual(compressed.words.map(w=>w.end_ms-w.start_ms),[1,1,1,1]);
assert.equal(compressed.words.at(-1).end_ms,line.end_ms);
const gap={...line,words:line.words.map((w,i)=>i===1?{...w,start_ms:null,end_ms:null}:w)};
const fitted=setLineStart(gap,line.end_ms-100);
assert.deepEqual(fitted.words[1],gap.words[1]);
assert.equal(lineTimingIssues({duration_ms:30000,lines:[fitted]}).size,0);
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
const token=(text,start_ms,end_ms)=>({text,start_ms,end_ms,needs_review:start_ms===null});
const missingLead={start_ms:114655,end_ms:115315,words:[
 token('う',null,null),token('し',114655,115055),token('ろ',115055,115315)
]};
const ranges=row=>playbackWords(row).map(w=>[w.text,w.start_ms,w.end_ms]);
assert.deepEqual(ranges(missingLead),[['う',114655,114855],['し',114855,115055],['ろ',115055,115315]]);
assert.equal(missingLead.words[0].start_ms,null);
assert.equal(missingLead.words[1].start_ms,114655);
const gaps={start_ms:0,end_ms:800,words:[
 token('a',null,null),token('b',100,200),token('cd',200,200),token('e',400,600),token('f',null,null)
]};
assert.deepEqual(ranges(gaps),[['a',0,100],['b',100,200],['cd',200,400],['e',400,600],['f',600,800]]);
const savedRanges=row=>fillMissingWordTimes(row).words.map(w=>[w.text,w.start_ms,w.end_ms]);
const missingRun={start_ms:1000,end_ms:2600,words:[
 token('a',0,0),token('BC',null,null),token('d',0,0),token('e',2000,2400),token('f',2400,2600)
]};
assert.deepEqual(savedRanges(missingRun),[['a',1000,1333],['BC',1333,1667],['d',1667,2000],['e',2000,2400],['f',2400,2600]]);
const repaired=fillMissingWordTimes(missingRun);
assert.equal(repaired.words[3],missingRun.words[3]);
assert.equal(repaired.words[0].needs_review,true);
assert.equal(fillMissingWordTimes(repaired),repaired);
assert.equal(fillMissingWordTimes(cleared),cleared);
assert.deepEqual(savedRanges({start_ms:0,end_ms:900,words:[token('A',0,0),token('bb',0,0)]}),[['A',0,450],['bb',450,900]]);
const partialBounds={start_ms:0,end_ms:1000,words:[token('a',0,100),token('b',0,400),token('c',500,null),token('d',800,1000)]};
assert.deepEqual(savedRanges(partialBounds),[['a',0,100],['b',100,400],['c',500,800],['d',800,1000]]);
const openEnd={start_ms:100,end_ms:null,words:[token('a',100,300),token('b',null,null)]};
assert.deepEqual(savedRanges(openEnd),[['a',100,300],['b',null,null]]);
assert.deepEqual(retimeLine(openEnd,100,1000).words.map(w=>w.end_ms),[300,1000]);
assert.deepEqual(setLineStart({...missingRun,start_ms:null},1000).words,repaired.words);
const bothSides={start_ms:0,end_ms:600,words:[token('a',null,null),token('b',0,600),token('c',null,null)]};
assert.deepEqual(ranges(bothSides),[['a',0,200],['b',200,400],['c',400,600]]);
const adjacent={start_ms:0,end_ms:600,words:[token('a',0,200),token('b',null,null),token('c',200,600)]};
assert.deepEqual(ranges(adjacent),[['a',0,200],['b',200,400],['c',400,600]]);
assert.equal(playbackWords({...missingLead,start_ms:null}),missingLead.words);
assert.equal(playbackWords(line),line.words);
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
