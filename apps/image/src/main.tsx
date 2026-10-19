import {initializeTheme,initializeUIPreferences,getUIPreferences} from '@local-ai/ui';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {isTauri} from '@tauri-apps/api/core';
import {createRoot} from 'react-dom/client';
import {ImageEditor} from './ImageEditor';
initializeTheme('image');
initializeUIPreferences('image');
if(isTauri()&&getUIPreferences().maximizeOnStart)void getCurrentWindow().maximize().catch(console.error);
createRoot(document.getElementById('root')!).render(<ImageEditor/>);
