import {canvasBlob,renderLayers,type Project} from './project';

const encoder=new TextEncoder(),decoder=new TextDecoder();
const bytes=(s:string)=>encoder.encode(s);
const concat=(...parts:Uint8Array[])=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;};
function crc32(data:Uint8Array){let crc=0xffffffff;for(const byte of data){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function chunk(key:string,value:string){const body=concat(bytes('iTXt'),bytes(key+'\0\0\0\0\0'+value)),out=new Uint8Array(body.length+8),view=new DataView(out.buffer);view.setUint32(0,body.length-4);out.set(body,4);view.setUint32(out.length-4,crc32(body));return out;}
function pngChunks(data:Uint8Array){
  if(data.length<20||data[0]!==137||decoder.decode(data.slice(1,4))!=='PNG')throw Error('PNG 格式无效');
  const result:{type:string;body:Uint8Array;raw:Uint8Array}[]=[];let at=8;
  while(at+12<=data.length){const length=new DataView(data.buffer,data.byteOffset+at,4).getUint32(0),end=at+12+length;if(end>data.length)throw Error('PNG 数据不完整');result.push({type:decoder.decode(data.slice(at+4,at+8)),body:data.slice(at+8,end-4),raw:data.slice(at,end)});at=end;if(result.at(-1)?.type==='IEND')return result;}
  throw Error('PNG 缺少结束块');
}
async function inflate(data:Uint8Array){const stream=new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));const reader=stream.getReader();const parts:Uint8Array[]=[];let size=0;try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>1_000_000)throw Error('图片元数据超过 1 MB');parts.push(value);}}finally{await reader.cancel();}return concat(...parts);}
export async function readPngMetadata(data:Uint8Array){
  const records:Record<string,string>={};
  for(const {type,body} of pngChunks(data)){
    if(!['iTXt','tEXt','zTXt'].includes(type))continue;
    const zero=body.indexOf(0);if(zero<0)continue;const key=decoder.decode(body.slice(0,zero));
    if(!['ImageAssetMetadata','GenerationPrompt','Description','prompt','workflow'].includes(key))continue;
    let content=body.slice(zero+1);
    if(type==='iTXt'){const compressed=content[0];let at=2;for(let i=0;i<2;i++){const end=content.indexOf(0,at);if(end<0)throw Error('PNG 元数据无效');at=end+1;}content=content.slice(at);if(compressed)content=await inflate(content);}
    else if(type==='zTXt')content=await inflate(content.slice(1));
    if(content.length>1_000_000)throw Error('图片元数据超过 1 MB');
    records[key]=type==='tEXt'||type==='zTXt'?new TextDecoder('iso-8859-1').decode(content):decoder.decode(content);
  }
  return records;
}
export async function embedPngMetadata(blob:Blob,record:unknown){
  const original=new Uint8Array(await blob.arrayBuffer()),parts=pngChunks(original),json=JSON.stringify(record);
  const fields:Record<string,string>={ImageAssetMetadata:json};
  const values=record as Record<string,unknown>;
  if(typeof values.setting_description==='string'&&values.setting_description.trim())fields.Description=values.setting_description;
  if(typeof values.generation_prompt==='string'&&values.generation_prompt.trim())fields.GenerationPrompt=values.generation_prompt;
  else if(values.generation_prompt_status==='unavailable')fields.GenerationPrompt='[UNAVAILABLE] '+String(values.generation_prompt_source||'Original prompt unavailable');
  const result=concat(original.slice(0,8),...parts.flatMap(p=>{
    if(['iTXt','tEXt','zTXt'].includes(p.type)){const zero=p.body.indexOf(0),key=decoder.decode(p.body.slice(0,zero));if(key in fields)return [];}
    return p.type==='IEND'?[...Object.entries(fields).map(([key,value])=>chunk(key,value)),p.raw]:[p.raw];
  }));
  const verify=await readPngMetadata(result);if(verify.ImageAssetMetadata!==json)throw Error('图片元数据验证失败');
  for(const [key,value] of Object.entries(fields))if(verify[key]!==value)throw Error('图片描述或提示词回读验证失败');
  const oldPixels=concat(...parts.filter(p=>p.type==='IDAT').map(p=>p.raw)),newPixels=concat(...pngChunks(result).filter(p=>p.type==='IDAT').map(p=>p.raw));
  if(oldPixels.length!==newPixels.length||oldPixels.some((v,i)=>v!==newPixels[i]))throw Error('元数据写入改变了像素数据');
  return new Blob([result],{type:'image/png'});
}
const escapeXml=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export async function embedJpegMetadata(blob:Blob,record:unknown){
  const original=new Uint8Array(await blob.arrayBuffer());if(original[0]!==255||original[1]!==216)throw Error('JPEG 格式无效');
  const json=JSON.stringify(record),xml=`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(json)}</rdf:li></rdf:Alt></dc:description></rdf:Description></rdf:RDF></x:xmpmeta>`;
  const body=bytes('http://ns.adobe.com/xap/1.0/\0'+xml);if(body.length>65533)throw Error('来源记录过长，JPG 元数据无法容纳；请选择 PNG');
  const segment=new Uint8Array(4);segment.set([255,225]);new DataView(segment.buffer).setUint16(2,body.length+2);
  const result=concat(original.slice(0,2),segment,body,original.slice(2));
  // The JPEG codestream is byte-for-byte unchanged after the new APP1 segment.
  if(result.slice(6+body.length).some((v,i)=>v!==original[i+2]))throw Error('JPEG 元数据验证失败');
  return new Blob([result],{type:'image/jpeg'});
}
async function provenance(p:Project,description:string){
  const history=[];
  for(const l of p.layers){if(l.text)continue;const source=l.originalSource??l.source,data=Uint8Array.from(atob(source.split(',')[1]),c=>c.charCodeAt(0));let metadata:Record<string,string>={};
    if(source.startsWith('data:image/png;'))metadata=await readPngMetadata(data);
    else if(source.startsWith('data:image/jpeg;')){const raw=decoder.decode(data),match=raw.match(/<rdf:li xml:lang="x-default">([\s\S]*?)<\/rdf:li>/);if(match)metadata.XMPDescription=match[1].replaceAll('&quot;','"').replaceAll('&gt;','>').replaceAll('&lt;','<').replaceAll('&amp;','&');}
    history.push({filename:l.name,role:'source layer',metadata,original_prompt_status:metadata.ImageAssetMetadata||metadata.GenerationPrompt||metadata.XMPDescription?'recorded_in_source':'unavailable'});
  }
  return {schema_version:1,asset_name:p.name,asset_type:'image',setting_description:description.trim(),description_source:'用户根据画布导出预览确认的画面描述',consistency_constraints:[],generation_prompt:null,generation_prompt_status:'unavailable',generation_prompt_source:'Manual layer composition; pending editor text is not a submitted generation prompt',generation_mode:'unknown',reference_images:p.layers.map(l=>({filename:l.name,role:l.text?'text layer':'source layer'})),generation_history:history,notes:'Source images, their native metadata, editable text and transforms are retained in the .laimage project. This export is a rendered composition.'};
}
export async function exportImage(p:Project,format:'png'|'jpeg',quality:number,background:string,description:string){
  if(!/[\u4e00-\u9fff]/.test(description.trim()))throw Error('请根据实际画面填写中文描述');
  const rendered=await renderLayers(p,p.layers),record=await provenance(p,description);
  if(format==='png')return embedPngMetadata(await canvasBlob(rendered),record);
  const ctx=rendered.getContext('2d')!;ctx.save();ctx.globalCompositeOperation='destination-over';ctx.fillStyle=background;ctx.fillRect(0,0,p.width,p.height);ctx.restore();
  const blob=await new Promise<Blob>((resolve,reject)=>rendered.toBlob(b=>b?resolve(b):reject(Error('JPG 导出失败')),'image/jpeg',quality));
  return embedJpegMetadata(blob,record);
}
