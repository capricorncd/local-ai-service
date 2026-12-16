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
for(let i=0;i<duration*rate;i++){
 const time=i/rate;
 let amplitude=[.12,.55,.93,.995][Math.floor(time/5)];
 if(time>=3&&time<4)amplitude=0;
 if(time>=10&&time<11)amplitude=10**(-6.1/20);
 if(time>=11&&time<12)amplitude=10**(-5.9/20);
 if(time>=12&&time<13)amplitude=10**(-3.8/20);
 const sample=amplitude*Math.sin(2*Math.PI*400*time);
 wav.writeInt16LE(Math.round(sample*32767),44+i*2);
}

(async()=>{
 const bundled=await build({stdin:{contents:`
  import {createRoot} from 'react-dom/client';
  import {AudioEditor} from './src/AudioEditor';
  import '../../packages/ui/src/theme.css';
  import './src/style.css';
  const song={job:{id:'wave-fixture',result:{files:[{url:'/audio.wav'}]}},index:0,title:'Waveform and fades'};
  const api=async(route,options)=>{if(route==='/v1/playback')return {url:'/audio.wav'};if(route.endsWith('/loudness')){window.measuredEdit=JSON.parse(options.body);return {original:{integrated_lufs:-15.7,true_peak_dbtp:-3.8},edited:{integrated_lufs:-14.7,true_peak_dbtp:-2.8}};}if(options?.method==='POST'&&route.endsWith('/audio-edit')){window.savedEdit=JSON.parse(options.body);return {job:song.job};}return {duration:20,revision:'fixture'};};
  createRoot(document.getElementById('root')).render(<AudioEditor song={song} api={api} base="" onClose={()=>{}} onSaved={()=>{}}/>);
 `,resolveDir:audioRoot,loader:'tsx'},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const js=Buffer.from(bundled.outputFiles.find(f=>f.path.endsWith('.js')).contents),css=Buffer.from(bundled.outputFiles.find(f=>f.path.endsWith('.css')).contents);
 const browser=await chromium.launch({ignoreDefaultArgs:['--hide-scrollbars'],args:['--disable-features=OverlayScrollbar']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:1000}}),errors=[];
  await page.addInitScript(()=>localStorage.setItem('local-ai-ui-language','zh-CN'));
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(origin+'/**',route=>{
   const url=new URL(route.request().url());
   if(url.pathname==='/audio.wav'){
    const range=/bytes=(\d+)-(\d*)/.exec(route.request().headers().range||'');
    if(range){
     const start=Number(range[1]),end=Math.min(wav.length-1,range[2]?Number(range[2]):wav.length-1);
     return route.fulfill({status:206,contentType:'audio/wav',headers:{'Content-Range':`bytes ${start}-${end}/${wav.length}`,'Accept-Ranges':'bytes'},body:wav.subarray(start,end+1)});
    }
    return route.fulfill({contentType:'audio/wav',headers:{'Accept-Ranges':'bytes'},body:wav});
   }
   if(url.pathname==='/fixture.js')return route.fulfill({contentType:'application/javascript',body:js});
   if(url.pathname==='/fixture.css')return route.fulfill({contentType:'text/css',body:css});
   return route.fulfill({contentType:'text/html',body:'<html><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>'});
  });
  await page.goto(origin);
  const canvas=page.locator('canvas'),scroll=page.locator('.audio-wave-scroll');
  await canvas.waitFor();
  const header=page.locator('.ui-dialog-header');
  const footer=page.locator('.ui-dialog-footer');
  const help=footer.getByRole('button',{name:'说明',exact:true});
  const tooltip=page.getByRole('tooltip');
  const instructions='点击波形定位，拖动选择区间，按 Delete 删除选区。空格键播放或暂停。向内拖动波形两端的控制点调整淡入或淡出。保存后修改版用于默认播放，裁剪时会自动调整行和字词时间。';
  assert.ok(!(await header.innerText()).includes(instructions));
  await help.hover();
  await tooltip.waitFor();
  assert.ok((await tooltip.innerText()).includes(instructions));
  assert.ok((await tooltip.innerText()).includes('默认保留带 original 后缀的原音频备份'));
  await header.hover();
  await tooltip.waitFor({state:'hidden'});
  await footer.getByRole('checkbox').focus();
  await page.keyboard.press('Tab');
  await tooltip.waitFor();
  assert.equal(await help.getAttribute('aria-describedby'),await tooltip.getAttribute('id'));
  await page.keyboard.press('Tab');
  await tooltip.waitFor({state:'hidden'});
  const zoom=page.getByLabel(/^波形缩放/);
  const toStart=page.getByRole('button',{name:'滚动到开始位置'});
  const toEnd=page.getByRole('button',{name:'滚动到结束位置'});
  const player=page.locator('.audio-editor audio'),undo=page.getByRole('button',{name:'撤销',exact:true});
  assert.equal(await zoom.inputValue(),await zoom.getAttribute('max'),'Open at maximum waveform zoom');
  assert.equal(await scroll.evaluate(el=>el.scrollLeft),0);
  await toEnd.click();
  assert.ok(await scroll.evaluate(el=>Math.abs(el.scrollWidth-el.clientWidth-el.scrollLeft)<=1));
  assert.equal(await player.evaluate(el=>el.currentTime),0,'Scrolling to the tail keeps the edit cursor in place');
  const width=await scroll.evaluate(el=>el.clientWidth);
  await canvas.click({position:{x:Math.floor(width/2),y:25}});
  await page.waitForFunction(()=>document.querySelector('audio').currentTime>19.8);
  const cutPoint=await player.evaluate(el=>el.currentTime);
  assert.ok(cutPoint>19.8&&cutPoint<20);
  await canvas.press('w');
  await page.waitForFunction(end=>Math.abs(document.querySelector('audio').duration-end)<.002,cutPoint);
  await toStart.click();
  assert.equal(await scroll.evaluate(el=>el.scrollLeft),0);
  await toEnd.click();
  await canvas.click({position:{x:width-19,y:25}});
  assert.ok(Math.abs(await player.evaluate(el=>el.currentTime)-cutPoint)<.002,'The end of the waveform follows the trimmed audio');
  await undo.click();
  await page.waitForFunction(()=>document.querySelector('audio').duration===20);
  // Reopen without a selection overlay for the whole-track pixel and fade checks.
  await page.reload();
  await canvas.waitFor();
  assert.equal(await zoom.inputValue(),'100');
  await zoom.press('Home');
  const colors=()=>canvas.evaluate(el=>{const d=el.getContext('2d').getImageData(0,0,el.width,el.height).data,n={orange:0,red:0,cyan:0,purple:0,gray:0};for(let i=0;i<d.length;i+=4){const key=Array.from(d.slice(i,i+3)).join(',');if(key==='234,160,68')n.orange++;if(key==='239,92,93')n.red++;if(key==='126,209,236')n.cyan++;if(key==='180,186,255')n.purple++;if(key==='67,81,91')n.gray++;}return n;});
  assert.equal((await canvas.boundingBox()).height,120,'Waveform panel is half the previous height');
  const stripes=await canvas.evaluate(el=>{const ctx=el.getContext('2d');return Array.from({length:20},(_,i)=>Array.from(ctx.getImageData(23+i,108,1,1).data).join(','));});
  for(let i=0;i<stripes.length;i++)assert.equal(stripes[i],i%3<2?'9,140,197,255':'16,47,82,255','Bars have two blue pixels and a one pixel gap');
  const readColumn=(time,y,height,duration=20)=>canvas.evaluate((el,{time,y,height,duration})=>{
   const x=20+3*Math.floor((el.width-40)*time/duration/3);
   const pixels=el.getContext('2d').getImageData(x,y,1,height).data;
   return Array.from({length:height},(_,i)=>Array.from(pixels.slice(i*4,i*4+3)).join(','));
  },{time,y,height,duration});
  assert.deepEqual(await readColumn(3.5,109,2),['16,47,82','17,27,36'],'Silence ends at the plain background without a baseline');
  const nearLimit=await readColumn(11.5,22,87);
  assert.equal(nearLimit.filter(rgb=>rgb==='234,160,68').length,2,'A just-above-threshold peak has a visible warning band');
  assert.equal(nearLimit.at(-1),'9,140,197','The waveform below the threshold stays blue');
  assert.ok(!(await readColumn(10.5,22,87)).includes('234,160,68'),'Below -6 dBFS stays blue');
  const detail=page.getByRole('checkbox',{name:/增强弱音细节/});
  for(const enhanced of [true,false]){
   await detail.setChecked(enhanced);
   const columns=await Promise.all([11.5,12.5,17.5].map(time=>readColumn(time,22,87)));
   const orange='234,160,68',floor=columns[0].lastIndexOf(orange);
   assert.ok(floor>=0&&columns.every(column=>column.lastIndexOf(orange)===floor&&column[floor+1]==='9,140,197'),'All warning bands meet the blue bars at the same threshold');
   assert.ok(columns[2].indexOf(orange)<columns[1].indexOf(orange)&&columns[1].indexOf(orange)<columns[0].indexOf(orange),'The warning band grows with the level above the threshold');
  }
  await detail.check();
  assert.equal((await colors()).red,0,'Audio below full scale has no clipping caps');
  const gain=page.getByLabel(/^音量增益/);
  const controlsY=()=>page.locator('.audio-editor').evaluate(el=>el.querySelector('audio').getBoundingClientRect().top);
  const initialControlsY=await controlsY();
  await gain.focus();await gain.press('ArrowRight');await gain.press('ArrowRight');
  assert.ok((await colors()).red>0,'Gain above full scale changes peak caps to red');
  assert.equal(await controlsY(),initialControlsY,'Clipping does not move playback controls');
  await page.getByRole('button',{name:'测量响度'}).click();
  const measurement=page.getByRole('dialog',{name:'测量响度'});
  await measurement.getByText('-14.7',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.measuredEdit),{revision:'fixture',clips:[{start:0,end:20}],fade_in:0,fade_out:0,gain_db:1});
  await page.keyboard.press('q');
  await page.keyboard.press('Escape');
  assert.equal(await measurement.count(),0);
  assert.equal(await controlsY(),initialControlsY,'Loudness comparison leaves the editor layout in place');
  const overflow=await readColumn(17.5,22,25);
  assert.equal(overflow[0],'16,47,82','Overflow leaves a gap below the ruler');
  assert.ok(overflow.slice(0,20).includes('239,92,93'),'Positive peaks extend above the full-scale line');
  await gain.press('ArrowLeft');await gain.press('ArrowLeft');
  const fadeIn=page.getByRole('slider',{name:'淡入（秒）'}),fadeOut=page.getByRole('slider',{name:'淡出（秒）'});
  assert.equal(await page.locator('.audio-editor input[type=number],.audio-clips,.audio-clip-delete').count(),0);
  assert.equal(await page.getByRole('button',{name:/删除选区/}).count(),0);
  // Keep exact seconds on physical pixels when exercising the public pointer controls.
  const setScale=d=>scroll.evaluate((el,d)=>{el.style.width=(d*40+40)+'px';},d);
  const point=async(time,y=80)=>{const r=await canvas.boundingBox();return [r.x+20+time*40,r.y+y];};
  const clickAt=async(time,y=25)=>page.mouse.click(...await point(time,y));
  const dragPixels=async(from,dx)=>{await page.mouse.move(...from);await page.mouse.down();await page.mouse.move(from[0]+dx,from[1],{steps:6});await page.mouse.up();};
  const dragHandle=async(handle,dx)=>{const r=await handle.boundingBox();await dragPixels([r.x+r.width/2,r.y+r.height/2],dx);};
  const waitDuration=async d=>{
   await page.waitForFunction(d=>Math.abs(document.querySelector('.audio-editor audio').duration-d)<.002,d);
   await setScale(d);
  };
  const cutAt=async(time,key)=>{await clickAt(time);await canvas.press(key);};
  const selectRange=async(a,b)=>{await dragPixels(await point(a,25),(b-a)*40);};
  await waitDuration(20);
  await dragHandle(fadeIn,80);await dragHandle(fadeOut,-120);
  assert.equal(await fadeIn.getAttribute('aria-valuenow'),'2');assert.equal(await fadeOut.getAttribute('aria-valuenow'),'3');
  await dragPixels(await point(1,76),40);
  assert.equal(await fadeIn.getAttribute('aria-valuenow'),'3','Dragging the slope updates its duration');
  await undo.click();assert.equal(await fadeIn.getAttribute('aria-valuenow'),'2','One drag takes one undo');
  const handleBox=await fadeIn.boundingBox(),hx=handleBox.x+handleBox.width/2,hy=handleBox.y+handleBox.height/2;
  await page.mouse.move(hx,hy);await page.mouse.down();await page.mouse.move(hx+40,hy,{steps:3});
  assert.equal(await fadeIn.getAttribute('aria-valuenow'),'3','A drag previews immediately');
  await page.keyboard.press('Escape');await page.mouse.up();
  assert.equal(await fadeIn.getAttribute('aria-valuenow'),'2','Escape cancels the drag and leaves the editor open');
  await fadeIn.press('End');assert.equal(await fadeIn.getAttribute('aria-valuenow'),'17','Fades cannot cross');
  await undo.click();
  await fadeOut.press('Home');assert.equal(await fadeOut.getAttribute('aria-valuenow'),'0');
  await undo.click();assert.equal(await fadeOut.getAttribute('aria-valuenow'),'3');
  await waitDuration(20);
  const previewLevels=await player.evaluate(async a=>{
   const wav=new DataView(await (await fetch(a.currentSrc)).arrayBuffer());
   const channels=wav.getUint16(22,true),rate=wav.getUint32(24,true);
   const peakAt=t=>{let peak=0;for(let i=0;i<Math.round(.01*rate);i++)peak=Math.max(peak,Math.abs(wav.getInt16(44+2*channels*(Math.round(t*rate)+i),true))/32768);return peak;};
   return [peakAt(.5),peakAt(19.5)];
  });
  assert.ok(Math.abs(previewLevels[0]-.03)<.003&&Math.abs(previewLevels[1]-.166)<.005,'The preview audio applies both dragged fades');
  let counts=await colors();assert.ok(counts.cyan>10&&counts.purple>10,`Fade-in and fade-out draw visible envelope ramps: ${JSON.stringify(counts)}`);
  if(process.env.MUSIC_UI_SCREENSHOTS){fs.mkdirSync(process.env.MUSIC_UI_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'audio-fade-envelopes.png')});}
  await cutAt(3,'q');await waitDuration(17);
  assert.equal(await player.evaluate(el=>el.currentTime),0,'Q moves the cut point to the new start');
  counts=await colors();assert.equal(counts.gray,0,'Removed audio occupies no space on the timeline');
  assert.ok(counts.cyan>10&&counts.purple>10,`Fades follow the retained audio after trimming: ${JSON.stringify(counts)}`);
  assert.equal((await readColumn(.5,109,1,17))[0],'16,47,82','After the cut the original silence moves to the start');
  await cutAt(10,'w');await waitDuration(10);
  await selectRange(2,5);await canvas.press('Delete');await waitDuration(7);
  assert.equal(await player.evaluate(el=>el.currentTime),2,'Deleting the middle locates the join');
  await clickAt(3);
  await page.getByRole('button',{name:'在定位处分割'}).click();
  await clickAt(2.5);await canvas.press('Delete');await waitDuration(6);
  await clickAt(3);await canvas.press('Space');
  await page.waitForFunction(()=>{const a=document.querySelector('.audio-editor audio');return !a.paused&&a.currentTime>=2.98&&a.currentTime<4;});
  await canvas.press('Space');
  assert.ok(await player.evaluate(a=>a.paused),'Space pauses edited audio');
  await clickAt(1.5);await canvas.press('Space');
  await page.waitForFunction(()=>{const a=document.querySelector('.audio-editor audio');return !a.paused&&a.currentTime>=1.49&&a.currentTime<2;});
  await canvas.press('Space');
  assert.equal(await page.getByRole('button',{name:/从定位处试听原音频|试听修改结果/}).count(),0);
  await clickAt(2.5);await canvas.press('Space');
  await page.waitForFunction(()=>{const a=document.querySelector('.audio-editor audio');return !a.paused&&a.duration===6&&a.currentTime>=2.49&&a.currentTime<3.4;});
  await canvas.press('Space');
  await cutAt(6,'q');
  assert.ok(await page.getByRole('button',{name:'保存',exact:true}).isDisabled());
  for(const d of [6,7,7,10,17,20]){await undo.click();await waitDuration(d);}
  await zoom.focus();await zoom.press('End');
  await page.waitForFunction(()=>document.querySelector('.audio-wave-track').style.width==='10000%');
  const sizes=await scroll.evaluate(el=>({view:el.clientWidth,track:el.scrollWidth,bitmap:el.querySelector('canvas').width}));
  assert.equal(sizes.view,sizes.bitmap,'100x zoom retains a viewport-sized bitmap');assert.ok(sizes.track>=sizes.view*99);
  assert.equal(await controlsY(),initialControlsY,'Enabling horizontal scrolling does not move playback controls');
  await scroll.evaluate(el=>{el.scrollLeft=(el.scrollWidth-el.clientWidth)/2;});
  const bounds=await canvas.boundingBox();await canvas.click({position:{x:bounds.width/2,y:60}});
  assert.ok(Math.abs(await player.evaluate(el=>el.currentTime)-10)<.1,'Scrolling and zoom preserve click-to-time mapping');
  await scroll.evaluate(el=>{el.scrollLeft=(el.scrollWidth-40)*.85+20-el.clientWidth/2;});
  await dragHandle(fadeOut,84);
  const fadeAtZoom=Number(await fadeOut.getAttribute('aria-valuenow'));
  assert.ok(Math.abs(fadeAtZoom-(3-84/((sizes.track-40)/20)))<.002,'Fade drag uses the scrolled, zoomed timeline scale');
  await undo.click();assert.equal(await fadeOut.getAttribute('aria-valuenow'),'3');
  await zoom.focus();await zoom.press('Home');
  const pointer=await canvas.boundingBox(),x=Math.floor(pointer.width/2);
  await page.mouse.move(pointer.x+x,pointer.y+60);
  await page.keyboard.down('Control');await page.mouse.wheel(0,-180);await page.keyboard.up('Control');
  await page.waitForFunction(()=>document.querySelector('.audio-wave-scroll').scrollLeft>0);
  const zoomed=Number(await zoom.inputValue());
  assert.ok(zoomed>1,'Ctrl + wheel zooms in');
  const before=await scroll.evaluate(el=>el.scrollLeft);
  const fraction=(x-20)/(pointer.width-40);
  assert.ok(Math.abs((before+x-20)-fraction*(pointer.width*zoomed-40))<=1,'Wheel zoom stays anchored at the pointer');
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0,100);
  await page.waitForFunction(left=>document.querySelector('.audio-wave-scroll').scrollLeft>left,before);
  await page.mouse.wheel(0,-100);
  await page.waitForFunction(left=>Math.abs(document.querySelector('.audio-wave-scroll').scrollLeft-left)<=1,before);
  await page.keyboard.up('Alt');
  assert.equal(Number(await zoom.inputValue()),zoomed,'Alt + wheel pans in both directions at the same zoom');
  const burst=await scroll.evaluate(el=>{
   let z=+document.querySelector('.audio-editor-tools input[type=range]').value,left=el.scrollLeft;
   const width=el.clientWidth,pivot=width/2,clientX=el.getBoundingClientRect().left+pivot;
   for(const [ctrl,delta] of [[true,-90],[false,48],[true,30],[false,-12],[true,-25],[false,20]]){
    if(ctrl){
     const fraction=(left+pivot-20)/(width*(Math.round(z*100)/100)-40);
     z*=Math.exp(-delta*.003);left=fraction*(width*(Math.round(z*100)/100)-40)+20-pivot;
    }else left+=delta;
    el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX,ctrlKey:ctrl,altKey:!ctrl,deltaY:delta}));
   }
   return {level:Math.round(z*100)/100,left};
  });
  await page.waitForFunction(z=>+document.querySelector('.audio-editor-tools input[type=range]').value===z,burst.level);
  assert.ok(Math.abs(await scroll.evaluate(el=>el.scrollLeft)-burst.left)<=1,'Alternating Ctrl/Alt within a frame preserves each zoom and pan');
  await zoom.focus();await zoom.press('Home');
  await cutAt(3,'q');await waitDuration(17);await cutAt(10,'w');await waitDuration(10);
  await selectRange(2,5);await canvas.press('Delete');await waitDuration(7);
  await page.getByRole('button',{name:'保存',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.savedEdit.clips),[{start:3,end:5},{start:8,end:13}],'Save keeps the original source coordinates after repeated timeline edits');
  assert.equal(await page.evaluate(()=>window.savedEdit.fade_in),2);assert.equal(await page.evaluate(()=>window.savedEdit.fade_out),3);

  // A split without a cut used to keep playing the original URL even after local edits.
  await page.reload();await canvas.waitFor();await zoom.press('Home');await waitDuration(20);
  const splitAt=async t=>{await clickAt(t);await page.getByRole('button',{name:'在定位处分割'}).click();};
  const levelText=()=>gain.getAttribute('aria-valuetext');
  const preview=async()=>{
   await page.waitForFunction(()=>{const a=document.querySelector('.audio-editor audio');return a.readyState>=1&&a.currentSrc.startsWith('blob:');});
   return player.evaluate(async a=>{
    const wav=await (await fetch(a.currentSrc)).arrayBuffer(),header=new DataView(wav);
    const samples=new Int16Array(wav,44),stride=header.getUint32(24,true)*header.getUint16(22,true);
    const peak=(from,to)=>{
     let p=0;
     for(let i=from*stride;i<to*stride;i++)p=Math.max(p,Math.abs(samples[i]));
     return p/32768;
    };
    return [peak(1,2),peak(6,7),peak(16,17),peak(5,15)];
   });
  };
  const topPixel=async time=>(await readColumn(time,22,1))[0];
  const background='16,47,82',highlight='138,218,255';
  await clickAt(9);
  assert.equal(await topPixel(9),'255,255,255','A click moves the playhead');
  assert.equal(await topPixel(6),background,'A single clip stays unhighlighted');
  assert.equal(await gain.getAttribute('aria-label'),'音量增益 · 整曲');
  await canvas.press('Delete');
  assert.equal(await undo.isDisabled(),true,'Seeking in a single clip does not arm Delete');
  await selectRange(5,15);
  assert.equal(await topPixel(6),highlight);
  assert.equal(await topPixel(18),background);
  assert.equal(await gain.getAttribute('aria-label'),'音量增益 · 选区');
  await gain.press('Home');
  const range=await preview();
  assert.ok(range[0]>0&&range[3]===0&&range[2]>0,'Only the dragged range is silent');
  await undo.click();await waitDuration(20);
  await splitAt(5);await splitAt(15);await clickAt(8);
  assert.equal(await page.getByRole('button',{name:/^(整曲|片段 \d+)$/}).count(),0);
  assert.equal(await gain.getAttribute('aria-label'),'音量增益 · 片段 2');
  assert.equal(await topPixel(6),highlight,'Clicking a split clip highlights it');
  assert.equal(await topPixel(18),background);
  assert.equal(await levelText(),'100% (0 dB)');
  for(let i=0;i<12;i++)await gain.press('ArrowLeft');
  assert.equal(await levelText(),'50.1% (-6 dB)');
  const reduced=await preview();
  assert.ok(Math.abs(reduced[0]-.12)<.003&&Math.abs(reduced[1]-.55*10**(-6/20))<.003&&Math.abs(reduced[2]-.995)<.003);
  const box=await gain.boundingBox();
  await dragPixels([box.x+box.width*.38,box.y+box.height/2],-box.width*.45);
  assert.equal(await levelText(),'0%');
  const silent=await preview();
  assert.deepEqual(silent,[reduced[0],0,reduced[2],0],'Only the middle clip is silent, including its first and last samples');
  assert.equal(await player.evaluate(a=>a.duration),20);
  assert.ok(!(await readColumn(7,50,59)).includes('9,140,197'),'Muted samples have no bars');
  if(process.env.MUSIC_UI_SCREENSHOTS)await page.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'audio-clip-volume.png')});
  await clickAt(17);await canvas.press('Delete');await waitDuration(15);
  await clickAt(2);await canvas.press('Delete');await waitDuration(10);
  await clickAt(4);
  assert.equal(await levelText(),'0%','The only remaining clip exposes its mute on the track slider');
  await gain.press('ArrowRight');
  assert.ok((await preview())[1]>0,'A single remaining muted clip can be turned back up');
  for(const d of [10,15,20]){await undo.click();await waitDuration(d);}
  await undo.click();
  assert.equal(await levelText(),'50.1% (-6 dB)','One slider drag takes one undo');
  await gain.press('Home');await gain.press('ArrowRight');
  assert.ok((await preview())[1]>0,'Moving away from 0% restores sound');
  await gain.press('Home');
  await clickAt(2);assert.equal(await levelText(),'100% (0 dB)');
  await clickAt(16);assert.equal(await levelText(),'100% (0 dB)');
  await clickAt(10);assert.equal(await levelText(),'0%');
  await clickAt(10,10);
  assert.equal(await topPixel(6),background,'Clicking the ruler clears the selection');
  assert.equal(await gain.getAttribute('aria-label'),'音量增益 · 整曲');
  await gain.press('Home');assert.deepEqual(await preview(),[0,0,0,0]);
  await undo.click();assert.deepEqual(await preview(),silent);
  await gain.press('ArrowLeft');
  const combined=await preview();
  assert.ok(Math.abs(combined[0]-.12*10**(-.5/20))<.003&&combined[3]===0);
  await splitAt(10);assert.equal(await levelText(),'0%','Splitting inherits the clip level');
  await selectRange(6,7);await canvas.press('Delete');await waitDuration(19);
  await selectRange(13,15);assert.equal(await levelText(),'多个值');
  await gain.press('Home');
  await page.getByRole('button',{name:'测量响度'}).click();
  await measurement.getByText('-14.7',{exact:true}).waitFor();
  const measured=await page.evaluate(()=>window.measuredEdit);
  assert.equal(measured.gain_db,-.5);
  assert.deepEqual(measured.clips.map(({start,end,muted})=>[start,end,!!muted]),[
   [0,5,false],[5,6,true],[7,10,true],[10,14,true],[14,15,true],[15,16,true],[16,20,false],
  ],'Range edits preserve source coordinates, previous levels and split points across a cut');
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'保存',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.savedEdit),{...measured,overwrite:false});
  assert.deepEqual(errors,[]);
  console.log('Audio editor passed: clip and track volume, silence, save and loudness, waveform, fades, trimming, undo and zoom.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
