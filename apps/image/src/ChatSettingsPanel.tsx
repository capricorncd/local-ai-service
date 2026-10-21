import {Settings} from 'lucide-react';
import {type ChatWorkspace} from './chat';
import {type Result} from './ModelConfiguration';

export function ChatSettingsPanel({workspace:w,patch,config}:{workspace:ChatWorkspace;patch:(values:Partial<ChatWorkspace>)=>void;config:Result|null}){
 const catalog=config?.catalog;
 const models=catalog?.[w.engine]||[],loras=catalog?.loras[w.engine]||[];
 const selectedModel=w.model_file||(w.engine==='krea2'?config?.config.krea2_model:models.find(m=>m.path===config?.config.model)?.path)||models[0]?.path||'';
 return <aside className="chat-settings-panel" aria-labelledby="chat-settings-heading">
  <div className="chat-settings-heading"><Settings size={17}/><h2 id="chat-settings-heading">设置</h2></div>
  <div className="chat-settings-scroll">
   <section><h3>模型</h3><label>模型系列<select aria-label="生成模型" value={w.engine} onChange={e=>patch({engine:e.target.value as ChatWorkspace['engine'],model_file:'',lora:'',steps:e.target.value==='krea2'?8:30,cfg:e.target.value==='krea2'?1:4})}><option value="qwen_image21">Qwen Image 2.1</option><option value="krea2">Krea2</option></select></label><label>模型文件<select aria-label="主模型" value={selectedModel} onChange={e=>patch({model_file:e.target.value})}><option value="" disabled>请先在菜单 → 设置中配置模型目录</option>{selectedModel&&!models.some(m=>m.path===selectedModel)&&<option value={selectedModel} disabled>已保存模型（目录外）</option>}{models.map(m=><option key={m.path} value={m.path}>{m.name}</option>)}</select></label></section>
   <section><h3>LoRA <span>可选</span></h3><label>LoRA<select aria-label="LoRA" value={w.lora} onChange={e=>patch({lora:e.target.value})}><option value="">不使用 LoRA</option>{w.lora&&!loras.some(m=>m.path===w.lora)&&<option value={w.lora} disabled>已保存 LoRA（目录外）</option>}{loras.map(m=><option key={m.path} value={m.path}>{m.name}</option>)}</select></label><label>强度<input type="number" min={0} max={2} step={0.05} value={w.lora_strength} onChange={e=>patch({lora_strength:Math.max(0,Math.min(2,+e.target.value))})}/></label><p className="chat-settings-hint">{loras.length?'强度为 0 时停用。':'请在菜单 → 设置中指定此模型系列的 LoRA 目录。'}</p></section>
   <section><h3>高级选项</h3><label>步数<input type="number" min={1} max={80} value={w.steps} onChange={e=>patch({steps:Math.max(1,Math.min(80,Math.trunc(+e.target.value)))})}/></label><label>CFG<input type="number" min={1} max={10} step={0.1} value={w.cfg} onChange={e=>patch({cfg:Math.max(1,Math.min(10,+e.target.value))})}/></label><label>随机种子<input type="number" min={-1} max={4294967295} value={w.seed} onChange={e=>patch({seed:Math.max(-1,Math.min(4294967295,Math.trunc(+e.target.value)))})}/></label><p className="chat-settings-hint">-1 使用随机种子。</p></section>
  </div>
 </aside>;
}
