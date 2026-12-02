import type {Karaoke} from './LyricsPanel';

type Draft={version:1;draft:Karaoke;values:Record<string,string>;updated:number};
export const karaokeDraftKey=(id:string)=>'local-ai-karaoke-edit-v1:'+id;

function restoreWordSpacing(line:Karaoke['lines'][number],source:Karaoke['lines'][number]){
 if(!Array.isArray(line.words)||!line.words.every(word=>typeof word.text==='string'))return false;
 if(line.text!==source.text)return line.edit_from_text===source.text&&line.text===line.words.map(word=>word.text).join('');
 const original=source.words.map(word=>word.text).join('');
 const joined=line.words.map(word=>word.text).join('');
 if(joined===original)return true;
 // Older alignment drafts could drop standalone spaces from a tokenizer.
 const compact=(text:string)=>text.replace(/\s/gu,'');
 if(compact(joined)!==compact(original)||!line.words.length||line.words.some(word=>!word.text.trim()))return false;
 const characters=original.match(/\s*\S/gu)??[];
 let cursor=0;
 for(const [index,word] of line.words.entries()){
  const end=cursor+Array.from(compact(word.text)).length;
  word.text=characters.slice(cursor,end).join('');
  if(index===line.words.length-1)word.text+=original.slice(original.trimEnd().length);
  cursor=end;
 }
 return true;
}

export function readKaraokeDraft(id:string|undefined,source:Karaoke):Draft|null {
 if(!id)return null;
 try{
  const saved=JSON.parse(localStorage.getItem(karaokeDraftKey(id))||'null') as Draft|null;
  if(!saved||saved.version!==1||saved.draft.duration_ms!==source.duration_ms||saved.draft.lines.length!==source.lines.length)return null;
  if(!saved.draft.lines.every((line,i)=>restoreWordSpacing(line,source.lines[i])))return null;
  if(!saved.values||Object.values(saved.values).some(value=>typeof value!=='string'))return null;
  return saved;
 }catch{return null;}
}
export function storeKaraokeDraft(id:string|undefined,draft:Karaoke,values:Record<string,string>){
 if(id)localStorage.setItem(karaokeDraftKey(id),JSON.stringify({version:1,draft,values,updated:Date.now()} satisfies Draft));
}
export function clearKaraokeDraft(id:string|undefined){if(id)localStorage.removeItem(karaokeDraftKey(id));}
