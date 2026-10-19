import {readPsd,initializeCanvas,getLayerImageData,getLayerMaskImageData,getCompositeImageData,type Layer as PsdLayer,type PixelData,type Psd} from 'ag-psd';
import UTIF from 'utif';
import {decode as decodeJpeg} from 'jpeg-js';
import {embedPngMetadata} from './imageExport';
import {validCanvas,type Layer} from './project';
import type {ImportRequest,ImportedDocument} from './documentImport';

const MEMORY_LIMIT=256*1024*1024;
initializeCanvas((w,h)=>new OffscreenCanvas(w,h) as unknown as HTMLCanvasElement);
const blendMap:Record<string,Layer['blend']>={normal:'source-over',multiply:'multiply',screen:'screen',overlay:'overlay',darken:'darken',lighten:'lighten','color dodge':'color-dodge','color burn':'color-burn','hard light':'hard-light','soft light':'soft-light',difference:'difference',exclusion:'exclusion',hue:'hue',saturation:'saturation',color:'color',luminosity:'luminosity'};
function dimensions(w:number,h:number){if(!validCanvas(w,h))throw Error('文档及单个图层不能超过 2000 万像素，单边不能超过 20000 px');}
function rgba(pixel:PixelData){
  dimensions(pixel.width,pixel.height);
  if(pixel.data instanceof Uint16Array)return Uint8ClampedArray.from(pixel.data,v=>Math.round(v/257));
  if(pixel.data instanceof Float32Array)return Uint8ClampedArray.from(pixel.data,(v,i)=>Math.round(Math.max(0,Math.min(1,i%4===3?v:v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055))*255));
  return new Uint8ClampedArray(pixel.data);
}
function canvas(pixel:PixelData){const c=new OffscreenCanvas(pixel.width,pixel.height);c.getContext('2d')!.putImageData(new ImageData(rgba(pixel),pixel.width,pixel.height),0,0);return c;}
async function png(c:OffscreenCanvas,name:string,filename:string,metadata:unknown){
  const blob=await embedPngMetadata(await c.convertToBlob({type:'image/png'}),{schema_version:1,asset_name:name,asset_type:'image',generation_prompt:null,generation_prompt_status:'unavailable',generation_prompt_source:'Imported document; original generation prompt was not independently verified. Source metadata is retained separately.',generation_mode:'unknown',reference_images:[{filename,role:'imported source document'}],generation_history:[{source_metadata:metadata}],notes:'Decoded to an editable 8-bit RGBA layer; original source file is not modified.'});
  const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));return 'data:image/png;base64,'+btoa(binary);
}
async function layer(pixel:PixelData,name:string,filename:string,metadata:unknown):Promise<Layer>{
  return {id:crypto.randomUUID(),name:name.slice(0,500),source:await png(canvas(pixel),name,filename,metadata),width:pixel.width,height:pixel.height,x:0,y:0,scale:1,opacity:1,visible:true,locked:false,reference:true};
}
function psdFeatures(p:PsdLayer){
  return !!(p.realMask&&!p.realMask.disabled||p.children&&p.mask&&!p.mask.disabled||p.clipping||p.adjustment||p.vectorMask||p.vectorStroke||p.vectorFill||p.effects&&Object.keys(p.effects).length||p.fillOpacity!==undefined&&p.fillOpacity!==1||p.mask&&(p.mask.userMaskDensity!==undefined&&p.mask.userMaskDensity!==1||p.mask.userMaskFeather)||p.blendMode&&!blendMap[p.blendMode]&&!p.children);
}
async function psdDocument(buffer:ArrayBuffer,name:string):Promise<ImportedDocument>{
  const header=new DataView(buffer);if(buffer.byteLength<26||header.getUint32(0)!==0x38425053||header.getUint16(4)!==1)throw Error('不是受支持的 PSD 文件（暂不支持 PSB）');
  dimensions(header.getUint32(18),header.getUint32(14));
  if(![0,1,3].includes(header.getUint16(24)))throw Error('PSD 暂支持 RGB、灰度和位图模式；请先将 CMYK / Lab 等文档转换为 RGB');
  const psd=readPsd(buffer,{useRawData:true,useImageData:true,skipThumbnail:true,skipLinkedFilesData:true,totalMemoryLimit:MEMORY_LIMIT});
  const warnings=new Set<string>(),leaves:{value:PsdLayer;visible:boolean;path:string}[]=[];let count=0,total=psd.width*psd.height*4*((psd.bitsPerChannel??8)/8),complex=false;
  function visit(items:PsdLayer[],visible=true,path='',depth=0){
    if(depth>32)throw Error('PSD 图层组嵌套过深');
    for(const p of items){if(++count>500)throw Error('PSD 图层结构过多');
      const w=(p.right??0)-(p.left??0),h=(p.bottom??0)-(p.top??0);
      if(w&&h){dimensions(w,h);total+=w*h*4*((psd.bitsPerChannel??8)/8);}
      for(const mask of [p.mask,p.realMask])if(mask){const mw=(mask.right??0)-(mask.left??0),mh=(mask.bottom??0)-(mask.top??0);if(mw&&mh){dimensions(mw,mh);total+=mw*mh*4;}}
      if(total>MEMORY_LIMIT)throw Error('PSD 解码数据超过 256 MB，请减少图层或先合并图层');
      complex=complex||psdFeatures(p);
      if(p.children){if((p.opacity??1)!==1||p.blendMode&&p.blendMode!=='pass through')complex=true;visit(p.children,visible&&!p.hidden,path+(p.name||'图层组')+' / ',depth+1);}
      else{if(leaves.length>=50)throw Error('PSD 最多导入 50 个图层');leaves.push({value:p,visible:visible&&!p.hidden,path});}
    }
  }
  visit(psd.children??[]);
  if((psd.bitsPerChannel??8)>8)warnings.add(`${psd.bitsPerChannel} 位 PSD 已转换为 8 位 RGBA`);
  const metadata={format:'PSD',bits_per_channel:psd.bitsPerChannel,source_xmp:psd.imageResources?.xmpMetadata};
  if(complex){const pixels=getCompositeImageData(psd);if(!pixels)throw Error('PSD 含不受支持的复杂样式且没有合并预览，请在 Photoshop 中保存兼容预览后重试');warnings.add('PSD 含复杂图层样式、剪贴或图层组混合，已按文件保存的合并预览导入为单个图层');return {width:psd.width,height:psd.height,layers:[await layer(pixels,name,name,metadata)],warnings:[...warnings]};}
  const layers:Layer[]=[];
  for(const {value:p,visible,path} of leaves){
    if(p.left!==undefined&&Math.abs(p.left)>20000||p.top!==undefined&&Math.abs(p.top)>20000)throw Error('PSD 图层位置超出支持范围');
    const pixels=getLayerImageData(p);if(!pixels){if(!p.hidden)complex=true;continue;}
    const l=await layer(pixels,path+(p.name||'图层'),name,metadata);l.x=p.left??0;l.y=p.top??0;l.opacity=p.opacity??1;l.visible=visible;l.locked=!!p.protected?.position;l.blend=blendMap[p.blendMode??'normal'];
    if(p.text)warnings.add('PSD 文字按原始外观栅格化导入');if(p.placedLayer)warnings.add('PSD 智能对象按栅格预览导入');
    if(p.mask&&!p.mask.disabled){
      const mask=getLayerMaskImageData(p),c=new OffscreenCanvas(l.width,l.height),ctx=c.getContext('2d')!,a=new Uint8ClampedArray(l.width*l.height*4),outside=p.mask.defaultColor??0;
      for(let i=0;i<a.length;i+=4){a[i]=a[i+1]=a[i+2]=255;a[i+3]=outside;}
      if(mask){const data=rgba(mask),mx=(p.mask.left??0)-(p.mask.positionRelativeToLayer?0:l.x),my=(p.mask.top??0)-(p.mask.positionRelativeToLayer?0:l.y);for(let y=0;y<mask.height;y++)for(let x=0;x<mask.width;x++){const dx=x+mx,dy=y+my;if(dx>=0&&dy>=0&&dx<l.width&&dy<l.height)a[(dy*l.width+dx)*4+3]=data[(y*mask.width+x)*4];}}
      ctx.putImageData(new ImageData(a,l.width,l.height),0,0);l.maskSource=await png(c,l.name+' 遮罩',name,metadata);
    }
    layers.push(l);delete p.imageData;delete p.mask?.imageData;
  }
  if(!layers.length||complex){const pixels=getCompositeImageData(psd);if(!pixels)throw Error('PSD 缺少可用像素或合并预览');warnings.add('部分 PSD 图层没有像素预览，已使用合并图像导入');return {width:psd.width,height:psd.height,layers:[await layer(pixels,name,name,metadata)],warnings:[...warnings]};}
  return {width:psd.width,height:psd.height,layers,warnings:[...warnings]};
}

