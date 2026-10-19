import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import React from 'react';
import ts from 'typescript';

// Exercise the real component's confirmation flow without deleting user files.
const source = fs.readFileSync(new URL('../src/MusicSongs.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('MusicSongs.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const context = {React, t: text => text, locale: () => 'en', useEffect() {}, useContext: () => new Set()};
for (const statement of parsed.statements) {
  if (!ts.isImportDeclaration(statement)) continue;
  for (const binding of statement.importClause?.namedBindings?.elements || []) {
    context[binding.name.text] ??= () => null;
  }
}
const states = [];
let cursor = 0;
context.useState = initial => {
  const index = cursor++;
  if (index >= states.length) states.push(initial);
  return [states[index], value => {states[index] = typeof value === 'function' ? value(states[index]) : value;}];
};
const code = ts.transpileModule(source.replace(/^import .*;\r?$/gm, '').replace(/\bexport /g, ''), {
  compilerOptions: {jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022},
}).outputText;
vm.createContext(context);
vm.runInContext(code, context);
const job = {id: 'batch', service: 'music', status: 'succeeded', created: 1, request: {},
  result: {files: [{title: 'First song', url: '/first'}, {title: 'Second song', url: '/second'}]}};
let calls = 0;
let fail = false;
let finish;
const playbackCalls = [];
const props = {jobs: [job], workspace: '', online: true, disabled: false,
  media: async (...args) => {playbackCalls.push(args);},
  remove: async (value,index) => {assert.equal(value, job); assert.equal(index, 0); calls++; if (fail) throw new Error('Folder is locked'); await new Promise(resolve => {finish = resolve;});}};
function render() {cursor = 0; return context.MusicSongs(props);}
function find(node, predicate) {
  if (!node || typeof node !== 'object') return;
  if (predicate(node)) return node;
  for (const child of React.Children.toArray(node.props?.children)) {
    const found = find(child, predicate);
    if (found) return found;
  }
}
const menu = tree => find(tree, node => node.props?.className === 'button light song-trash');
const dialog = tree => find(tree, node => node.type === context.Dialog);
const confirm = modal => find(modal.props.footer, node => node.props?.className === 'button light song-delete-confirm');
const cancel = modal => find(modal.props.footer, node => node.props?.autoFocus);

const card = find(render(), node => node.type === 'article');
card.props.onClick({currentTarget:{contains:()=>true},target:{closest:()=>null}});
let details = find(render(), node => node.type === context.SongDetails);
assert.equal(details.props.index, 0);
assert.equal(details.props.title, 'First song');
details.props.onClose();
card.props.onClick({currentTarget:{contains:()=>true},target:{closest:selector=>selector==='[data-select-song]'?null:({})}});
assert.equal(find(render(), node => node.type === context.SongDetails), undefined, 'Buttons must not select the card');
card.props.onClick({currentTarget:{contains:()=>false},target:{}});
assert.equal(find(render(), node => node.type === context.SongDetails), undefined, 'Portal menus must not select the card');

const play = find(card, node => node.props?.['data-select-song'] === true);
await play.props.onClick();
card.props.onClick({currentTarget:{contains:()=>true},target:{closest:selector=>selector==='[data-select-song]'?play:null}});
details = find(render(), node => node.type === context.SongDetails);
assert.equal(details.props.title, 'First song', 'Playback selects the matching card through its bubbled click');
assert.equal(playbackCalls[0][0], '/first');
assert.equal(playbackCalls[0][2], false);
assert.equal(playbackCalls[0][3][0].url, '/first');
details.props.onClose();

menu(render()).props.onClick();
assert.equal(calls, 0, 'Opening confirmation must not delete');
let modal = dialog(render());
assert.ok(modal);
assert.ok(find(modal, node => node.type === 'strong' && node.props.children === 'First song'));
assert.equal(find(modal, node => node.type === 'strong' && node.props.children === 'Second song'), undefined);
cancel(modal).props.onClick();
assert.equal(calls, 0);
assert.equal(dialog(render()), undefined);

menu(render()).props.onClick();
fail = true;
await confirm(dialog(render())).props.onClick();
modal = dialog(render());
assert.ok(find(modal, node => node.props?.role === 'alert' && node.props.children.includes('Folder is locked')));
assert.equal(calls, 1);

fail = false;
const pending = confirm(modal).props.onClick();
modal = dialog(render());
assert.equal(confirm(modal).props.disabled, true);
assert.equal(cancel(modal).props.disabled, true);
await confirm(modal).props.onClick();
modal.props.onClose();
assert.ok(dialog(render()), 'Dialog stays open while deletion runs');
assert.equal(calls, 2, 'A second confirmation must not submit another deletion');
finish();
await pending;
assert.equal(dialog(render()), undefined);
job.deleted_indices = [0];
assert.equal(find(render(), node => node.type === context.SongTitle && node.props.title === 'First song'), undefined);
assert.ok(find(render(), node => node.type === context.SongTitle && node.props.title === 'Second song'));
console.log('Verified: card selection, confirmation, cancellation, single-song deletion, failure/retry, and duplicate prevention.');
