// Run after the audio frontend build, with Playwright available to Node.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

const dist = path.resolve(__dirname, '../dist');
const origin = 'http://127.0.0.1:19876';
const rate = 8000;
const wav = Buffer.alloc(44 + rate * 180 * 2);
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 65 * rate; i < 73.5 * rate; i++) wav.writeInt16LE(Math.round(12000 * Math.sin(i * Math.PI / 10)), 44 + i * 2);
const shortPreview = Buffer.from(wav.subarray(0,44+rate*2));
shortPreview.writeUInt32LE(shortPreview.length-8,4);
shortPreview.writeUInt32LE(shortPreview.length-44,40);

async function check() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [], jobs = [], uploads = [], playback = [];
    const trashCalls = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('local-ai-ui-language', 'zh-CN');
      localStorage.setItem('local-ai-draft-v1:main.tsx:page', JSON.stringify('tts'));
      sessionStorage.setItem('local-ai-token', 'fixture');
    });
    await page.route(origin + '/**', async route => {
      const req = route.request(), pathname = new URL(req.url()).pathname;
      if (pathname === '/v1/status') {
        const services = Object.fromEntries(['music','tts','vc','library','lyrics','denoise','separation','auk','asr','sfx'].map(s=>[s,{status:'ready'}]));
        return route.fulfill({json: {services, queue: 0}});
      }
      if (pathname === '/v1/tts/models') return route.fulfill({json: {models: ['qwen3-tts','breeze-tts2'].map(id => ({id, status:'ready'}))}});
      if (pathname === '/v1/voices') return route.fulfill({json: []});
      if (pathname === '/v1/jobs') return route.fulfill({json: jobs});
      if (pathname.startsWith('/internal/tts/jobs/') && req.method()==='DELETE') {
        const id = pathname.split('/').pop();
        trashCalls.push(id);
        assert.equal(req.headers()['x-desktop-key'],'fixture');
        if (trashCalls.length === 1) return route.fulfill({status:409,json:{detail:'回收失败'}});
        const index = jobs.findIndex(job=>job.id===id);
        assert.ok(index>=0);
        jobs.splice(index,1);
        return route.fulfill({json:{job_id:id,trashed:true}});
      }
      if (pathname === '/v1/uploads') {
        uploads.push(req.postDataBuffer());
        return route.fulfill({json: {upload_id: 'original.wav'}});
      }
      if (pathname === '/v1/tts/generate') {
        const job = {id:'tts-'+jobs.length, service:'tts', request:req.postDataJSON(), created:Date.now()/1000, status:'queued', result:null, error:null};
        jobs.unshift(job);
        return route.fulfill({status:202, json:job});
      }
      if (pathname === '/v1/playback') {
        const source = req.postDataJSON().source;
        playback.push(source);
        return route.fulfill({json:{url:'/preview.wav?source='+encodeURIComponent(source)}});
      }
      if (pathname === '/preview.wav' && new URL(req.url()).searchParams.get('source') === '/v1/jobs/tts-1/files/0') {
        return route.fulfill({body:shortPreview,contentType:'audio/wav'});
      }
      if (pathname === '/preview.wav' || pathname.includes('/files/')) return route.fulfill({body:wav,contentType:'audio/wav'});
      if (pathname.startsWith('/v1/') || pathname.startsWith('/internal/')) return route.fulfill({json:{}});
      const contentType = pathname.endsWith('.js') ? 'text/javascript' : pathname.endsWith('.css') ? 'text/css' : 'text/html';
      const {csp} = require('../src-tauri/tauri.conf.json').app.security;
      return route.fulfill({contentType, headers:{'Content-Security-Policy':csp}, body:await fs.readFile(path.join(dist,pathname === '/' ? 'index.html' : pathname))});
    });

    await page.goto(origin);
    await page.getByLabel('要朗读的文字').fill('测试参考片段');
    async function choose(label, value) {
      await page.getByLabel(label).click();
      await page.getByRole('option',{name:value,exact:true}).click();
    }
    await choose('目标音色','使用参考音频');
    const chooseFile = () => page.locator('input[type=file]').setInputFiles({name:'long-voice.wav', mimeType:'audio/wav', buffer:wav});
    await chooseFile();
    await page.getByText('录音超过 30 秒，请裁剪参考音频。').waitFor();
    const generate = page.getByRole('button',{name:'生成语音',exact:true});
    const edit = page.getByRole('button',{name:'裁剪参考音频'});
    const apply = page.getByRole('button',{name:'使用选区'});
    assert.ok(await generate.isDisabled());
    await edit.click();
    const dialog = page.getByRole('dialog');
    const canvas = dialog.locator('canvas');
    const transport = dialog.locator('audio');
    await transport.waitFor();
    await dialog.getByRole('button',{name:'关闭',exact:true}).focus();
    await page.keyboard.press('Space');
    assert.ok(await dialog.isVisible(),'Space must keep the trim dialog open when Close has focus');
    await page.waitForFunction(()=>document.querySelector('dialog audio')?.currentTime > 0.05);
    await page.keyboard.press('Space');
    assert.ok(await transport.evaluate(el=>el.paused));
    const box = await canvas.boundingBox();
    const at = n => box.x + box.width * n / 180;
    const start = dialog.getByLabel('开始（秒）'), end = dialog.getByLabel('结束（秒）');
    const initial = [await start.inputValue(), await end.inputValue()];
    const scroll = dialog.locator('.audio-wave-scroll');
    const zoom = dialog.getByRole('slider',{name:/波形缩放/});
    async function wheel(keys, delta) {
      for (const key of keys) await page.keyboard.down(key);
      await page.mouse.wheel(0,delta);
      for (const key of [...keys].reverse()) await page.keyboard.up(key);
    }
    const beforeZoom = await transport.evaluate(audio=>audio.currentTime);
    await page.mouse.move(at(66),box.y+60);
    await wheel(['Control','Alt'],-180);
    await page.waitForFunction(()=>document.querySelector('.reference-trim input[type=range]').valueAsNumber>1);
    const firstZoom = Number(await zoom.inputValue());
    await wheel(['Control'],-180);
    await page.waitForFunction(z=>document.querySelector('.reference-trim input[type=range]').valueAsNumber>z,firstZoom);
    assert.equal(await transport.evaluate(audio=>audio.currentTime),beforeZoom,'Zooming preserves the playhead');
    await page.mouse.click(at(66),box.y+60);
    assert.deepEqual([await start.inputValue(),await end.inputValue()],initial,'A click seeks without resizing the selection');
    assert.ok(await transport.isVisible());
    await page.waitForFunction(()=>Math.abs(document.querySelector('dialog audio').currentTime - 66) < 0.5);
    await transport.evaluate(async audio => {
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      context.createMediaElementSource(audio).connect(analyser);
      analyser.connect(context.destination);
      window.trimAnalyser = analyser;
      await context.resume();
    });
    await page.keyboard.press('Space');
    await page.waitForFunction(()=>{const a=document.querySelector('dialog audio');return !a.paused && a.currentTime > 66.6;});
    await page.waitForFunction(() => {
      const samples = new Float32Array(window.trimAnalyser.fftSize);
      window.trimAnalyser.getFloatTimeDomainData(samples);
      return samples.some(value => Math.abs(value) > .05);
    });
    await page.keyboard.press('Space');
    const previousLeft = await scroll.evaluate(el=>el.scrollLeft);
    const previousZoom = Number(await zoom.inputValue());
    await wheel(['Alt'],100);
    await page.waitForFunction(left=>document.querySelector('.reference-trim .audio-wave-scroll').scrollLeft>left,previousLeft);
    assert.equal(Number(await zoom.inputValue()),previousZoom,'Alt pans without zooming');
    const geometry = await scroll.evaluate(el=>({
      track:el.querySelector('.audio-wave-track').getBoundingClientRect().width, left:el.scrollLeft,
      bitmap:el.querySelector('canvas').width, width:el.clientWidth,
    }));
    assert.equal(geometry.bitmap,geometry.width);
    const zoomedAt = seconds => box.x + geometry.track * seconds / 180 - geometry.left;
    await page.mouse.move(zoomedAt(79),box.y+60);
    await page.mouse.down();
    await page.mouse.move(zoomedAt(65),box.y+60);
    await page.mouse.up();
    assert.ok(Math.abs(Number(await start.inputValue()) - 65) < .5);
    assert.ok(Math.abs(Number(await end.inputValue()) - 79) < .5);
    await wheel(['Control','Alt'],180);
    await page.waitForFunction(z=>document.querySelector('.reference-trim input[type=range]').valueAsNumber<z,previousZoom);
    await zoom.press('Home');
    assert.equal(await zoom.inputValue(),'1');
    assert.equal(await scroll.evaluate(el=>el.scrollLeft),0);
    await start.fill('65'); await end.fill('96');
    assert.ok(await apply.isDisabled());
    assert.ok(await transport.isVisible(),'Playback must stay available while refining a long selection');
    await end.fill('65.5');
    await dialog.getByRole('button',{name:'试听选区',exact:true}).click();
    await page.waitForFunction(()=>{const a=document.querySelector('dialog audio');return !a.paused && a.currentTime>=65 && a.currentTime<65.5;});
    await page.waitForFunction(()=>{const a=document.querySelector('dialog audio');return a.paused && Math.abs(a.currentTime-65.5)<.03;});
    await end.fill('73.5');
    await apply.click();
    await page.waitForFunction(()=>document.querySelector('.reference-preview audio')?.duration===8.5);
    await edit.click();
    await start.fill('67');
    await dialog.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(uploads.length,0,'Editing and auditioning a local recording must stay in memory');
    await generate.click();
    const result = page.getByRole('region',{name:'语音生成结果'});
    await result.getByText('排队中').waitFor();
    const modelPanel = page.getByRole('button',{name:'配置模型'}).locator('xpath=ancestor::section[1]');
    const modelBox = await modelPanel.boundingBox(), resultBox = await result.boundingBox(), formButton = await generate.boundingBox();
    assert.ok(resultBox.x > formButton.x + formButton.width && Math.abs(resultBox.x - modelBox.x) < 2,
      'The task card belongs in the right column');
    assert.ok(resultBox.y >= modelBox.y + modelBox.height, 'The task card appears below the model card');
    assert.deepEqual(jobs[0].request.reference_range_ms,[65000,73500]);
    assert.ok(uploads[0].includes(wav),'Upload the original recording, not the trimmed preview');
    jobs[0].status='running';
    await result.getByText('生成中').waitFor();
    jobs[0].status='succeeded';
    const url='/v1/jobs/tts-0/files/0';
    const resultPath = String.raw`D:\语音 输出\tts-0\speech.wav`;
    await page.evaluate(() => {
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {invoke: async (command, args) => {
        if (command !== 'reveal_file') throw Error(command);
        window.revealedFile = args.path;
      }};
    });
    jobs[0].result={files:[{url,path:resultPath,duration:1.2,sample_rate:24000}]};
    await result.getByText('已完成').waitFor();
    const reveal = result.getByRole('button',{name:'打开所在目录并选中文件'});
    assert.equal((await reveal.innerText()).trim(),'');
    await reveal.click();
    assert.equal(await page.evaluate(()=>window.revealedFile),resultPath);
    await page.evaluate(() => { window.isTauri = false; delete window.__TAURI_INTERNALS__; });
    await result.getByRole('button',{name:'试听',exact:true}).click();
    const waitForPreview = source => page.waitForFunction(expected => {
      const audio = document.querySelector('.audio-player audio');
      return audio && !audio.paused && audio.currentTime > 0 && new URL(audio.currentSrc).searchParams.get('source') === expected;
    },source);
    await waitForPreview(url);
    assert.deepEqual(playback,[url]);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      result.getByRole('button',{name:'下载'}).click(),
    ]);
    assert.equal(download.suggestedFilename(),'speech-tts-0.wav');
    await choose('语音模型','Breeze TTS 2');
    await choose('目标音色','使用参考音频');
    await page.getByLabel('要朗读的文字').fill('第二版试听');
    await page.getByLabel(/参考音频对应文字/).fill('所选原文');
    await generate.click();
    await result.getByRole('status').getByText('排队中').waitFor();
    assert.equal(uploads.length,1,'Regeneration uses the same original upload');
    assert.deepEqual(jobs[0].request.reference_range_ms,[65000,73500]);
    const secondUrl = '/v1/jobs/tts-1/files/0';
    jobs[0].status='succeeded';
    jobs[0].result={files:[{url:secondUrl,path:'speech-2.wav',duration:1,sample_rate:rate}]};
    await result.getByText('已完成').waitFor();
    await result.getByRole('button',{name:'试听',exact:true}).click();
    await waitForPreview(secondUrl);
    assert.equal(await page.locator('audio').evaluateAll(items=>items.filter(a=>!a.paused).length),1);
    async function finishPreview(mode) {
      const audio = page.locator('.audio-player audio');
      assert.equal(await audio.evaluate(a=>a.loop),false,'TTS previews play once in '+mode+' mode');
      const requestsBeforeEnd = playback.length;
      const next = page.waitForRequest(r=>new URL(r.url()).pathname==='/v1/playback',{timeout:2200}).then(()=>true,e=>{
        if (e.name !== 'TimeoutError') throw e;
        return false;
      });
      assert.equal(await next,false,'Ending a preview must not request another version in '+mode+' mode');
      assert.equal(await audio.evaluate(a=>a.ended && a.paused),true);
      assert.equal(playback.length,requestsBeforeEnd);
    }
    await finishPreview('sequence');
    for (const mode of ['single','list']) {
      await page.evaluate(value=>localStorage.setItem('local-ai-draft-v1:playback:mode',JSON.stringify(value)),mode);
      await page.reload();
      await result.getByRole('button',{name:'试听',exact:true}).click();
      await waitForPreview(secondUrl);
      await finishPreview(mode);
    }
    jobs[0].result=null;
    jobs[0].status='failed'; jobs[0].error='fixture error';
    await result.getByRole('alert').getByText('fixture error').waitFor();
    await page.reload();
    await page.getByText('录音超过 30 秒，请裁剪参考音频。').waitFor();
    assert.ok(await generate.isDisabled(),'Refreshing must clear the applied crop');
    assert.equal(await page.getByRole('button',{name:'使用完整音频'}).count(),0);
    await page.evaluate(() => {
      window.isTauri=true;
      window.__TAURI_INTERNALS__={invoke:async command=>{
        if(command==='connection') return {base:location.origin,token:'fixture',desktop_key:'fixture'};
        throw Error(command);
      }};
    });
    await page.getByLabel('任务记录').click();
    await page.getByRole('option',{name:/已完成/}).click();
    // Simulate a job-list poll so the app re-renders with desktop capabilities.
    jobs[0].error='fixture failure';
    const deleteButton=result.getByRole('button',{name:'删除语音生成记录'});
    await deleteButton.waitFor();
    const row=result.locator('.actions').filter({has:page.getByRole('button',{name:'打开所在目录并选中文件'})});
    assert.equal(await row.getByRole('button',{name:'删除语音生成记录'}).count(),1);
    const [folderBox,deleteBox,rowBox]=await Promise.all([reveal.boundingBox(),deleteButton.boundingBox(),row.boundingBox()]);
    assert.ok(Math.abs(folderBox.y+folderBox.height/2-deleteBox.y-deleteBox.height/2)<2,JSON.stringify({folderBox,deleteBox,rowBox}));
    assert.ok(deleteBox.x>=folderBox.x+folderBox.width && Math.abs(rowBox.x+rowBox.width-deleteBox.x-deleteBox.width)<2);
    await deleteButton.click();
    const confirm=page.getByRole('dialog',{name:'删除语音生成记录'});
    await confirm.getByRole('button',{name:'取消'}).click();
    assert.equal(trashCalls.length,0);
    await deleteButton.click();
    await confirm.getByRole('button',{name:'放入回收站'}).click();
    await confirm.getByRole('alert').waitFor();
    assert.equal(jobs.length,2);
    await confirm.getByRole('button',{name:'放入回收站'}).click();
    await confirm.waitFor({state:'hidden'});
    assert.deepEqual(trashCalls,['tts-0','tts-0']);
    await result.getByText('失败',{exact:true}).waitFor();
    assert.equal(await result.getByRole('button',{name:'下载'}).count(),0);
    assert.ok(await deleteButton.isVisible(),'A failed job without output can still be removed');
    assert.deepEqual(errors,[]);
    console.log('Passed reference trimming, inline results, single-version audition in all playback modes, refresh and recycle.');
  } finally { await browser.close(); }
}
check().catch(e => { console.error(e); process.exitCode=1; });
