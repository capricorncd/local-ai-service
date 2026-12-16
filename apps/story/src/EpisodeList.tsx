import {useState,type DragEvent} from 'react';
import type {Episode} from './types';

type Edge='before'|'after';
type Props={
  episodes:Episode[];
  selectedId?:string;
  onSelect:(id:string)=>void;
  onMove:(id:string,anchorId:string,edge:Edge)=>void;
};

export function reorderEpisodes(episodes:Episode[],id:string,anchorId:string,edge:Edge){
  const from=episodes.findIndex(episode=>episode.id===id);
  const anchor=episodes.findIndex(episode=>episode.id===anchorId);
  if(from<0||anchor<0||from===anchor)return;
  const to=anchor+(edge==='after'?1:0)-(from<anchor?1:0);
  if(from===to)return;
  const [episode]=episodes.splice(from,1);
  episodes.splice(to,0,episode);
}

const dragType='application/x-story-episode';
function dropEdge(event:DragEvent<HTMLButtonElement>):Edge{
  const rect=event.currentTarget.getBoundingClientRect();
  return event.clientY<rect.top+rect.height/2?'before':'after';
}

export function EpisodeList({episodes,selectedId,onSelect,onMove}:Props){
  const [dragged,setDragged]=useState<string|null>(null);
  const [marker,setMarker]=useState<{id:string;edge:Edge}|null>(null);
  const sortable=episodes.length>1;
  function finish(){setDragged(null);setMarker(null);}

  return episodes.map((episode,index)=><button key={episode.id} type="button"
    className={'episode-row'+(episode.id===selectedId?' selected':'')}
    draggable={sortable} data-dragging={episode.id===dragged||undefined}
    data-drop-edge={dragged&&marker?.id===episode.id?marker.edge:undefined}
    title={sortable?`${episode.title} · 拖动排序，或按 Alt + ↑ / ↓ 移动`:episode.title}
    aria-keyshortcuts={sortable?'Alt+ArrowUp Alt+ArrowDown':undefined}
    onClick={()=>onSelect(episode.id)}
    onKeyDown={event=>{
      if(!event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
      if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;
      event.preventDefault();
      const up=event.key==='ArrowUp',neighbor=episodes[index+(up?-1:1)];
      if(neighbor)onMove(episode.id,neighbor.id,up?'before':'after');
    }}
    onDragStart={event=>{
      event.dataTransfer.effectAllowed='move';
      event.dataTransfer.setData(dragType,episode.id);
      setDragged(episode.id);
    }}
    onDragOver={event=>{
      if(!dragged||dragged===episode.id||!event.dataTransfer.types.includes(dragType))return;
      event.preventDefault();
      event.dataTransfer.dropEffect='move';
      const edge=dropEdge(event);
      setMarker(previous=>previous?.id===episode.id&&previous.edge===edge?previous:{id:episode.id,edge});
    }}
    onDragLeave={()=>setMarker(previous=>previous?.id===episode.id?null:previous)}
    onDrop={event=>{
      if(!dragged||event.dataTransfer.getData(dragType)!==dragged)return;
      event.preventDefault();
      onMove(dragged,episode.id,dropEdge(event));
      finish();
    }}
    onDragEnd={finish}>
    <span className="episode-dot" aria-hidden="true"/>
    <span className="episode-title">{episode.title}</span>
    {episode.kind==='special'&&<small>特别篇</small>}
  </button>);
}
