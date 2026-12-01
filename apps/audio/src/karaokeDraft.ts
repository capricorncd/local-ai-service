import type {Karaoke} from './LyricsPanel';

type Draft={version:1;draft:Karaoke;values:Record<string,string>;updated:number};
export const karaokeDraftKey=(id:string)=>'local-ai-karaoke-edit-v1:'+id;
export function readKaraokeDraft(id:string|undefined,source:Karaoke):Draft|null {
 if(!id)return null;
 try{
  const saved=JSON.parse(localStorage.getItem(karaokeDraftKey(id))||'null') as Draft|null;
  if(!saved||saved.version!==1||saved.draft.duration_ms!==source.duration_ms||saved.draft.lines.length!==source.lines.length)return null;
  if(!saved.draft.lines.every((line,i)=>line.text===source.lines[i].text&&Array.isArray(line.words)&&line.words.every(word=>typeof word.text==='string')&&line.words.map(word=>word.text).join('')===source.lines[i].words.map(word=>word.text).join('')))return null;
  if(!saved.values||Object.values(saved.values).some(value=>typeof value!=='string'))return null;
  return saved;
 }catch{return null;}
}
export function storeKaraokeDraft(id:string|undefined,draft:Karaoke,values:Record<string,string>){
 if(id)localStorage.setItem(karaokeDraftKey(id),JSON.stringify({version:1,draft,values,updated:Date.now()} satisfies Draft));
}
export function clearKaraokeDraft(id:string|undefined){if(id)localStorage.removeItem(karaokeDraftKey(id));}
