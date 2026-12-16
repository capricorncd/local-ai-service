import type {SongJob} from './MusicSongs';

export function isCoverSong(job:SongJob,index=0) {
    const type=job.song_metadata?.[String(index)]?.song_type;
    if(type)return type==='cover';
    const request=job.request;
    if(request.variation_action)return request.variation_action==='cover';
    if(request.reference_audio_path)return !request.source_job_id||request.mode==='melody';
    const origin=request.import_source;
    if(typeof origin==='string' && (origin==='library' || origin.endsWith('-library'))){
        const title=String((request.song_titles as string[]|undefined)?.[index]||request.title||'');
        return /(?:^|[\s_-])cover(?:$|[\s_\d-])/i.test(title);
    }
    return false;
}

export type CoverSource = {
    title?:string; group?:string; created?:number; duration?:number;
    model?:string; style?:string; lyrics?:string; url?:string;
    job_id?:string; audio_index?:number; kind?:string; available?:boolean;
    original_name_saved?:boolean;
    time_kind?:string;
};
