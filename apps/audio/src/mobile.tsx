import {Select} from '../../../packages/ui/src/Select';
import {useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowLeft,ChevronRight,Disc3,Folder,Heart,Headphones,ListMusic,Music2,Play,RefreshCw,Search,SkipBack,SkipForward,Star} from 'lucide-react';
import type {MusicRevision} from './MusicRevisionContext';
import {installPlaybackShortcut} from './exclusivePlayback';
import {revealSongCard,songCardId} from './songCardNavigation';
import {MobileLyrics} from './MobileLyrics';
import {songLanguageOptions,songLanguageName} from './songLanguages';
import {clearMobilePlayback,readMobilePlayback,readMobileQueue,readMobileView,saveMobilePlayback,saveMobileQueue,saveMobileView,type MobileView} from './mobileSession';
import {compareMusicItems,musicSortOptions,songSortOptions,workspaceSortOptions} from './musicSorting';
import './mobile.css';

type Song={job_id:string;index:number;title:string;workspace:string;duration:number;playable:boolean;rating:number;favorite:boolean;track_number?:number;in_album:boolean;position:number|null;cover_id?:string|null;language?:string;created?:number};
type Collection={name:string;title:string;description:string;genre:string;has_cover:boolean;count:number;created?:number;updated?:number|null;rating?:number;favorite?:boolean};
type Library={workspaces:Collection[];albums:Collection[];songs:Song[]};
const keyOf=(s:{job_id:string;index:number})=>`${s.job_id}:${s.index}`;
const route=(s:Song)=>`/mobile/api/songs/${encodeURIComponent(s.job_id)}/${s.index}`;
const duration=(n:number)=>n>0?`${Math.floor(n/60)}:${String(Math.floor(n%60)).padStart(2,'0')}`:'--:--';
const tokenKey='local-ai-mobile-token';

