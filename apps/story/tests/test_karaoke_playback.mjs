import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {rm} from 'node:fs/promises';
import {pathToFileURL,fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const out=new URL('./.karaoke-playback-test.mjs',import.meta.url);
await build({stdin:{contents:"export * from './karaokePlayback'; export * from './KaraokeCaption';",resolveDir:fileURLToPath(new URL('../src/',import.meta.url)),loader:'tsx'},outfile:fileURLToPath(out),bundle:true,format:'esm',platform:'node',packages:'external',jsx:'automatic'});
try{
 const {activeLyricLines,lyricSegments,lyricProgress,KaraokeCaption}=await import(out.href);
 const line={text:'Carry the lantern, steady and low.',start_ms:0,end_ms:3000,words:[
  {text:' Carry',start_ms:0,end_ms:500},{text:' the',start_ms:600,end_ms:900},
  {text:' lantern,',start_ms:1000,end_ms:1500},{text:' steady',start_ms:null,end_ms:null},
  {text:' and',start_ms:2200,end_ms:2500},{text:' low.',start_ms:2500,end_ms:3000}]};
 const parts=lyricSegments(line);assert.equal(parts.map(p=>p.text).join(''),line.text);
 assert.equal(lyricProgress(parts[0],.25),50);assert.equal(lyricProgress(parts[0],1),100);
 const lantern=parts.find(p=>p.text==='lantern,');assert.equal(lyricProgress(lantern,.5),0);assert.equal(lyricProgress(lantern,1.25),50);
 const unknown=parts.find(p=>p.text==='steady');assert.equal(unknown.start_ms,null);assert.equal(lyricProgress(unknown,2),0);
 assert.deepEqual(lyricSegments({...line,words:[]}),[{text:line.text,start_ms:null,end_ms:null}]);
 assert.deepEqual(lyricSegments({...line,words:[{text:'wrong token',start_ms:0,end_ms:5}]}),[{text:line.text,start_ms:null,end_ms:null}]);
 const jp={text:'灯を残していく。',start_ms:4000,end_ms:6000,words:[{text:'灯',start_ms:4000,end_ms:4500},{text:'を',start_ms:4500,end_ms:4700},{text:'残していく',start_ms:4700,end_ms:5900}]};
 assert.equal(lyricSegments(jp).map(p=>p.text).join(''),jp.text,'do not insert spaces or lose punctuation');
 const plan={karaoke:{lines:[line,{...line,start_ms:7000,end_ms:10000},jp]}};
 assert.equal(activeLyricLines(plan,0)[0],line);assert.equal(activeLyricLines(plan,3).length,0);assert.equal(activeLyricLines(plan,6.5).length,0);
 assert.equal(activeLyricLines(plan,7)[0],plan.karaoke.lines[1]);assert.equal(activeLyricLines(plan,NaN).length,0);
 assert.equal(activeLyricLines({karaoke:null},1).length,0);
 const html=renderToStaticMarkup(React.createElement(KaraokeCaption,{lines:[line],time:.25}));
 assert.match(html,/aria-label="Karaoke字幕"/);assert.match(html,/--sb-karaoke-progress:50%/);
 const rewind=renderToStaticMarkup(React.createElement(KaraokeCaption,{lines:[line],time:0}));
 assert.match(rewind,/--sb-karaoke-progress:0%/);
 assert.equal(renderToStaticMarkup(React.createElement(KaraokeCaption,{lines:[],time:4})), '');
 console.log('PASS: saved word timing, exact lyric text, punctuation, unknown timing, repeated lines, gaps, progressive highlight and seek-back.');
}finally{await rm(out,{force:true});}
