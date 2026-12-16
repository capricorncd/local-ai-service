export type SongReference={job_id:string;index:number};
export type MobileView={section:'workspaces'|'albums'|'favorites';favoritesTab:'songs'|'workspaces'|'albums';workspace:string|null;search:string;languageFilter:string;order:string;lyricsOpen:boolean;scrollY:number};
export type MobilePlayback=SongReference&{time:number};
const viewKey='local-ai-mobile-view-v1',playbackKey='local-ai-mobile-playback-v1',queueKey='local-ai-mobile-queue-v1';
function read(key:string):unknown{try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}}
function write(key:string,value:unknown){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}
function record(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function reference(value:unknown):value is SongReference{return record(value)&&typeof value.job_id==='string'&&!!value.job_id&&Number.isSafeInteger(value.index)&&Number(value.index)>=0;}
export function readMobileView():MobileView{
    const value=read(viewKey),data=record(value)?value:{};
    return {section:data.section==='albums'?'albums':data.section==='favorites'||data.favorites===true?'favorites':'workspaces',favoritesTab:data.favoritesTab==='albums'?'albums':data.favoritesTab==='workspaces'?'workspaces':'songs',workspace:typeof data.workspace==='string'?data.workspace:null,
        search:typeof data.search==='string'?data.search:'',languageFilter:typeof data.languageFilter==='string'?data.languageFilter:'*',
        order:['newest','oldest','album','rating-high','rating-low','name-asc','name-desc','track-asc','track-desc'].includes(String(data.order))?String(data.order):'rating-high',lyricsOpen:data.lyricsOpen===true,
        scrollY:typeof data.scrollY==='number'&&Number.isFinite(data.scrollY)&&data.scrollY>=0?data.scrollY:0};
}
export function readMobilePlayback():MobilePlayback|null{
    const data=read(playbackKey);
    if(!record(data))return null;
    const time=data.time;
    return reference(data)&&typeof time==='number'&&Number.isFinite(time)&&time>=0?{job_id:data.job_id,index:data.index,time}:null;
}
export function readMobileQueue():SongReference[]{const value=read(queueKey);return Array.isArray(value)?value.slice(0,20000).filter(reference):[];}
export function saveMobileView(view:MobileView){write(viewKey,view);}
export function saveMobilePlayback(value:MobilePlayback){write(playbackKey,value);}
export function saveMobileQueue(value:SongReference[]){write(queueKey,value.map(({job_id,index})=>({job_id,index})));}
export function clearMobilePlayback(){try{localStorage.removeItem(playbackKey);localStorage.removeItem(queueKey);}catch{}}
