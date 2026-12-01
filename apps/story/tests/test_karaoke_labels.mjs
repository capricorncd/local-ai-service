import assert from 'node:assert/strict';
import {build} from 'esbuild';import {rm} from 'node:fs/promises';
const out=new URL('./.karaoke-labels-test.mjs',import.meta.url);
await build({entryPoints:['apps/story/src/karaokeLabels.ts'],outfile:out.pathname.replace(/^\/([A-Za-z]:)/,'$1'),bundle:true,format:'esm',platform:'node'});
try{const{vocalPartsLabel,vocalDeliveryLabel}=await import(out.href);const base={text:'歌词',start_ms:0,end_ms:1000};
assert.equal(vocalPartsLabel({...base,vocal_parts:['male']}),'男声');assert.equal(vocalPartsLabel({...base,vocal_parts:['female']}),'女声');assert.equal(vocalPartsLabel({...base,vocal_parts:['chorus']}),'合唱');
assert.equal(vocalPartsLabel({...base,vocal_parts:['male','female','male']}),'男声＋女声');assert.equal(vocalPartsLabel(base),'声部未标注');assert.equal(vocalDeliveryLabel({...base,vocal_delivery:'sung'}),'唱');assert.equal(vocalDeliveryLabel({...base,vocal_delivery:'spoken'}),'说');assert.equal(vocalDeliveryLabel(base),'唱说未标注');assert.equal(vocalDeliveryLabel({...base,vocal_delivery:'whisper'}),'whisper');
console.log('PASS: stored male/female/chorus, sung/spoken, mixed parts and missing/unknown labels.');}finally{await rm(out,{force:true});}