// Parse bounded classic-TIFF IFDs before decoding. Large, unrelated private tags
// (including Photoshop layer payloads) are never expanded into JavaScript arrays.
function tiffDirectories(buffer:ArrayBuffer){
  const v=new DataView(buffer),le=v.getUint16(0)===0x4949;if(!le&&v.getUint16(0)!==0x4d4d)throw Error('TIFF 文件头无效');
  const u16=(at:number)=>v.getUint16(at,le),u32=(at:number)=>v.getUint32(at,le);
  if(u16(2)!==42)throw Error('暂不支持 BigTIFF，请转换为普通 TIFF');
  const wanted=new Set([254,256,257,258,259,262,266,273,274,277,278,279,284,317,320,322,323,324,325,338,339,347,512,513,514,515,519,520,521]);
  const directories:Record<string,any>[]=[],seen=new Set<number>();let at=u32(4);
  while(at){if(seen.has(at)||directories.length>=50)throw Error('TIFF 页数超过 50 或目录循环');seen.add(at);if(at+2>buffer.byteLength)throw Error('TIFF 目录不完整');const count=u16(at);if(count>4096||at+2+count*12+4>buffer.byteLength)throw Error('TIFF 目录无效');const ifd:Record<string,any>={};
    for(let i=0;i<count;i++){const entry=at+2+i*12,tag=u16(entry),type=u16(entry+2),n=u32(entry+4);if(tag===37724)ifd.photoshopLayers=true;
      if([270,700].includes(tag)){if(n>1_000_000)throw Error('TIFF 来源元数据超过 1 MB');const start=n<=4?entry+8:u32(entry+8);if(start+n>buffer.byteLength)throw Error('TIFF 来源元数据不完整');(ifd.sourceMetadata??={})[tag===700?'XMP':'Description']=new TextDecoder().decode(new Uint8Array(buffer,start,n)).replace(/\0+$/,'');}
      if(!wanted.has(tag))continue;
      const bytes=({1:1,3:2,4:4,7:1} as Record<number,number>)[type];if(!bytes||n>200000)throw Error('TIFF 图像参数无效');const start=bytes*n<=4?entry+8:u32(entry+8);if(start+bytes*n>buffer.byteLength)throw Error('TIFF 标签数据不完整');const values=[];for(let j=0;j<n;j++)values.push(bytes===1?v.getUint8(start+j):bytes===2?u16(start+j*2):u32(start+j*4));ifd['t'+tag]=values;
    }
    directories.push(ifd);at=u32(at+2+count*12);
  }
  return directories;
}
function tiffJpeg(buffer:ArrayBuffer,p:Record<string,any>,w:number,h:number,photo:number){
  const offsets:number[]=p.t273??p.t324,counts:number[]=p.t279??p.t325,tw=p.t322?.[0]??w,th=p.t323?.[0]??Math.min(p.t278?.[0]??h,h),columns=Math.ceil(w/tw),rows=Math.ceil(h/th);
  if(offsets.length!==columns*rows||!counts)throw Error('JPEG TIFF 像素块数量不符');
  const output=new Uint8ClampedArray(w*h*4),tables=new Uint8Array(p.t347??[]),prefix=tables.length>=2&&tables.at(-2)===255&&tables.at(-1)===217?tables.subarray(0,tables.length-2):tables;
  for(let i=0;i<offsets.length;i++){
    let encoded=new Uint8Array(buffer,offsets[i],counts[i]);
    if(prefix.length){const skip=encoded[0]===255&&encoded[1]===216?2:0,joined=new Uint8Array(prefix.length+encoded.length-skip);joined.set(prefix);joined.set(encoded.subarray(skip),prefix.length);encoded=joined;}
    // TIFF's PhotometricInterpretation overrides ambiguous JPEG component IDs.
    const image=decodeJpeg(encoded,{useTArray:true,colorTransform:photo===6,maxResolutionInMP:20,maxMemoryUsageInMB:256});dimensions(image.width,image.height);
    const x=i%columns*tw,y=Math.floor(i/columns)*th,cw=Math.min(tw,w-x),ch=Math.min(th,h-y);
    if(image.width<cw||image.height<ch||image.width>tw||image.height>th)throw Error('JPEG TIFF 块尺寸不符');
    for(let row=0;row<ch;row++)output.set(image.data.subarray(row*image.width*4,(row*image.width+cw)*4),((y+row)*w+x)*4);
  }
  return output;
}
async function tiffDocument(buffer:ArrayBuffer,name:string):Promise<ImportedDocument>{
  if(buffer.byteLength<8)throw Error('TIFF 文件不完整');
  const ifds=tiffDirectories(buffer).filter(p=>p.t256&&p.t257&&!(p.t254?.[0]&1));if(!ifds.length)throw Error('TIFF 没有可用图像页');
  const warnings=new Set<string>(),layers:Layer[]=[];let total=0;
  for(const [i,p] of ifds.entries()){
    const w=p.t256[0],h=p.t257[0],bits=p.t258??[1],samples=p.t277?.[0]??bits.length,photo=p.t262?.[0]??2;dimensions(w,h);total+=w*h*4;if(total>MEMORY_LIMIT)throw Error('TIFF 所有页的像素数据超过 256 MB');
    if(p.t284?.[0]===2)throw Error('暂不支持平面分离 TIFF，请另存为交错像素 TIFF');
    if(p.t339?.some((n:number)=>n!==1))throw Error('暂不支持浮点或有符号 TIFF');
    if(![1,3,4,5,7,8,32946,32773,32809].includes(p.t259?.[0]??1))throw Error('TIFF 压缩方式暂不支持（旧式 JPEG TIFF 请另存为新式 JPEG 或 LZW TIFF）');
    if(![0,1,2,3,5,6].includes(photo)||bits.some((n:number)=>![1,2,4,8,16].includes(n))||bits.some((n:number)=>n!==bits[0])||samples>5)throw Error('TIFF 颜色或位深格式暂不支持');
    if(photo===6&&(![6,7].includes(p.t259?.[0])||bits[0]!==8||samples!==3)||photo===2&&(![8,16].includes(bits[0])||![3,4].includes(samples))||photo===5&&(bits[0]!==8||![4,5].includes(samples))||photo===3&&bits[0]!==8||photo===0&&![1,4,8].includes(bits[0])||photo===1&&![1,2,8,16].includes(bits[0])||[0,1].includes(photo)&&samples!==1)throw Error('TIFF 颜色通道组合暂不支持');
    const offsets=p.t273??p.t324,counts=p.t279??p.t325;if(!offsets?.length)throw Error('TIFF 缺少像素块');if(counts)for(let j=0;j<offsets.length;j++)if(offsets[j]<0||!Number.isInteger(counts[j])||offsets[j]+counts[j]>buffer.byteLength)throw Error('TIFF 像素块不完整');
    if(p.t322){dimensions(p.t322[0],p.t323?.[0]);}if(p.t278&&(!Number.isInteger(p.t278[0])||p.t278[0]<1))throw Error('TIFF 条带高度无效');
    if(bits.length!==samples){if(bits.length!==1)throw Error('TIFF 通道数量不一致');p.t258=Array(samples).fill(bits[0]);}if(p.t259?.[0]===32946)p.t259=[8];
    if(p.t259?.[0]===7&&(bits[0]!==8||photo===2&&samples!==3))throw Error('JPEG TIFF 暂支持 8 位灰度、RGB、YCbCr 及 CMYK');
    let data:Uint8ClampedArray;if(p.t259?.[0]===7)data=tiffJpeg(buffer,p,w,h,photo);else{UTIF.decodeImage(buffer,p,ifds);data=new Uint8ClampedArray(UTIF.toRGBA8(p));}if(data.length!==w*h*4)throw Error('TIFF 像素解码失败');
    if(p.t338?.[0]===1&&samples===4)for(let n=0;n<data.length;n+=4){const alpha=data[n+3];if(alpha)for(let c=0;c<3;c++)data[n+c]=Math.min(255,Math.round(data[n+c]*255/alpha));}
    const orientation=p.t274?.[0]??1;if(!Number.isInteger(orientation)||orientation<1||orientation>8)throw Error('TIFF 方向参数无效');let pixel:PixelData={width:w,height:h,data};
    if(orientation!==1){const source=canvas(pixel),c=new OffscreenCanvas(orientation>=5?h:w,orientation>=5?w:h),ctx=c.getContext('2d')!;const transforms=[[1,0,0,1,0,0],[-1,0,0,1,w,0],[-1,0,0,-1,w,h],[1,0,0,-1,0,h],[0,1,1,0,0,0],[0,1,-1,0,h,0],[0,-1,-1,0,h,w],[0,-1,1,0,0,w]];ctx.setTransform(...transforms[orientation-1] as [number,number,number,number,number,number]);ctx.drawImage(source,0,0);pixel=ctx.getImageData(0,0,c.width,c.height);}
    const l=await layer(pixel,ifds.length===1?name:`${name} · 第 ${i+1} 页`,name,{format:'TIFF',bits_per_channel:bits[0],source_metadata:p.sourceMetadata});l.visible=i===0;layers.push(l);delete p.data;
    if(bits[0]>8)warnings.add('16 位 TIFF 已转换为 8 位 RGBA');if(photo===5)warnings.add('CMYK TIFF 已按通用公式转换为 RGB，未应用印刷 ICC 色彩管理');if(p.photoshopLayers)warnings.add('TIFF 中的 Photoshop 专有图层按合并图像导入');
  }
  if(layers.length>1)warnings.add('TIFF 各页作为独立图层导入，默认只显示第一页');
  return {width:layers[0].width,height:layers[0].height,layers,warnings:[...warnings]};
}
self.onmessage=async({data}:{data:ImportRequest})=>{try{const document=await(data.format==='psd'?psdDocument(data.buffer,data.name):tiffDocument(data.buffer,data.name));self.postMessage({document});}catch(e){self.postMessage({error:e instanceof Error?e.message:String(e)});}};
