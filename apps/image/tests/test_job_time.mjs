import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {createRequire} from 'node:module';
const source=readFileSync(new URL('../src/JobTime.tsx',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const exports={};
new Function('exports','require',code)(exports,createRequire(import.meta.url));
const {elapsedLabel}=exports;
const job={created:100,status:'queued'};
assert.equal(elapsedLabel(job,130),'排队 00:30');
Object.assign(job,{started_at:130,status:'running'});
assert.equal(elapsedLabel(job,190),'已用 01:00');
assert.equal(elapsedLabel(job,191),'已用 01:01');
for(const status of ['completed','failed','cancelled']){
 assert.equal(elapsedLabel({...job,status,finished_at:3791},9999),'用时 01:01:01');
}
assert.equal(elapsedLabel({status:'failed',created:123},500),'');
