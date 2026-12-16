export const blendModes={ 'source-over':'正常',multiply:'正片叠底',screen:'滤色',overlay:'叠加',darken:'变暗',lighten:'变亮','color-dodge':'颜色减淡','color-burn':'颜色加深','hard-light':'强光','soft-light':'柔光',difference:'差值',exclusion:'排除',hue:'色相',saturation:'饱和度',color:'颜色',luminosity:'明度'} as const;
export type TextStyle={content:string;fontFamily:string;fontSize:number;color:string;bold:boolean;italic:boolean;underline:boolean;align:'left'|'center'|'right';lineHeight:number};
export type Filters={brightness:number;contrast:number;saturate:number;blur:number;grayscale:number;sepia:number;invert:number};
export const defaultFilters:Filters={brightness:100,contrast:100,saturate:100,blur:0,grayscale:0,sepia:0,invert:0};
export type Layer={id:string;name:string;source:string;width:number;height:number;x:number;y:number;scale:number;opacity:number;visible:boolean;locked:boolean;reference:boolean;rotation?:number;scaleY?:number;blend?:keyof typeof blendModes;text?:TextStyle;filters?:Filters;originalSource?:string;maskSource?:string};
export type Mode='text'|'continue'|'transparent'|'extract'|'panorama'|'fidelity'|'brush'|'circle'|'mask'|'alpha'|'multi';
export type Project={format:'local-ai-image';version:1;name:string;documentId?:string;width:number;height:number;layers:Layer[];active:string|null;mask:string|null;prompt:string;negative:string;mode:Mode;steps:number;cfg:number;seed:number;loras?:import('./LoraList').Adapter[];lora:string;lora_strength:number};
export const modes:Record<Mode,string>={text:'文生图',continue:'继续创作',transparent:'透明 PNG',extract:'主体提取',panorama:'全景图',fidelity:'人物 / 产品保真',brush:'涂抹编辑',circle:'圈选编辑',mask:'独立遮罩',alpha:'透明图编辑',multi:'多图编辑'};
export const emptyProject=():Project=>({format:'local-ai-image',version:1,documentId:crypto.randomUUID(),name:'未命名工程',width:1024,height:1024,layers:[],active:null,mask:null,prompt:'',negative:'',mode:'text',steps:25,cfg:1,seed:-1,lora:'',lora_strength:0.8});
export const canvasPresets=[[1024,1024],[1344,768],[768,1344],[2048,1024],[1024,2048],[512,512]] as const;
export function validCanvas(width:number,height:number){return [width,height].every(n=>Number.isInteger(n)&&n>=1&&n<=20000)&&width*height<=20_000_000;}
/** Documents retain native pixels. Inference uses fitCanvasToBackground's bounded dimensions separately. */
export function fitDocumentToBackground(project:Project):Project {
  const background=project.layers[0];
  if(!background)throw Error('请先添加背景图片（BG 层）');
  if(!validCanvas(background.width,background.height))throw Error('画布不能超过 2000 万像素，单边不超过 20000');
  return {...project,width:background.width,height:background.height,mask:null,layers:project.layers.map((l,i)=>i===0?{...l,x:0,y:0,scale:1,scaleY:1,rotation:0}:l)};
}
export function inferenceSize(width:number,height:number){
  const ratio=Math.min(1,2048/width,2048/height,Math.sqrt(2097152/(width*height)));
  let w=Math.max(256,Math.min(2048,Math.round(width*ratio/32)*32)),h=Math.max(256,Math.min(2048,Math.round(height*ratio/32)*32));
  while(w*h>2097152){if(w>=h)w-=32;else h-=32;}
  return {width:w,height:h};
}
export function fitCanvasToBackground(project:Project):Project {
  const background=project.layers[0];
  if(!background)throw Error('请先添加背景图片（BG 层）');
  const ratio=Math.min(1,2048/background.width,2048/background.height,Math.sqrt(2097152/(background.width*background.height)));
  const align=(size:number)=>Math.max(256,Math.min(2048,Math.round(size*ratio/32)*32));
  let width=align(background.width),height=align(background.height);
  while(width*height>2097152){if(width>=height)width-=32;else height-=32;}
  const scale=Math.min(width/background.width,height/background.height);
  const x=Math.round((width-background.width*scale)/2),y=Math.round((height-background.height*scale)/2);
  const changed=width!==project.width||height!==project.height||scale!==background.scale||x!==background.x||y!==background.y;
  return {...project,width,height,mask:changed?null:project.mask,layers:project.layers.map((layer,index)=>index===0?{...layer,x,y,scale}:layer)};
}
export function parseProject(value:unknown):Project{
  const p=value as Project;
  if(!p||p.format!=='local-ai-image'||p.version!==1||typeof p.name!=='string'||!Array.isArray(p.layers)||p.layers.length>50||!(p.mode in modes))throw Error('无效的工程文件或版本不受支持');
  if(p.documentId!==undefined&&(typeof p.documentId!=='string'||p.documentId.length>200))throw Error('工程标识无效');
  const validNumber=(n:unknown,min:number,max:number)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
  if(!validCanvas(p.width,p.height))throw Error('画布大小无效');
  if(typeof p.prompt!=='string'||p.prompt.length>12000||typeof p.negative!=='string'||p.negative.length>4000||!validNumber(p.steps,1,80)||!Number.isInteger(p.steps)||!validNumber(p.cfg,1,10)||!validNumber(p.seed,-1,2**32-1)||!Number.isInteger(p.seed))throw Error('工程参数无效');
  if(p.lora!==undefined&&(typeof p.lora!=='string'||p.lora.length>4096)||p.lora_strength!==undefined&&!validNumber(p.lora_strength,0,2))throw Error('工程 LoRA 参数无效');
  if(p.loras!==undefined&&(!Array.isArray(p.loras)||p.loras.some(a=>!a||typeof a.path!=='string'||!a.path||a.path.length>4096||!Number.isFinite(a.strength)||a.strength<0||a.strength>2||(a.trigger!==undefined&&(typeof a.trigger!=='string'||a.trigger.length>2048)))))throw Error('LoRA 列表格式错误');
  const data=(s:unknown)=>typeof s==='string'&&s.length<45_000_000&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
  const ids=new Set<string>();
  for(const l of p.layers){
    if(typeof l.id!=='string'||ids.has(l.id)||typeof l.name!=='string'||!data(l.source)||![l.width,l.height].every(n=>validNumber(n,1,20000))||l.width*l.height>20_000_000||![l.x,l.y].every(n=>validNumber(n,-20000,20000))||!validNumber(l.scale,.01,20)||!validNumber(l.opacity,0,1)||![l.visible,l.locked,l.reference].every(v=>typeof v==='boolean'))throw Error('工程图层无效');
    ids.add(l.id);
    if(l.rotation!==undefined&&!validNumber(l.rotation,-360,360)||l.scaleY!==undefined&&!validNumber(l.scaleY,.01,20)||l.blend!==undefined&&!Object.hasOwn(blendModes,l.blend))throw Error('图层变换或混合模式无效');
    if(l.text){const t=l.text;if(typeof t.content!=='string'||t.content.length>10000||typeof t.fontFamily!=='string'||t.fontFamily.length>200||!validNumber(t.fontSize,1,1000)||!validNumber(t.lineHeight,1,3)||!/^#[0-9a-f]{6}$/i.test(t.color)||!['left','center','right'].includes(t.align)||![t.bold,t.italic,t.underline].every(v=>typeof v==='boolean'))throw Error('文字图层无效');}
    if(l.originalSource!==undefined&&!data(l.originalSource))throw Error('原始图像数据无效');
    if(l.maskSource!==undefined&&!data(l.maskSource))throw Error('图层遮罩无效');
    if(l.filters&&Object.entries(defaultFilters).some(([k])=>!validNumber(l.filters![k as keyof Filters],0,k==='blur'?50:['brightness','contrast','saturate'].includes(k)?300:100)))throw Error('滤镜参数无效');
  }
  if(p.mask!==null&&!data(p.mask))throw Error('遮罩数据无效');
  if(p.active!==null&&!ids.has(p.active))throw Error('选中图层不存在');
  return {...p,lora:p.lora??'',lora_strength:p.lora_strength??0.8};
}
export const loadImage=(src:string)=>new Promise<HTMLImageElement>((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('图片读取失败'));image.src=src;});
export const dataURL=(file:Blob)=>new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(Error('文件读取失败'));r.readAsDataURL(file);});
export async function renderLayers(p:Project,layers:Layer[]){
  const c=document.createElement('canvas');c.width=p.width;c.height=p.height;const ctx=c.getContext('2d')!;
  for(const l of layers){if(!l.visible)continue;let image:CanvasImageSource=await loadImage(l.source);if(l.maskSource){const masked=document.createElement('canvas');masked.width=l.width;masked.height=l.height;const m=masked.getContext('2d')!;m.drawImage(image,0,0,l.width,l.height);m.globalCompositeOperation='destination-in';m.drawImage(await loadImage(l.maskSource),0,0,l.width,l.height);image=masked;}const w=l.width*l.scale,h=l.height*(l.scaleY??l.scale);ctx.save();ctx.globalAlpha=l.opacity;ctx.globalCompositeOperation=l.blend??'source-over';if(l.filters){const f=l.filters;ctx.filter=`brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturate}%) blur(${f.blur}px) grayscale(${f.grayscale}%) sepia(${f.sepia}%) invert(${f.invert}%)`;}ctx.translate(l.x+w/2,l.y+h/2);ctx.rotate((l.rotation??0)*Math.PI/180);ctx.drawImage(image,-w/2,-h/2,w,h);ctx.restore();}
  return c;
}
export function rasterizeText(text:TextStyle){
  const c=document.createElement('canvas'),ctx=c.getContext('2d')!;
  const font=`${text.italic?'italic ':''}${text.bold?'bold ':''}${text.fontSize}px "${text.fontFamily.replace(/["\\]/g,'')}", sans-serif`;
  ctx.font=font;const lines=text.content.split('\n'),pad=Math.ceil(text.fontSize*.3);
  c.width=Math.max(1,Math.ceil(Math.max(...lines.map(line=>ctx.measureText(line).width),1)+pad*2));
  c.height=Math.max(1,Math.ceil(lines.length*text.fontSize*text.lineHeight+pad*2));
  if(!validCanvas(c.width,c.height))throw Error('文字图层过大，请缩短文字或调小字号');
  ctx.font=font;ctx.fillStyle=text.color;ctx.textBaseline='top';ctx.textAlign=text.align;
  lines.forEach((line,i)=>{const x=text.align==='left'?pad:text.align==='center'?c.width/2:c.width-pad,y=pad+i*text.fontSize*text.lineHeight;ctx.fillText(line,x,y);if(text.underline){const w=ctx.measureText(line).width,left=text.align==='left'?x:text.align==='center'?x-w/2:x-w;ctx.fillRect(left,y+text.fontSize, w,Math.max(1,text.fontSize/18));}});
  return {source:c.toDataURL('image/png'),width:c.width,height:c.height};
}
export function hitLayer(l:Layer,x:number,y:number){const w=l.width*l.scale,h=l.height*(l.scaleY??l.scale),dx=x-l.x-w/2,dy=y-l.y-h/2,r=-(l.rotation??0)*Math.PI/180;return Math.abs(dx*Math.cos(r)-dy*Math.sin(r))<=w/2&&Math.abs(dx*Math.sin(r)+dy*Math.cos(r))<=h/2;}
export const canvasBlob=(canvas:HTMLCanvasElement)=>new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('画布导出失败')),'image/png'));
