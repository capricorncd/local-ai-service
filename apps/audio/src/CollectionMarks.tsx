import {Heart,Star} from 'lucide-react';
export type CollectionMark={rating:number;favorite:boolean};
export function CollectionMarks({kind,name,value,busy,save}:{kind:'workspace'|'album';name:string;value:CollectionMark;busy:boolean;save:(value:Partial<CollectionMark>)=>void}){
    const label=(kind==='album'?'专辑 ':'工作区 ')+(name||'未分组');
    return <div className="collection-marks" aria-label={label+'收藏与评分'}><button className={'icon-button '+(value.favorite?'collection-favorited':'')} aria-label={(value.favorite?'取消收藏':'收藏')+label} aria-pressed={value.favorite} disabled={busy} onClick={()=>save({favorite:!value.favorite})}><Heart size={17} fill={value.favorite?'currentColor':'none'}/></button><div className="song-stars" role="group" aria-label={label+'星级'}>{[1,2,3,4,5].map(n=><button key={n} className={n<=value.rating?'rated':''} aria-label={value.rating===n?'取消'+label+'评分':label+`评为 ${n} 星`} aria-pressed={n<=value.rating} title={value.rating===n?'取消评分':`${n} 星`} disabled={busy} onClick={()=>save({rating:value.rating===n?0:n})}><Star size={17} fill={n<=value.rating?'currentColor':'none'}/></button>)}</div></div>;
}
