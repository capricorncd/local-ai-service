import {GeneratedImage,RevealImage} from './GeneratedImage';
import {JobTime,type JobTiming} from './JobTime';
import {adapters,LoraList,newAdapter} from './LoraList';
import {Select} from '@local-ai/ui';
import {AutocompleteSelect,Button,Toast,Dialog,InfoTip} from '@local-ai/ui';
import React,{useEffect,useRef,useState} from 'react';
import {isTauri} from '@tauri-apps/api/core';
import {open} from '@tauri-apps/plugin-dialog';
import {ArrowDown,ArrowUp,Brush,ChevronDown,Copy,Crop,Download,Eraser,Eye,EyeOff,FilePlus,FolderOpen,ImagePlus,Layers,Lasso,Loader2,Lock,MousePointer2,Paintbrush,RotateCcw,Save,Settings,SlidersHorizontal,Sparkles,SquareDashed,Trash2,Type,Unlock,Upload,Waves,CircleDashed} from 'lucide-react';
import '../../../packages/ui/src/styles.css';
import {api,connect,download,request,upload} from './api';
import {type Layer,type Project,type Mode,type TextStyle,modes,emptyProject,canvasPresets,fitDocumentToBackground,inferenceSize,parseProject,dataURL,loadImage,renderLayers,canvasBlob,rasterizeText,hitLayer} from './project';
import {type Point,type Rect,selectionRect,cropDocument,cropLayer,layerPoint,layerCanvas,rasterUpdate,liquify,selectionLayerMask} from './rasterTools';
import {exportImage} from './imageExport';
import {documentFormat,readImportedDocument,readRasterSource,imageFileTypes,openFileTypes} from './documentImport';
import {LayerProperties} from './LayerProperties';
import {NewDocumentDialog,ExportDialog} from './EditorDialogs';
import {ImageSettings} from './ImageSettings';
import {RecentOperations} from './RecentOperations';
import {TitleBar} from './TitleBar';
import {modelPreferences} from './modelPreferences';
import {SaveGeneratedImageDialog} from './SaveGeneratedImageDialog';
import {editorId} from './editorEnvironment';
import {prepareRepair,repairLayer,documentKey,type RepairGroup} from './localRepair';
import {readRepairGroups,saveRepairGroups,saveDraft} from './draft';
import './style.css';

