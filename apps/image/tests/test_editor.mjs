import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const url=path=>'data:text/javascript;base64,'+Buffer.from(ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString('base64');
const projectUrl=url('../src/project.ts'),project=await import(projectUrl);
const rasterUrl=url('../src/rasterTools.ts');
const raster=await import('data:text/javascript;base64,'+Buffer.from(Buffer.from(rasterUrl.split(',')[1],'base64').toString().replace("'./project'",JSON.stringify(projectUrl))).toString('base64'));
const exportUrl=url('../src/imageExport.ts');
const exporter=await import('data:text/javascript;base64,'+Buffer.from(Buffer.from(exportUrl.split(',')[1],'base64').toString().replace("'./project'",JSON.stringify(projectUrl))).toString('base64'));
const exporterModule='data:text/javascript;base64,'+Buffer.from(Buffer.from(exportUrl.split(',')[1],'base64').toString().replace("'./project'",JSON.stringify(projectUrl))).toString('base64');
const localUrl=url('../src/localRepair.ts'),local=await import('data:text/javascript;base64,'+Buffer.from(Buffer.from(localUrl.split(',')[1],'base64').toString().replaceAll("'./project'",JSON.stringify(projectUrl)).replace("'./imageExport'",JSON.stringify(exporterModule))).toString('base64'));
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const layer={id:'a',name:'A',source:image,width:1001,height:751,x:20,y:30,scale:1,opacity:.6,visible:true,locked:false,reference:true};
const p={...project.emptyProject(),layers:[layer],active:'a'};
assert.deepEqual([p.lora,p.lora_strength],['',0.8]);
const legacy={...p};delete legacy.lora;delete legacy.lora_strength;
assert.deepEqual([project.parseProject(legacy).lora,project.parseProject(legacy).lora_strength],['',0.8]);
assert.throws(()=>project.parseProject({...p,lora_strength:3}),/LoRA/);
const native=project.fitDocumentToBackground(p);assert.deepEqual([native.width,native.height,native.layers[0].scale],[1001,751,1]);assert.doesNotThrow(()=>project.parseProject(native));assert.equal(p.width,1024);
for(const [w,h] of [[1,20000],[20000,1],[4000,3000],[3840,2160],[1001,751]]){const size=project.inferenceSize(w,h);assert.ok(size.width>=256&&size.height>=256&&size.width<=2048&&size.height<=2048&&size.width*size.height<=2097152);assert.equal(size.width%32,0);assert.equal(size.height%32,0);}
assert.equal(project.validCanvas(5000,5000),false);assert.throws(()=>project.parseProject({...p,width:20001}),/画布/);
const transformed={...layer,rotation:90,scaleY:2,blend:'multiply',filters:{...project.defaultFilters,blur:4},text:{content:'中文\nLogo',fontFamily:'Arial',fontSize:48,color:'#123456',bold:true,italic:false,underline:true,align:'center',lineHeight:1.4},originalSource:image,maskSource:image};
assert.doesNotThrow(()=>project.parseProject({...p,layers:[transformed]}));
for(const bad of [{rotation:NaN},{scaleY:0},{blend:'invalid'},{filters:{...project.defaultFilters,blur:100}},{text:{...transformed.text,fontSize:0}},{maskSource:'invalid'}])assert.throws(()=>project.parseProject({...p,layers:[{...transformed,...bad}]}));
const crop=raster.cropDocument(p,{x:30,y:40,width:100,height:50});assert.deepEqual([crop.width,crop.height,crop.layers[0].x,crop.layers[0].y],[100,50,-10,-10]);assert.equal(crop.layers[0].source,layer.source);assert.equal(crop.mask,null);
assert.deepEqual(raster.selectionRect({x:90,y:80},{x:-5,y:10},100,100),{x:0,y:10,width:90,height:70});
const center={x:transformed.x+transformed.width*transformed.scale/2,y:transformed.y+transformed.height*transformed.scaleY/2};assert.ok(project.hitLayer(transformed,center.x,center.y));assert.deepEqual(raster.layerPoint(transformed,center),{x:500.5,y:375.5});
const record={schema_version:1,generation_prompt:'exact 中文 prompt',generation_prompt_status:'exact',setting_description:'角色描述',consistency_constraints:['same hair']};
const blob=new Blob([Buffer.from(image.split(',')[1],'base64')],{type:'image/png'}),png=await exporter.embedPngMetadata(blob,record);assert.deepEqual(JSON.parse((await exporter.readPngMetadata(new Uint8Array(await png.arrayBuffer()))).ImageAssetMetadata),record);
const firstMetadata=await exporter.readPngMetadata(new Uint8Array(await png.arrayBuffer()));
assert.equal(firstMetadata.Description,record.setting_description);assert.equal(firstMetadata.GenerationPrompt,record.generation_prompt);
const updatedRecord={...record,setting_description:'更新后的实际画面描述'};
const updatedPng=await exporter.embedPngMetadata(png,updatedRecord),updatedMetadata=await exporter.readPngMetadata(new Uint8Array(await updatedPng.arrayBuffer()));
assert.equal(updatedMetadata.Description,updatedRecord.setting_description);
assert.equal(updatedMetadata.GenerationPrompt,record.generation_prompt);
assert.deepEqual(JSON.parse(updatedMetadata.ImageAssetMetadata),updatedRecord);
const unknownPng=await exporter.embedPngMetadata(updatedPng,{...updatedRecord,generation_prompt:null,generation_prompt_status:'unavailable',generation_prompt_source:'manual edit'});
assert.match((await exporter.readPngMetadata(new Uint8Array(await unknownPng.arrayBuffer()))).GenerationPrompt,/^\[UNAVAILABLE\]/);
// Minimal JPEG codestream fixture: metadata insertion must never touch the source bytes.
const jpeg=new Blob([new Uint8Array([255,216,255,218,0,2,5,6,255,217])]),out=new Uint8Array(await (await exporter.embedJpegMetadata(jpeg,record)).arrayBuffer());assert.ok(new TextDecoder().decode(out).includes('exact 中文 prompt'));assert.deepEqual([...out.slice(-8)],[255,218,0,2,5,6,255,217]);
await assert.rejects(()=>exporter.embedJpegMetadata(jpeg,{notes:'x'.repeat(70000)}),/PNG/);
for(const bounds of [{x:400,y:500,width:300,height:200},{x:0,y:0,width:4000,height:3000},{x:0,y:0,width:1,height:20000}]){
 const width=Math.max(4000,bounds.x+bounds.width),height=bounds.height===20000?20000:3000,tiles=local.planRepair(bounds,width,height);
 assert.equal(tiles.reduce((sum,t)=>sum+t.core.width*t.core.height,0),bounds.width*bounds.height);
 for(const t of tiles){assert.equal(t.width%32,0);assert.equal(t.height%32,0);assert.ok(t.width<=2048&&t.height<=2048&&t.width*t.height<=2097152);assert.ok(t.width>=t.region.width&&t.height>=t.region.height);assert.ok(t.region.x<=t.core.x&&t.region.y<=t.core.y);}
 if(bounds.width===300){assert.equal(tiles.length,1);assert.ok(tiles[0].width<4000);}
}
console.log('Editor contracts: native canvas, inference limits, transforms, editable text, filters, crop, masks, PNG/JPEG metadata passed');
