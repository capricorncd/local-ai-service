import {api} from './api';
import {createConfigurationPersistence} from './configurationPersistence';
import {type Result} from './ModelConfiguration';

export const modelPreferences=createConfigurationPersistence<Result>(localStorage,(method,config)=>api<Result>('/v1/config',method==='PUT'?{method,body:JSON.stringify(config)}:undefined));
