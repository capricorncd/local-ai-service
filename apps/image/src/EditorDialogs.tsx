import {Select} from '@local-ai/ui';
import {useState} from 'react';
import {Dialog,Button} from '@local-ai/ui';
import {validCanvas,type Project} from './project';

const documentPresets=[
  {name:'高清横屏',width:1920,height:1080,category:'屏幕'},
  {name:'4K 横屏',width:3840,height:2160,category:'屏幕'},
  {name:'2K 横屏',width:2560,height:1440,category:'屏幕'},
  {name:'手机竖屏',width:1080,height:1920,category:'移动'},
  {name:'社交方图',width:1080,height:1080,category:'移动'},
  {name:'竖版封面',width:1080,height:1440,category:'移动'},
  {name:'横版照片',width:1800,height:1200,category:'照片'},
  {name:'竖版照片',width:1200,height:1800,category:'照片'},
  {name:'A4（2480 × 3508）',width:2480,height:3508,category:'打印'},
  {name:'A5（1748 × 2480）',width:1748,height:2480,category:'打印'},
  {name:'方形画布',width:1024,height:1024,category:'常用'},
];
export function NewDocumentDialog({onClose,onCreate}:{onClose:()=>void;onCreate:(name:string,w:number,h:number,background:string|null)=>void}){
  const [name,setName]=useState('未命名工程'),[width,setWidth]=useState(1920),[height,setHeight]=useState(1080),[category,setCategory]=useState('常用'),[background,setBackground]=useState('white'),[color,setColor]=useState('#ffffff');
  const selected=documentPresets.find(p=>p.width===width&&p.height===height);
  return <Dialog wide title="新建" onClose={onClose} footer={<><Button onClick={onClose}>取消</Button><Button variant="primary" disabled={!validCanvas(width,height)} onClick={()=>onCreate(name,width,height,background==='transparent'?null:background==='white'?'#ffffff':background==='black'?'#000000':color)}>创建画布</Button></>}>
    <div className="new-document-dialog">
      <div className="document-preset-panel"><div className="document-categories" role="group" aria-label="尺寸分类">{['常用','屏幕','移动','照片','打印'].map(c=><button key={c} type="button" aria-pressed={category===c} onClick={()=>setCategory(c)}>{c}</button>)}</div>
        <div className="document-presets" role="group" aria-label="常用尺寸">{documentPresets.filter(p=>category==='常用'||p.category===category).map(p=><button key={p.name} type="button" className="document-preset" aria-pressed={width===p.width&&height===p.height} onClick={()=>{setWidth(p.width);setHeight(p.height);}}><span className="preset-preview"><span style={{aspectRatio:`${p.width} / ${p.height}`}}/></span><b>{p.name}</b><small>{p.width} × {p.height} px</small></button>)}</div>
      </div>
      <div className="document-dialog document-details"><b>{selected?.name??'自定义尺寸'}</b><label>名称<input maxLength={500} value={name} onChange={e=>setName(e.target.value)}/></label><div className="fields"><label>宽度 px<input type="number" min="1" max="20000" value={width||''} onChange={e=>setWidth(+e.target.value)}/></label><label>高度 px<input type="number" min="1" max="20000" value={height||''} onChange={e=>setHeight(+e.target.value)}/></label></div><button className="swap-dimensions" type="button" onClick={()=>{setWidth(height);setHeight(width);}}>交换宽高</button><label>画布背景<Select value={background} onChange={e=>setBackground(e.target.value)}><option value="white">白色</option><option value="black">黑色</option><option value="custom">自定义纯色</option><option value="transparent">透明</option></Select></label>{background==='custom'&&<label>背景颜色<input type="color" value={color} onChange={e=>setColor(e.target.value)}/></label>}<p className="hint">尺寸单位为像素。最多 2000 万像素，单边最多 20000 px。打印预设按 300 ppi 换算像素。</p>{!validCanvas(width,height)&&<p role="alert">请输入有效的宽高，并将总面积控制在 2000 万像素内。</p>}</div>
    </div>
  </Dialog>;
}
export function ExportDialog({project,onClose,onExport}:{project:Project;onClose:()=>void;onExport:(format:'png'|'jpeg',quality:number,background:string,description:string)=>Promise<void>}){
  const [description,setDescription]=useState('');
  const [format,setFormat]=useState<'png'|'jpeg'>('png'),[quality,setQuality]=useState(92),[background,setBackground]=useState('#ffffff'),[busy,setBusy]=useState(false),[error,setError]=useState('');
  return <Dialog title="导出图片" onClose={()=>{if(!busy)onClose();}} footer={<><Button disabled={busy} onClick={onClose}>取消</Button><Button disabled={busy||!/[\u4e00-\u9fff]/.test(description.trim())} variant="primary" onClick={()=>{setBusy(true);setError('');void onExport(format,quality/100,background,description).catch(e=>setError(String(e.message??e))).finally(()=>setBusy(false));}}>{busy?'正在导出…':'导出'}</Button></>}><div className="document-dialog"><p>{project.width} × {project.height} px · {project.layers.filter(l=>l.visible).length} 个可见图层</p><label>格式<Select aria-label="格式" value={format} onChange={e=>setFormat(e.target.value as 'png'|'jpeg')}><option value="png">PNG · 保留透明度</option><option value="jpeg">JPG · 压缩图片</option></Select></label>{format==='jpeg'&&<><label>质量 {quality}%<input type="range" min="10" max="100" value={quality} onChange={e=>setQuality(+e.target.value)}/></label><label>透明区域底色<input type="color" value={background} onChange={e=>setBackground(e.target.value)}/></label></>}<label>画面描述（中文，供 Timeline 读取）<textarea rows={4} maxLength={12000} value={description} onChange={e=>setDescription(e.target.value)} placeholder="根据实际画布描述人物、服饰、道具、场景等"/></label><p className="hint">PNG 保存 Timeline 可读的描述和来源元数据；JPG 使用 XMP 保存记录，Timeline 的 JPG 读取兼容性未保证。保留图层和文字请另存 .laimage 工程。</p>{error&&<p role="alert">{error}</p>}</div></Dialog>;
}
