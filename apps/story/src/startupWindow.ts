import {isTauri} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';
export function enableFullscreenShortcut(){
 if(!isTauri())return;
 const main=getCurrentWindow();
 let changing=false;
 window.addEventListener('keydown',async event=>{
  if(event.key!=='F11'||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  event.preventDefault();
  if(event.repeat||changing)return;
  changing=true;
  try{await main.setFullscreen(!await main.isFullscreen());}
  catch(error){console.error('无法切换全屏',error);}
  finally{changing=false;}
 });
}
