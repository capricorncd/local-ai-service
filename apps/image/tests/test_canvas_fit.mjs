import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const source=readFileSync(new URL('../src/project.ts',import.meta.url),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const {emptyProject,fitCanvasToBackground,parseProject}=await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'));
const bg=(width,height)=>({id:'bg',name:'Background',source:'data:image/png;base64,AAAA',width,height,x:100,y:60,scale:.5,opacity:1,visible:true,locked:true,reference:true});
assert.throws(()=>fitCanvasToBackground(emptyProject()),/BG/);
for(const [width,height] of [[1344,768],[1920,1080],[4000,3000],[3000,4000],[20000,1],[1,20000],[100,100],[2048,2048],[1001,751]]){
  const original={...emptyProject(),layers:[bg(width,height),{...bg(500,400),id:'foreground'}],mask:'data:image/png;base64,AAAA'};
  const next=fitCanvasToBackground(original),layer=next.layers[0];
  assert.doesNotThrow(()=>parseProject(next));
  assert.ok(layer.x>=0&&layer.y>=0);
  assert.ok(layer.x+layer.width*layer.scale<=next.width+.5);
  assert.ok(layer.y+layer.height*layer.scale<=next.height+.5);
  assert.equal(next.layers[1],original.layers[1]);
  assert.equal(next.mask,null);
  assert.equal(original.layers[0].x,100);
  assert.equal(original.width,1024);
  assert.equal(layer.locked,true);
  const again=fitCanvasToBackground({...next,mask:'data:image/png;base64,AAAA'});
  assert.equal(again.mask,'data:image/png;base64,AAAA');
}
const exact=fitCanvasToBackground({...emptyProject(),layers:[bg(1344,768)]});
assert.deepEqual([exact.width,exact.height,exact.layers[0].scale,exact.layers[0].x,exact.layers[0].y],[1344,768,1,0,0]);
console.log('Canvas BG fit: native size, alignment, limits, containment, mask and layer preservation passed');
