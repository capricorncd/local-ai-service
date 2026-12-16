import {useRef,useState} from 'react';
import {Check,Copy} from 'lucide-react';
import {EditableTitle} from '../../../packages/ui/src/EditableTitle';
import {t} from './i18n';
export function SongTitle({title,trackNumber,unplayed,disabled,save,onError}:{title:string;trackNumber:number;unplayed:boolean;disabled:boolean;save:(title:string,trackNumber:number)=>Promise<void>;onError:(error:string)=>void}){
 const tag=String(trackNumber).padStart(3,'0');
 const initial=useRef({title,trackNumber});
 const [number,setNumber]=useState(tag);
 const [copied,setCopied]=useState(false);
 async function copyTitle(){
  try{await navigator.clipboard.writeText(title);setCopied(true);}
  catch{setCopied(false);onError(t('复制失败，请重试。'));}
 }
 return <EditableTitle className="song-title" title={title} save={async name=>{
   const nextTitle=name===initial.current.title?title:name;
   const nextNumber=Number(number)===initial.current.trackNumber?trackNumber:Number(number);
   if(nextTitle!==title||nextNumber!==trackNumber)await save(nextTitle,nextNumber);
  }} disabled={disabled} onError={onError} maxLength={120} label={t('歌名')} labels={{edit:t('重命名'),save:t('保存'),cancel:t('取消')}}
  editField={{changed:Number(number)!==initial.current.trackNumber,reset:()=>{initial.current={title,trackNumber};setNumber(tag);},input:saving=><input className="song-track-input" type="text" inputMode="numeric" required pattern="[0-9]{1,3}" maxLength={3}
   aria-label={t('歌曲序号')} title={t('歌曲序号')} value={number} disabled={saving||disabled} onFocus={e=>e.currentTarget.select()} onChange={e=>setNumber(e.currentTarget.value)}/>}}
  afterTitle={<button type="button" className="editable-title-icon" aria-label={t('复制歌名')} title={t(copied?'已复制':'复制歌名')} onBlur={()=>setCopied(false)} onClick={copyTitle}>{copied?<Check size={14}/>:<Copy size={14}/>}</button>}
  prefix={<span className={'song-tag song-title-tag'+(unplayed?' unplayed':'')} title={unplayed?t('尚未播放'):t('歌曲序号')}>{tag}</span>}/>;
}
