import {recordingLyrics} from './songLyricsText';
import {MusicRevisionContext} from './MusicRevisionContext';
import {Select} from '../../../packages/ui/src/Select';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {AudioEditor} from './AudioEditor';
import {songLanguageName,songLanguageOptions} from './songLanguages';
import {CollectionMarks,type CollectionMark} from './CollectionMarks';
import {compareMusicItems,musicSortOptions,songSortOptions,workspaceSortOptions} from './musicSorting';
import {useDraft} from './useDraft';
import {isPlaybackSpace} from './exclusivePlayback';
import {revealSongCard,songCardId} from './songCardNavigation';
import {recordingSource,type PlaybackTrack} from './playbackQueue';
import {SongFilters} from './SongFilters';
import {SongMoveMenu} from './SongMoveMenu';
import {SongTitle} from './SongTitle';
import {EditableTitle} from '../../../packages/ui/src/EditableTitle';
import {SongMoreMenu} from './SongMoreMenu';
import {WorkspaceDetailsDialog} from './WorkspaceDetailsDialog';
import {Dialog} from '../../../packages/ui/src/Dialog';
import {SongDetails} from './SongDetails';
import type {TranslationRequest} from './SongLyricsTabs';
import {SongTiming, songDuration} from './SongTiming';
import {RevealFileButton} from './RevealFileButton';
import {PlaybackMark, PlaybackContext, PlaybackHistoryContext} from './PlaybackMark';
import {t, locale, useLanguage, LanguageSettings, serviceMessage} from './i18n';
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Scissors, Copy, Star, Heart, Folder, Plus, RefreshCw, Info, Search, ChevronRight, Download, ListMusic, Play, Loader2, Mic2, Shuffle, Pencil, FilePenLine, Split, Trash2, Square, X, Send, Disc3 } from 'lucide-react';
export type SongJob = {
    song_languages?:Record<string,string>;
    deleted_indices?: number[];
    lyrics_indices?: number[];
    song_annotations?: Record<string,{rating:number;favorite:boolean}>;
    played_indices?: number[];
    song_metadata?: Record<string, {
        title: string;
        group: string;
        notes?: string;
        track_number?:number;
        song_type?:'original'|'cover';
    }>;
    id: string;
    service: string;
    status: string;
    created: number;
    error: string | null;
    request: Record<string, unknown>;
    result: {
        karaoke?:unknown;
        model?: string;
        scores?: {
            url: string;
            path?: string;
            audio_index: number;
        }[];
        files: {
            url: string;
            path: string;
            title?: string;
            tag?: string;
            seed?: number;
            duration: number;
        }[];
    } | null;
};
type SongEdit={title?:string;group?:string;notes?:string;track_number?:number;song_type?:'original'|'cover'};
export type SongDeleteMode = 'record' | 'directory';
type WorkspaceSummary = {name:string;count:number;updated:number|null};
type AlbumSong = {job_id:string;song_index:number;title:string;position:number;is_lead:boolean};
export function songWorkspace(job:SongJob,index:number){
    return job.song_metadata?.[String(index)]?.group??String(job.request.source_group||job.request.workspace||'');
}
function songFolder(job:SongJob,index:number){
    const parent=(path:string)=>path.slice(0,Math.max(path.lastIndexOf('/'),path.lastIndexOf('\\'))+1);
    const file=job.result?.files[index];
    if(file?.path)return parent(file.path);
    const {source_root,source_files}=job.request;
    if(typeof source_root!=='string'||!Array.isArray(source_files))return '';
    const folders=new Set(source_files.filter(item=>typeof item?.path==='string').map(item=>parent(item.path)));
    if(folders.size!==1)return '';
    const relative=folders.values().next().value??'';
    return source_root.replace(/[\\/]$/,'')+(source_root.includes('\\')?'\\'+relative.replaceAll('/','\\'):'/'+relative);
}
export function MusicSongs({ base, jobs: nativeJobs, media, save: saveSong, reuse, separate, remove: removeSong, cancel, disabled, online, api, workspace, setWorkspace, annotated, previewScore, alignLyrics, sendStory, refreshJobs, analyze, hasPlayer, songToReveal, onRevealDone }: {
    hasPlayer:boolean;
    songToReveal:{source:string;workspace:string}|null;
    onRevealDone:()=>void;
    analyze:(job:SongJob,index:number,title:string)=>void;
    base:string;
    alignLyrics:(job:SongJob,index:number,title:string)=>void;
    sendStory:(job:SongJob,index:number,title:string)=>void;
    previewScore: (url:string)=>void;
    remove: (job: SongJob, index: number, mode: SongDeleteMode) => Promise<void>;
    cancel: (job: SongJob) => Promise<void>;
    online: boolean;
    annotated: (jobId:string,index:number,value:{rating:number;favorite:boolean})=>void;
    workspace: string|null;
    setWorkspace: (name: string|null)=>void;
    api: (path: string, options?: RequestInit) => Promise<any>;
    separate: (job: SongJob, index: number) => Promise<void>;
    disabled: boolean;
    reuse: (job: SongJob, index: number, title: string, action: 'cover' | 'remix' | 'score' | 'lyrics' | 'reuse') => void;
    save: (id:string,index:number,edit:SongEdit)=>Promise<SongJob>;
    refreshJobs: () => Promise<void>;
    jobs: SongJob[];
    media: (url: string, name: string, download?: boolean, queue?:PlaybackTrack[]) => Promise<void>;
}) {
    const [audioEdit,setAudioEdit]=useState<{job:SongJob;index:number;title:string}|null>(null);
    const [imports,setImports]=useState<SongJob[]>([]);
    const [archivedJobs,setArchivedJobs]=useState<SongJob[]>([]);
    const playingSource=recordingSource(useContext(PlaybackContext)??'');
    const playedSources=useContext(PlaybackHistoryContext);
    const [importError,setImportError]=useState('');
    const [search,setSearch]=useDraft('musicCollections:search','');
    const [listRevision,reloadLists]=useState(0);
    const retryTimer=useRef<number|undefined>(undefined);
    function retryLists(){
        if(retryTimer.current!==undefined)return;
        retryTimer.current=window.setTimeout(()=>{retryTimer.current=undefined;reloadLists(value=>value+1);},5000);
    }
    useEffect(()=>()=>clearTimeout(retryTimer.current),[]);
    const catalogRevision=useContext(MusicRevisionContext)?.catalog;
    const [loadedScope,setLoadedScope]=useState<string|null>(null);
    const displayedScope=useRef<string|null>(null);
    const scope=workspace!==null?'?workspace='+encodeURIComponent(workspace):search.trim()?'':null;
    useEffect(()=>{
        if(displayedScope.current!==scope){
            displayedScope.current=scope;setLoadedScope(null);setImports([]);setArchivedJobs([]);
        }
        if(!online||scope===null)return;
        const controller=new AbortController(),options={signal:controller.signal};
        setImportError('');
        const load=async(path:string,apply:(jobs:SongJob[])=>void)=>{
            try{
                const rows=await api(path,options);
                if(!controller.signal.aborted)apply(rows);
            }catch(e){if(!controller.signal.aborted){setImportError(String(e));retryLists();}}
        };
        void Promise.all([
            load('/v1/music/imports'+scope+(scope?'&':'?')+'metadata_only=true',setImports),
            load('/v1/music/library'+scope,setArchivedJobs)
        ]).then(()=>{if(!controller.signal.aborted)setLoadedScope(scope);});
        return ()=>controller.abort();
    },[online,scope,listRevision,catalogRevision]);
    const songsLoading=scope!==null&&(!online||loadedScope!==scope);
    const jobs=useMemo(()=>{
        const latest=new Map<string,SongJob>();
        for(const job of [...imports,...archivedJobs,...nativeJobs])latest.set(job.id,job);
        return [...latest.values()];
    },[imports,archivedJobs,nativeJobs]);
    useEffect(()=>{
        const latest=new Map(nativeJobs.map(job=>[job.id,job]));
        const aligned=new Map<string,Set<number>>();
        for(const task of nativeJobs){
            const {source_job_id:id,source_audio_index:index,source_audio_stale}=task.request;
            if(task.service!=='lyrics'||task.status!=='succeeded'||!task.result?.karaoke||source_audio_stale||typeof id!=='string'||typeof index!=='number')continue;
            const indices=aligned.get(id)??new Set<number>();
            indices.add(index);
            aligned.set(id,indices);
        }
        const updateAlignment=(song:SongJob)=>{
            const indices=aligned.get(song.id);
            if(!indices)return song;
            const merged=new Set(song.lyrics_indices);
            for(const index of indices)merged.add(index);
            return merged.size===(song.lyrics_indices?.length??0)?song:{...song,lyrics_indices:[...merged]};
        };
        setArchivedJobs(old=>old.map(song=>latest.get(song.id)??updateAlignment(song)));
        if(aligned.size)setImports(old=>old.map(updateAlignment));
    },[nativeJobs]);
    useEffect(()=>{
        let alive=true;
        const reload=async(event:Event)=>{
            const id=(event as CustomEvent<string>).detail;
            try{
                const updated=await api('/v1/jobs/'+encodeURIComponent(id));
                if(!alive)return;
                const replace=(songs:SongJob[])=>songs.map(song=>song.id===id?updated:song);
                setImports(replace);setArchivedJobs(replace);
                await refreshJobs();
            }catch(error){if(alive)setError(String(error));}
        };
        window.addEventListener('song-lyrics-changed',reload);
        return ()=>{alive=false;window.removeEventListener('song-lyrics-changed',reload);};
    },[online]);
    async function save(id:string,index:number,edit:SongEdit){
        const updated=await saveSong(id,index,edit);
        const replace=(songs:SongJob[])=>songs.map(song=>song.id===id?updated:song);
        setArchivedJobs(replace);
        setImports(replace);
    }
    async function remove(job:SongJob,index:number,mode:SongDeleteMode){
        await removeSong(job,index,mode);
        setArchivedJobs(current=>current.map(item=>item.id===job.id?{...item,deleted_indices:[...new Set([...(item.deleted_indices||[]),index])]}:item));
        setImports(current=>current.filter(song=>song.id!==job.id));
    }
    const [workspaceCatalog,setWorkspaceCatalog]=useState<WorkspaceSummary[]|null>(null);
    const [savedKind,setCollectionKind]=useDraft<'workspace'|'album'>('musicCollections:kind','workspace',v=>v==='workspace'||v==='album');
    const collectionKind=workspace===''?'workspace':savedKind;
    const collectionId=useId();
    function switchCollection(kind:'workspace'|'album'){setCollectionKind(kind);openWorkspace(null);}
    const [albumCatalog,setAlbumCatalog]=useState<{name:string;title:string;count:number;created?:number;updated?:number|null}[]>([]);
    const [collectionMarks,setCollectionMarks]=useState<Record<string,CollectionMark>>({});
    const [collectionBusy,setCollectionBusy]=useState(false);
    const [collectionFavoritesOnly,setCollectionFavoritesOnly]=useDraft('musicCollections:favoritesOnly',false);
    const [collectionOrder,setCollectionOrder]=useDraft<string>('musicCollections:order','rating-high',v=>workspaceSortOptions.some(([value])=>value===v));
    const markOf=(name:string)=>collectionMarks[`${collectionKind}:${name}`]||{rating:0,favorite:false};
    async function loadCollections(signal?:AbortSignal){
        const [albums,marks]=await Promise.all([api('/v1/music/albums',{signal}),api('/v1/music/collections/annotations',{signal})]);
        if(signal?.aborted)return;
        setAlbumCatalog(Array.isArray(albums)?albums:[]);
        setCollectionMarks(Object.fromEntries((marks.annotations||[]).map((m:CollectionMark&{kind:string;name:string})=>[`${m.kind}:${m.name}`,{rating:m.rating,favorite:m.favorite}])));
    }
    useEffect(()=>{
        if(!online)return;
        const controller=new AbortController();
        void loadCollections(controller.signal).catch(e=>{if(!controller.signal.aborted){setWorkspaceError(String(e));retryLists();}});
        return ()=>controller.abort();
    },[online,listRevision,catalogRevision]);
    async function markCollection(name:string,value:Partial<CollectionMark>){
        if(collectionBusy||disabled)return;setCollectionBusy(true);setError('');
        try{const result=await api(`/v1/music/collections/${collectionKind}/annotation`,{method:'PATCH',body:JSON.stringify({name,...value})});setCollectionMarks(old=>({...old,[`${collectionKind}:${name}`]:result}));}
        catch(e){setError(String(e));}finally{setCollectionBusy(false);}
    }
    const [albumSongs,setAlbumSongs]=useState<AlbumSong[]>([]);
    const [albumLoading,setAlbumLoading]=useState(true);
    const [songSearches,setSongSearches]=useDraft<Record<string,string>>('musicSongs:searchByWorkspace',{},v=>
        !!v&&typeof v==='object'&&!Array.isArray(v)&&Object.values(v).every(value=>typeof value==='string'));
    const songSearch=workspace!==null&&Object.hasOwn(songSearches,workspace)?songSearches[workspace]:'';
    function setSongSearch(value:string,name=workspace){
        if(name!==null)setSongSearches(previous=>({...previous,[name]:value}));
    }
    const translationSequence=useRef(0);
    const notesSequence=useRef(0);
    const [selectedSong,setSelectedSong]=useState<{jobId:string;index:number;translationRequest?:TranslationRequest;notesRequest?:number}|null>(null);
    const selectedJob=selectedSong ? jobs.find(job=>job.id===selectedSong.jobId && !job.deleted_indices?.includes(selectedSong.index)) : undefined;
    const songTitle=(job:SongJob,index:number)=>job.song_metadata?.[String(index)]?.title||job.result?.files[index]?.title||(job.request.song_titles as string[]|undefined)?.[index]||String(job.request.title||t('歌曲 {0}_{1}',job.id.slice(0,8),index+1));
    const matchesSearch=(job:SongJob,index:number)=>!songSearch.trim()||`${songTitle(job,index)} ${recordingLyrics(job.request,index)} ${String(job.request.style||'')}`.toLocaleLowerCase().includes(songSearch.trim().toLocaleLowerCase());
    const [creating,setCreating]=useState(false);
    const [newName,setNewName]=useState('');
    const workspaceNameRef=useRef<HTMLInputElement>(null);
    useEffect(()=>{if(creating)workspaceNameRef.current?.focus();},[creating]);
    const [createError,setCreateError]=useState('');
    const [workspaceError,setWorkspaceError]=useState('');
    const [refreshingWorkspaces,setRefreshingWorkspaces]=useState(false);
    const [detailsWorkspace,setDetailsWorkspace]=useState<string|null>(null);
    const recentMusic=useMemo(()=>JSON.stringify(nativeJobs.filter(j=>j.service==='music').map(j=>[
        j.id,j.status,j.result?.files.length,j.deleted_indices,Object.values(j.song_metadata||{}).map(m=>m.group)
    ])),[nativeJobs]);
    useEffect(()=>{
        if(!online)return;
        const controller=new AbortController();
        api('/v1/music/workspaces?summary=true',{signal:controller.signal}).then(rows=>{
            if(!controller.signal.aborted){setWorkspaceCatalog(rows);setWorkspaceError('');}
        }).catch(e=>{if(!controller.signal.aborted){setWorkspaceError(String(e));retryLists();}});
        return ()=>controller.abort();
    },[online,listRevision,workspace,recentMusic,catalogRevision]);
    useEffect(()=>{
        if(!online||!workspace){setAlbumSongs([]);setAlbumLoading(false);return;}
        let cancelled=false;
        api(`/v1/music/workspaces/${encodeURIComponent(workspace)}/songs`).then(songs=>{if(!cancelled){setAlbumSongs(songs);setWorkspaceError('');}}).catch(e=>{if(!cancelled){setWorkspaceError(String(e));retryLists();}}).finally(()=>{if(!cancelled)setAlbumLoading(false);});
        return()=>{cancelled=true;};
    },[workspace,online,listRevision,catalogRevision]);
    const [tagFilter,setTagFilter]=useDraft<string>('musicSongs:tag','*',v=>v==='*'||v==='original'||v==='vocals'||v==='instrumental');
    const [ratingFilter,setRatingFilter]=useDraft<string>('musicSongs:rating','*',v=>v==='*'||(typeof v==='string'&&/^[1-5]$/.test(v)));
    const [favoritesOnly,setFavoritesOnly]=useDraft('musicSongs:favoritesOnly',false);
    const [scoresOnly,setScoresOnly]=useDraft('musicSongs:scoresOnly',false);
    const [audioOnly,setAudioOnly]=useDraft('musicSongs:audioOnly',false);
    const [languageFilter,setLanguageFilter]=useDraft<string>('musicSongs:language','*',v=>v==='*'||songLanguageOptions.some(([value])=>value===v));
    const [dateOrder,setDateOrder]=useDraft<string>('musicSongs:order','name-asc',v=>songSortOptions.some(([value])=>value===v));
    const [languageOverrides,setLanguageOverrides]=useState<Record<string,{value:string;revision?:number}>>({});
    const [backfillingLanguages,setBackfillingLanguages]=useState(false);
    const [languageNotice,setLanguageNotice]=useState('');
    const languageOf=(job:SongJob,index:number)=>{
        const local=languageOverrides[`${job.id}:${index}`];
        return (local&&local.revision===catalogRevision?local.value:job.song_languages?.[String(index)])||'und';
    };
    async function saveLanguage(job:SongJob,index:number,language:string|null){
        const result=await api(`/v1/music/jobs/${encodeURIComponent(job.id)}/songs/${index}/language`,{method:'PUT',body:JSON.stringify({language})});
        setLanguageOverrides(old=>({...old,[`${job.id}:${index}`]:{value:result.language,revision:catalogRevision}}));
    }
    async function backfillLanguages(){
        if(backfillingLanguages||!online)return;
        setBackfillingLanguages(true);setLanguageNotice('');setError('');
        try{const result=await api('/v1/music/languages/backfill',{method:'POST'});await refreshWorkspaces();setLanguageOverrides({});setLanguageNotice(`已按原歌词更新 ${result.updated} 首歌曲的语言，保留手动设置。`);}
        catch(e){setError(String(e));}finally{setBackfillingLanguages(false);}
    }
    const [annotationBusy,setAnnotationBusy]=useState(false);
    const matchesAnnotation=(value?:{rating:number;favorite:boolean})=>(ratingFilter==='*'||(value?.rating||0)===Number(ratingFilter))&&(!favoritesOnly||!!value?.favorite);
    async function setAnnotation(jobId:string,index:number,rating:number,favorite:boolean){
        if(annotationBusy)return;
        setAnnotationBusy(true);setError('');
        try{const result=await api(`/v1/music/jobs/${jobId}/songs/${index}/annotation`,{method:'PUT',body:JSON.stringify({rating,favorite})});annotated(jobId,index,result);setArchivedJobs(current=>current.map(job=>job.id===jobId?{...job,song_annotations:{...job.song_annotations,[String(index)]:result}}:job));setImports(current=>current.map(job=>job.id===jobId?{...job,song_annotations:{...job.song_annotations,[String(index)]:result}}:job));}
        catch(e){setError(String(e));}finally{setAnnotationBusy(false);}
    }
    const [deleting,setDeleting]=useState('');
    const [cancelling,setCancelling]=useState('');
    const [pendingDelete,setPendingDelete]=useState<{job:SongJob;index:number}|null>(null);
    const deleteFolder=pendingDelete?songFolder(pendingDelete.job,pendingDelete.index):'';
    const [deleteError,setDeleteError]=useState('');
    const [separating,setSeparating]=useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    function closeCreateDialog(){
        if(saving)return;
        setCreating(false);setCreateError('');
    }
    async function createWorkspace(){
        if(!newName.trim()||saving||disabled)return;
        setSaving(true);setCreateError('');
        try{
            const result=await api('/v1/music/workspaces',{method:'POST',body:JSON.stringify({name:newName.trim()})});
            reloadLists(n=>n+1);
            openWorkspace(result.name);
        }catch(error){setCreateError(String(error));}
        finally{setSaving(false);}
    }
    async function refreshWorkspaces(){
        if(!online||refreshingWorkspaces)return;
        setRefreshingWorkspaces(true);
        setWorkspaceError('');setImportError('');
        try{
            reloadLists(n=>n+1);
            await refreshJobs();
        }catch(error){setWorkspaceError(String(error));}
        finally{setRefreshingWorkspaces(false);}
    }
    async function renameWorkspace(oldName:string,newName:string){
        const result:{name:string}=await api('/v1/music/workspaces/rename',{method:'POST',body:JSON.stringify({old_name:oldName,new_name:newName})});
        if(oldName!==result.name&&Object.hasOwn(songSearches,oldName)){
            setSongSearches(previous=>{
                const renamed={...previous,[result.name]:previous[oldName]};
                delete renamed[oldName];
                return renamed;
            });
        }
        if(workspace===oldName)setWorkspace(result.name);
        reloadLists(n=>n+1);
        await refreshJobs();
    }
    async function toggleAlbumSong(jobId:string,index:number,include:boolean){
        if(!workspace||saving||disabled)return;
        setSaving(true);setError('');
        try{
            const result=await api(`/v1/music/workspaces/${encodeURIComponent(workspace)}/songs/${encodeURIComponent(jobId)}/${index}`,{method:include?'POST':'DELETE'});
            setAlbumSongs(result);
            await loadCollections();
        }catch(reason){setError(String(reason));}
        finally{setSaving(false);}
    }
    async function cancelSong(job:SongJob) {
        if (cancelling || disabled) return;
        setCancelling(job.id);
        setError('');
        try { await cancel(job); }
        catch (e) { setError(String(e)); }
        finally { setCancelling(''); }
    }
    function closeDeleteDialog() {
        if (deleting) return;
        setPendingDelete(null);
        setDeleteError('');
    }
    async function confirmDelete(mode:SongDeleteMode) {
        if (!pendingDelete || deleting || disabled || saving) return;
        setDeleting(mode);
        setDeleteError('');
        setError('');
        try {
            await remove(pendingDelete.job,pendingDelete.index,mode);
            setPendingDelete(null);
        } catch (e) {
            setDeleteError(String(e));
        } finally {
            setDeleting('');
        }
    }
    const groups = [...new Set([...(workspaceCatalog??[]).map(w=>w.name).filter(Boolean), ...jobs.flatMap(j => [...Object.values(j.song_metadata || {}).map(m => m.group), String(j.request.source_group || '')]).filter(Boolean)])].sort();
    const music = jobs.filter(j => j.service === 'music' && !['transcribe','analyze'].includes(String(j.request.operation)) && (!j.result?.files.length || j.result.files.some((_,index)=>!j.deleted_indices?.includes(index)))).sort((a,b)=>(dateOrder==='oldest'?a.created-b.created:b.created-a.created)||a.id.localeCompare(b.id));
    const labels: Record<string, string> = { queued: t("排队中"), running: t("生成中"), succeeded: t("已生成"), failed: t("生成失败"), cancelled: t("已取消") };
    const albumKeys=new Set(albumSongs.map(song=>`${song.job_id}:${song.song_index}`));
    const inScope=(job:SongJob,index:number)=>collectionKind==='workspace'||(!albumLoading&&albumKeys.has(`${job.id}:${index}`));
    const sortableSong=({job,index}:{job:SongJob;index:number})=>({title:songTitle(job,index),created:job.created,
        rating:job.song_annotations?.[String(index)]?.rating,track_number:job.song_metadata?.[String(index)]?.track_number});
    const entries=music.flatMap(job=>Array.from({length:job.result?.files.length||Number(job.request.count)||1},(_,index)=>({job,index}))).filter(({job,index})=>!job.deleted_indices?.includes(index)&&(workspace===null||songWorkspace(job,index)===workspace))
        .sort((a,b)=>compareMusicItems(sortableSong(a),sortableSong(b),dateOrder));
    const tracks=entries.map(({job,index})=>({
        file:job.result?.files[index],created:job.created,inScope:inScope(job,index),
        hasScore:!!job.result?.scores?.some(score=>score.audio_index===index),title:songTitle(job,index),
        lyrics:workspace===null&&search.trim()?recordingLyrics(job.request,index):'',
        matchesQuery:matchesSearch(job,index),language:languageOf(job,index),
        annotation:job.song_annotations?.[String(index)],
        group:songWorkspace(job,index),
        tag:job.request.operation==='separate'?(job.result?.files[index]?.tag||(index===0?'vocals':'instrumental')):'original'
    }));
    const workspaceQuery=search.trim().toLocaleLowerCase();
    const matchesWorkspaceName=(name:string)=>(name||t('未分组')).toLocaleLowerCase().includes(workspaceQuery);
    const matchingGroups=new Set(workspaceQuery?tracks.filter(track=>track.title.toLocaleLowerCase().includes(workspaceQuery)||track.lyrics.toLocaleLowerCase().includes(workspaceQuery)).map(track=>track.group):[]);
    const visibleTracks=tracks.filter(track=>track.inScope&&track.group===workspace&&track.matchesQuery
        &&(languageFilter==='*'||track.language===languageFilter)&&(tagFilter==='*'||track.tag===tagFilter)
        &&(!audioOnly||!!track.file)&&(!scoresOnly||track.hasScore)&&matchesAnnotation(track.annotation));
    const visibleCount=visibleTracks.length;
    const unfiltered=!songSearch.trim()&&!audioOnly&&!scoresOnly&&!favoritesOnly&&tagFilter==='*'&&ratingFilter==='*'&&languageFilter==='*';
    const catalogCount=collectionKind==='workspace'?workspaceCatalog?.find(w=>w.name===workspace)?.count:albumCatalog.find(a=>a.name===workspace)?.count;
    const displayedCount=songsLoading||(collectionKind==='album'&&albumLoading)?(unfiltered?catalogCount:undefined):visibleCount;
    const playbackQueue=visibleTracks.flatMap(track=>track.file?[{url:track.file.url,name:track.title,songDefault:true}]:[]);
    function openWorkspace(name:string|null,fromList=false){
        setAlbumLoading(!!name);setAlbumSongs([]);setSelectedSong(null);setWorkspace(name);
        if(fromList&&search.trim())setSongSearch(search,name);
        setError('');setCreating(false);
    }
    useEffect(()=>{
        if(!songToReveal)return;
        if(workspace!==songToReveal.workspace){
            setCollectionKind('workspace');
            openWorkspace(songToReveal.workspace);
            return;
        }
        if(songsLoading||(collectionKind==='album'&&albumLoading))return;
        if(revealSongCard(songToReveal.source)){onRevealDone();return;}
        const track=tracks.find(item=>item.file?.url===songToReveal.source);
        if(!track){setError(importError||t('歌曲已移出列表'));onRevealDone();return;}
        if(!track.inScope)setCollectionKind('workspace');
        if(!track.matchesQuery)setSongSearch('');
        if(languageFilter!=='*'&&track.language!==languageFilter)setLanguageFilter('*');
        if(tagFilter!=='*'&&track.tag!==tagFilter)setTagFilter('*');
        if(scoresOnly&&!track.hasScore)setScoresOnly(false);
        if(favoritesOnly&&!track.annotation?.favorite)setFavoritesOnly(false);
        if(ratingFilter!=='*'&&(track.annotation?.rating??0)!==Number(ratingFilter))setRatingFilter('*');
    });
    const collectionEntries=(collectionKind==='album'?albumCatalog:(workspaceCatalog??[]).map(w=>({...w,title:w.name||t('未分组'),created:undefined})))
        .filter(item=>(!collectionFavoritesOnly||markOf(item.name).favorite)&&(matchesWorkspaceName(item.name)||item.title.toLocaleLowerCase().includes(workspaceQuery)||matchingGroups.has(item.name)))
        .sort((a,b)=>compareMusicItems({...a,...markOf(a.name),created:collectionKind==='workspace'?a.updated??0:a.created},{...b,...markOf(b.name),created:collectionKind==='workspace'?b.updated??0:b.created},collectionOrder));
    const currentCollectionTitle=collectionKind==='album'?(albumCatalog.find(item=>item.name===workspace)?.title||workspace||'未分组'):(workspace||'未分组');
    return <> {detailsWorkspace&&<WorkspaceDetailsDialog name={detailsWorkspace} api={api} onClose={()=>{setDetailsWorkspace(null);void loadCollections().catch(e=>setWorkspaceError(String(e)));}}/>} {audioEdit&&<AudioEditor song={audioEdit} api={api} base={base} onClose={()=>setAudioEdit(null)} onSaved={updated=>{
        const replace=(songs:SongJob[])=>songs.map(song=>song.id===updated.id?updated:song);
        setImports(replace);setArchivedJobs(replace);
    }}/>}<section className="panel music-song-panel"><div className="section-title music-pane-header"><div className="workspace-header-main">{workspace===null?<div className="collection-header-tabs" role="tablist" aria-label="工作区与专辑" onKeyDown={e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();
      const next=e.key==='Home'?'workspace':e.key==='End'?'album':collectionKind==='workspace'?'album':'workspace';
      switchCollection(next);e.currentTarget.querySelector<HTMLButtonElement>(`[data-kind="${next}"]`)?.focus();
    }}><button type="button" role="tab" data-kind="workspace" id={collectionId+'-workspace'} aria-controls={collectionId+'-list'} aria-selected={collectionKind==='workspace'} tabIndex={collectionKind==='workspace'?0:-1} onClick={()=>switchCollection('workspace')}>Workspaces</button><button type="button" role="tab" data-kind="album" id={collectionId+'-album'} aria-controls={collectionId+'-list'} aria-selected={collectionKind==='album'} tabIndex={collectionKind==='album'?0:-1} onClick={()=>switchCollection('album')}>{t('专辑')}</button></div>:<button type="button" className="workspace-back" onClick={()=>openWorkspace(null)}>{collectionKind==='album'?t('专辑'):'Workspaces'}</button>}{workspace!==null&&<div className="workspace-current-line">{collectionKind==='album'?<strong className="workspace-title">{currentCollectionTitle}</strong>:workspace?<EditableTitle className="workspace-title" title={workspace} save={value=>renameWorkspace(workspace,value)} onError={setWorkspaceError} disabled={disabled} maxLength={60} label={t('工作区名称')} labels={{edit:t('编辑工作区名称'),save:t('保存'),cancel:t('取消')}}/>:<strong>未分组</strong>}<span className="muted workspace-song-count">{displayedCount===undefined?'…':t('{0} 首 / 音轨',displayedCount)}</span></div>}</div><div className="workspace-header-actions">{workspace===null&&<span className="muted">{collectionKind==='album'?`专辑数量：${albumCatalog.length}`:t('工作区数量：{0}',workspaceCatalog?.length??'…')}</span>}{workspace===null&&collectionKind==='workspace'&&<button type="button" className="icon-button workspace-create-button" title={t('创建工作区')} aria-label={t('创建工作区')} disabled={disabled} onClick={()=>{setCreating(true);setNewName('');setCreateError('');}}><Plus size={18}/></button>}<SongMoreMenu triggerLabel="工作区更多操作">
  <button type="button" role="menuitem" disabled={!online||refreshingWorkspaces} onClick={()=>{void refreshWorkspaces();}}><RefreshCw size={16} className={refreshingWorkspaces?'spin':undefined}/>刷新</button>
  <button type="button" role="menuitem" disabled={!online||backfillingLanguages} onClick={()=>void backfillLanguages()}><RefreshCw size={16}/>按歌词更新所有歌曲语言</button>
  {workspace!==null&&<button type="button" role="menuitem" disabled={!online||!workspace} onClick={()=>setDetailsWorkspace(workspace)}><Info size={16}/>{t('专辑详情')}</button>}
