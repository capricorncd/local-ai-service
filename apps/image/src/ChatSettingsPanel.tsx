import {adapters,LoraList} from './LoraList';
import {Select} from '@local-ai/ui';
import {PromptHelper} from './PromptHelper';
import {Settings} from 'lucide-react';
import {sampling,type ChatWorkspace} from './chat';
import {type Result} from './ModelConfiguration';

export function ChatSettingsPanel({workspace:w,patch,config,append}:{append:(text:string)=>void;workspace:ChatWorkspace;patch:(values:Partial<ChatWorkspace>)=>void;config:Result|null}){
 const catalog=config?.catalog;
 const models=catalog?.[w.engine]||[],loras=catalog?.loras[w.engine]||[];
 const selectedModel=w.model_file||(w.engine==='krea2'?config?.config.krea2_model:models.find(m=>m.path===config?.config.model)?.path)||models[0]?.path||'';
 return <aside className="chat-settings-panel" aria-labelledby="chat-settings-heading">
  <div className="chat-settings-heading"><Settings size={17}/><h2 id="chat-settings-heading">设置</h2></div>
  <div className="chat-settings-scroll">
   <details><summary>模型</summary><section><label>模型系列<Select aria-label="生成模型" value={w.engine} onChange={e=>patch({engine:e.target.value as ChatWorkspace['engine'],model_file:'',lora:'',loras:[],...sampling(e.target.value as ChatWorkspace['engine'],'')})}><option value="qwen_image21">Qwen Image 2.1</option><option value="krea2">Krea2</option></Select></label><label>模型文件<Select aria-label="主模型" value={selectedModel} onChange={e=>patch({model_file:e.target.value,...sampling(w.engine,e.target.value)})}><option value="" disabled>请先在菜单 → 设置中配置模型目录</option>{selectedModel&&!models.some(m=>m.path===selectedModel)&&<option value={selectedModel} disabled>已保存模型（目录外）</option>}{models.map(m=><option key={m.path} value={m.path}>{m.name}</option>)}</Select></label>
    {w.engine==='krea2'&&<label>权重精度
     <Select value={w.precision??'auto'} onChange={e=>patch({precision:e.target.value as ChatWorkspace['precision']})}>
      <option value="auto">自动加速（显存紧张时用 FP8）</option>
      <option value="native">模型默认</option>
      <option value="bf16">BF16（高显存占用）</option>
     </Select>
     <span className="chat-settings-hint">已量化的模型保留原格式。FP8 可能影响细节。</span>
    </label>}
   </section></details>
   <details><summary>LoRA · {adapters(w).length}</summary><section>
    <LoraList options={loras} value={adapters(w)} change={loras=>patch({lora:'',loras})}/>
   </section></details>
   <details><summary>采样参数</summary><section><button onClick={()=>patch(sampling(w.engine,selectedModel))}>恢复模型推荐参数</button><label>步数<input type="number" min={1} max={80} value={w.steps} onChange={e=>patch({steps:Math.max(1,Math.min(80,Math.trunc(+e.target.value)))})}/></label><label>CFG<input type="number" min={1} max={10} step={0.1} value={w.cfg} onChange={e=>patch({cfg:Math.max(1,Math.min(10,+e.target.value))})}/></label><label>随机种子<input type="number" min={-1} max={4294967295} value={w.seed} onChange={e=>patch({seed:Math.max(-1,Math.min(4294967295,Math.trunc(+e.target.value)))})}/></label><p className="chat-settings-hint">-1 使用随机种子。</p></section></details>
   <PromptHelper key={w.id} append={append}/>
  </div>
 </aside>;
}
