import type {VocalPart} from './LyricsPanel';
import type {VocalColors} from './vocalParts';

export type LyricLine = {vocal_parts?:VocalPart[];text:string;start_ms:number|null;end_ms:number|null};
export type MobileLyricData = {vocal_colors?:VocalColors;lyrics:string;lines:LyricLine[];translations:{language:string;lyrics:string}[]};
const timestamp=/\[(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;

export function lyricTextLines(text:string):string[]{
    return text.split(/\r?\n/).map(line=>line.replace(timestamp,'').replace(/<\d+:[\d.:]+>/g,'').trim())
        .filter(line=>!!line&&!/^\[[^\]]+\]$/.test(line));
}

export function mobileLyricLines(data:MobileLyricData,duration:number):LyricLine[]{
    if(data.lines.some(line=>line.start_ms!==null))return data.lines.filter(line=>line.text.trim());
    const timed:LyricLine[]=[];
    const boundaries:number[]=[];
    const offset=Number(/\[offset:([+-]?\d+)\]/i.exec(data.lyrics)?.[1]||0);
    for(const raw of data.lyrics.split(/\r?\n/)){
        const stamps=[...raw.matchAll(timestamp)];
        const times=stamps.map(match=>Math.max(0,Number(match[1])*60000+Number(match[2])*1000+Number((match[3]||'').padEnd(3,'0'))-offset));
        boundaries.push(...times);
        const text=raw.replace(timestamp,'').replace(/<\d+:[\d.:]+>/g,'').trim();
        if(!text||/^\[[^\]]+\]$/.test(text))continue;
        for(const ms of times){
            timed.push({text,start_ms:ms,end_ms:null});
        }
    }
    if(timed.length){
        timed.sort((a,b)=>a.start_ms!-b.start_ms!);
        boundaries.sort((a,b)=>a-b);
        return timed.map(line=>({...line,end_ms:boundaries.find(time=>time>line.start_ms!)??(duration*1000>line.start_ms!?duration*1000:null)}));
    }
    if(data.lines.length)return data.lines.filter(line=>line.text.trim());
    return lyricTextLines(data.lyrics).map(text=>({text,start_ms:null,end_ms:null}));
}

export function activeMobileLyric(lines:LyricLine[],time:number):number{
    return lines.findIndex(line=>line.start_ms!==null&&time>=line.start_ms&&(line.end_ms===null||time<line.end_ms));
}

export function translationLanguageName(code:string):string{
    try{return new Intl.DisplayNames(['zh-CN'],{type:'language'}).of(Intl.getCanonicalLocales(code)[0])||code;}catch{return code;}
}