function MobileApp(){
    const [initialView]=useState(readMobileView),[initialPlayback]=useState(readMobilePlayback);
    const [token,setToken]=useState(()=>{
        const incoming=new URLSearchParams(location.hash.slice(1)).get('access');
        if(incoming){history.replaceState(null,'',location.pathname+location.search);try{localStorage.setItem(tokenKey,incoming);}catch{}return incoming;}
        try{return localStorage.getItem(tokenKey)||'';}catch{return '';}
    });
    const [revision,setRevision]=useState<MusicRevision>();
    const refresh=useRef<()=>void>(()=>{});
    const [library,setLibrary]=useState<Library>({workspaces:[],albums:[],songs:[]});
    const [section,setSection]=useState(initialView.section),[favoritesTab,setFavoritesTab]=useState(initialView.favoritesTab);
    const [workspace,setWorkspace]=useState(initialView.workspace),[search,setSearch]=useState(initialView.search);
    const [languageFilter,setLanguageFilter]=useState(initialView.languageFilter),[order,setOrder]=useState(initialView.order);
    const [loading,setLoading]=useState(true),[error,setError]=useState('');
    const [annotationBusy,setAnnotationBusy]=useState(false),[current,setCurrent]=useState<Song|null>(null);
    const [lyricsOpen,setLyricsOpen]=useState(initialView.lyricsOpen),[starting,setStarting]=useState('');
    const [playingKey,setPlayingKey]=useState('');
    const [cardToReveal,setCardToReveal]=useState('');
    const [covers,setCovers]=useState<Record<string,string>>({}),[songCover,setSongCover]=useState('');
    const audio=useRef<HTMLAudioElement>(null),playingSong=useRef<Song|null>(null),sequence=useRef(0),queue=useRef<Song[]>([]);
    const busyAnnotation=useRef(false),restoreAttempted=useRef(false),scrollRestored=useRef(false),lastSavedAt=useRef(0);
    const pendingSeek=useRef<{key:string;time:number;applied:boolean}|null>(null);
    const closeLyrics=useCallback(()=>setLyricsOpen(false),[]);
    const view=useRef<MobileView>(initialView);
    view.current={section,favoritesTab,workspace,search,languageFilter,order,lyricsOpen,scrollY:initialView.scrollY};
    const favorites=section==='favorites'&&favoritesTab==='songs';
    const albumMode=section==='albums'||(section==='favorites'&&favoritesTab==='albums');
    const showSongs=workspace!==null||favorites;
    const selected=library.workspaces.find(w=>w.name===workspace);
    const query=search.trim().toLocaleLowerCase();
    const visible=library.songs.filter(s=>(favorites?s.favorite:workspace===null||s.workspace===workspace)&&(!albumMode||s.in_album)&&(languageFilter==='*'||(s.language||'und')===languageFilter)&&(!query||`${s.title} ${s.workspace}`.toLocaleLowerCase().includes(query)))
        .sort((a,b)=>order==='album'?(a.position??0)-(b.position??0):compareMusicItems(a,b,order));
    const collections=(albumMode?library.albums:library.workspaces).filter(w=>(section!=='favorites'||w.favorite)&&(!query||`${w.name} ${albumMode?w.title:''}`.toLocaleLowerCase().includes(query)||library.songs.some(s=>s.workspace===w.name&&(!albumMode||s.in_album)&&s.title.toLocaleLowerCase().includes(query))))
        .sort((a,b)=>compareMusicItems({...a,title:albumMode?a.title:a.name,created:albumMode?a.created:a.updated??0},{...b,title:albumMode?b.title:b.name,created:albumMode?b.created:b.updated??0},order));

    const request=async(path:string,options:RequestInit={})=>{
        const response=await fetch(path,{...options,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',...options.headers}});
        if(response.status===401){setToken('');try{localStorage.removeItem(tokenKey);}catch{}throw new Error('访问链接已失效，请在电脑端重新扫码。');}
        if(!response.ok){const value=await response.json().catch(()=>({}));throw new Error(typeof value.detail==='string'?value.detail:'请求失败，请重试');}
        return response.json();
    };
    const savePosition=useCallback((force=false)=>{
        const player=audio.current,song=playingSong.current;
        if(!player||!song||pendingSeek.current||!Number.isFinite(player.currentTime))return;
        const now=Date.now();if(!force&&now-lastSavedAt.current<1000)return;
        lastSavedAt.current=now;saveMobilePlayback({job_id:song.job_id,index:song.index,time:player.currentTime});
    },[]);
    function restorePosition(){
        const player=audio.current,pending=pendingSeek.current,song=playingSong.current;
        if(!player||!pending||pending.applied||!song||pending.key!==keyOf(song)||player.readyState<1)return;
        const end=Number.isFinite(player.duration)?Math.max(0,player.duration-.1):pending.time;
        try{pending.applied=true;player.currentTime=Math.min(pending.time,end);if(!player.seeking){pendingSeek.current=null;savePosition(true);}}catch{pending.applied=false;}
    }
    useEffect(()=>{
        if(!token){setLoading(false);return;}
        const controller=new AbortController();
        let last:MusicRevision|undefined, running=false, manualPending=false, supported=true;
        async function load(manual:boolean){
            if(running){if(manual)manualPending=true;return;}
            running=true;
            if(manual){setLoading(true);setError('');}
            try{
                const query=!manual&&last?'?since='+last.catalog:'';
                const result=await request('/mobile/api/library'+query,{signal:controller.signal,cache:'no-store'});
                if(controller.signal.aborted)return;
                if(Array.isArray(result.songs)){
                    const next:Library={songs:result.songs,workspaces:result.workspaces,albums:result.albums??[]};
                    setLibrary(next);
                    setCurrent(old=>old?next.songs.find(song=>keyOf(song)===keyOf(old))??old:null);
                }
                last=result.music_revision;
                supported=!!last;
                const next=last;
                if(next)setRevision(old=>old?.lyrics===next.lyrics&&old?.covers===next.covers?old:next);
            }catch(e){if(manual&&!controller.signal.aborted)setError(e instanceof Error?e.message:String(e));}
            finally{
                running=false;
                if(!controller.signal.aborted){
                    if(manual)setLoading(false);
                    if(manualPending){manualPending=false;void load(true);}
                }
            }
        }
        const check=()=>{if(supported&&!document.hidden)void load(false);};
        refresh.current=()=>void load(true);
        refresh.current();
        const timer=window.setInterval(check,2500);
        document.addEventListener('visibilitychange',check);
        window.addEventListener('focus',check);
        return ()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check);};
    },[token]);
    useEffect(()=>{if(!loading&&token)saveMobileView({...view.current,scrollY:window.scrollY});},[section,favoritesTab,workspace,search,languageFilter,order,lyricsOpen,loading,token]);
    useEffect(()=>{
        const save=()=>{savePosition(true);saveMobileView({...view.current,scrollY:window.scrollY});};
        const hidden=()=>{if(document.visibilityState==='hidden')save();};
        window.addEventListener('pagehide',save);window.addEventListener('beforeunload',save);document.addEventListener('visibilitychange',hidden);
        return()=>{save();window.removeEventListener('pagehide',save);window.removeEventListener('beforeunload',save);document.removeEventListener('visibilitychange',hidden);};
    },[savePosition]);
    useEffect(()=>{
        if(loading||!token||restoreAttempted.current)return;
        restoreAttempted.current=true;
        if(workspace!==null&&workspace!==''&&!library.workspaces.some(w=>w.name===workspace))setWorkspace(null);
        if(!initialPlayback){setLyricsOpen(false);return;}
        const song=library.songs.find(s=>keyOf(s)===keyOf(initialPlayback)&&s.playable),player=audio.current;
        if(!song||!player){clearMobilePlayback();setLyricsOpen(false);return;}
        const byKey=new Map(library.songs.filter(s=>s.playable).map(s=>[keyOf(s),s]));
        queue.current=readMobileQueue().flatMap(ref=>{const track=byKey.get(keyOf(ref));return track?[track]:[];});
        if(!queue.current.some(s=>keyOf(s)===keyOf(song)))queue.current=library.songs.filter(s=>s.playable&&s.workspace===song.workspace);
        playingSong.current=song;pendingSeek.current={key:keyOf(song),time:initialPlayback.time,applied:false};setCurrent(song);
        const version=++sequence.current;
        void request(route(song)+'/playback',{method:'POST'}).then(result=>{
            if(version!==sequence.current)return;
            player.preload='metadata';player.src=result.url;player.load();
        }).catch(e=>{if(version===sequence.current)setError(e instanceof Error?e.message:String(e));});
    },[loading,library.songs,token]);
    useEffect(()=>{
        if(loading||scrollRestored.current)return;scrollRestored.current=true;
        const frame=requestAnimationFrame(()=>{if(!initialView.lyricsOpen)window.scrollTo({top:initialView.scrollY});});return()=>cancelAnimationFrame(frame);
    },[loading]);
    const coverNames=JSON.stringify(library.workspaces.filter(w=>w.has_cover).map(w=>w.name));
    useEffect(()=>{
        if(!token)return;
        let cancelled=false;const urls:string[]=[];setCovers({});const pending:string[]=JSON.parse(coverNames);
        const worker=async()=>{while(pending.length&&!cancelled){const name=pending.shift()!;try{
            const response=await fetch('/mobile/api/cover?name='+encodeURIComponent(name),{headers:{Authorization:`Bearer ${token}`}});
            if(response.ok){const url=URL.createObjectURL(await response.blob());if(cancelled)URL.revokeObjectURL(url);else{urls.push(url);setCovers(old=>({...old,[name]:url}));}}
        }catch{}}};
        void Promise.all([worker(),worker(),worker()]);return()=>{cancelled=true;urls.forEach(url=>URL.revokeObjectURL(url));};
    },[coverNames,revision?.covers,token]);
    useEffect(()=>{
        let alive=true,url='';const controller=new AbortController();setSongCover('');
        if(current?.cover_id&&token)void fetch(route(current)+'/cover',{headers:{Authorization:`Bearer ${token}`},signal:controller.signal}).then(async response=>{
            if(!response.ok)return;url=URL.createObjectURL(await response.blob());if(alive)setSongCover(url);else URL.revokeObjectURL(url);
        }).catch(()=>{});
        return()=>{alive=false;controller.abort();if(url)URL.revokeObjectURL(url);};
    },[current?.job_id,current?.index,current?.cover_id,token]);
    useEffect(()=>installPlaybackShortcut(()=>audio.current,error=>setError(String(error))),[]);
    useEffect(()=>()=>{sequence.current++;audio.current?.pause();},[]);

    async function play(song:Song,tracks=visible){
        const player=audio.current;if(!song.playable||!player)return;
        const same=!!current&&keyOf(current)===keyOf(song);
        if(same&&player.src&&!player.error){try{await player.play();}catch{setError('请点击播放器中的播放按钮继续。');}return;}
        const resumeTime=same?(pendingSeek.current?.time||player.currentTime):0;
        savePosition(true);const version=++sequence.current;player.pause();setStarting(keyOf(song));setError('');
        try{
            const result=await request(route(song)+'/playback',{method:'POST'});if(version!==sequence.current)return;
            queue.current=tracks.filter(s=>s.playable);saveMobileQueue(queue.current);playingSong.current=song;
            pendingSeek.current=resumeTime>0?{key:keyOf(song),time:resumeTime,applied:false}:null;
            saveMobilePlayback({job_id:song.job_id,index:song.index,time:resumeTime});setCurrent(song);player.src=result.url;await player.play();
        }catch(e){if(version===sequence.current)setError(e instanceof Error?e.message:String(e));}
        finally{if(version===sequence.current)setStarting('');}
    }
    function skip(offset:number){if(!current)return;const index=queue.current.findIndex(s=>keyOf(s)===keyOf(current)),song=queue.current[index+offset];if(song)void play(song,queue.current);}
    async function annotate(song:Song,value:Partial<Pick<Song,'rating'|'favorite'>>){
        if(busyAnnotation.current)return;busyAnnotation.current=true;setAnnotationBusy(true);setError('');
        try{const updated=await request(route(song)+'/annotation',{method:'PATCH',body:JSON.stringify(value)});setLibrary(old=>({...old,songs:old.songs.map(s=>keyOf(s)===keyOf(song)?{...s,...updated}:s)}));setCurrent(old=>old&&keyOf(old)===keyOf(song)?{...old,...updated}:old);}
        catch(e){setError(e instanceof Error?e.message:String(e));}finally{busyAnnotation.current=false;setAnnotationBusy(false);}
    }
    function openSection(next:MobileView['section']){setSection(next);setWorkspace(null);setSearch('');setLanguageFilter('*');if(order==='album'||order.startsWith('track-'))setOrder('rating-high');window.scrollTo({top:0});}
    function openWorkspace(name:string){setWorkspace(name);setSearch('');setLanguageFilter('*');window.scrollTo({top:0});}
    function openCurrentWorkspace(){if(!current)return;setSection('workspaces');setWorkspace(current.workspace);setSearch('');setLanguageFilter('*');if(order==='album')setOrder('rating-high');setLyricsOpen(false);window.scrollTo({top:0});}
    function locatePlayerSong(){
        if(!current)return;
        const key=keyOf(current);
        if(!library.songs.some(song=>keyOf(song)===key)){setError('歌曲已移出列表');return;}
        if(!showSongs||!visible.some(song=>keyOf(song)===key))openCurrentWorkspace();
        else setLyricsOpen(false);
        setCardToReveal(key);
    }
    useEffect(()=>{
        if(!cardToReveal||loading||lyricsOpen)return;
        if(!revealSongCard(cardToReveal))setError('歌曲已移出列表');
        setCardToReveal('');
    },[cardToReveal,loading,lyricsOpen]);
    const title=workspace!==null?(albumMode?selected?.title||workspace:workspace||'未分组'):section==='favorites'?'我的收藏':section==='albums'?'专辑':'随身听';
    const cover=songCover||(current?covers[current.workspace]:undefined);
    return <div className="mobile-app">
        <div inert={lyricsOpen&&!!current||undefined}>
            <header className="mobile-header"><div className="mobile-brand"><Headphones size={23}/><span>LOCAL AI <b>MUSIC</b></span></div><button className="mobile-icon" aria-label="刷新音乐库" disabled={loading||!token} onClick={()=>refresh.current()}><RefreshCw size={19} className={loading?'mobile-spin':''}/></button></header>
            <main>{!token?<section className="mobile-empty"><Headphones size={42}/><h1>把音乐带在身边</h1><p>打开电脑端音乐生成 app，点击「手机访问」，使用手机扫描二维码。</p><p>手机与电脑需连接同一 Wi-Fi。</p></section>:<>
                <div className="mobile-heading">{workspace!==null&&<button className="mobile-icon" aria-label={albumMode?'返回专辑列表':'返回工作区列表'} onClick={()=>{setWorkspace(null);if(order==='album'||order.startsWith('track-'))setOrder('rating-high');}}><ArrowLeft/></button>}<div><span className="mobile-eyebrow">YOUR PERSONAL LIBRARY</span><h1>{title}</h1><p>{showSongs?`${visible.length} 首歌曲`:'每一个灵感，都值得再听一次。'}</p></div></div>
                <nav className="mobile-tabs" aria-label="音乐库导航"><button className={section==='workspaces'?'active':''} onClick={()=>openSection('workspaces')}><Folder size={17}/>工作区</button><button className={section==='albums'?'active':''} onClick={()=>openSection('albums')}><Disc3 size={17}/>专辑</button><button className={section==='favorites'?'active':''} onClick={()=>openSection('favorites')}><Heart size={17}/>我的收藏</button></nav>
                {section==='favorites'&&<div className="mobile-filter" aria-label="收藏类型">{([['songs','歌曲'],['workspaces','工作区'],['albums','专辑']] as const).map(([value,label])=><button key={value} className={favoritesTab===value?'active':''} aria-pressed={favoritesTab===value} onClick={()=>{setFavoritesTab(value);setWorkspace(null);setSearch('');setLanguageFilter('*');if(order==='album'||order.startsWith('track-'))setOrder('rating-high');}}>{label}</button>)}</div>}
                <label className="mobile-search"><Search size={18}/><input type="search" placeholder={showSongs?'搜索歌曲':albumMode?'搜索专辑':'搜索工作区或歌曲'} aria-label="搜索" value={search} onChange={e=>setSearch(e.target.value)}/></label>
                {albumMode&&workspace!==null&&selected?.description&&<p className="mobile-description">{selected.description}</p>}
                <div className="mobile-library-filters">{showSongs&&<Select aria-label="歌曲语言筛选" value={languageFilter} onChange={e=>setLanguageFilter(e.target.value)}><option value="*">全部语言</option>{songLanguageOptions.map(([code,label])=><option key={code} value={code}>{label}</option>)}</Select>}<Select aria-label="歌曲排序" value={order} onChange={e=>setOrder(e.target.value)}>{(showSongs?songSortOptions:albumMode?musicSortOptions:workspaceSortOptions).map(([value,label])=><option key={value} value={value}>{label}</option>)}{albumMode&&workspace!==null&&<option value="album">专辑顺序</option>}</Select></div>
                {loading&&<p className="mobile-status" role="status">正在读取音乐库…</p>}
                {!loading&&!showSongs&&<div className="mobile-albums">{collections.map((w,i)=><button className="mobile-album" key={w.name} aria-label={'进入'+(albumMode?'专辑 ':'工作区 ')+(albumMode?w.title:w.name||'未分组')} onClick={()=>openWorkspace(w.name)}><div className={'mobile-art art-'+i%4}>{covers[w.name]?<img src={covers[w.name]} alt=""/>:<><Disc3 size={56}/><span>LOCAL AI / {String(i+1).padStart(2,'0')}</span></>}</div><div className="mobile-album-caption"><div><h2>{albumMode?w.title:w.name||'未分组'}</h2><p>{w.count} 首歌曲{albumMode&&w.genre?' · '+w.genre:''}</p><div className="mobile-collection-meta"><Star size={12} fill={w.rating?'currentColor':'none'}/>{w.rating||'—'}{w.favorite&&<Heart size={12} fill="currentColor"/>}</div></div><ChevronRight size={17}/></div></button>)}</div>}
                {!loading&&showSongs&&<div className="mobile-songs">{visible.map(song=><article id={songCardId(keyOf(song))} tabIndex={-1} className={'mobile-song'+(current&&keyOf(current)===keyOf(song)?' is-current':'')+(playingKey===keyOf(song)?' is-playing':'')} key={keyOf(song)}><div className="mobile-song-top"><button className="mobile-song-play" data-playback-trigger disabled={!song.playable||!!starting} aria-label={'播放 '+song.title} onClick={()=>void play(song)}><span>{starting===keyOf(song)?<RefreshCw className="mobile-spin" size={20}/>:current&&keyOf(current)===keyOf(song)?<Music2 size={21}/>:<Play size={20}/>}</span><div><h2>{song.title}</h2><p>{playingKey===keyOf(song)&&<span className="mobile-playing-label">播放中 · </span>}<span title="歌曲序号">{String(song.track_number??0).padStart(3,'0')}</span> · {favorites?(song.workspace||'未分组')+' · ':''}{duration(song.duration)}{!song.playable?' · 音频不可用':''}</p></div></button><button className={'mobile-icon mobile-heart '+(song.favorite?'is-favorite':'')} aria-label={song.favorite?'取消收藏 '+song.title:'收藏 '+song.title} aria-pressed={song.favorite} disabled={annotationBusy} onClick={()=>void annotate(song,{favorite:!song.favorite})}><Heart size={22} fill={song.favorite?'currentColor':'none'}/></button></div><div className="mobile-song-bottom"><span>{songLanguageName(song.language||'und')}{song.created?' · '+new Date(song.created*1000).toLocaleDateString('zh-CN'):''}</span><div className="mobile-stars" role="group" aria-label={song.title+' 星级评分'}>{[1,2,3,4,5].map(n=><button key={n} aria-label={song.rating===n?'清除评分':`评为 ${n} 星`} aria-pressed={song.rating>=n} disabled={annotationBusy} onClick={()=>void annotate(song,{rating:song.rating===n?0:n})}><Star size={21} fill={song.rating>=n?'currentColor':'none'}/></button>)}</div></div></article>)}</div>}
                {!loading&&(showSongs?visible.length===0:collections.length===0)&&<div className="mobile-empty"><Music2 size={32}/><p>{section==='favorites'?'暂无符合条件的收藏':albumMode?'暂无收录歌曲的专辑':'暂无符合条件的内容'}</p></div>}
            </>}{error&&<div className="mobile-error" role="alert">{error}<button onClick={()=>setError('')} aria-label="关闭提示">×</button></div>}</main>
        </div>
        {current&&token&&lyricsOpen&&<MobileLyrics revision={revision?.lyrics} key={keyOf(current)} song={current} cover={cover} audio={audio} api={request} onClose={closeLyrics} onOpenWorkspace={openCurrentWorkspace}/>}
        <section className={'mobile-player '+(lyricsOpen?'lyrics-open ':'')+(!current?'is-hidden':'')} aria-label="正在播放"><div className="mobile-now"><div className="mobile-now-icon">{cover?<img src={cover} alt="当前封面"/>:<Music2 size={23}/>}</div><div>{current?<button type="button" className="mobile-player-song-link" title={'在列表中定位：'+current.title} onClick={locatePlayerSong}><strong>{current.title}</strong></button>:<strong>选择一首歌曲</strong>}{!lyricsOpen&&<small>{current?.workspace||'未分组'}</small>}</div><button className={'mobile-icon mobile-heart '+(current?.favorite?'is-favorite':'')} aria-label={current?.favorite?'取消收藏当前歌曲':'收藏当前歌曲'} aria-pressed={!!current?.favorite} disabled={!current||annotationBusy} onClick={()=>{if(current)void annotate(current,{favorite:!current.favorite});}}><Heart size={20} fill={current?.favorite?'currentColor':'none'}/></button><button className="mobile-icon" aria-label={lyricsOpen?'收起歌词面板':'显示歌词'} aria-expanded={lyricsOpen} onClick={()=>setLyricsOpen(value=>!value)}><ListMusic size={20}/></button><button className="mobile-icon" aria-label="上一首" disabled={!current||queue.current.findIndex(s=>keyOf(s)===keyOf(current))<=0} onClick={()=>skip(-1)}><SkipBack size={20}/></button><button className="mobile-icon" aria-label="下一首" disabled={!current||queue.current.findIndex(s=>keyOf(s)===keyOf(current))>=queue.current.length-1} onClick={()=>skip(1)}><SkipForward size={20}/></button></div>
            <audio ref={audio} aria-keyshortcuts="Space" controls preload="none" onLoadedMetadata={restorePosition} onCanPlay={restorePosition} onPlay={restorePosition} onTimeUpdate={()=>savePosition()} onPause={()=>{setPlayingKey('');savePosition(true);}} onWaiting={()=>setPlayingKey('')} onLoadStart={()=>setPlayingKey('')} onSeeked={()=>{if(pendingSeek.current?.applied)pendingSeek.current=null;savePosition(true);}} onEnded={()=>{setPlayingKey('');savePosition(true);skip(1);}} onError={()=>{setPlayingKey('');if(playingSong.current)setError('音频加载失败，请重新点击歌曲；若仍无法播放，请检查电脑端源文件。');}} onPlaying={()=>{if(!playingSong.current)return;setPlayingKey(keyOf(playingSong.current));void request(route(playingSong.current)+'/played',{method:'POST'}).catch(()=>{});}}/>
        </section>
    </div>;
}
createRoot(document.getElementById('root')!).render(<MobileApp/>);
