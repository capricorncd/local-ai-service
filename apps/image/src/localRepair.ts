import {canvasBlob,loadImage,renderLayers,type Project,type Layer} from './project';
import type {Rect} from './rasterTools';
import {embedPngMetadata,readPngMetadata} from './imageExport';
import {dataURL} from './project';

export type RepairTile={core:Rect;region:Rect;width:number;height:number;jobId:string};
export type RepairGroup={id:string;documentKey:string;documentWidth:number;documentHeight:number;name:string;bounds:Rect;mask:string;tiles:RepairTile[]};
export const documentKey=(p:Project)=>`${p.documentId??p.layers[0]?.id??p.name}:${p.width}x${p.height}`;
const align=(n:number)=>Math.max(256,Math.ceil(n/32)*32);
export function planRepair(bounds:Rect,width:number,height:number):RepairTile[]{
  const region=(core:Rect)=>{const x=Math.max(0,core.x-128),y=Math.max(0,core.y-128);return{x,y,width:Math.min(width,core.x+core.width+128)-x,height:Math.min(height,core.y+core.height+128)-y};};
  const whole=region(bounds);
  if(align(whole.width)<=2048&&align(whole.height)<=2048&&align(whole.width)*align(whole.height)<=2097152)return[{core:bounds,region:whole,width:align(whole.width),height:align(whole.height),jobId:''}];
  const result:RepairTile[]=[];
  for(let y=bounds.y;y<bounds.y+bounds.height;y+=768)for(let x=bounds.x;x<bounds.x+bounds.width;x+=768){const core={x,y,width:Math.min(768,bounds.x+bounds.width-x),height:Math.min(768,bounds.y+bounds.height-y)},r=region(core);result.push({core,region:r,width:align(r.width),height:align(r.height),jobId:''});}
  return result;
}
export async function prepareRepair(p:Project):Promise<{group:RepairGroup;inputs:{reference:Blob;mask:Blob;tile:RepairTile}[]}>{
  if(!p.mask)throw Error('请先绘制选区或遮罩');
  const selection=document.createElement('canvas');selection.width=p.width;selection.height=p.height;const ctx=selection.getContext('2d',{willReadFrequently:true})!;ctx.drawImage(await loadImage(p.mask),0,0);
  const pixels=ctx.getImageData(0,0,p.width,p.height);let minX=p.width,minY=p.height,maxX=-1,maxY=-1;
  for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++){const i=(y*p.width+x)*4,alpha=Math.round(pixels.data[i+3]*(pixels.data[i]*.2126+pixels.data[i+1]*.7152+pixels.data[i+2]*.0722)/255);pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=255;pixels.data[i+3]=alpha;if(alpha){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}}
  if(maxX<0)throw Error('选区为空，请重新绘制');ctx.putImageData(pixels,0,0);
  const bounds={x:minX,y:minY,width:maxX-minX+1,height:maxY-minY+1},base=await renderLayers(p,p.layers.filter(l=>l.visible)),tiles=planRepair(bounds,p.width,p.height),inputs=[];
  for(const tile of tiles){
    const {core,region}=tile;
    // Skip empty cells of a sparse lasso/brush selection before uploading.
    let selected=false;for(let y=core.y;y<core.y+core.height&&!selected;y++)for(let x=core.x;x<core.x+core.width;x++)if(pixels.data[(y*p.width+x)*4+3]){selected=true;break;}if(!selected)continue;
    const ref=document.createElement('canvas');ref.width=tile.width;ref.height=tile.height;ref.getContext('2d')!.drawImage(base,-region.x,-region.y);
    const mask=document.createElement('canvas');mask.width=tile.width;mask.height=tile.height;const m=mask.getContext('2d')!;m.fillStyle='black';m.fillRect(0,0,mask.width,mask.height);m.save();m.beginPath();m.rect(core.x-region.x,core.y-region.y,core.width,core.height);m.clip();m.drawImage(selection,-region.x,-region.y);m.restore();
    inputs.push({tile,reference:await canvasBlob(ref),mask:await canvasBlob(mask)});
  }
  const cropped=document.createElement('canvas');cropped.width=bounds.width;cropped.height=bounds.height;cropped.getContext('2d')!.drawImage(selection,-bounds.x,-bounds.y);
  return {group:{id:crypto.randomUUID(),documentKey:documentKey(p),documentWidth:p.width,documentHeight:p.height,name:p.name,bounds,mask:cropped.toDataURL(),tiles:inputs.map(i=>i.tile)},inputs};
}
/** Restore at native coordinates. Never resize a low-resolution model response. */
export async function repairLayer(group:RepairGroup,getImage:(jobId:string)=>Promise<Blob>):Promise<Layer>{
  const c=document.createElement('canvas');c.width=group.bounds.width;c.height=group.bounds.height;const ctx=c.getContext('2d')!;
  const history:Record<string,string>[]=[];
  for(const tile of group.tiles){if(!tile.jobId)throw Error('局部任务尚未完整提交，请重新发起');const blob=await getImage(tile.jobId),url=URL.createObjectURL(blob);history.push(await readPngMetadata(new Uint8Array(await blob.arrayBuffer())));try{const im=await loadImage(url);if(im.width!==tile.width||im.height!==tile.height)throw Error(`Image APP 返回 ${im.width} × ${im.height}，与提交的原像素分块 ${tile.width} × ${tile.height} 不一致；已停止贴回以避免放大低清图片`);const r=tile.core;ctx.drawImage(im,r.x-tile.region.x,r.y-tile.region.y,r.width,r.height,r.x-group.bounds.x,r.y-group.bounds.y,r.width,r.height);}finally{URL.revokeObjectURL(url);}}
  ctx.globalCompositeOperation='destination-in';ctx.drawImage(await loadImage(group.mask),0,0);
  const prompts=history.map(h=>{try{const r=JSON.parse(h.ImageAssetMetadata);return r.schema_version===1&&r.generation_prompt_status==='exact'&&typeof r.generation_prompt==='string'?r.generation_prompt:null;}catch{return null;}}),prompt=prompts[0]&&prompts.every(p=>p===prompts[0])?prompts[0]:null;
  const record={schema_version:1,asset_name:'Native-resolution local repair',asset_type:'image',generation_prompt:prompt,generation_prompt_status:prompt?'exact':'unavailable',generation_prompt_source:prompt?'Verified identical Image APP tile prompt records':'Assembled from Image APP tiles; supplied prompt records remain in generation_history',generation_mode:'external',reference_images:group.tiles.map(t=>({filename:t.jobId+'.png',role:'generated repair tile'})),generation_history:history};
  return {id:crypto.randomUUID(),name:`局部修复 · ${group.tiles.length} 分块`,source:await dataURL(await embedPngMetadata(await canvasBlob(c),record)),width:c.width,height:c.height,x:group.bounds.x,y:group.bounds.y,scale:1,opacity:1,visible:true,locked:false,reference:true};
}
