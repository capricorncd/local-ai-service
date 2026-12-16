import {playbackTime} from './storyboardPlayback';

export type ReviewMode='storyboard'|'film';
export type ReviewCursor={source_shot_id?:string;title:string};
export function matchReviewShot(shots:ReviewCursor[],cursor:ReviewCursor|null){
 if(!cursor)return 0;
 const exact=cursor.source_shot_id?shots.findIndex(s=>s.source_shot_id===cursor.source_shot_id):-1;
 if(exact>=0)return exact;
 const byTitle=shots.findIndex(s=>s.title&&s.title===cursor.title);
 return byTitle>=0&&!shots.slice(byTitle+1).some(s=>s.title===cursor.title)?byTitle:0;
}
type ExportShot=ReviewCursor&{n:number;t:number;e:number;annotation:string;note?:string;flags?:string[];clip_ids?:string[];disabled?:boolean};
export type ReviewReport={project_name:string;episode_title:string;project_revision?:number;version_id?:string;version_name?:string;shots:ExportShot[]};

export function reviewText(report:ReviewReport,markdown:boolean){
 const version=report.version_name||'分镜 v'+report.project_revision;
 const heading=report.episode_title+' · '+version+' · 审镜结果';
 const lines=[(markdown?'# ':'')+heading,'',report.project_name+' · '+report.shots.length+' 镜 · '+report.shots.filter(s=>s.annotation.trim()).length+' 镜有批注'];
 if(report.version_id)lines.push('版本 ID　'+report.version_id);
 for(const s of report.shots){
  const title=/^\d+\s*[·、.]/.test(s.title)?s.title:String(s.n).padStart(3,'0')+' · '+s.title;
  lines.push('',(markdown?'## ':'')+title,'',playbackTime(s.t)+' – '+playbackTime(s.e)+(s.disabled?' · 已停用':''));
  if(s.clip_ids?.length)lines.push('Clip　'+s.clip_ids.join('、'));
  if(s.source_shot_id)lines.push('分镜 ID　'+s.source_shot_id);
  if(s.flags?.length)lines.push('检查标记　'+s.flags.join('、'));
  if(s.note)lines.push('原审片说明　'+s.note);
  lines.push('批注　'+(s.annotation||'（空）'));
 }
 return lines.join(markdown?'  \n':'\n')+'\n';
}
