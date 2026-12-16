import {useRef,useState,type PointerEvent} from 'react';
import {createPortal} from 'react-dom';
import {Brush,Eraser,Hand,Undo2,Trash2} from 'lucide-react';
import {canvasBlob} from './project';

export type Paint=(mask:Blob,prompt:string)=>Promise<void>;
type Props={width:number;height:number;transform:string;scale:number;paint:Paint;close:()=>void;dialog:HTMLDialogElement};
type Point={x:number;y:number};
type Stroke={points:Point[];size:number;erase:boolean};

function draw(ctx:CanvasRenderingContext2D,stroke:Stroke,start=1){
 const {points,size,erase}=stroke;
 ctx.globalCompositeOperation=erase?'destination-out':'source-over';
 ctx.strokeStyle='white';
 ctx.lineWidth=size;
 ctx.lineCap=ctx.lineJoin='round';
 ctx.beginPath();
 const first=points[start-1];
 ctx.moveTo(first.x,first.y);
 if(points.length===1)ctx.lineTo(first.x+.001,first.y);
 for(let i=start;i<points.length;i++)ctx.lineTo(points[i].x,points[i].y);
 ctx.stroke();
}

export function BrushEditor({width,height,transform,scale,paint,close,dialog}:Props){
 const canvas=useRef<HTMLCanvasElement>(null),cursor=useRef<HTMLSpanElement>(null);
 const strokes=useRef<Stroke[]>([]);
 const [count,setCount]=useState(0),[size,setSize]=useState(48);
 const [tool,setTool]=useState<'brush'|'erase'|'pan'>('brush');
 const [prompt,setPrompt]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 function position(e:PointerEvent<HTMLCanvasElement>){
  const rect=e.currentTarget.getBoundingClientRect();
  const x=e.clientX-rect.left,y=e.clientY-rect.top;
  const ring=cursor.current!;
  ring.style.display='block';
  ring.style.left=e.clientX-e.currentTarget.parentElement!.getBoundingClientRect().left+'px';
  ring.style.top=e.clientY-e.currentTarget.parentElement!.getBoundingClientRect().top+'px';
  return {x:x*width/rect.width,y:y*height/rect.height};
 }
 function undo(clear=false){
  const ctx=canvas.current!.getContext('2d')!;
  ctx.clearRect(0,0,width,height);
  if(clear)strokes.current=[];else strokes.current.pop();
  for(const stroke of strokes.current)draw(ctx,stroke);
  setCount(strokes.current.length);
  setError('');
 }
 async function submit(){
  if(busy||!count)return;
  setBusy(true);
  try{
   const mask=document.createElement('canvas');
   mask.width=width;mask.height=height;
   const ctx=mask.getContext('2d')!;
   ctx.fillStyle='black';
   ctx.fillRect(0,0,width,height);
   ctx.drawImage(canvas.current!,0,0);
   let selected=false;
   for(let y=0;y<height&&!selected;y+=128){
    const pixels=ctx.getImageData(0,y,width,Math.min(128,height-y)).data;
    for(let i=0;i<pixels.length;i+=4)if(pixels[i]){selected=true;break;}
   }
   if(!selected)throw Error('请先涂抹需要修改的区域');
   await paint(await canvasBlob(mask),prompt.trim()||'根据周围画面自然修复涂抹区域，去除瑕疵，保持光影、纹理和风格一致。');
   close();
  }catch(e){setError(e instanceof Error?e.message:String(e));setBusy(false);}
 }
 return <>
  <canvas ref={canvas} className="brush-mask" width={width} height={height} style={{transform,pointerEvents:busy||tool==='pan'?'none':'auto'}}
   onPointerDown={e=>{
    if(!e.isPrimary||e.button!==0)return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const stroke={points:[position(e)],size,erase:tool==='erase'};
    strokes.current.push(stroke);
    draw(e.currentTarget.getContext('2d')!,stroke);
    setCount(strokes.current.length);setError('');
   }}
   onPointerMove={e=>{
    const point=position(e);
    if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
    const stroke=strokes.current.at(-1);
    if(!stroke)return;
    stroke.points.push(point);
    draw(e.currentTarget.getContext('2d')!,stroke,stroke.points.length-1);
   }}
   onPointerLeave={()=>{cursor.current!.style.display='none';}}/>
  <span ref={cursor} className="brush-ring" style={{width:size*scale,height:size*scale}}/>
  {createPortal(<div className="generated-tools brush-tools">
   <strong>局部修改</strong>
   {([['brush','涂抹',Brush],['erase','擦除选区',Eraser],['pan','移动图片',Hand]] as const).map(([value,label,Icon])=>
    <button key={value} title={label} aria-label={label} aria-pressed={tool===value} onClick={()=>setTool(value)}><Icon size={17}/></button>)}
   <input aria-label="笔刷大小" type="range" min="2" max={Math.max(200,Math.round(Math.min(width,height)/3))} value={size} onChange={e=>setSize(+e.target.value)}/>
   <output>{size}px</output>
   <button title="撤销" aria-label="撤销" disabled={busy||!count} onClick={()=>undo()}><Undo2 size={17}/></button>
   <button title="清空选区" aria-label="清空选区" disabled={busy||!count} onClick={()=>undo(true)}><Trash2 size={17}/></button>
   <input className="brush-prompt" aria-label="局部修改说明" placeholder="描述如何修改，留空自动修复" maxLength={12000} value={prompt}
    onChange={e=>setPrompt(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void submit();}}}/>
   <button className="brush-submit" disabled={busy||!count} onClick={()=>void submit()}>{busy?'提交中…':prompt.trim()?'开始修改':'自动修复'}</button>
   {error&&<div role="alert">{error}</div>}
  </div>,dialog)}
 </>;
}
