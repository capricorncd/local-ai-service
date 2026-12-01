const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {build}=require('esbuild');
const {chromium}=require('C:/Users/capri/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

// Exercise the real editor with synthesized audio, without reading or modifying the library.
const audioRoot=path.resolve(__dirname,'..'),origin='http://127.0.0.1:19879';
const rate=8000,duration=20,wav=Buffer.alloc(44+duration*rate*2);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
for(let i=0;i<duration*rate;i++)wav.writeInt16LE(Math.round([.12,.55,.93,.995][Math.floor(i/rate/5)]*32767*Math.sin(2*Math.PI*400*i/rate)),44+i*2);

(async()=>{
 const bundled=await build({stdin:{contents:`
  import {createRoot} from 'react-dom/client';
  import {AudioEditor} from './src/AudioEditor';
  import '../../packages/ui/src/theme.css';
  import './src/style.css';
  const song={job:{id:'wave-fixture',result:{files:[{url:'/audio.wav'}]}},index:0,title:'Waveform and fades'};
  const api=async(route,options)=>{if(route==='/v1/playback')return {url:'/audio.wav'};if(options?.method)throw Error('Unexpected mutation');return {duration:20,revision:'fixture'};};
  createRoot(document.getElementById('root')).render(<AudioEditor song={song} api={api} base="" onClose={()=>{}} onSaved={()=>{}}/>);
 `,resolveDir:audioRoot,loader:'tsx'},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const js=Buffer.from(bundled.outputFiles.find(f=>f.path.endsWith('.js')).contents),css=Buffer.from(bundled.outputFiles.find(f=>f.path.endsWith('.css')).contents);
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:1280,height:1000}}),errors=[];
  await page.addInitScript(()=>localStorage.setItem('local-ai-ui-language','zh-CN'));
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(origin+'/**',route=>{
   const url=new URL(route.request().url());
   if(url.pathname==='/audio.wav')return route.fulfill({contentType:'audio/wav',body:wav});
   if(url.pathname==='/fixture.js')return route.fulfill({contentType:'application/javascript',body:js});
   if(url.pathname==='/fixture.css')return route.fulfill({contentType:'text/css',body:css});
   return route.fulfill({contentType:'text/html',body:'<html><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>'});
  });
  await page.goto(origin);
  const canvas=page.locator('canvas'),scroll=page.locator('.audio-wave-scroll');
  await canvas.waitFor();
  const colors=()=>canvas.evaluate(el=>{const d=el.getContext('2d').getImageData(0,0,el.width,el.height).data,n={orange:0,red:0,cyan:0,purple:0,gray:0};for(let i=0;i<d.length;i+=4){const key=Array.from(d.slice(i,i+3)).join(',');if(key==='234,160,68')n.orange++;if(key==='239,92,93')n.red++;if(key==='126,209,236')n.cyan++;if(key==='180,186,255')n.purple++;if(key==='67,81,91')n.gray++;}return n;});
  const stripes=await canvas.evaluate(el=>{const ctx=el.getContext('2d');return Array.from({length:20},(_,i)=>Array.from(ctx.getImageData(23+i,220,1,1).data).join(','));});
  for(let i=0;i<stripes.length;i++)assert.equal(stripes[i],i%3<2?'9,140,197,255':'16,47,82,255','Bars have two blue pixels and a one pixel gap');
  assert.ok((await colors()).orange>0,'Peaks above -1 dBFS have orange caps');
  assert.equal((await colors()).red,0,'Audio below full scale has no clipping caps');
  const gain=page.getByLabel(/^音量增益/);
  await gain.focus();await gain.press('ArrowRight');await gain.press('ArrowRight');
  assert.ok((await colors()).red>0,'Gain above full scale changes peak caps to red');
  await gain.press('ArrowLeft');await gain.press('ArrowLeft');
  await page.getByLabel('淡入（秒）',{exact:true}).fill('2');
  await page.getByLabel('淡出（秒）',{exact:true}).fill('3');
  let counts=await colors();assert.ok(counts.cyan>50&&counts.purple>50,'Fade-in and fade-out draw visible envelope ramps');
  if(process.env.MUSIC_UI_SCREENSHOTS){fs.mkdirSync(process.env.MUSIC_UI_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'audio-fade-envelopes.png')});}
  await page.getByLabel('定位',{exact:true}).fill('3');
  await page.getByRole('button',{name:/删除定位点之前/}).click();
  counts=await colors();assert.ok(counts.gray>0,'Deleted audio remains gray');assert.ok(counts.cyan>50&&counts.purple>50,'Fades follow the retained audio after trimming');
  await page.getByRole('button',{name:'撤销',exact:true}).click();
  const zoom=page.getByLabel(/^波形缩放/);await zoom.focus();await zoom.press('End');
  await page.waitForFunction(()=>document.querySelector('.audio-wave-track').style.width==='10000%');
  const sizes=await scroll.evaluate(el=>({view:el.clientWidth,track:el.scrollWidth,bitmap:el.querySelector('canvas').width}));
  assert.equal(sizes.view,sizes.bitmap,'100x zoom retains a viewport-sized bitmap');assert.ok(sizes.track>=sizes.view*99);
  await scroll.evaluate(el=>{el.scrollLeft=(el.scrollWidth-el.clientWidth)/2;});
  const bounds=await canvas.boundingBox();await canvas.click({position:{x:bounds.width/2,y:120}});
  assert.ok(Math.abs(Number(await page.getByLabel('定位',{exact:true}).inputValue())-10)<.1,'Scrolling and zoom preserve click-to-time mapping');
  await zoom.focus();await zoom.press('Home');
  await page.getByLabel('定位',{exact:true}).fill('0');
  await page.getByLabel('选区开始',{exact:true}).fill('0');await page.getByLabel('选区结束',{exact:true}).fill('0');
  assert.deepEqual(errors,[]);
  console.log('Audio editor passed: 2px bars / 1px gaps, warning and clipping colors, fade envelopes, trimming, undo and 100x zoom positioning.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
