import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import ts from 'typescript';

// Run the actual reuse handler and submit the filled form without model inference.
const source = fs.readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
function extract(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start);
  return ts.transpileModule(source.slice(start, end), {
    compilerOptions: {target: ts.ScriptTarget.ES2022},
  }).outputText;
}
const code = extract('async function reuseSong(', 'async function trashMusicSong(')
  + extract('async function generateMusic()', 'async function act(');
const cases = [
  {request: {seed: 42}, files: [{seed: 1234}], index: 0, expected: 1234},
  {request: {seed: 42}, files: [{seed: 1234}, {seed: 5678}], index: 1, expected: 5678},
  {request: {seed: 42}, files: [{seed: 0}], index: 0, expected: 0},
  {request: {}, files: [{seed: 999}], index: 0, expected: 999},
  {request: {seed: 100}, files: [{}, {}], index: 1, expected: 101},
  {request: {}, files: [{}], index: 0, expected: 42},
  {request: {seed: 'invalid'}, files: [{}], index: 0, expected: 42},
  {request: {seed: 100}, files: [{seed: -1}], index: 0, expected: 100},
  {request: {seed: 100}, files: [{seed: 4294967295}], index: 0, expected: 4294967294},
];
for (const test of cases) {
  const calls = [];
  const context = {
    musicWorkspace: '', usingReference: false, musicSeed: 777, busy: '',
    musicStyleRef: {current: null}, lyricsRef: {current: null},
    api: async (path, options) => {calls.push({path, options}); return [];},
    setJobs() {}, notify() {}, t: text => text,
  };
  for (const [setter, field] of Object.entries({
    setBusy: 'busy', setMusicTab: 'musicTab', setMusicReference: 'musicReference',
    setSongTitle: 'songTitle', setLyrics: 'lyrics', setStyle: 'style',
    setVocalGender: 'vocalGender', setMusicMinutes: 'musicMinutes',
    setCount: 'count', setMusicSeed: 'musicSeed', setMode: 'mode',
    setGenerateScore: 'generateScore', setLora: 'lora',
    setVariation: 'variation', setVariationAbc: 'variationAbc',
  })) context[setter] = value => {context[field] = value;};
  vm.createContext(context);
  vm.runInContext(code, context);
  await context.reuseSong({id: 'original', request: test.request, result: {files: test.files}}, test.index, 'Song', 'reuse');
  assert.equal(context.musicSeed, test.expected);
  assert.equal(context.busy, '');
  await context.generateMusic();
  assert.equal(calls[0].path, '/v1/music/generate?wait=false');
  assert.equal(JSON.parse(calls[0].options.body).seed, test.expected);
}
console.log(`Song parameter reuse restores and submits the correct seed (${cases.length} cases).`);
