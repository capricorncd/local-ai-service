import {Select} from '../../../packages/ui/src/Select';
import {useEffect, useId, useRef} from 'react';
import {Search, SlidersHorizontal, ChevronDown, Heart, Star, X, ListMusic, Play} from 'lucide-react';
import {t} from './i18n';
import {songLanguageOptions} from './songLanguages';
import {songSortOptions} from './musicSorting';

export function SongFilters({scope,setScope,albumDisabled=false,query,setQuery,tag,setTag,rating,setRating,favorites,setFavorites,scores,setScores,audio,setAudio,language,setLanguage,order,setOrder}: {
  scope:'workspace'|'album';setScope:(value:'workspace'|'album')=>void;albumDisabled?:boolean;
  query:string;setQuery:(value:string)=>void;tag:string;setTag:(value:string)=>void;
  language:string;setLanguage:(value:string)=>void;order:string;setOrder:(value:string)=>void;
  rating:string;setRating:(value:string)=>void;favorites:boolean;setFavorites:(value:boolean)=>void;scores:boolean;setScores:(value:boolean)=>void;audio:boolean;setAudio:(value:boolean)=>void;
}) {
  const details=useRef<HTMLDetailsElement>(null),scopeId=useId();
  const active=Number(tag!=='*')+Number(rating!=='*')+Number(favorites)+Number(scores)+Number(audio)+Number(language!=='*')+Number(scope!=='workspace');
  useEffect(()=>{
    const dropdown=details.current;
    const panel=dropdown?.closest('.music-song-panel'),toolbar=dropdown?.parentElement;
    const popup=dropdown?.querySelector<HTMLElement>('.song-filter-popover');
    if(!dropdown||!panel||!toolbar||!popup)return;
    const position=()=>{
      const bounds=panel.getBoundingClientRect(),button=dropdown.getBoundingClientRect();
      const above=button.top-bounds.top-12,below=bounds.bottom-button.bottom-12;
      const openAbove=dropdown.open&&below<popup.scrollHeight&&above>below;
      dropdown.toggleAttribute('data-open-above',openAbove);
      dropdown.style.setProperty('--filter-room',Math.max(0,openAbove?above:below)+'px');
    };
    position();
    const observer=new ResizeObserver(position);
    observer.observe(panel);observer.observe(toolbar);
    dropdown.addEventListener('toggle',position);
    return ()=>{observer.disconnect();dropdown.removeEventListener('toggle',position);};
  },[]);
  useEffect(()=>{
    const outside=(e:PointerEvent)=>{if(!details.current?.contains(e.target as Node))details.current?.removeAttribute('open');};
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&details.current?.open){details.current.open=false;details.current.querySelector('summary')?.focus();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[]);
  return <div className="song-filter-toolbar"><div className="song-search"><Search size={16}/><input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t('搜索歌名、风格')} aria-label={t('搜索歌名、风格')}/>{query&&<button type="button" aria-label={t('清除搜索')} title={t('清除搜索')} onClick={()=>setQuery('')}><X size={14}/></button>}</div><details ref={details} className="song-filter-dropdown"><summary className={active?'has-filters':''}><SlidersHorizontal size={16}/>{t('筛选')}{active>0&&<span className="filter-count">{active}</span>}<ChevronDown size={15}/></summary><div className="song-filter-popover"><div className="filter-popover-heading"><strong>{t('筛选')}</strong><button type="button" className="text-button" disabled={!active} onClick={()=>{setScope('workspace');setTag('*');setRating('*');setFavorites(false);setScores(false);setAudio(false);setLanguage('*');}}>{t('重置筛选')}</button></div><fieldset className="song-scope-filter"><legend>{t('歌曲范围')}</legend><label><input type="radio" name={scopeId} value="workspace" checked={scope==='workspace'} onChange={()=>setScope('workspace')}/>{t('工作区')}</label><label><input type="radio" name={scopeId} value="album" checked={scope==='album'} disabled={albumDisabled} onChange={()=>setScope('album')}/>{t('专辑')}</label></fieldset><label className="song-language-filter">歌曲语言<Select aria-label="歌曲语言筛选" value={language} onChange={e=>setLanguage(e.target.value)}><option value="*">全部语言</option>{songLanguageOptions.map(([code,label])=><option key={code} value={code}>{label}</option>)}</Select></label><div className="filter-track-types"><span>{t('音轨类型')}</span><div className="filter-track-tags" role="group" aria-label={t('音轨类型')}>{[['original',t('原曲')],['vocals',t('人声')],['instrumental',t('伴奏')]].map(([value,label])=><button key={value} type="button" className={'filter-tag '+(tag===value?'selected':'')} aria-pressed={tag===value} onClick={()=>setTag(tag===value?'*':value)}>{label}</button>)}</div></div><div className="filter-rating"><span>{t('星级筛选')}</span><div className="filter-stars" role="group" aria-label={t('星级筛选')}>{[1,2,3,4,5].map(n=><button key={n} type="button" className={n<=Number(rating)?'selected':''} aria-pressed={rating===String(n)} aria-label={t('{0} 星',n)} title={t('{0} 星',n)} onClick={()=>setRating(rating===String(n)?'*':String(n))}><Star size={24} fill={n<=Number(rating)?'currentColor':'none'}/></button>)}</div></div><div className="filter-favorite-tags"><button type="button" className={'filter-tag '+(audio?'selected':'')} aria-pressed={audio} onClick={()=>setAudio(!audio)}><Play size={15}/>{t('仅看有音频')}</button><button type="button" className={'filter-tag '+(scores?'selected':'')} aria-pressed={scores} onClick={()=>setScores(!scores)}><ListMusic size={15}/>{t('歌谱')}</button><button type="button" className={'filter-tag favorite-tag '+(favorites?'selected':'')} aria-pressed={favorites} onClick={()=>setFavorites(!favorites)}><Heart size={15} fill={favorites?'currentColor':'none'}/>{t('仅看收藏')}</button></div></div></details><Select className="song-date-order" aria-label="歌曲排序" value={order} onChange={e=>setOrder(e.target.value)}>{songSortOptions.map(([value,label])=><option key={value} value={value}>{t(label)}</option>)}</Select></div>;
}
