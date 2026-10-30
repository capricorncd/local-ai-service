import {useEffect, useState, type FormEvent} from 'react';
import {Dialog} from '../../../packages/ui/src/Dialog';
import {ImagePlus, Loader2, Trash2} from 'lucide-react';
import {t} from './i18n';

type Details = {name:string;title:string;description:string;genre:string;cover:string|null};
type Api = (path:string, options?:RequestInit)=>Promise<any>;

export function WorkspaceDetailsDialog({name,api,onClose}:{name:string;api:Api;onClose:()=>void}) {
  const [details,setDetails]=useState<Details|null>(null);
  const [file,setFile]=useState<File|null>(null);
  const [preview,setPreview]=useState('');
  const [removeCover,setRemoveCover]=useState(false);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let cancelled=false;
    api(`/v1/music/workspaces/${encodeURIComponent(name)}/details`)
      .then(result=>{if(!cancelled)setDetails(result);})
      .catch(reason=>{if(!cancelled)setError(String(reason));})
      .finally(()=>{if(!cancelled)setLoading(false);});
    return()=>{cancelled=true;};
  },[name]);
  useEffect(()=>{
    if(!file){setPreview('');return;}
    const url=URL.createObjectURL(file);
    setPreview(url);
    return()=>URL.revokeObjectURL(url);
  },[file]);
  function choose(next:File|undefined){
    if(!next)return;
    if(!['image/png','image/jpeg','image/webp'].includes(next.type)){setError('请选择 PNG、JPEG 或 WebP 图片');return;}
    if(!next.size||next.size>5*1024*1024){setError('封面图片不能超过 5 MB');return;}
    setError('');setFile(next);setRemoveCover(false);
  }
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!details||saving)return;
    setSaving(true);setError('');
    try{
      let cover_base64:string|undefined;
      if(file){
        const uri=await new Promise<string>((resolve,reject)=>{
          const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);
        });
        cover_base64=uri.split(',')[1];
      }
      await api(`/v1/music/workspaces/${encodeURIComponent(name)}/details`,{
        method:'PUT',body:JSON.stringify({title:details.title,description:details.description,genre:details.genre,
          cover_base64,cover_mime:file?.type,remove_cover:removeCover})
      });
      onClose();
    }catch(reason){setError(String(reason));}
    finally{setSaving(false);}
  }
  return <Dialog title={t('专辑详情')} onClose={()=>{if(!saving)onClose();}} footer={<>
    <button type="button" className="button light" disabled={saving} onClick={onClose}>取消</button>
    <button type="submit" form="workspace-details-form" className="button" disabled={loading||saving||!details?.title.trim()}>{saving?<Loader2 size={16} className="spin"/>:null}保存</button>
  </>}>
    {loading?<p role="status">正在加载专辑详情…</p>:details?<form id="workspace-details-form" className="workspace-details-form" onSubmit={submit}>
      <label>{t('工作区名称')}<input value={name} readOnly aria-label={t('工作区名称')}/></label>
      <label>{t('专辑名称')}<input value={details.title} maxLength={120} required onChange={event=>setDetails({...details,title:event.target.value})}/></label>
      <div className="workspace-cover-field"><span>专辑封面图片</span>
        {(preview||(!removeCover&&details.cover))?<img className="workspace-cover-preview" src={preview||details.cover||''} alt="专辑封面预览"/>:<div className="workspace-cover-placeholder"><ImagePlus size={32}/></div>}
        <div className="workspace-cover-actions"><label className="button light workspace-cover-upload">选择图片<input type="file" accept="image/png,image/jpeg,image/webp" disabled={saving} onChange={event=>{choose(event.target.files?.[0]);event.target.value='';}}/></label>
          {(preview||(!removeCover&&details.cover))&&<button type="button" className="button light" disabled={saving} onClick={()=>{setFile(null);setRemoveCover(true);}}><Trash2 size={15}/>移除封面</button>}
        </div><small>PNG、JPEG 或 WebP，最多 5 MB</small>
      </div>
      <label>专辑介绍<textarea rows={6} maxLength={100000} value={details.description} onChange={event=>setDetails({...details,description:event.target.value})}/></label>
      <label>音乐流派<input maxLength={120} value={details.genre} onChange={event=>setDetails({...details,genre:event.target.value})}/></label>
      {error&&<p className="song-error" role="alert">{error}</p>}
    </form>:<p className="song-error" role="alert">{error}</p>}
  </Dialog>;
}
