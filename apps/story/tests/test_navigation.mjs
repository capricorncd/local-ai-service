import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import ts from 'typescript';
import * as jsx from 'react/jsx-runtime';

const dom=new JSDOM('<div id="root"></div>',{url:'http://story.test',pretendToBeVisual:true});
for(const name of ['window','document','localStorage','HTMLElement','Event','MouseEvent']){
 Object.defineProperty(globalThis,name,{value:dom.window[name],configurable:true});
}
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {default:React,act}=await import('react');
const {createRoot}=await import('react-dom/client');

const modules=new Map();
let App;
const blank=()=>null;
const stubs=new Proxy({},{get:()=>blank});
function Modal({children,footer,headerActions,hideHeaderClose,onClose}){
 const close=hideHeaderClose?null:React.createElement('button',{'aria-label':'关闭',onClick:onClose});
 return React.createElement('section',{role:'dialog'},React.createElement('header',{},headerActions,close),children,footer);
}
function readModule(file){
 if(modules.has(file))return modules.get(file);
 const target={};
 const source=readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 new Function('require','exports',compiled)(dependency,target);
 modules.set(file,target);
 return target;
}
function dependency(name){
 switch(name){
  case 'react':return React;
  case 'react/jsx-runtime':return jsx;
  case 'react-dom/client':return {createRoot:()=>({render:element=>App=element.type})};
  case './workspaceSession':return readModule('workspaceSession.ts');
  case './useProject':return readModule('useProject.ts');
  case './liveData':return readModule('liveData.ts');
  case './SettingsPanel':return readModule('SettingsPanel.tsx');
  case './ReviewDialog':return readModule('ReviewDialog.tsx');
  case './ShotReview':return {...readModule('ShotReview.tsx'),FilmReview:blank};
  case './EpisodeList':return readModule('EpisodeList.tsx');
  case './types':return readModule('types.ts');
  case './api':return {api,post};
  case '@tauri-apps/api/core':return {isTauri:()=>false};
  case './startupWindow':return {enableFullscreenShortcut:()=>{}};
  case './components':return {...stubs,AssetLibraryCard:({asset,selected,onSelect})=>React.createElement('button',{'aria-pressed':selected,onClick:onSelect},asset.name),Modal,Media:blank,EpisodeAssets:blank,AssetRating:blank,AssetTags:blank};
  case '@local-ai/ui':return {AutocompleteSelect:'select',Select:'select',SplitDivider:blank};
  case '../../../packages/ui/src/EditableTitle':return {EditableTitle:({title})=>React.createElement('span',{},title)};
  default:return stubs;
 }
}
const {newEpisode,newAsset}=readModule('types.ts');
function project(id){
 const episodes=['00','01'].map(n=>({...newEpisode('第'+n+'话'),id:id+n}));
 const assets=['角色甲','角色乙'].map((name,i)=>({...newAsset(),name,id:id+i}));
 return {id,name:'剧集'+id,revision:1,width:1280,height:720,fps:24,style:'',chapters:[{id:'c',title:'第一季',episodes}],assets};
}
const projects=[project('A'),project('B')];
let projectChanges=0;
let reviewChanges=0,filmVersions=[];
let changesUnavailable=false;
async function post(path,body){
 assert.equal(path,'/v1/projects/A/episodes/A01/reviews/import');
 assert.equal(body.path,'test.mp4');
 filmVersions=[{id:'imported',name:'导入版',created:'2026-01-02'}];
 reviewChanges++;
 return filmVersions;
}
let delayList,delayProject,failProject=false;
let allowEpisodeSave=false;
async function api(path,options){
 if(allowEpisodeSave&&path==='/v1/projects/B'&&options?.method==='PUT'){
  const stored=projects.find(p=>p.id==='B'),next=JSON.parse(options.body);
  assert.equal(next.revision,stored.revision);
  Object.assign(stored,next,{revision:next.revision+1});projectChanges++;
  return structuredClone(stored);
 }
 assert(!options||!options.method||options.method==='GET','Navigation must not write project content');
 if(path.startsWith('/v1/changes')){
  if(changesUnavailable)throw Error('Change feed unavailable');
  return {projects:projectChanges,reviews:reviewChanges,settings:'',jobs:''};
 }
 if(path.endsWith('/reviews'))return structuredClone(filmVersions);
 if(path==='/v1/projects'){if(delayList)await delayList;return structuredClone(projects);}
 if(path==='/v1/settings')return {};
 if(path.endsWith('/history'))return [{id:'version',revision:1,reason:'test history',updated:'2026-01-01'}];
 if(path.endsWith('/jobs')||path.endsWith('/versions'))return [];
 const row=projects.find(p=>path==='/v1/projects/'+p.id);
 if(row&&!failProject){
  const snapshot=structuredClone(row);
  if(delayProject)await delayProject(options?.signal);
  return snapshot;
 }
 throw Error('Unavailable '+path);
}
readModule('main.tsx');
let root;
const find=(selector)=>document.querySelector(selector);
const textOf=(selector)=>find(selector)?.textContent;
async function click(label,from=document){
 const button=[...from.querySelectorAll('button')].find(b=>b.textContent.trim()===label||b.getAttribute('aria-label')===label);
 assert.ok(button,'Missing button '+label);
 await act(async()=>button.click());
}
async function start(){
 root=createRoot(find('#root'));
 await act(async()=>root.render(React.createElement(App)));
}
async function close(){await act(async()=>root.unmount());}
async function reopen(){await close();await start();}
function card(id){return [...document.querySelectorAll('.project-card')].find(b=>b.querySelector('h2').textContent==='剧集'+id);}
async function open(id){await act(async()=>card(id).click());}
function selectedEpisode(){return textOf('.episode-row.selected');}
function dragData(){
 const values=new Map();
 return {get types(){return [...values.keys()];},setData:(key,value)=>values.set(key,value),getData:key=>values.get(key)??''};
}
async function drag(row,type,transfer,clientY=0){
 const event=new MouseEvent(type,{bubbles:true,cancelable:true,clientY});
 Object.defineProperty(event,'dataTransfer',{value:transfer});
 await act(async()=>row.dispatchEvent(event));
 return event.defaultPrevented;
}
try{
 await start();
 projects.push(project('C'));projectChanges++;
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,2200));});
 assert(card('C'),'External creation appears while the library stays open');
 projects.pop();projectChanges++;
 assert(find('.library'));await open('A');assert.equal(selectedEpisode(),'第00话');
 await click('第01话');await click('分镜工作台');await click('分镜设置');
 await act(async()=>find('.shot-export-group input').click());await click('完成');
 await click('设置');await click('音频应用');
 await close();
 let release;
 delayList=new Promise(resolve=>release=resolve);
 await start();assert(!find('.library'),'No library flash during restore');
 await act(async()=>{release();});delayList=undefined;
 assert.equal(textOf('.breadcrumb'),'剧集A设置');
 assert.equal(find('[role="tab"][aria-selected="true"]').textContent,'音频应用');
 await click('返回工作区');assert(find('.shots-pane'));assert.equal(selectedEpisode(),'第01话');
 await click('分镜设置');assert.equal(find('.shot-export-group input').checked,false);await click('完成');
 await click('镜头审片');await act(async()=>find('.review-filter input').click());
 assert(find('.review-footer > .review-switch:first-child + .review-version-slot'));
 assert.equal(find('.review-switch button[aria-pressed="true"]').textContent,'分镜');
 assert([...document.querySelectorAll('.review-switch button')].every(b=>b.disabled));
 assert(find('[role="dialog"] header [aria-label="关闭"]'));
 assert(![...find('.review-footer').querySelectorAll('button')].some(b=>b.textContent==='关闭'||b.getAttribute('aria-label')==='关闭'));
 const boardSelect=find('[aria-label="分镜版本"]');
 await act(async()=>{boardSelect.value='import';boardSelect.dispatchEvent(new Event('change',{bubbles:true}));});
 const pathInput=find('[aria-label="审片文件路径"]');
 await act(async()=>{
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(pathInput,'test.mp4');
  pathInput.dispatchEvent(new Event('input',{bubbles:true}));
 });
 await click('导入',find('.review-import'));
 assert.equal(find('[aria-label="成片版本"]').value,'imported');
 assert.equal(find('.review-switch button[aria-pressed="true"]').textContent,'预览片');
 filmVersions=[];reviewChanges++;
 await act(async()=>window.dispatchEvent(new Event('focus')));
 assert(find('[aria-label="分镜版本"]'));assert(find('.review-switch button:disabled'));
 changesUnavailable=true;
 await act(async()=>window.dispatchEvent(new Event('focus')));
 filmVersions=[{id:'external',name:'API 版本',created:'2026-01-03'}];reviewChanges++;
 projects[0].chapters[0].episodes[1].title='接口更新 · 审片中';projects[0].revision++;projectChanges++;
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,5200));});
 assert(!find('.review-switch button:disabled'));
 assert.equal(selectedEpisode(),'接口更新 · 审片中');
 changesUnavailable=false;
 projects[0].chapters[0].episodes[1].title='第01话';projects[0].revision++;projectChanges++;
 await act(async()=>window.dispatchEvent(new Event('focus')));
 await click('预览片',find('.review-switch'));assert.equal(find('[aria-label="成片版本"]').value,'external');
 await click('分镜',find('[role="dialog"]'));await reopen();
 assert.equal(find('.review-switch button[aria-pressed="true"]').textContent,'分镜');
 assert.equal(find('.review-filter input').checked,true);await click('关闭',find('[role="dialog"]'));
 await click('资产库2');await click('角色');await click('角色乙');
 await reopen();
 assert(find('.assets-pane'));assert.equal(find('.filter-tabs button.active').textContent,'角色');
 assert.equal(find('.asset-grid [aria-pressed="true"]').textContent,'角色乙');
 await click('全部剧集');await open('B');assert(find('.script-pane'));assert.equal(selectedEpisode(),'第00话');
 await click('全部剧集');await open('A');assert(find('.assets-pane'));
 await click('历史版本');await reopen();assert(textOf('.history-list').includes('test history'));
 await click('设置');await click('第00话');assert(find('.script-pane'));assert.equal(selectedEpisode(),'第00话');
 await click('设置');await click('第01话');assert.equal(selectedEpisode(),'第01话');
 let finishRead,readingSignal;
 delayProject=signal=>new Promise(resolve=>{readingSignal=signal;finishRead=resolve;});
 projects[0].chapters[0].episodes[1].title='接口连续修改';projects[0].revision++;projectChanges++;
 await act(async()=>window.dispatchEvent(new Event('focus')));
 assert(readingSignal);
 delayProject=undefined;
 projects[0].chapters[0].episodes[1].title='接口修改标题';projects[0].revision++;projectChanges++;
 await act(async()=>window.dispatchEvent(new Event('focus')));
 assert(!readingSignal.aborted,'More changes must not starve a slow project read');
 await act(async()=>finishRead());
 assert.equal(textOf('.episode-row.selected .episode-title'),'接口修改标题');
 projects[0].chapters[0].episodes.pop();projects[0].revision++;projectChanges++;
 await act(async()=>window.dispatchEvent(new Event('focus')));assert.equal(selectedEpisode(),'第00话');
 await click('全部剧集');await reopen();assert(find('.library'));
 await click('设置');await click('项目存储');await reopen();assert.equal(textOf('.breadcrumb'),'创作空间设置');
 assert.equal(find('[role="tab"][aria-selected="true"]').textContent,'项目存储');await click('返回工作区');assert(find('.library'));
 await open('A');failProject=true;await reopen();assert(find('.library'));failProject=false;
 const b=projects.find(p=>p.id==='B');
 b.chapters[0].episodes.push({...newEpisode('特别篇'),kind:'special',script:'保留特别篇正文'});
 b.chapters.push({id:'other',title:'第二季',episodes:[newEpisode('番外')]});
 await open('B');allowEpisodeSave=true;
 const rows=()=>[...document.querySelectorAll('.chapter-tree section:first-child .episode-row')];
 const titles=()=>rows().map(row=>row.querySelector('.episode-title').textContent);
 const [first,second,last]=rows(),transfer=dragData();
 last.getBoundingClientRect=first.getBoundingClientRect=()=>({top:10,height:40});
 assert(first.draggable);
 await drag(first,'dragstart',transfer);
 assert.equal(await drag(find('.chapter-tree section:last-child .episode-row'),'dragover',transfer,40),false);
 assert(await drag(last,'dragover',transfer,45));assert.equal(last.dataset.dropEdge,'after');
 await drag(last,'drop',transfer,45);
 assert.deepEqual(titles(),['第01话','特别篇','第00话']);assert.equal(selectedEpisode(),'第00话');
 await drag(second,'dragstart',transfer);await drag(first,'dragover',transfer,45);
 await drag(second,'dragend',transfer);assert(!find('.episode-row[data-drop-edge]'));
 assert.deepEqual(titles(),['第01话','特别篇','第00话']);
 await drag(first,'dragstart',transfer);await drag(last,'dragover',transfer,12);
 assert.equal(last.dataset.dropEdge,'before');await drag(last,'drop',transfer,12);
 assert.deepEqual(titles(),['第01话','第00话','特别篇']);
 for(const [key,position] of [['ArrowUp',0],['ArrowDown',1]]){
  await act(async()=>first.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key,altKey:true,bubbles:true,cancelable:true})));
  assert.equal(rows()[position],first);
 }
 await click('全部剧集');await open('B');
 assert.deepEqual(titles(),['第01话','第00话','特别篇']);assert.equal(selectedEpisode(),'第00话');
 assert.equal(b.chapters[0].episodes[2].script,'保留特别篇正文');
 assert.equal(b.chapters[1].episodes[0].title,'番外');
 allowEpisodeSave=false;projects.pop();await reopen();assert(find('.library'));
 localStorage.setItem('story-workspace-v1:home','{');await reopen();assert(find('.library'));
 console.log('PASS: workspace restart, navigation, live changes, episode drag order, cancel, chapter boundaries and saved selection');
}finally{await close();dom.window.close();}
