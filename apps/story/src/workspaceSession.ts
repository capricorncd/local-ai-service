import type {Project} from './types';
import type {ReviewMode} from './reviewReport';

const workspaceTabs=['script','assets','shots','history'] as const;
export type WorkspaceTab=typeof workspaceTabs[number];
export type StoryTab=WorkspaceTab|'settings';
export const settingsTabs=[['appearance','外观设置'],['storage','项目存储'],['agent','文字 Agent'],['image','图片应用'],['audio','音频应用'],['mobile','手机访问']] as const;
export type SettingsTab=typeof settingsTabs[number][0];

export type WorkspaceView={
 tab:StoryTab;returnTab:WorkspaceTab;settingsTab:SettingsTab;
 eid:string;assetId:string;search:string;filter:string;assetSort:string;assetStatus:string;
 group:boolean;source:boolean;instruction:string;imagePrompt:string;review:ReviewMode|null;
};

export const defaultView:WorkspaceView={
 tab:'script',returnTab:'script',settingsTab:'appearance',eid:'',assetId:'',
 search:'',filter:'all',assetSort:'default',assetStatus:'active',group:true,source:false,
 instruction:'保持剧情和人物关系，精炼动作与对白，增强可视化表现。',imagePrompt:'',review:null,
};

const prefix='story-workspace-v1:';
export function readViewData(key:string):Record<string,unknown>{
 try{
  const data=JSON.parse(localStorage.getItem(prefix+key)||'null');
  if(data&&typeof data==='object'&&!Array.isArray(data))return data;
 }catch{/* Use defaults if storage is unavailable or corrupt. */}
 return {};
}
export function writeViewData(key:string,value:object){
 try{localStorage.setItem(prefix+key,JSON.stringify(value));}catch{/* Keep the current view usable. */}
}
function choice<T extends string>(value:unknown,options:readonly T[],fallback:T):T{
 return options.find(option=>option===value)??fallback;
}
function selectedId(rows:{id:string}[],saved:unknown){
 return rows.find(row=>row.id===saved)?.id??rows[0]?.id??'';
}
function viewKey(projectId:string|null){return projectId?'project:'+projectId:'home';}
export function readWorkspaceView(project:Project|null):WorkspaceView{
 const saved=readViewData(viewKey(project?.id??null));
 const eid=selectedId(project?.chapters.flatMap(chapter=>chapter.episodes)??[],saved.eid);
 const returnTab=project?choice(saved.returnTab,workspaceTabs,'script'):'script';
 const tab=saved.tab==='settings'?'settings':project?choice(saved.tab,workspaceTabs,'script'):'script';
 return {
  tab,returnTab,settingsTab:choice(saved.settingsTab,settingsTabs.map(([id])=>id),'appearance'),
  eid,assetId:selectedId(project?.assets??[],saved.assetId),
  search:typeof saved.search==='string'?saved.search:'',
  filter:choice(saved.filter,['all','character','scene','prop','other'],'all'),
  assetSort:choice(saved.assetSort,['default','desc','asc'],'default'),
  assetStatus:choice(saved.assetStatus,['all','active','deprecated'],'active'),
  group:typeof saved.group==='boolean'?saved.group:defaultView.group,source:saved.source===true,
  instruction:typeof saved.instruction==='string'?saved.instruction:defaultView.instruction,
  imagePrompt:typeof saved.imagePrompt==='string'?saved.imagePrompt:'',
  review:eid&&eid===saved.eid&&(tab==='script'||tab==='shots')&&(saved.review==='storyboard'||saved.review==='film')?saved.review:null,
 };
}
export function saveWorkspaceView(projectId:string|null,view:WorkspaceView){
 writeViewData(viewKey(projectId),view);
 writeViewData('last',{projectId});
}
export function lastWorkspaceId(){
 const id=readViewData('last').projectId;
 return typeof id==='string'?id:null;
}
