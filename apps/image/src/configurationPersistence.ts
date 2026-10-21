type Config=Record<string,string>;
type ConfigResult={config:Config;models:unknown[];catalog?:unknown};
type StorageLike=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
export const pendingConfigKey='image-model-config-pending-v1',cachedConfigKey='image-model-config-cache-v1';
const fields=['model_dir','model','vae','encoder','lora_dir','krea2_model_dir','krea2_model','krea2_vae','krea2_encoder','krea2_lora_dir','python','core'];
export function createConfigurationPersistence<T extends ConfigResult>(storage:StorageLike,request:(method:'GET'|'PUT',config?:Config)=>Promise<T>){
 let writes:Promise<unknown>=Promise.resolve();
 function pending():Config|null{const raw=storage.getItem(pendingConfigKey);if(!raw)return null;const value=JSON.parse(raw);if(!value||typeof value!=='object'||Array.isArray(value)||Object.entries(value).some(([key,v])=>!fields.includes(key)||typeof v!=='string'))throw Error('未保存的模型配置格式无效，原记录已保留');return value;}
 function cached():T|null{try{const value=JSON.parse(storage.getItem(cachedConfigKey)||'null');return value&&value.config&&typeof value.config==='object'&&!Array.isArray(value.config)&&Array.isArray(value.models)?value:null;}catch{return null;}}
 function remember(result:T){try{storage.setItem(cachedConfigKey,JSON.stringify(result));}catch{/* A full optional cache must not hide a successfully loaded service configuration. */}}
 function stage(config:Config){const clean=Object.fromEntries(fields.filter(key=>typeof config[key]==='string').map(key=>[key,config[key]]));storage.setItem(pendingConfigKey,JSON.stringify(clean));}
 async function save(config:Config){const clean=Object.fromEntries(fields.filter(key=>typeof config[key]==='string').map(key=>[key,config[key]])),snapshot=JSON.stringify(clean);try{stage(clean);}catch{/* Explicit service saves still work if local storage is full. */}const task=writes.catch(()=>{}).then(()=>request('PUT',clean));writes=task;const result=await task;remember(result);if(storage.getItem(pendingConfigKey)===snapshot)storage.removeItem(pendingConfigKey);return result;}
 async function load(){const draft=pending();if(draft)return save(draft);const result=await request('GET');remember(result);return result;}
 async function flush(){while(pending())await save(pending()!);}
 return {pending,cached,stage,save,load,flush};
}

export function createReadyConfigurationLoader<T>(load:()=>Promise<T>){
 let loaded=false;
 return {reset(){loaded=false;},async loadIfNeeded(){if(loaded)return null;const result=await load();loaded=true;return result;}};
}
