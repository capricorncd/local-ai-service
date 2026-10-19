import {loadImage,type Layer,type Project} from './project';
export type Point={x:number;y:number};
export type Rect=Point&{width:number;height:number};
export function selectionRect(a:Point,b:Point,width:number,height:number):Rect{
  const left=Math.max(0,Math.min(width,Math.floor(Math.min(a.x,b.x)))),top=Math.max(0,Math.min(height,Math.floor(Math.min(a.y,b.y))));
  return {x:left,y:top,width:Math.max(0,Math.min(width,Math.ceil(Math.max(a.x,b.x)))-left),height:Math.max(0,Math.min(height,Math.ceil(Math.max(a.y,b.y)))-top)};
}
export function cropDocument(p:Project,r:Rect):Project{
  if(r.width<1||r.height<1)throw Error('请先绘制矩形裁剪区域');
  return {...p,width:r.width,height:r.height,mask:null,layers:p.layers.map(l=>({...l,x:l.x-r.x,y:l.y-r.y}))};
}
export function layerPoint(l:Layer,p:Point):Point{
  const w=l.width*l.scale,h=l.height*(l.scaleY??l.scale),dx=p.x-l.x-w/2,dy=p.y-l.y-h/2,r=-(l.rotation??0)*Math.PI/180;
  return {x:(dx*Math.cos(r)-dy*Math.sin(r))/l.scale+l.width/2,y:(dx*Math.sin(r)+dy*Math.cos(r))/(l.scaleY??l.scale)+l.height/2};
}
export async function layerCanvas(l:Layer){const c=document.createElement('canvas');c.width=l.width;c.height=l.height;c.getContext('2d')!.drawImage(await loadImage(l.source),0,0,l.width,l.height);return c;}
export function rasterUpdate(l:Layer,c:HTMLCanvasElement):Layer{return {...l,source:c.toDataURL('image/png'),originalSource:l.originalSource??(l.text?undefined:l.source),text:undefined};}
export async function cropLayer(l:Layer,r:Rect):Promise<Layer>{
  const points=[r,{x:r.x+r.width,y:r.y},{x:r.x+r.width,y:r.y+r.height},{x:r.x,y:r.y+r.height}].map(p=>layerPoint(l,p));
  const rect=selectionRect({x:Math.min(...points.map(p=>p.x)),y:Math.min(...points.map(p=>p.y))},{x:Math.max(...points.map(p=>p.x)),y:Math.max(...points.map(p=>p.y))},l.width,l.height);
  if(!rect.width||!rect.height)throw Error('裁剪区域与当前图层不相交');
  const c=document.createElement('canvas');c.width=rect.width;c.height=rect.height;const ctx=c.getContext('2d')!;ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x-rect.x,p.y-rect.y):ctx.moveTo(p.x-rect.x,p.y-rect.y));ctx.closePath();ctx.clip();ctx.drawImage(await loadImage(l.source),-rect.x,-rect.y);
  const angle=(l.rotation??0)*Math.PI/180,sy=l.scaleY??l.scale,dx=(rect.x+rect.width/2-l.width/2)*l.scale,dy=(rect.y+rect.height/2-l.height/2)*sy;
  let maskSource:string|undefined;if(l.maskSource){const m=document.createElement('canvas');m.width=rect.width;m.height=rect.height;m.getContext('2d')!.drawImage(await loadImage(l.maskSource),-rect.x,-rect.y);maskSource=m.toDataURL();}
  return {...rasterUpdate(l,c),maskSource,width:rect.width,height:rect.height,x:l.x+l.width*l.scale/2+dx*Math.cos(angle)-dy*Math.sin(angle)-rect.width*l.scale/2,y:l.y+l.height*sy/2+dx*Math.sin(angle)+dy*Math.cos(angle)-rect.height*sy/2};
}
export async function selectionLayerMask(l:Layer,mask:string){
  const c=document.createElement('canvas');c.width=l.width;c.height=l.height;const ctx=c.getContext('2d')!,a=(l.rotation??0)*Math.PI/180,sx=l.scale,sy=l.scaleY??l.scale,cx=l.x+l.width*sx/2,cy=l.y+l.height*sy/2;
  ctx.setTransform(Math.cos(a)/sx,-Math.sin(a)/sy,Math.sin(a)/sx,Math.cos(a)/sy,l.width/2-(Math.cos(a)*cx+Math.sin(a)*cy)/sx,l.height/2+(Math.sin(a)*cx-Math.cos(a)*cy)/sy);ctx.drawImage(await loadImage(mask),0,0);ctx.resetTransform();
  const pixels=ctx.getImageData(0,0,c.width,c.height);for(let i=0;i<pixels.data.length;i+=4)pixels.data[i+3]=Math.round(pixels.data[i+3]*(pixels.data[i]*.2126+pixels.data[i+1]*.7152+pixels.data[i+2]*.0722)/255);ctx.putImageData(pixels,0,0);
  if(l.maskSource){ctx.globalCompositeOperation='destination-in';ctx.drawImage(await loadImage(l.maskSource),0,0);}
  return c.toDataURL();
}
/** Local push liquify with a smooth radial falloff and bilinear sampling. */
export function liquify(ctx:CanvasRenderingContext2D,from:Point,to:Point,radius:number,strength:number){
  const c=ctx.canvas,dx=(to.x-from.x)*strength,dy=(to.y-from.y)*strength;
  const left=Math.max(0,Math.floor(to.x-radius-Math.abs(dx)-2)),top=Math.max(0,Math.floor(to.y-radius-Math.abs(dy)-2)),right=Math.min(c.width,Math.ceil(to.x+radius+Math.abs(dx)+2)),bottom=Math.min(c.height,Math.ceil(to.y+radius+Math.abs(dy)+2));
  if(right<=left||bottom<=top)return;
  const image=ctx.getImageData(left,top,right-left,bottom-top),out=new ImageData(new Uint8ClampedArray(image.data),image.width,image.height),w=image.width,h=image.height;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const d=Math.hypot(x+left-to.x,y+top-to.y)/radius;if(d>=1)continue;const falloff=(1-d*d)**2,sx=Math.max(0,Math.min(w-1,x-dx*falloff)),sy=Math.max(0,Math.min(h-1,y-dy*falloff)),ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy;
    for(let channel=0;channel<4;channel++){let value=0;for(let yy=0;yy<2;yy++)for(let xx=0;xx<2;xx++)value+=image.data[(Math.min(h-1,iy+yy)*w+Math.min(w-1,ix+xx))*4+channel]*(xx?fx:1-fx)*(yy?fy:1-fy);out.data[(y*w+x)*4+channel]=value;}}
  ctx.putImageData(out,left,top);
}
