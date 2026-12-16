import {Select} from '@local-ai/ui';
import {blendModes,defaultFilters,type Layer,type TextStyle,type Filters} from './project';

export function LayerProperties({layer:l,edit}:{layer:Layer;edit:(v:Partial<Layer>)=>void}){
  const number=(label:string,value:number,onChange:(value:number)=>void,min:number,max:number,step=1)=><label>{label}<input type="number" disabled={l.locked} value={Math.round(value*100)/100} min={min} max={max} step={step} onChange={e=>{const n=e.target.valueAsNumber;if(Number.isFinite(n))onChange(Math.max(min,Math.min(max,n)));}}/></label>;
  const text=(v:Partial<TextStyle>)=>{if(l.text)edit({text:{...l.text,...v}});};
  return <fieldset className="layer-props" disabled={l.locked}>
    <input aria-label="图层名称" maxLength={500} value={l.name} onChange={e=>edit({name:e.target.value})}/>
    <div className="fields">{number('X',l.x,x=>edit({x}),-20000,20000)}{number('Y',l.y,y=>edit({y}),-20000,20000)}</div>
    <div className="fields">{number('宽度 px',l.width*l.scale,w=>edit({scale:w/l.width}),l.width*.01,l.width*20)}{number('高度 px',l.height*(l.scaleY??l.scale),h=>edit({scaleY:h/l.height}),l.height*.01,l.height*20)}</div>
    <div className="fields">{number('等比缩放 %',l.scale*100,s=>edit({scale:s/100,scaleY:(l.scaleY??l.scale)*s/(l.scale*100)}),1,Math.min(2000,2000*l.scale/(l.scaleY??l.scale)))}{number('旋转 °',l.rotation??0,rotation=>edit({rotation}),-360,360)}</div>
    <label>不透明度 {Math.round(l.opacity*100)}%<input type="range" min="0" max="100" value={l.opacity*100} onChange={e=>edit({opacity:+e.target.value/100})}/></label>
    <label>混合模式<Select aria-label="混合模式" value={l.blend??'source-over'} onChange={e=>edit({blend:e.target.value as Layer['blend']})}>{Object.entries(blendModes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label>
    {l.maskSource&&<div className="layer-mask-property"><img src={l.maskSource} alt="图层遮罩"/><button onClick={()=>edit({maskSource:undefined})}>移除图层遮罩</button></div>}
    {l.text&&<div className="text-properties"><b>文字</b><label>内容<textarea aria-label="文字内容" rows={3} maxLength={10000} value={l.text.content} onChange={e=>text({content:e.target.value})}/></label><label>字体<Select aria-label="字体" value={l.text.fontFamily} onChange={e=>text({fontFamily:e.target.value})}>{['Microsoft YaHei','SimSun','SimHei','Arial','Georgia','Times New Roman','Courier New'].map(f=><option key={f}>{f}</option>)}</Select></label>
      <div className="fields">{number('字号',l.text.fontSize,fontSize=>text({fontSize}),1,1000)}<label>颜色<input aria-label="文字颜色" type="color" value={l.text.color} onChange={e=>text({color:e.target.value})}/></label></div>
      <div className="text-style">{(['bold','italic','underline'] as const).map((k,i)=><button key={k} aria-pressed={l.text![k]} title={['粗体','斜体','下划线'][i]} onClick={()=>text({[k]:!l.text![k]})}>{['B','I','U'][i]}</button>)}<Select aria-label="文字对齐" value={l.text.align} onChange={e=>text({align:e.target.value as TextStyle['align']})}><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></Select></div>
      {number('行距',l.text.lineHeight,lineHeight=>text({lineHeight}),1,3,.1)}<p className="hint">使用本机可用字体；缺失字体会使用系统替代字体。</p></div>}
    <details className="filter-properties"><summary>滤镜与调整</summary>{(Object.entries({brightness:'亮度',contrast:'对比度',saturate:'饱和度',blur:'模糊',grayscale:'黑白',sepia:'复古',invert:'反相'}) as [keyof Filters,string][]).map(([key,label])=><label key={key}>{label} {(l.filters??defaultFilters)[key]}{key==='blur'?' px':'%'}<input aria-label={label} type="range" min="0" max={key==='blur'?50:['brightness','contrast','saturate'].includes(key)?300:100} value={(l.filters??defaultFilters)[key]} onChange={e=>edit({filters:{...(l.filters??defaultFilters),[key]:+e.target.value}})}/></label>)}<button onClick={()=>edit({filters:{...defaultFilters}})}>重置滤镜</button></details>
  </fieldset>;
}