</SongMoreMenu></div></div>
    <div className="music-collection-controls">
    {workspace!==null&&<CollectionMarks kind={collectionKind} name={currentCollectionTitle} value={markOf(workspace)} busy={collectionBusy||disabled} save={value=>void markCollection(workspace,value)}/>}
    {workspace===null&&<div className="collection-list-tools"><button type="button" className="button light" aria-pressed={collectionFavoritesOnly} onClick={()=>setCollectionFavoritesOnly(value=>!value)}><Heart size={15}/>仅看收藏</button><Select aria-label="工作区或专辑排序" value={collectionOrder} onChange={e=>setCollectionOrder(e.target.value)}>{(collectionKind==='workspace'?workspaceSortOptions:musicSortOptions).map(([value,label])=><option key={value} value={value}>{label}</option>)}</Select></div>}
    </div><div className="music-song-filters">{workspace===null?<div className="search workspace-search"><Search size={16}/><input aria-label={t('搜索工作区')} placeholder={t('搜索工作区、歌名或歌词')} value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<button type="button" className="workspace-search-clear" title={t('清除搜索')} aria-label={t('清除搜索')} onClick={()=>setSearch('')}><X size={14}/></button>}</div>:<SongFilters scope={collectionKind} setScope={kind=>{setCollectionKind(kind);setSelectedSong(null);}} albumDisabled={!workspace} query={songSearch} setQuery={setSongSearch} tag={tagFilter} setTag={setTagFilter} rating={ratingFilter} setRating={setRatingFilter} favorites={favoritesOnly} setFavorites={setFavoritesOnly} scores={scoresOnly} setScores={setScoresOnly} audio={audioOnly} setAudio={setAudioOnly} language={languageFilter} setLanguage={setLanguageFilter} order={dateOrder} setOrder={setDateOrder}/ >}</div>
    <div className="music-song-body">{languageNotice&&<p className="muted" role="status">{languageNotice}</p>}{(error||workspaceError||importError)&&<p className="song-error" role="alert">{error||workspaceError||importError}</p>}
    {workspace===null?<>
      <div className="workspace-list" role="tabpanel" id={collectionId+'-list'} aria-labelledby={collectionId+'-'+collectionKind}>
      {collectionEntries.map((item,index)=><div className="workspace-collection-card" key={item.name}>
        <button type="button" className="workspace-row" onClick={()=>openWorkspace(item.name,true)} aria-label={(collectionKind==='album'?'进入专辑 ':'进入工作区 ')+(item.title||'未分组')}/>
        <span className={'workspace-art workspace-color-'+index%5}>{collectionKind==='album'?<Disc3 size={25}/>:<Folder size={25}/>}</span>
        <strong className="workspace-card-title">{item.title}</strong><ChevronRight size={16} className="workspace-row-chevron"/>
        <div className="workspace-card-meta"><small>{t('{0} 首 / 音轨',item.count)}</small><CollectionMarks kind={collectionKind} name={item.title} value={markOf(item.name)} busy={collectionBusy||disabled} save={value=>void markCollection(item.name,value)}/></div>
      </div>)}
      {!collectionEntries.length&&workspaceCatalog!==null&&!songsLoading&&<p className="muted">{collectionKind==='album'?'暂无专辑；可在工作区歌曲菜单中添加到专辑。':'暂无符合条件的工作区。'}</p>}
      </div><p className="muted">{collectionKind==='album'?'专辑中仅显示已添加的歌曲。':'显示全部生成歌曲及导入歌曲。'}</p></>:<>{!songsLoading&&!visibleCount&&!importError&&<div className="empty"><Folder size={28}/><p>{t('此工作区暂无符合条件的歌曲')}</p><p>{t('可通过歌曲的“移动至”将作品移入工作区。')}</p></div>}<div className="music-song-list">{entries.map(({job,index}) => {
            if(!inScope(job,index)||job.deleted_indices?.includes(index))return null;
            const file = job.result?.files[index];
            if(audioOnly&&!file)return null;
            const annotation=job.song_annotations?.[String(index)]||{rating:0,favorite:false};
            if(!matchesAnnotation(annotation)||!matchesSearch(job,index)||(languageFilter!=='*'&&languageOf(job,index)!==languageFilter))return null;
            const titles = job.request.song_titles as string[] | undefined;
            const group = songWorkspace(job,index);
            const isStem=job.request.operation==='separate';
            const trackNumber=job.song_metadata?.[String(index)]?.track_number??0;
            const batchCount=job.result?.files.length || Number(job.request.count) || 1;
            const cancelLabel=job.status==='running' ? (batchCount>1?t('中止本批次'):t('中止')) : (batchCount>1?t('取消本批次'):t('取消'));
            const tag=isStem?(file?.tag || (index===0?'vocals':'instrumental')):'original';
            if(tagFilter!=='*' && tagFilter!==tag)return null;
            const pending=jobs.some(j=>j.request.operation==='separate'&&j.request.source_job_id===job.id&&j.request.source_audio_index===index&&['running','queued'].includes(j.status));
            if (group !== workspace)
                return null;
            const title = songTitle(job,index);
            const hasAlignedLyrics=job.lyrics_indices?.includes(index);
            const score = job.result?.scores?.find(item=>item.audio_index===index);
            if(scoresOnly&&!score)return null;
            const isPlaying=!!file&&file.url===playingSource;
            return <article id={file?songCardId(file.url):undefined} className={'music-song'+(selectedSong?.jobId===job.id && selectedSong.index===index?' selected':'')+(isPlaying?' is-playing':'')} key={`${job.id}-${index}`} tabIndex={0} aria-label={t('查看歌曲详情：{0}',title)} aria-current={selectedSong?.jobId===job.id && selectedSong.index===index?'true':undefined} onClick={e=>{
                const target=e.target as Element;
                if(!e.currentTarget.contains(target) || (!target.closest('[data-select-song]') && target.closest('button,a,input,textarea,select,[contenteditable],[role="menu"],[role="menuitem"]')))return;
                setSelectedSong({jobId:job.id,index});
            }} onKeyDown={e=>{
                if(e.target!==e.currentTarget)return;
                const startWithSpace=!hasPlayer&&isPlaybackSpace(e.nativeEvent);
                if(e.key!=='Enter'&&!startWithSpace)return;
                e.preventDefault();
                if(e.repeat)return;
                setSelectedSong({jobId:job.id,index});
                if(startWithSpace&&file)void media(file.url,title,false,playbackQueue);
            }}><div className="music-song-heading"><SongTitle trackNumber={trackNumber} title={title} unplayed={!!file&&!job.played_indices?.includes(index)&&!playedSources.has(file.url)} disabled={disabled||saving} save={(name,number)=>save(job.id,index,{...(name!==title&&{title:name}),...(number!==trackNumber&&{track_number:number})})} onError={setError}/><div className="song-heading-actions">{file&&<button type="button" className={'song-favorite '+(annotation.favorite?'favorited':'')} disabled={disabled||annotationBusy} aria-pressed={annotation.favorite} aria-label={annotation.favorite?t('已收藏'):t('收藏')} title={annotation.favorite?t('已收藏'):t('收藏')} onClick={()=>setAnnotation(job.id,index,annotation.rating,!annotation.favorite)}><Heart size={16} fill={annotation.favorite?'currentColor':'none'}/></button>}{job.status==='succeeded'?<SongMoreMenu>{file&&<><button type="button" role="menuitem" className="button light" disabled={!online} onClick={()=>setAudioEdit({job,index,title})}><Scissors size={14}/>{t("编辑音频")}</button><button type="button" role="menuitem" className="button light" disabled={!online} onClick={()=>analyze(job,index,title)}><ListMusic size={14}/>{t('自动分析')}</button><RevealFileButton path={file.path}/><button type="button" role="menuitem" className="button light" disabled={!online} onClick={()=>alignLyrics(job,index,title)}><ListMusic size={14}/>{t("歌词对齐")}</button><button type="button" role="menuitem" className="button light" disabled={!online} onClick={()=>sendStory(job,index,title)}><Send size={14}/>{t("发送到分镜管理")}</button></>}{!isStem && <><button role="menuitem" className="button light" title={t("从原音频提取旋律，换风格生成翻唱版本")} disabled={!file} onClick={() => reuse(job, index, title, 'cover')}><Mic2 size={14}/>Cover</button><button role="menuitem" className="button light" title={t("从原音频提取旋律与和弦，修改风格进行改编")} disabled={!file} onClick={() => reuse(job, index, title, 'remix')}><Shuffle size={14}/>Remix</button><button role="menuitem" className="button light" disabled={!file || !job.result?.scores?.some(s => s.audio_index === index)} title={t("编辑已保存的旋律、节奏与和弦")} onClick={() => reuse(job, index, title, 'score')}><Pencil size={14}/>{t("改曲")}</button><button role="menuitem" className="button light" disabled={!file} onClick={() => reuse(job, index, title, 'lyrics')}><FilePenLine size={14}/>{t("改词")}</button><button role="menuitem" className="text-button" onClick={() => reuse(job, index, title, 'reuse')}><Copy size={14}/>{t("复用参数")}</button><button role="menuitem" className="button light" disabled={disabled || !file || job.status!=='succeeded' || pending || !!separating} onClick={async()=>{setSeparating(job.id+':'+index);setError('');try{await separate(job,index);}catch(e){setError(String(e));}finally{setSeparating('');}}}><Split size={14}/>{pending?t('分离中'):t('人声分离')}</button></>}{file&&<button type="button" role="menuitem" className="button light" onClick={() => media(file.url, `${title.replace(/[<>:"/\\|?*]/g, '_')}${file.path.match(/\.[^.\\/]+$/)?.[0]||'.wav'}`, true)}><Download size={14}/>{t("下载")}</button>}<SongMoveMenu groups={groups} current={group} disabled={disabled||saving} move={async target=>{setSaving(true);setError('');try{await save(job.id,index,{title,group:target});}catch(e){setError(String(e));}finally{setSaving(false);}}}/>{workspace&&!albumLoading&&(albumSongs.some(song=>song.job_id===job.id&&song.song_index===index)
  ?<button type="button" role="menuitem" disabled={disabled||saving} onClick={()=>{void toggleAlbumSong(job.id,index,false);}}><Disc3 size={14}/>{t('移除专辑')}</button>
  :<button type="button" role="menuitem" disabled={disabled||saving} onClick={()=>{void toggleAlbumSong(job.id,index,true);}}><Disc3 size={14}/>{t('加入专辑')}</button>)}<button type="button" role="menuitem" className="button light" disabled={disabled} onClick={()=>setSelectedSong({jobId:job.id,index,notesRequest:++notesSequence.current})}><Pencil size={14}/>{t('编辑说明／备注')}</button><button type="button" role="menuitem" className="button light" disabled={!online} onClick={()=>setSelectedSong({jobId:job.id,index,translationRequest:{id:++translationSequence.current,kind:'add'}})}><Plus size={14}/>{t('添加歌词翻译')}</button><button type="button" role="menuitem" className="button light song-trash" disabled={disabled || !!deleting || saving} onClick={()=>{setPendingDelete({job,index});setDeleteError('');}}><Trash2 size={14}/>{t('删除歌曲')}</button></SongMoreMenu>:<span className={`song-state ${job.status}`}>{['running', 'queued'].includes(job.status) && <Loader2 size={12} className={job.status === 'running' ? 'spin' : ''}/>} {isStem && job.status==='running' ? t('分离中') : labels[job.status] || job.status}</span>}</div></div>{isStem&&<div className="song-tags"><span className={'song-tag '+tag}>{t(tag==='vocals'?'人声':'伴奏')}</span><span className="muted">{t('来源：{0}',String(job.request.source_title || ''))}</span></div>}{job.error && job.status!=='cancelled' && <p className="song-error" title={job.error}>{job.error}</p>}{!file&&!!job.request.import_source&&<div className="actions"><button type="button" className="button light" disabled><Play size={14}/>{t('播放')}</button><span className="muted">{t('未找到本地音频，无法播放或 Cover')}</span></div>}{file && <div className="actions"><button type="button" className="button light" data-select-song data-playback-trigger onClick={() => media(file.url, title, false, playbackQueue)}><PlaybackMark source={file.url} label={t("播放")} recording/></button>{score && <SongMoreMenu label={t('歌谱')} icon={<ListMusic size={14}/>}><button type="button" role="menuitem" className="button light" onClick={()=>previewScore(score.url)}><ListMusic size={14}/>{t('预览')}</button><button type="button" role="menuitem" className="button light" onClick={()=>media(score.url+'?download=true',`${title.replace(/[<>:"/\\|?*]/g,'_')}.abc`,true).catch(error=>setError(String(error)))}><Download size={14}/>{t('下载')}</button><RevealFileButton path={score.path}/></SongMoreMenu>}{hasAlignedLyrics&&<button className="button light" disabled={!online} onClick={()=>alignLyrics(job,index,title)}><ListMusic size={14}/>{t("歌词")}</button>}</div>}<div className="song-card-footer">
                <span className="song-card-badges">
                    <span className="song-language-badge">{songLanguageName(languageOf(job,index))}</span>
                    {hasAlignedLyrics&&<abbr className="song-language-badge song-alignment-badge" title={t('歌词已对齐')}>{t('词')}</abbr>}
                </span>
                <SongTiming showCreated={false} created={job.created} duration={songDuration(file?.duration,job.request.source_duration)} fileTime={job.request.source_time_kind==='file_modified'}/>{['running','queued'].includes(job.status) && <button type="button" className="button light song-cancel" disabled={disabled || !!cancelling} title={batchCount>1?t('此操作将取消本批次的 {0} 首歌曲。',batchCount):cancelLabel} onClick={()=>cancelSong(job)}>{cancelling===job.id?<Loader2 className="spin" size={14}/>:job.status==='running'?<Square size={14}/>:<X size={14}/>} {cancelLabel}</button>}{file&&<div className="song-stars" role="group" aria-label={t('歌曲评分')}>{[1,2,3,4,5].map(n=><button type="button" key={n} className={n<=annotation.rating?'rated':''} disabled={disabled||annotationBusy} aria-label={annotation.rating===n?t('清除评分'):t('评为 {0} 星',n)} title={annotation.rating===n?t('清除评分'):t('评为 {0} 星',n)} onClick={()=>setAnnotation(job.id,index,annotation.rating===n?0:n,annotation.favorite)}><Star size={17} fill={n<=annotation.rating?'currentColor':'none'}/></button>)}</div>}</div></article>;
        })}</div></>}</div></section>
    {creating&&<Dialog title={t('创建工作区')} onClose={closeCreateDialog} footer={<>
        <button type="button" className="button light" disabled={saving} onClick={closeCreateDialog}>{t('取消')}</button>
        <button type="submit" form="music-workspace-create-form" className="button primary" disabled={saving||disabled||!newName.trim()}>{saving&&<Loader2 className="spin" size={16}/>} {t('确定')}</button>
    </>}>
        <form id="music-workspace-create-form" onSubmit={event=>{event.preventDefault();void createWorkspace();}}>
            <label htmlFor="music-workspace-name">{t('工作区名称')}
                <input ref={workspaceNameRef} id="music-workspace-name" autoFocus placeholder={t('工作区名称')} maxLength={60} value={newName} onChange={event=>setNewName(event.target.value)} disabled={saving}/>
            </label>
            {createError&&<p className="song-error" role="alert">{createError}</p>}
        </form>
    </Dialog>}
    {selectedSong && selectedJob && songWorkspace(selectedJob,selectedSong.index)===workspace && <SongDetails key={`${selectedJob.id}-${selectedSong.index}`} job={selectedJob} index={selectedSong.index} workspaceName={songWorkspace(selectedJob,selectedSong.index)||t('未分组')} language={languageOf(selectedJob,selectedSong.index)} onSaveLanguage={value=>saveLanguage(selectedJob,selectedSong.index,value)} title={songTitle(selectedJob,selectedSong.index)} translationRequest={selectedSong.translationRequest} notesRequest={selectedSong.notesRequest} disabled={disabled} onSaveType={song_type=>save(selectedJob.id,selectedSong.index,{song_type})} onSaveNotes={notes=>save(selectedJob.id,selectedSong.index,{title:songTitle(selectedJob,selectedSong.index),group:songWorkspace(selectedJob,selectedSong.index),notes})} sourceJob={jobs.find(job=>job.id===selectedJob.request.source_job_id)} onClose={()=>setSelectedSong(null)} api={api} onPlaySource={(url,title,songJobId)=>{void media(url,title,false,[{url,name:title,songJobId}]);}}/>}
    {pendingDelete && <Dialog title={t('删除歌曲')} onClose={closeDeleteDialog} footer={<>
        <button type="button" className="button light" autoFocus disabled={!!deleting} onClick={closeDeleteDialog}>{t('取消')}</button>
        <button type="button" className="button light" disabled={disabled || !!deleting || saving} onClick={()=>void confirmDelete('record')}>{deleting==='record'&&<Loader2 className="spin" size={16}/>} {t('删除记录')}</button>
        <button type="button" className="button light song-delete-confirm" disabled={disabled || !!deleting || saving} onClick={()=>void confirmDelete('directory')}>{deleting==='directory'?<Loader2 className="spin" size={16}/>:<Trash2 size={16}/>} {t('放入回收站')}</button>
    </>}>
        <p>{t('确认删除这首歌曲？')}</p>
        <p><strong>{songTitle(pendingDelete.job,pendingDelete.index)}</strong></p>
        <p className="muted">{t('放入回收站会将歌曲目录及其中的全部文件移入系统回收站。')}</p>
        <div className="song-delete-folder"><span className="muted">{deleteFolder}</span>
            <button type="button" className="button light" disabled={!deleteFolder||!!deleting||!isTauri()} onClick={async()=>{
                setDeleteError('');
                try{await invoke('open_directory',{path:deleteFolder});}catch(error){setDeleteError(serviceMessage(String(error)));}
            }}><Folder size={16}/>{t('查看目录')}</button>
        </div>
        {deleteError && <p className="song-error" role="alert">{deleteError}</p>}
    </Dialog>}</>;
}
