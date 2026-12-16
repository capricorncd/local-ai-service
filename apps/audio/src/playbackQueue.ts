export type PlaybackMode = 'sequence'|'single'|'list';
export type PlaybackTrack = {url:string;name:string;songDefault?:boolean;songJobId?:string};

export function defaultRecordingSource(jobId:string,index:number){
  return `/v1/music/jobs/${encodeURIComponent(jobId)}/songs/${index}/playback-versions/default`;
}

export function recordingSource(url:string){
  const version=/^\/v1\/music\/jobs\/([^/]+)\/songs\/(\d+)\/playback-versions\/[\w-]+$/.exec(url);
  return version?`/v1/jobs/${version[1]}/files/${version[2]}`:url;
}

export function nextTrack(queue:PlaybackTrack[],current:string,mode:PlaybackMode):PlaybackTrack|null {
  const index=queue.findIndex(track=>track.url===current);
  if(index<0)return null;
  if(mode==='single')return queue[index];
  return queue[index+1]||(mode==='list'?queue[0]:null);
}
