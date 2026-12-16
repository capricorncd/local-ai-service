import {Select} from '@local-ai/ui';
import {DialogActions} from '../../../packages/ui/src/Dialog';
import {useEffect, useState} from 'react';
import {Check, FolderOpen, Loader2, X} from 'lucide-react';
import {open} from '@tauri-apps/plugin-dialog';
import {Button} from '../../../packages/ui/src/index';
import {modelPreferences} from './modelPreferences';

type Configuration = Record<string, string>;
export type Result = {
  config: Configuration;
  models: {role: string; ready: boolean; error: string | null}[];
  runtime_ready: boolean;
  runtime_checks?: {python: boolean; core: boolean};
  catalog?: {qwen_image21:{name:string;path:string}[];krea2:{name:string;path:string}[];loras:{qwen_image21:{name:string;path:string}[];krea2:{name:string;path:string}[]}};
};
const fields = [['model_dir','Qwen 模型目录'],['model','Qwen 默认主模型'],['vae','Qwen VAE 文件'],['encoder','Qwen 视觉文本编码器'],['lora_dir','Qwen LoRA 目录'],['krea2_model_dir','Krea2 模型目录'],['krea2_model','Krea2 默认主模型'],['krea2_vae','Krea2 VAE 文件'],['krea2_encoder','Krea2 4B 编码器'],['krea2_lora_dir','Krea2 LoRA 目录'],['python','图片推理 Python'],['core','图片推理代码目录']];
const absolutePath=(path:string)=>/^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+|\/)/i.test(path);
export function ModelConfiguration({value,onSaved,notify,activeTab}:{value:Result;onSaved:(v:Result)=>void;notify:(v:unknown)=>void;activeTab:string}) {
  const [draft,replaceDraft]=useState(()=>{try{return modelPreferences.pending()||value.config;}catch{return value.config;}}),[saving,setSaving]=useState(false),[family,setFamilyState]=useState(()=>localStorage.getItem('image-settings-family')==='krea2'?'krea2':'qwen_image21');
  const setFamily=(next:string)=>{localStorage.setItem('image-settings-family',next);setFamilyState(next);};
  function setDraft(next:Configuration|((old:Configuration)=>Configuration)){replaceDraft(old=>{const updated=typeof next==='function'?next(old):next;try{modelPreferences.stage(updated);}catch(e){notify(e);}return updated;});}
  useEffect(()=>{try{replaceDraft(modelPreferences.pending()||value.config);}catch(e){notify(e);}},[value]);
  const directoryRequired=['model','vae','encoder'].some(key=>!absolutePath(draft[key]||''));
  function fieldState(key:string) {
    const isDirectory=key.endsWith('_dir');
    const required=key==='model_dir'?directoryRequired:!isDirectory&&!key.startsWith('krea2_');
    if(required&&!draft[key]?.trim())return {required,state:'invalid',text:'必填项未填写',detail:key==='model_dir'?'使用相对文件名时，请填写模型目录；也可以为所有模型选择完整路径。':'请填写路径或使用右侧按钮选择。'};
    if(isDirectory)return {required,state:draft[key]!==value.config[key]?'pending':'',text:draft[key]!==value.config[key]?'未保存':'',detail:''};
    const model=value.models.find(m=>m.role===key);
    const changed=draft[key]!==value.config[key] || (!!model && !absolutePath(draft[key]||'') && draft.model_dir!==value.config.model_dir);
    const ready=model ? model.ready : (value.runtime_checks?.[key as 'python'|'core'] ?? value.runtime_ready);
    const text=changed?'未保存':model?(ready?'已找到完整文件':'文件不可用'):(ready?'已配置':'未配置');
    return {required,state:changed?'pending':ready?'valid':'invalid',text,detail:changed?'保存配置后检查文件是否可用':model?.error || (ready?text:'请检查路径，或运行图片应用的环境安装脚本')};
  }
  async function browse(key:string) {
    try {
      const directory=key.endsWith('_dir')||key==='core';
      const selected=await open({directory,multiple:false,...(!directory?{filters:[{name:key==='python'?'Python':'Safetensors',extensions:key==='python'?['exe']:['safetensors']}]}:{})});
      if(typeof selected==='string')setDraft(old=>({...old,[key]:selected}));
    } catch(e){notify(e);}
  }
  async function save() {
    setSaving(true);
    try {onSaved(await modelPreferences.save(draft));notify('配置已保存，新任务生效');}
    catch(e){notify(e);}finally{setSaving(false);}
  }
  return <>
    {(['models','runtime'] as const).map(tab=><div key={tab} role="tabpanel" id={'image-panel-'+tab} aria-labelledby={'image-tab-'+tab} hidden={activeTab!==tab}>
      <p className="settings-help">{tab==='models'?'在此指定模型和 LoRA 目录，保存后刷新右侧选择列表。主模型、VAE、编码器也可分别指定完整路径；空目录沿用同一模型库下的对应目录，不下载或移动权重。':'配置图片推理使用的 Python 和代码目录。'} 修改立即保留在本机草稿，退出前自动保存；点击「保存配置」可立即应用。</p>
      {tab==='models'&&<label className="model-family-select">模型系列<Select aria-label="配置模型系列" value={family} onChange={e=>setFamily(e.target.value)}><option value="qwen_image21">Qwen Image 2.1</option><option value="krea2">Krea2</option></Select></label>}
      <div className="model-fields">{fields.filter(([key])=>tab==='runtime'?['python','core'].includes(key):!['python','core'].includes(key)&&(family==='krea2'?key.startsWith('krea2_'):!key.startsWith('krea2_'))).map(([key,label])=>{
        const status=fieldState(key),id='image-config-'+key;
        return <label key={key} htmlFor={id}>
          <span className="field-label"><span>{label} {status.required&&<span className="required-mark">必填</span>}</span><span className={'field-status '+status.state} title={status.detail} role="status">{status.state==='valid'?<Check size={13}/>:status.state==='invalid'?<X size={13}/>:null}{status.text}</span></span>
          <div className="model-path-picker"><input id={id} value={draft[key]||''} required={status.required} aria-invalid={status.state==='invalid'} aria-describedby={status.state==='invalid'?id+'-error':undefined} disabled={saving} onChange={e=>setDraft({...draft,[key]:e.target.value})}/><Button disabled={saving} aria-label={'选择'+label} onClick={()=>void browse(key)}><FolderOpen size={16}/></Button></div>
          {status.state==='invalid'&&<small id={id+'-error'} className="field-error">{status.detail}</small>}
        </label>;
      })}</div>
    </div>)}
    {['models','runtime'].includes(activeTab)&&<DialogActions><Button variant="primary" disabled={saving} onClick={()=>void save()}>
      {saving&&<Loader2 size={15} className="spin"/>}{saving?'保存中…':'保存配置'}
    </Button></DialogActions>}
  </>;
}