type Job=JobTiming & {id:string;created:number;status:string;progress:number;file:string|null;error:string|null;request:{mode:Mode;prompt:string;seed:number;lora?:string;lora_strength?:number}};
type Tool='move'|'brush'|'circle'|'rectangle'|'lasso'|'crop'|'paint'|'erase'|'liquify';
type Gesture={start:Point;last:Point;before:Project;layer?:Layer;kind:Tool|'resize'|'rotate';raster?:HTMLCanvasElement;radius:number;strength:number;color:string;changed:boolean;ended?:boolean};
const toolItems=[['move',MousePointer2,'移动 / 变换图层'],['rectangle',SquareDashed,'矩形选区'],['circle',CircleDashed,'椭圆选区'],['lasso',Lasso,'多边形套索（点击连线，双击闭合）'],['crop',Crop,'裁剪'],['paint',Paintbrush,'涂抹颜色'],['erase',Eraser,'橡皮擦'],['brush',Brush,'绘制遮罩'],['liquify',Waves,'液化推移']] as const;
export function ImageEditor({onChat}:{onChat?:()=>void}={}){
 const [p,setP]=useState<Project>(emptyProject),[tool,setTool]=useState<Tool>('move'),[brush,setBrush]=useState(40),[strength,setStrength]=useState(50),[color,setColor]=useState('#ffffff');
 const initialProject=useRef(p);
 const hasDocument=true;
 const [saveJob,setSaveJob]=useState<string|null>(null);
 const [jobs,setJobs]=useState<Job[]>([]),[busy,setBusy]=useState(false),[connected,setConnected]=useState(false),[message,setMessage]=useState(''),[settings,setSettings]=useState(false),[config,setConfig]=useState<any>(null),[token,setToken]=useState(''),[zoom,setZoom]=useState(60),[history,setHistory]=useState<Project[]>([]),[redo,setRedo]=useState<Project[]>([]);
 const [newDialog,setNewDialog]=useState(false),[exportDialog,setExportDialog]=useState(false),[rect,setRect]=useState<Rect|null>(null),[polygon,setPolygon]=useState<Point[]>([]),[aiAction,setAiAction]=useState<'repair'|'modify'|'remove'|null>(null),[aiPrompt,setAiPrompt]=useState(''),[context,setContext]=useState<Point|null>(null),[rasterBusy,setRasterBusy]=useState(false);
 const stage=useRef<HTMLCanvasElement>(null),maskCanvas=useRef<HTMLCanvasElement>(null),file=useRef<HTMLInputElement>(null),openFile=useRef<HTMLInputElement>(null),maskFile=useRef<HTMLInputElement>(null),drag=useRef<Gesture|null>(null),latest=useRef(p),pixelRevision=useRef(0);latest.current=p;
 const [previews,setPreviews]=useState<Record<string,string>>({});const urls=useRef<Record<string,string>>({});
 const [repairGroups,setRepairGroups]=useState<RepairGroup[]>([]),[repairReady,setRepairReady]=useState(false),[assembling,setAssembling]=useState(false),[submission,setSubmission]=useState('');
 const [importing,setImporting]=useState(false),[importWarnings,setImportWarnings]=useState<string[]>([]),importLock=useRef(false);
 const notify=(e:unknown)=>setMessage(e instanceof Error?e.message:String(e));
 const change=(next:Project)=>{const before=latest.current;setHistory(h=>[...h.slice(-19),before]);setRedo([]);latest.current=next;setP(next);};
 const patch=(values:Partial<Project>)=>change({...latest.current,...values});
 const layer=p.layers.find(l=>l.id===p.active);
 const editLayer=(values:Partial<Layer>)=>{const current=latest.current,l=current.layers.find(l=>l.id===current.active);if(!l||l.locked)return;try{if(values.text)values={...values,...rasterizeText(values.text)};patch({layers:current.layers.map(x=>x.id===l.id?{...x,...values}:x)});}catch(e){notify(e);}};
 const clearSelection=()=>{setRect(null);setPolygon([]);setContext(null);if(hasDocument)patch({mask:null});};
 const chooseTool=(next:Tool)=>{setTool(next);setPolygon([]);setRect(null);setContext(null);};
 const undo=()=>{if(history.length){setRedo(v=>[...v,p]);setP(history.at(-1)!);setHistory(v=>v.slice(0,-1));setRect(null);setPolygon([]);}};
 const redoAction=()=>{if(redo.length){setHistory(v=>[...v,p]);setP(redo.at(-1)!);setRedo(v=>v.slice(0,-1));setRect(null);setPolygon([]);}};
 useEffect(()=>{if(message){const t=setTimeout(()=>setMessage(''),5000);return()=>clearTimeout(t);}},[message]);
 useEffect(()=>{let gone=false,polling=false;const tick=async()=>{if(polling)return;polling=true;try{await connect();const list=await api<Job[]>('/v1/jobs');if(!gone){setJobs(list);setConnected(true);}}catch{if(!gone)setConnected(false);}finally{polling=false;}};void tick();const id=setInterval(tick,2500);return()=>{gone=true;clearInterval(id);};},[]);
 useEffect(()=>{let disposed=false;void(async()=>{for(const job of jobs){if(job.status==='completed'&&!urls.current[job.id]){try{const blob=await(await request(`/v1/jobs/${job.id}/image`)).blob();if(disposed)return;urls.current[job.id]=URL.createObjectURL(blob);setPreviews({...urls.current});}catch(e){notify(e);}}}})();return()=>{disposed=true;};},[jobs]);
 useEffect(()=>()=>Object.values(urls.current).forEach(URL.revokeObjectURL),[]);
 useEffect(()=>{void readRepairGroups<RepairGroup>().then(setRepairGroups).catch(notify).finally(()=>setRepairReady(true));},[]);
 useEffect(()=>{if(repairReady)void saveRepairGroups(repairGroups).catch(notify);},[repairGroups,repairReady]);
 useEffect(()=>{if(!hasDocument)return;let gone=false;const revision=++pixelRevision.current;void renderLayers(p,p.layers).then(c=>{if(!gone&&revision===pixelRevision.current&&stage.current){const ctx=stage.current.getContext('2d')!;ctx.clearRect(0,0,p.width,p.height);ctx.drawImage(c,0,0);}}).catch(notify);return()=>{gone=true;};},[p,hasDocument]);
 useEffect(()=>{let gone=false;const ctx=maskCanvas.current?.getContext('2d');ctx?.clearRect(0,0,p.width,p.height);if(p.mask)void loadImage(p.mask).then(img=>{if(!gone)ctx?.drawImage(img,0,0,p.width,p.height);}).catch(notify);return()=>{gone=true;};},[p.mask,p.width,p.height]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.target as HTMLElement).closest('input,textarea,select,[contenteditable=true],dialog'))return;if(e.key==='Escape'){if(drag.current)cancelGesture();else clearSelection();}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redoAction():undo();}if(e.key==='Enter'&&tool==='lasso')finishPolygon();if(e.key==='Delete'&&layer&&!layer.locked)patch({layers:p.layers.filter(l=>l.id!==layer.id),active:null});};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);});
 async function addFiles(files:FileList|File[],open=false){
  const list=Array.from(files);if(!list.length)return;
  const projects=list.filter(f=>/\.(laimage|json)$/i.test(f.name));if(projects.length){if(list.length!==1){notify('请单独打开 .laimage 工程');return;}await importProject(projects[0]);return;}
  if(importLock.current){notify('正在读取文件，请稍候');return;}importLock.current=true;setImporting(true);open=open||!hasDocument;
  try{const before=latest.current,layers:Layer[]=[],warnings:string[]=[];let size:{width:number;height:number}|undefined;
   for(const f of list){
    if(documentFormat(f)){const result=await readImportedDocument(f);size??={width:result.width,height:result.height};layers.push(...result.layers);warnings.push(...result.warnings);}
    else{if(f.size>32*1024*1024)throw Error('单张普通图片不能超过 32 MB');if(!['image/png','image/jpeg','image/webp'].includes(f.type)&&! /\.(png|jpe?g|webp)$/i.test(f.name))throw Error('支持 PNG、JPG、WebP、PSD、TIFF 或 .laimage 工程');const source=await readRasterSource(f),im=await loadImage(source);if(im.width*im.height>20_000_000||im.width>20000||im.height>20000)throw Error('图片不能超过 2000 万像素，单边不超过 20000');size??={width:im.width,height:im.height};layers.push({id:crypto.randomUUID(),name:f.name,source,width:im.width,height:im.height,x:0,y:0,scale:open?1:Math.min(before.width/im.width,before.height/im.height,1),opacity:1,visible:true,locked:false,reference:true});}
    if((open?0:before.layers.length)+layers.length>50)throw Error('最多 50 个图层');
   }
   if(!layers.length||!size)return;if(latest.current!==before)throw Error('文件读取期间工程已改变，请重新打开');
   if(open){change({...emptyProject(),name:list[0].name.replace(/\.[^.]+$/,''),width:size.width,height:size.height,layers,active:layers.at(-1)!.id});setRect(null);setPolygon([]);setTool('move');setZoom(Math.min(100,Math.max(5,Math.round(600/Math.max(size.width,size.height)*100))));}
   else patch({layers:[...before.layers,...layers],active:layers.at(-1)!.id});
   if(warnings.length)setImportWarnings([...new Set(warnings)]);
  }catch(e){notify(e);}finally{importLock.current=false;setImporting(false);}
 }
 function addText(){if(!hasDocument){setNewDialog(true);return;}try{if(p.layers.length>=50)throw Error('最多 50 个图层');const text:TextStyle={content:'输入文字',fontFamily:'Microsoft YaHei',fontSize:64,color:'#ffffff',bold:false,italic:false,underline:false,align:'left',lineHeight:1.3};const raster=rasterizeText(text),l:Layer={id:crypto.randomUUID(),name:'文字图层',...raster,text,x:p.width*.1,y:p.height*.1,scale:1,opacity:1,visible:true,locked:false,reference:true};patch({layers:[...p.layers,l],active:l.id});setTool('move');}catch(e){notify(e);}}
 function point(e:React.PointerEvent<HTMLElement>){const r=maskCanvas.current!.getBoundingClientRect();return{x:(e.clientX-r.left)*p.width/r.width,y:(e.clientY-r.top)*p.height/r.height};}
 function cancelGesture(){const d=drag.current;drag.current=null;if(d){++pixelRevision.current;setP({...d.before});setRect(null);setRasterBusy(false);const ctx=maskCanvas.current?.getContext('2d');ctx?.clearRect(0,0,d.before.width,d.before.height);if(d.before.mask)void loadImage(d.before.mask).then(im=>ctx?.drawImage(im,0,0));}}
 function finishPolygon(){if(polygon.length<3){notify('套索至少需要 3 个点');return;}const ctx=maskCanvas.current!.getContext('2d')!;ctx.clearRect(0,0,p.width,p.height);ctx.fillStyle='white';ctx.beginPath();polygon.forEach((v,i)=>i?ctx.lineTo(v.x,v.y):ctx.moveTo(v.x,v.y));ctx.closePath();ctx.fill();patch({mask:maskCanvas.current!.toDataURL(),mode:'mask'});setPolygon([]);}
 async function pointerDown(e:React.PointerEvent<HTMLElement>,kind:Gesture['kind']=tool){
   if(e.button!==0||drag.current||rasterBusy)return;const pos=point(e),before=latest.current;
   if(kind==='lasso'){if(polygon.length>=3&&Math.hypot(pos.x-polygon[0].x,pos.y-polygon[0].y)<10*100/zoom){finishPolygon();return;}if(e.detail<2)setPolygon(v=>[...v,pos]);return;}
   let selected=layer;
   if(kind==='move'){selected=[...p.layers].reverse().find(l=>l.visible&&hitLayer(l,pos.x,pos.y));if(!selected){setP(v=>({...v,active:null}));return;}setP(v=>({...v,active:selected!.id}));if(selected.locked)return;}
   if(['paint','erase','liquify','resize','rotate'].includes(kind)&&(!selected||selected.locked||!selected.visible)){notify('请先选择一个可见且未锁定的图层');return;}
   if(['paint','erase','liquify'].includes(kind)&&selected?.text){notify('文字图层请先使用“栅格化文字”，再进行像素编辑');return;}
   const d:Gesture={start:pos,last:pos,before,layer:selected,kind,radius:brush/2,strength:strength/100,color,changed:false};drag.current=d;e.currentTarget.setPointerCapture(e.pointerId);
   if(['paint','erase','liquify'].includes(kind)){setRasterBusy(true);try{const c=await layerCanvas(selected!);if(drag.current!==d)return;d.raster=c;paintStep(d,pos);d.changed=kind!=='liquify';previewRaster(d);if(d.ended)pointerUp();}catch(error){cancelGesture();notify(error);}finally{setRasterBusy(false);}return;}
   if(['rectangle','circle','crop'].includes(kind)){setRect(null);maskCanvas.current!.getContext('2d')!.clearRect(0,0,p.width,p.height);}
   if(kind==='brush'){const ctx=maskCanvas.current!.getContext('2d')!;ctx.fillStyle='white';ctx.beginPath();ctx.arc(pos.x,pos.y,brush/2,0,Math.PI*2);ctx.fill();d.changed=true;}
 }
 function paintStep(d:Gesture,pos:Point){if(!d.layer||!d.raster)return;const a=layerPoint(d.layer,d.last),b=layerPoint(d.layer,pos),ctx=d.raster.getContext('2d')!,radius=Math.max(1,d.radius/d.layer.scale);
   if(d.kind==='liquify')liquify(ctx,a,b,radius,d.strength);
   else{ctx.save();ctx.globalCompositeOperation=d.kind==='erase'?'destination-out':'source-over';ctx.strokeStyle=d.color;ctx.fillStyle=d.color;ctx.lineWidth=radius*2;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();if(a.x===b.x&&a.y===b.y){ctx.beginPath();ctx.arc(b.x,b.y,radius,0,Math.PI*2);ctx.fill();}ctx.restore();}d.last=pos;
 }
 function previewRaster(d:Gesture){if(!d.layer||!d.raster)return;const revision=++pixelRevision.current,next={...d.before,layers:d.before.layers.map(l=>l.id===d.layer!.id?rasterUpdate(l,d.raster!):l)};void renderLayers(next,next.layers).then(c=>{if(drag.current===d&&revision===pixelRevision.current&&stage.current){const ctx=stage.current.getContext('2d')!;ctx.clearRect(0,0,p.width,p.height);ctx.drawImage(c,0,0);}}).catch(notify);}
 function pointerMove(e:React.PointerEvent<HTMLElement>){const d=drag.current;if(!d)return;const pos=point(e),ctx=maskCanvas.current!.getContext('2d')!;
   if(['paint','erase','liquify'].includes(d.kind)){if(!d.raster)return;paintStep(d,pos);d.changed=true;previewRaster(d);return;}
   if(d.kind==='move'&&d.layer){d.changed=true;setP({...d.before,active:d.layer.id,layers:d.before.layers.map(l=>l.id===d.layer!.id?{...l,x:Math.max(-20000,Math.min(20000,Math.round(l.x+pos.x-d.start.x))),y:Math.max(-20000,Math.min(20000,Math.round(l.y+pos.y-d.start.y)))}:l)});}
   else if((d.kind==='resize'||d.kind==='rotate')&&d.layer){const l=d.layer,w=l.width*l.scale,h=l.height*(l.scaleY??l.scale),cx=l.x+w/2,cy=l.y+h/2;let values:Partial<Layer>;
     if(d.kind==='resize'){const ratio=Math.max(Math.max(.01/l.scale,.01/(l.scaleY??l.scale)),Math.min(Math.min(20/l.scale,20/(l.scaleY??l.scale)),Math.hypot(pos.x-cx,pos.y-cy)/Math.max(1,Math.hypot(d.start.x-cx,d.start.y-cy))));values={scale:l.scale*ratio,scaleY:(l.scaleY??l.scale)*ratio,x:Math.max(-20000,Math.min(20000,cx-w*ratio/2)),y:Math.max(-20000,Math.min(20000,cy-h*ratio/2))};}
     else{const angle=(l.rotation??0)+(Math.atan2(pos.y-cy,pos.x-cx)-Math.atan2(d.start.y-cy,d.start.x-cx))*180/Math.PI;values={rotation:Math.round(((angle+540)%360)-180)};}d.changed=true;setP({...d.before,layers:d.before.layers.map(v=>v.id===l.id?{...v,...values}:v)});
   }else if(d.kind==='brush'){ctx.strokeStyle='white';ctx.lineWidth=brush;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(d.last.x,d.last.y);ctx.lineTo(pos.x,pos.y);ctx.stroke();d.last=pos;d.changed=true;}
   else if(['rectangle','circle','crop'].includes(d.kind)){const r=selectionRect(d.start,pos,p.width,p.height);setRect(r);ctx.clearRect(0,0,p.width,p.height);ctx.fillStyle='white';if(d.kind!=='crop'){ctx.beginPath();if(d.kind==='circle')ctx.ellipse(r.x+r.width/2,r.y+r.height/2,r.width/2,r.height/2,0,0,Math.PI*2);else ctx.rect(r.x,r.y,r.width,r.height);ctx.fill();}d.changed=r.width>0&&r.height>0;}
 }
 function pointerUp(){const d=drag.current;if(!d)return;if(['paint','erase','liquify'].includes(d.kind)&&!d.raster){d.ended=true;return;}drag.current=null;++pixelRevision.current;if(!d.changed){setP(v=>({...v}));return;}let next=latest.current;
   if(d.raster&&d.layer)next={...d.before,layers:d.before.layers.map(l=>l.id===d.layer!.id?rasterUpdate(l,d.raster!):l)};
   else if(['brush','rectangle','circle'].includes(d.kind))next={...d.before,mask:maskCanvas.current!.toDataURL('image/png'),mode:'mask'};
   else if(d.kind==='crop')return;
   setHistory(h=>[...h.slice(-19),d.before]);setRedo([]);setP(next);
 }
 async function applyCrop(target:'canvas'|'layer'){if(!rect)return;try{if(target==='canvas')change(cropDocument(p,rect));else{if(!layer||layer.locked)throw Error('请选择未锁定的图层');const before=latest.current,l=await cropLayer(layer,rect);if(latest.current!==before)throw Error('工程已改变，请重新裁剪');change({...p,mask:null,layers:p.layers.map(x=>x.id===l.id?l:x)});}setRect(null);setTool('move');}catch(e){notify(e);}}
 function createDocument(name:string,width:number,height:number,background:string|null){try{
   const next={...emptyProject(),name:name||'未命名工程',width,height};
   if(background){const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d')!;ctx.fillStyle=background;ctx.fillRect(0,0,width,height);const layer:Layer={id:crypto.randomUUID(),name:'背景',source:canvas.toDataURL('image/png'),width,height,x:0,y:0,scale:1,opacity:1,visible:true,locked:false,reference:false};next.layers=[layer];next.active=layer.id;}
   change(next);setRect(null);setPolygon([]);setTool('move');setZoom(Math.min(100,Math.max(5,Math.round(600/Math.max(width,height)*100))));setNewDialog(false);
  }catch(e){notify(e);}}
 async function exportProject(){await download(new Blob([JSON.stringify(p)],{type:'application/json'}),`${p.name||'project'}.laimage`);notify('工程已导出，包含图层、文字、滤镜与遮罩');}
 async function importProject(f:File){if(importLock.current){notify('正在读取文件，请稍候');return;}importLock.current=true;setImporting(true);try{if(f.size>200*1024*1024)throw Error('工程不能超过 200 MB');const before=latest.current,next=parseProject(JSON.parse(await f.text()));await Promise.all(next.layers.map(l=>loadImage(l.source)));if(next.mask)await loadImage(next.mask);if(latest.current!==before)throw Error('读取期间工程已改变，请重新导入');change(next);setRect(null);setPolygon([]);setTool('move');notify('工程已导入');}catch(e){notify(e);}finally{importLock.current=false;setImporting(false);}}
 async function submitRepair(prompt:string){
  const source=latest.current;if(!source.layers.some(l=>l.visible))throw Error('请先添加图片');
  setSubmission('正在裁切选区与上下文…');const {group,inputs}=await prepareRepair(source);const submitted:Job[]=[];
  try{for(let i=0;i<inputs.length;i++){setSubmission(`按原始像素提交 ${i+1} / ${inputs.length} 分块`);const input=inputs[i],reference=await upload(input.reference,'region.png'),mask=await upload(input.mask,'selection-mask.png');
    const job=await api<Job>('/v1/jobs',{method:'POST',body:JSON.stringify({mode:'mask',prompt,negative:source.negative,references:[reference.id],mask:mask.id,width:input.tile.width,height:input.tile.height,steps:source.steps,cfg:source.cfg,seed:source.seed,loras:adapters(source)})});input.tile.jobId=job.id;submitted.push(job);setJobs(v=>[job,...v]);
    const next={...group,tiles:group.tiles.map(t=>({...t}))};setRepairGroups(v=>[next,...v.filter(g=>g.id!==group.id)].slice(0,20));await saveRepairGroups([next,...repairGroups.filter(g=>g.id!==group.id)].slice(0,20));
   }setAiAction(null);notify(`已提交 ${inputs.length} 个原像素分块；完成后点击“贴回选区”，整图尺寸保持 ${source.width} × ${source.height}`);
  }catch(error){await Promise.allSettled(submitted.map(j=>api(`/v1/jobs/${j.id}/cancel`,{method:'POST'})));setRepairGroups(v=>v.filter(g=>g.id!==group.id));throw error;}finally{setSubmission('');}
 }
 async function applyRepair(group:RepairGroup){setAssembling(true);try{const before=latest.current;if(documentKey(before)!==group.documentKey)throw Error('当前工程或画布尺寸已改变，请先恢复发起修复时的工程');if(before.layers.length>=50)throw Error('最多 50 个图层，请先删除不需要的图层');const l=await repairLayer(group,async id=>(await request(`/v1/jobs/${id}/image`)).blob());if(latest.current!==before)throw Error('读取结果期间工程已改变，请重新贴回');change({...before,layers:[...before.layers,l],active:l.id,mask:null});setRect(null);setTool('move');notify('已按原始像素贴回选区，原图层保留，可撤销');}catch(e){notify(e);}finally{setAssembling(false);}}
 async function generate(selectionPrompt?:string){setBusy(true);try{if(selectionPrompt!==undefined||['brush','circle','mask'].includes(latest.current.mode)){if(!repairReady)throw Error('正在恢复局部任务，请稍后重试');await submitRepair(selectionPrompt??latest.current.prompt);return;}const source=latest.current,active=source.layers.filter(l=>l.visible&&l.reference);if(active.length>10)throw Error('最多选择 10 个参考图层');
   const references:string[]=[];for(const l of active)references.push((await upload(await canvasBlob(await renderLayers(source,[l])))).id);
   const size=inferenceSize(source.width,source.height),job=await api<Job>('/v1/jobs',{method:'POST',body:JSON.stringify({mode:source.mode,prompt:source.prompt,negative:source.negative,references,...size,steps:source.steps,cfg:source.cfg,seed:source.seed,loras:adapters(source)})});setJobs(v=>[job,...v]);setAiAction(null);notify('任务已加入队列；完成后可从生成记录添加为新图层');
  }catch(e){notify(e);}finally{setBusy(false);}}
 async function chooseLora(){
  if(!isTauri()){const path=window.prompt('粘贴 LoRA 文件的完整路径')?.trim();if(path)patch({lora:'',loras:[...adapters(p).filter(a=>a.path!==path),newAdapter(path)]});return;}
  try{const selected=await open({multiple:false,filters:[{name:'Safetensors LoRA',extensions:['safetensors']}]});if(typeof selected==='string')patch({lora:'',loras:[...adapters(p).filter(a=>a.path!==selected),newAdapter(selected)]});}
  catch(e){notify(e);}
 }
 async function useResult(job:Job){const group=repairGroups.find(g=>g.tiles.some(t=>t.jobId===job.id));if(group){await applyRepair(group);return;}try{const blob=await(await request(`/v1/jobs/${job.id}/image`)).blob();await addFiles([new File([blob],`${job.id.slice(0,8)}.png`,{type:'image/png'})]);setP(v=>({...v,mode:'continue',mask:null}));setRect(null);}catch(e){notify(e);}}
 const repairFor=(id:string)=>repairGroups.find(g=>g.tiles.some(t=>t.jobId===id));
 const repairComplete=(id:string)=>{const g=repairFor(id);return !g||g.tiles.every(t=>t.jobId&&jobs.some(j=>j.id===t.jobId&&j.status==='completed'));};
 const reorder=(delta:number)=>{const layers=[...p.layers],i=layers.findIndex(l=>l.id===p.active),j=i+delta;if(j>=0&&j<layers.length){[layers[i],layers[j]]=[layers[j],layers[i]];patch({layers});}};
 const showAI=(action:'repair'|'modify'|'remove')=>{setContext(null);setAiPrompt('');setAiAction(action);};
 const selectionButtons=<><button disabled={!p.mask||!layer||layer.locked} onClick={()=>{const before=p;if(layer&&p.mask)void selectionLayerMask(layer,p.mask).then(maskSource=>{if(latest.current!==before)throw Error('工程已改变，请重新应用遮罩');editLayer({maskSource});clearSelection();}).catch(notify);}}>应用图层遮罩</button><button disabled={!p.mask||!connected||busy} onClick={()=>showAI('repair')}><Sparkles size={14}/>AI 修复</button><button disabled={!p.mask||!connected||busy} onClick={()=>showAI('modify')}>AI 修改</button><button disabled={!p.mask||!connected||busy} onClick={()=>showAI('remove')}>AI 移除</button></>;
 return <div className="editor">
  <TitleBar documentOpen={hasDocument} name={p.name} onNameChange={name=>setP({...p,name:name.slice(0,500)})} connected={connected} notify={notify}>
   {onChat&&<Button role="menuitem" onClick={()=>{if(latest.current===initialProject.current){onChat();return;}void saveDraft(latest.current).then(()=>onChat()).catch(notify);}}><Sparkles size={16}/>切换到对话模式</Button>}
   <Button role="menuitem" onClick={()=>setNewDialog(true)}><FilePlus size={16}/>新建</Button>
   <Button role="menuitem" disabled={importing} onClick={()=>openFile.current?.click()}><FolderOpen size={16}/>打开</Button>
   <RecentOperations menuItem project={p} connected={connected} restore={next=>{change(next);setTool('move');setRect(null);setPolygon([]);}} notify={notify}/>
   <Button role="menuitem" disabled={importing} onClick={()=>file.current?.click()}><ImagePlus size={16}/>导入为图层…</Button>
   <Button role="menuitem" disabled={!hasDocument} onClick={()=>void exportProject().catch(notify)}><Save size={16}/>另存工程 .laimage</Button>
   <Button role="menuitem" disabled={!hasDocument} onClick={()=>setExportDialog(true)}><Download size={16}/>导出 PNG / JPG…</Button>
   <div role="separator" className="image-menu-separator"/>
   <Button role="menuitem" disabled={!p.mask||!connected||busy} onClick={()=>showAI('repair')}><Sparkles size={16}/>选区 AI 修复…</Button>
   <Button role="menuitem" disabled={!p.mask||!connected||busy} onClick={()=>showAI('modify')}>选区 AI 修改…</Button>
   <Button role="menuitem" disabled={!p.mask||!connected||busy} onClick={()=>showAI('remove')}>选区 AI 移除…</Button>
   <Button role="menuitem" onClick={()=>{setSettings(true);void modelPreferences.load().then(setConfig).catch(notify);}}><Settings size={16}/>模型与服务设置</Button>
  </TitleBar>
  <div className="workspace">
   <aside className="tools" aria-label="图片工具">{toolItems.map(([key,Icon,title])=><button key={key} disabled={!hasDocument} className={tool===key?'selected':''} aria-label={title} aria-pressed={tool===key} title={title} onClick={()=>chooseTool(key)}><Icon size={20}/></button>)}<hr/><button title="添加图片图层" aria-label="添加图片图层" onClick={()=>file.current?.click()}><ImagePlus size={20}/></button><button disabled={!hasDocument} title="添加文字图层" aria-label="添加文字图层" onClick={addText}><Type size={20}/></button><button disabled={!hasDocument} title="导入独立遮罩" onClick={()=>maskFile.current?.click()}><Upload size={19}/></button><hr/><button title="撤销 Ctrl+Z" disabled={!history.length} onClick={undo}><RotateCcw size={19}/></button><button title="重做 Ctrl+Shift+Z" disabled={!redo.length} onClick={redoAction}><RotateCcw size={19} style={{transform:'scaleX(-1)'}}/></button></aside>
   <main><div className="canvas-bar"><span>{hasDocument?`${p.width} × ${p.height} · RGBA`:'未打开文档'}</span>{importing&&<span className="document-import-status" role="status"><Loader2 size={14} className="spin"/>正在打开文件…</span>}<span>{toolItems.find(t=>t[0]===tool)?.[2].split('（')[0]}</span>{['brush','paint','erase','liquify'].includes(tool)&&<><label>笔径<input type="range" min="4" max="500" value={brush} onChange={e=>setBrush(+e.target.value)}/>{brush}</label>{tool==='paint'&&<input aria-label="涂抹颜色" type="color" value={color} onChange={e=>setColor(e.target.value)}/>} {tool==='liquify'&&<label>强度<input type="range" min="1" max="100" value={strength} onChange={e=>setStrength(+e.target.value)}/>{strength}%</label>}</>}<label className="zoom">缩放<Select disabled={!hasDocument} value={zoom} onChange={e=>setZoom(+e.target.value)}>{[...new Set([5,10,25,40,50,60,75,100,150,200,zoom])].sort((a,b)=>a-b).map(v=><option key={v} value={v}>{v}%</option>)}</Select></label></div>
    {(p.mask||polygon.length>0||tool==='crop')&&<div className="selection-bar">{tool==='crop'?<><span>{rect?`${rect.width} × ${rect.height} px`:'拖动绘制矩形裁剪区域'}</span><button disabled={!rect} onClick={()=>void applyCrop('canvas')}>裁剪画布</button><button disabled={!rect||!layer||layer.locked} onClick={()=>void applyCrop('layer')}>裁剪图像图层</button></>:polygon.length>0?<><span>点击添加顶点，双击或 Enter 闭合</span><button disabled={polygon.length<3} onClick={finishPolygon}>闭合选区</button></>:<><span>选区 / 遮罩</span>{selectionButtons}</>}<button onClick={clearSelection}>取消选区 Esc</button></div>}
    <div className="canvas-scroll" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void addFiles(e.dataTransfer.files);}} onPointerDown={()=>setContext(null)}>{hasDocument?<div className="canvas-wrap checker" style={{width:p.width*zoom/100,height:p.height*zoom/100}}>
     <canvas ref={stage} width={p.width} height={p.height}/><canvas className={'mask '+(tool==='move'?'moving':'drawing')} ref={maskCanvas} width={p.width} height={p.height} onPointerDown={e=>void pointerDown(e)} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={cancelGesture} onDoubleClick={()=>{if(tool==='lasso')finishPolygon();}} onContextMenu={e=>{e.preventDefault();if(p.mask)setContext({x:e.clientX,y:e.clientY});}}/>
     {tool==='move'&&layer?.visible&&<div className="transform-box" style={{left:layer.x*zoom/100,top:layer.y*zoom/100,width:layer.width*layer.scale*zoom/100,height:layer.height*(layer.scaleY??layer.scale)*zoom/100,transform:`rotate(${layer.rotation??0}deg)`}}>{!layer.locked&&<><button className="resize-handle" aria-label="等比缩放图层" title="拖动等比缩放" onPointerDown={e=>void pointerDown(e,'resize')} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={cancelGesture}/><button className="rotate-handle" aria-label="旋转图层" title="拖动旋转" onPointerDown={e=>void pointerDown(e,'rotate')} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={cancelGesture}><RotateCcw size={12}/></button></>}</div>}
     {(polygon.length>0||tool==='crop'&&rect)&&<svg className="selection-outline" viewBox={`0 0 ${p.width} ${p.height}`}><g fill="none" stroke="var(--ui-accent-text)" strokeWidth={2*100/zoom} strokeDasharray={`${6*100/zoom} ${4*100/zoom}`}>{polygon.length>0&&<polyline points={polygon.map(v=>`${v.x},${v.y}`).join(' ')}/>} {tool==='crop'&&rect&&<rect x={rect.x} y={rect.y} width={rect.width} height={rect.height}/>}</g>{polygon.map((v,i)=><circle key={i} cx={v.x} cy={v.y} r={4*100/zoom} fill="var(--ui-accent)"/>)}</svg>}
    </div>:<div className="workspace-welcome"><ImagePlus size={35}/><b>打开图片，或新建画布</b><span>将图片拖到这里，自动按原图尺寸创建画布</span><div className="empty-actions"><Button onClick={()=>openFile.current?.click()}>打开</Button><Button onClick={()=>setNewDialog(true)}>新建</Button></div></div>}</div>
    <section className="results"><div className="section-title"><b>生成记录</b><span>{jobs.length}</span></div><div className="result-strip">{!jobs.length&&<p className="muted">AI 结果保留在这里，可添加为新图层；普通图片编辑无需加载模型。</p>}{jobs.filter(j=>{const g=repairFor(j.id);return !g||g.tiles[0]?.jobId===j.id;}).map(j=><article className="result" key={j.id}>{previews[j.id]?<GeneratedImage src={previews[j.id]} alt={j.request.prompt} file={j.file} onError={notify}/>:<div className="job-state">{['queued','running'].includes(j.status)?<Loader2 className="spin"/>:<span>!</span>}<small>{({queued:'排队中',running:'生成中',failed:'失败',cancelled:'已取消'} as Record<string,string>)[j.status]} {j.status==='running'?`${j.progress}%`:''}</small></div>}<div><b>{repairFor(j.id)?'原像素局部修复':modes[j.request.mode]}</b> <JobTime job={j}/>{repairFor(j.id)&&<small>{repairFor(j.id)!.tiles.filter(t=>jobs.some(x=>x.id===t.jobId&&x.status==='completed')).length} / {repairFor(j.id)!.tiles.length} 分块完成</small>}<small title={j.request.prompt}>{j.request.prompt}</small>{j.error&&<details><summary>查看错误</summary><p>{j.error}</p></details>}<div className="result-actions">{j.status==='completed'?<><button disabled={assembling||!repairComplete(j.id)} onClick={()=>void useResult(j)}><ImagePlus size={14}/>{repairFor(j.id)?'贴回选区':'作为图层'}</button><button title="下载 PNG" onClick={()=>setSaveJob(j.id)}><Download size={14}/></button><RevealImage file={j.file} onError={notify}/></>:['queued','running'].includes(j.status)&&<button onClick={()=>void api(`/v1/jobs/${j.id}/cancel`,{method:'POST'}).catch(notify)}>取消</button>}</div></div></article>)}</div></section>
   </main>
   <aside className="properties"><section><div className="section-title"><b><SlidersHorizontal size={16}/> 画布</b><AutocompleteSelect aria-label="画布尺寸" value={`${p.width}x${p.height}`} onChange={e=>{if(e.target.value==='background'){try{change(fitDocumentToBackground(p));setRect(null);setPolygon([]);notify('画布已适应背景图原始尺寸');}catch(error){notify(error);}return;}const [width,height]=e.target.value.split('x').map(Number);patch({width,height,mask:null});setRect(null);setPolygon([]);}}><option value="background" disabled={!p.layers.length}>适应输入图像（BG 层）</option>{!canvasPresets.some(([w,h])=>w===p.width&&h===p.height)&&<option value={`${p.width}x${p.height}`}>{p.width} × {p.height}</option>}{canvasPresets.map(([w,h])=><option key={w+'x'+h} value={w+'x'+h}>{w} × {h}</option>)}</AutocompleteSelect></div><div className="document-actions"><button onClick={()=>setExportDialog(true)}><Download size={14}/>导出图片</button><button onClick={()=>void exportProject().catch(notify)}><Save size={14}/>另存工程</button></div></section>
    <section><div className="section-title"><b><Layers size={16}/> 图层</b><div><button disabled={!hasDocument} title="添加文字图层" onClick={addText}><Type size={17}/></button><button title="添加图片图层" onClick={()=>file.current?.click()}><ImagePlus size={17}/></button></div></div><p className="hint">最底层为 BG；勾选参与生成，眼睛控制画布显示。</p><div className="layer-list">{[...p.layers].reverse().map(l=><div key={l.id} className={'layer '+(p.active===l.id?'active':'')} onClick={()=>setP({...p,active:l.id})}><button title={l.visible?'隐藏':'显示'} onClick={e=>{e.stopPropagation();patch({layers:p.layers.map(x=>x.id===l.id?{...x,visible:!x.visible}:x)});}}>{l.visible?<Eye size={15}/>:<EyeOff size={15}/>}</button><img className="checker" src={l.source} alt=""/><span>{l.text?'T · ':''}{l.name}</span>{l.locked&&<Lock size={12}/>}<input type="checkbox" title="参与生成" aria-label={`${l.name} 参与生成`} checked={l.reference} onClick={e=>e.stopPropagation()} onChange={e=>patch({layers:p.layers.map(x=>x.id===l.id?{...x,reference:e.target.checked}:x)})}/></div>)}</div><div className="layer-actions"><button title="上移" disabled={!layer} onClick={()=>reorder(1)}><ArrowUp size={16}/></button><button title="下移" disabled={!layer} onClick={()=>reorder(-1)}><ArrowDown size={16}/></button><button title="复制图层" disabled={!layer||p.layers.length>=50} onClick={()=>{if(layer){const copy={...layer,id:crypto.randomUUID(),name:layer.name+' 副本'};patch({layers:[...p.layers,copy],active:copy.id});}}}><Copy size={15}/></button><button title="锁定 / 解锁" disabled={!layer} onClick={()=>patch({layers:p.layers.map(l=>l.id===layer?.id?{...l,locked:!l.locked}:l)})}>{layer?.locked?<Lock size={15}/>:<Unlock size={15}/>}</button><button title="删除图层" disabled={!layer||layer.locked} onClick={()=>patch({layers:p.layers.filter(l=>l.id!==p.active),active:null})}><Trash2 size={15}/></button></div>{layer&&<><LayerProperties layer={layer} edit={editLayer}/>{layer.text&&<button className="rasterize-button" disabled={layer.locked} onClick={()=>{editLayer({text:undefined});notify('文字已栅格化，可用撤销恢复文字编辑');}}>栅格化文字</button>}</>}</section>
    <section className="generation"><fieldset className="generation-fields" disabled={!hasDocument}>
      <label>AI 操作<AutocompleteSelect value={p.mode} onChange={e=>{const mode=e.target.value as Mode;patch({mode,...(mode==='panorama'?{width:2048,height:1024,mask:null}:{})});if(mode==='brush'||mode==='circle')setTool(mode);}}>{Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</AutocompleteSelect></label>
      <label>提示词<textarea rows={4} maxLength={12000} placeholder="描述要生成的画面或修改…" value={p.prompt} onChange={e=>setP({...p,prompt:e.target.value})}/></label>
      <p className="hint">{p.layers.filter(l=>l.visible&&l.reference).length} 个可见图层参与生成 · 参考图按从底到顶编号。选区 AI 会先合成可见图层作为底图。</p>
      <details><summary>生成参数 <ChevronDown size={14}/></summary>
        <label>负面提示词<input maxLength={4000} value={p.negative} onChange={e=>setP({...p,negative:e.target.value})}/></label>
        <div className="fields"><label>步数<input type="number" min="1" max="80" value={p.steps} onChange={e=>setP({...p,steps:Math.max(1,Math.min(80,Math.round(+e.target.value)))})}/></label><label>引导强度<input type="number" min="1" max="10" step="0.5" value={p.cfg} onChange={e=>setP({...p,cfg:Math.max(1,Math.min(10,+e.target.value))})}/></label></div>
        <label>种子（-1 随机）<input type="number" value={p.seed} onChange={e=>setP({...p,seed:Math.max(-1,Math.min(2**32-1,Math.round(+e.target.value)))})}/></label>
        <LoraList value={adapters(p)} options={config?.catalog?.loras.qwen_image21} change={loras=>patch({lora:'',loras})}/>
        <Button onClick={()=>void chooseLora()}><FolderOpen size={16}/>添加 LoRA 文件</Button>
        {p.cfg===1&&p.negative&&<p className="hint">引导强度为 1 时负面提示词不生效。</p>}
      </details>
      <Button variant="primary" disabled={busy||!connected||!p.prompt.trim()} onClick={()=>void generate()}>{busy?<Loader2 size={18} className="spin"/>:<Sparkles size={18}/>}生成</Button>
    </fieldset></section>
   </aside>
  </div>
  {newDialog&&<NewDocumentDialog onClose={()=>setNewDialog(false)} onCreate={createDocument}/>}
  {importWarnings.length>0&&<Dialog title="导入说明" onClose={()=>setImportWarnings([])} footer={<Button variant="primary" onClick={()=>setImportWarnings([])}>知道了</Button>}><ul>{importWarnings.map(w=><li key={w}>{w}</li>)}</ul><p className="hint">原始文件未修改，可另存为 .laimage 继续编辑。</p></Dialog>}
  {saveJob&&<SaveGeneratedImageDialog jobId={saveJob} onClose={()=>setSaveJob(null)}/>}
  {exportDialog&&<ExportDialog project={p} onClose={()=>setExportDialog(false)} onExport={async(format,quality,background,description)=>{await download(await exportImage(p,format,quality,background,description),`${p.name||'image'}.${format==='jpeg'?'jpg':'png'}`);setExportDialog(false);notify('图片已导出');}}/>}
  {aiAction&&<Dialog title={{repair:'AI 修复选区',modify:'AI 修改选区',remove:'AI 移除选区内容'}[aiAction]} onClose={()=>{if(!busy)setAiAction(null);}} footer={<><Button disabled={busy} onClick={()=>setAiAction(null)}>取消</Button><Button variant="primary" disabled={busy||!connected||aiAction==='modify'&&!aiPrompt.trim()} onClick={()=>void generate(({repair:'修复选中区域，使纹理、结构、光照与周围自然衔接。',modify:'按照以下指令修改选中区域：',remove:'移除选中区域内的物体，使用周围背景自然填充。'}[aiAction])+(aiPrompt.trim()?'\n'+aiPrompt.trim():''))}>{busy?(submission||'提交中…'):'提交 AI 编辑'}</Button></>}><div className="document-dialog"><p>只发送选区及周围 128 px 上下文，按原始像素处理；大选区自动分块。完成后按原坐标贴回，选区外保留原图。</p><label>{aiAction==='modify'?'修改要求':'补充说明（可选）'}<textarea rows={4} maxLength={11500} value={aiPrompt} onChange={e=>setAiPrompt(e.target.value)} placeholder="例如：将选中的杯子改为蓝色陶瓷杯"/></label></div></Dialog>}
  {context&&<div className="selection-menu" style={{left:Math.min(context.x,window.innerWidth-180),top:Math.min(context.y,window.innerHeight-180)}}>{selectionButtons}<button onClick={clearSelection}>取消选区</button></div>}
  {settings&&<Dialog title="模型与服务" onClose={()=>setSettings(false)} info={<InfoTip text="AI 编辑调用 Image APP 的 127.0.0.1:19877 接口。请先启动 Image APP；普通编辑与本机自动保存无需 AI 服务。"/>}><ImageSettings config={config} onSaved={setConfig} token={token} setToken={setToken} notify={notify} onConnect={()=>{sessionStorage.setItem(`${editorId}-token`,token);void connect().then(()=>modelPreferences.load()).then(setConfig).catch(notify);}}/></Dialog>}
  {message&&<Toast close={()=>setMessage('')}>{message}</Toast>}
  <input hidden ref={file} type="file" accept={imageFileTypes} multiple onChange={e=>{if(e.target.files)void addFiles(e.target.files);e.target.value='';}}/>
  <input hidden ref={openFile} type="file" accept={openFileTypes} onChange={e=>{const f=e.target.files?.[0];if(f)void addFiles([f],true);e.target.value='';}}/>
  <input hidden ref={maskFile} type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f)void(async()=>{if(f.size>32*1024*1024)throw Error('遮罩不能超过 32 MB');const source=await dataURL(f),im=await loadImage(source);if(im.width!==p.width||im.height!==p.height)throw Error('遮罩尺寸必须与画布一致');patch({mask:source,mode:'mask'});setTool('brush');})().catch(notify);e.target.value='';}}/>
 </div>;
}
