import {useState} from 'react';
import {AutocompleteSelect} from '@local-ai/ui';
import type {MVPlan,MVStatus,Shot} from './types';
import {Media} from './components';
import {download} from './api';
import './MVPlanPanel.css';
import {vocalPartsLabel,vocalDeliveryLabel} from './karaokeLabels';
import {StoryboardPlayer} from './StoryboardPlayer';

const stages=[['lyrics','歌词对齐'],['script','剧本设计'],['storyboard','分镜设计'],['assets','设定图'],['images','分镜图'],['review','最终确认'],['export','工程导出']] as const;
const statuses:{[K in MVStatus]:string}={pending:'待开始',in_progress:'进行中',needs_review:'待确认',completed:'已完成',failed:'失败'};

export function MVPlanPanel({pid,plan,shots=[],width=1376,height=768,fps=24,onUpdate,report}:{pid:string;plan:MVPlan;shots?:Shot[];width?:number;height?:number;fps?:number;onUpdate:(stage:string,status:MVStatus,note:string)=>Promise<void>;report:(error:unknown)=>void}){
 const [preview,setPreview]=useState(false);
 const [stage,setStage]=useState('lyrics'),[status,setStatus]=useState<MVStatus>(plan.steps.lyrics?.status||'pending'),[note,setNote]=useState(plan.steps.lyrics?.note||''),[saving,setSaving]=useState(false);
 function selectStage(value:string){setStage(value);setStatus(plan.steps[value]?.status||'pending');setNote(plan.steps[value]?.note||'');}
 return <details className="mv-plan-panel" open><summary>{plan.source==='audio'?'音频 APP':'Suno'} · MV 制作计划 <span>{plan.song_title} · v{plan.import_version||1}</span></summary>
  <p className="hint">歌词和风格提示词已带入正文。制作在本应用继续；进度由你手动登记。覆盖发送前的版本可在项目历史中查看。</p>
  <ol className="mv-step-list">{stages.map(([id,label])=><li key={id} data-status={plan.steps[id]?.status||'pending'}><b>{label}</b><span>{statuses[plan.steps[id]?.status||'pending']}</span></li>)}</ol>
  <div className="mv-progress-form"><label>制作阶段<AutocompleteSelect aria-label="MV 制作阶段" value={stage} disabled={saving} onChange={e=>selectStage(e.target.value)}>{stages.map(([id,label])=><option key={id} value={id}>{label}</option>)}</AutocompleteSelect></label>
   <label>状态<AutocompleteSelect aria-label="MV 制作状态" value={status} disabled={saving} onChange={e=>setStatus(e.target.value as MVStatus)}>{Object.entries(statuses).map(([id,label])=><option key={id} value={id}>{label}</option>)}</AutocompleteSelect></label>
   <label className="mv-progress-note">进度备注<input maxLength={2000} value={note} disabled={saving} onChange={e=>setNote(e.target.value)} placeholder="检查结果或失败原因"/></label>
   <button disabled={saving} onClick={async()=>{setSaving(true);try{await onUpdate(stage,status,note);}catch(error){report(error);}finally{setSaving(false);}}}>{saving?'登记中…':'登记进度'}</button>
  </div>
  <div className="mv-preview-actions"><button type="button" className="primary" disabled={!shots.length} onClick={()=>setPreview(true)}>播放分镜</button><span className="hint">{shots.length} 个镜头 · 按原曲与镜头时长预览</span></div>
  {plan.audio&&!preview&&<div className="mv-audio"><Media pid={pid} path={plan.audio} audio/></div>}
  {preview&&<StoryboardPlayer key={pid+plan.song_key} pid={pid} title={plan.song_title} plan={plan} shots={shots} width={width} height={height} fps={fps} onClose={()=>setPreview(false)}/>}
  {plan.karaoke&&<details className="mv-source"><summary>Karaoke 歌词 · {plan.karaoke.lines.length} 行{plan.karaoke.review_count?` · ${plan.karaoke.review_count} 处待检查`:''}</summary><button onClick={()=>download(new Blob([JSON.stringify(plan.karaoke,null,2)],{type:'application/json'}),'karaoke.json').catch(report)}>下载 Karaoke 数据</button><ol>{plan.karaoke.lines.map((line,index)=><li key={index}><span>{line.start_ms===null?'待对齐':`${Math.floor(line.start_ms/60000).toString().padStart(2,'0')}:${(line.start_ms/1000%60).toFixed(3).padStart(6,'0')}`}</span> <span className="mv-vocal-label">{vocalPartsLabel(line)}</span> <span className="mv-vocal-label">{vocalDeliveryLabel(line)}</span> {line.text}{line.needs_review?' · 待检查':''}</li>)}</ol></details>}
  <details className="mv-source"><summary>查看原歌曲资料</summary><p className="hint">{plan.instrumental?'纯音乐 · ':''}{plan.duration_ms?`${(plan.duration_ms/1000).toFixed(1)} 秒 · `:''}来源标识：{plan.song_key}</p><h3>歌词</h3><pre>{plan.lyrics||'暂无歌词'}</pre><h3>风格提示词</h3><pre>{plan.style_prompt||'暂无风格提示词'}</pre></details>
 </details>;
}
