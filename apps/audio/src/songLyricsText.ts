export function recordingLyrics(request:Record<string,unknown>,index:number){
 const overrides=request.lyrics_by_index;
 const text=overrides&&typeof overrides==='object'?(overrides as Record<string,unknown>)[String(index)]:undefined;
 return typeof text==='string'?text:typeof request.lyrics==='string'?request.lyrics:'';
}

export function notifyLyricsChanged(jobId:string){
 window.dispatchEvent(new CustomEvent('song-lyrics-changed',{detail:jobId}));
 window.dispatchEvent(new Event('karaoke-updated'));
}
