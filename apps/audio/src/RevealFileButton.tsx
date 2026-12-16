import {invoke, isTauri} from '@tauri-apps/api/core';
import {RevealFileAction} from '../../../packages/ui/src/index';
import {t} from './i18n';
export function RevealFileButton({path,iconOnly=false}: {path?:string;iconOnly?:boolean}) {
  if(!isTauri())return null;
  return <RevealFileAction path={path} reveal={path=>invoke('reveal_file',{path})} label={iconOnly?undefined:t('打开文件夹')} title={t('打开所在目录并选中文件')} errorText={error=>t('无法定位文件：{0}',t(String(error)))}/>;
}
