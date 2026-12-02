const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('C:/Users/capri/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

// Exercise the built app with isolated API fixtures, never the user's live service.
const dist = path.resolve(__dirname, '../dist');
const batchId = 'a'.repeat(32);
const style = 'Cinematic rock, warm piano, powerful female vocals';
const lyrics = '[Verse]\n第一行歌词\nSecond line\n\n[Chorus]\n继续歌唱';
const batch = {id:batchId,service:'music',status:'succeeded',created:1,error:null,
  request:{title:'Song',style,lyrics,seed:0,count:2,mode:'full',vocal_gender:'female',steps:32,cfg:1,max_duration:360,lora_provider:'none'},
  result:{model:'YuE2',files:[0,1].map(index=>({title:`Song_${index+1}`,path:`/test/song-${index}.wav`,url:`/v1/jobs/${batchId}/files/${index}`,duration:62,seed:index,sample_rate:44100}))}};
const older = {...batch,id:'c'.repeat(32),created:0,request:{...batch.request,count:1,variation_action:'cover',source_job_id:batchId,source_audio_index:1},
  result:{model:'YuE2',files:[{...batch.result.files[0],title:'Song_0',url:`/v1/jobs/${'c'.repeat(32)}/files/0`}]}};
let jobs = [batch,older];
const lyricTranslations = new Map();
let rejectNextTranslationSave = false;

const imports = Array.from({length:205},(_,index)=>({
  id:`suno-${index}`,service:'music',status:'succeeded',created:1750000000+index,error:null,
  request:{import_source:'suno-library',title:`Imported ${index}`,style:'Original SUNO prompt',lyrics:'[Verse]\n原始歌词',description_prompt:'Original SUNO description',source_group:'SUNO 测试',source_duration:189.72,count:1},
  song_metadata:{'0':{title:`Imported ${index}`,group:'SUNO 测试'}},
  result:{model:'SUNO v5',files:index===0?[{title:'Imported 0',path:'D:/source/original.mp3',url:'/v1/jobs/suno-0/files/0',duration:189.72}]:[]}
}));
imports[0].request.title='Imported-cover-0';
imports[0].result.files[0].duration=0; // Legacy result must fall back to known source duration.
imports[1].request.source_duration=0; // Unknown duration must never look like a zero-length song.
let deletions = 0;
let submitted;
let stopped = 0;
const cancelledIds = [];
const editorAudio=Buffer.alloc(44+20*8000*2);
editorAudio.write('RIFF',0);editorAudio.writeUInt32LE(editorAudio.length-8,4);editorAudio.write('WAVEfmt ',8);
editorAudio.writeUInt32LE(16,16);editorAudio.writeUInt16LE(1,20);editorAudio.writeUInt16LE(1,22);
editorAudio.writeUInt32LE(8000,24);editorAudio.writeUInt32LE(16000,28);editorAudio.writeUInt16LE(2,32);editorAudio.writeUInt16LE(16,34);
editorAudio.write('data',36);editorAudio.writeUInt32LE(editorAudio.length-44,40);
for(let i=0;i<20*8000;i++)editorAudio.writeInt16LE(Math.round(10000*Math.sin(2*Math.PI*440*i/8000)),44+i*2);

(async()=>{
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({viewport:{width:1780,height:1000},permissions:['clipboard-read','clipboard-write']});
    await context.addInitScript(()=>{
      localStorage.setItem('local-ai-ui-language','zh-CN');
      localStorage.setItem('local-ai-draft-v1:main.tsx:page',JSON.stringify('music'));
      localStorage.setItem('local-ai-draft-v1:main.tsx:musicWorkspace',JSON.stringify(''));
    });
    const errors = [];
    const page = await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    await context.route('http://127.0.0.1:19876/**',async route=>{
      const request = route.request();
      const url = new URL(request.url());
      const services = Object.fromEntries(['music','tts','vc','sfx','denoise','separation','auk','lyrics','library'].map(name=>[name,{status:'ready',message:'',busy:false,pending_restart:false}]));
      let body;
      if (request.method()==='OPTIONS') body = {};
      else if (url.pathname.includes('/lyric-translations')) {
        const [base,language] = url.pathname.split('/lyric-translations');
        const rows = lyricTranslations.get(base) || [];
        if (request.method()==='GET') body = {translations:rows};
        else if (request.method()==='DELETE') {
          lyricTranslations.set(base,rows.filter(row=>row.language!==language.slice(1)));
          body = {deleted:true,language:language.slice(1)};
        } else {
          if(rejectNextTranslationSave){
            rejectNextTranslationSave=false;
            await route.fulfill({status:500,json:{detail:'翻译保存失败，请重试'},headers:{'Access-Control-Allow-Origin':'*'}});
            return;
          }
          const payload=request.postDataJSON();
          body={language:payload.language||language.slice(1),lyrics:payload.lyrics,created:1,updated:2};
          lyricTranslations.set(base,[...rows.filter(row=>row.language!==body.language),body]);
        }
      }
      else if (url.pathname==='/v1/music/jobs/'+batchId+'/songs/1/audio-edit') body={duration:20,revision:'zoom-fixture'};
      else if (url.pathname==='/v1/playback') body={url:'/v1/playback/audio-fixture.wav'};
      else if (url.pathname==='/v1/playback/audio-fixture.wav') {
        await route.fulfill({status:200,contentType:'audio/wav',body:editorAudio,headers:{'Access-Control-Allow-Origin':'*'}});
        return;
      }
      else if (url.pathname==='/v1/status') body = {services,current_job:null,queued:0};
      else if (url.pathname==='/v1/config') body = Object.fromEntries(Object.keys(services).map(name=>[name,{}]));
      else if (url.pathname==='/v1/jobs') body = jobs;
      else if (url.pathname==='/v1/music/imports') body = imports;
      else if (url.pathname.endsWith('/covers')) body={covers:[]};
      else if (url.pathname.startsWith('/v1/music/workspaces/')&&url.pathname.endsWith('/songs')) body=[];
      else if (url.pathname===`/v1/music/jobs/${older.id}/source`) body={title:'Song_2',job_id:batchId,audio_index:1,group:'Original workspace',created:1,duration:62,model:'YuE2',style,lyrics,available:true,url:`/v1/jobs/${batchId}/files/1`};
      else if (url.pathname==='/v1/music/jobs/suno-0/source') body=null;
      else if (url.pathname==='/v1/music/workspaces'&&request.method()==='POST'){
        const name=request.postDataJSON().name;
        if(name==='Existing'){
          await route.fulfill({status:409,json:{detail:'工作区已存在'},headers:{'Access-Control-Allow-Origin':'*'}});
          return;
        }
        body={name};
      }
      else if (['/v1/voices','/v1/music/workspaces'].includes(url.pathname)) body = [];
      else if (url.pathname==='/v1/music/lora-options') body = {directory:'',directory_exists:true,files:[]};
      else if (url.pathname==='/v1/music/generate') {
        submitted = request.postDataJSON();
        const running = {id:'b'.repeat(32),service:'music',status:'running',created:2,error:null,request:submitted,result:null};
        const queued = {id:'d'.repeat(32),service:'music',status:'queued',created:3,error:null,request:{count:2,song_titles:['Queued_1','Queued_2']},result:null};
        jobs = [queued,running,batch]; body = running;
      } else if (request.method()==='DELETE' && ['/v1/jobs/'+ 'b'.repeat(32),'/v1/jobs/'+ 'd'.repeat(32)].includes(url.pathname)) {
        const id = url.pathname.split('/').pop(); cancelledIds.push(id); stopped++;
        jobs = jobs.map(job=>job.id===id?{...job,status:'cancelled',error:'用户取消'}:job); body = jobs.find(job=>job.id===id);
      } else if (request.method()==='DELETE' && url.pathname===`/internal/music/jobs/${batchId}/songs/0/record`) {
        deletions++; batch.deleted_indices = [0]; body = {trashed:true,deleted_indices:[0]};
      } else if (request.method()==='DELETE' && url.pathname===`/internal/music/jobs/${older.id}/songs/0/directory`) {
        deletions++; older.deleted_indices=[0]; body={trashed:true,deleted_indices:[0]};
      } else if(url.pathname==='/v1/music/library') body=jobs;
      else if(url.pathname==='/v1/music/collections/annotations') body={annotations:[]};
      else if(url.pathname==='/v1/music/albums') body=[];
      else throw new Error(`Unexpected API request: ${request.method()} ${url.pathname}`);
      await route.fulfill({status:200,json:body,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}});
    });
    // Fulfill the built app in memory so UI checks need no localhost server.
    const origin='http://127.0.0.1:1420';
    await context.route(origin+'/**',async route=>{
      const relative=decodeURIComponent(new URL(route.request().url()).pathname);
      const target=path.resolve(dist,'.'+(relative==='/'?'/index.html':relative));
      if(!target.startsWith(dist+path.sep)||!fs.existsSync(target)){await route.fulfill({status:404,body:''});return;}
      const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css'}[path.extname(target)]||'application/octet-stream';
      await route.fulfill({status:200,contentType:mime,body:fs.readFileSync(target)});
    });
    await page.goto(origin);
    await page.locator('.music-song').nth(2).waitFor();
    if(process.argv.includes('--song-copy')){
      const details=page.locator('.song-details-panel');
      async function checkCopy(title,workspace){
        const card=page.getByRole('article',{name:'查看歌曲详情：'+title,exact:true});
        await card.getByRole('button',{name:'复制歌名',exact:true}).click();
        assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),title);
        assert.equal(await details.count(),0);
        await card.press('Enter');
        await details.getByRole('button',{name:'复制工作区名称/歌名',exact:true}).click();
        assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),workspace+'/'+title);
        assert.equal(await details.getByRole('button',{name:'播放',exact:true}).count(),0);
        await details.getByRole('button',{name:'关闭歌曲详情'}).click();
      }
      await checkCopy('Song_2','未分组');
      await page.getByRole('button',{name:'Workspaces',exact:true}).click();
      await page.getByRole('button',{name:'进入工作区 SUNO 测试',exact:true}).click();
      await checkCopy('Imported 204','SUNO 测试');
      assert.deepEqual(errors,[]);
      console.log('Verified title-only list copy, workspace/title detail copy, and no detail play button.');
      return;
    }
    if(process.argv.includes('--song-delete')){
      await page.evaluate(()=>{
        window.isTauri=true;
        window.openedFolders=[];
        window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{
          if(cmd==='open_directory'){window.openedFolders.push(args.path);return;}
          if(cmd==='connection')return {base:'http://127.0.0.1:19876',token:'test',desktop_key:'fixture'};
          throw Error('Unexpected desktop command: '+cmd);
        }};
      });
      const openDelete=async title=>{
        await page.locator('.music-song').filter({hasText:title}).getByRole('button',{name:'更多操作',exact:true}).click();
        await page.getByRole('menuitem',{name:'删除歌曲',exact:true}).click();
        return page.getByRole('dialog',{name:'删除歌曲',exact:true});
      };
      const dialog=await openDelete('Song_1');
      assert.ok((await dialog.innerText()).includes('放入回收站会将歌曲目录及其中的全部文件移入系统回收站。'));
      assert.ok(!(await dialog.innerText()).includes('从列表移除，保留原音频文件。'));
      await dialog.locator('.ui-dialog-body').getByRole('button',{name:'查看目录',exact:true}).click();
      assert.deepEqual(await page.evaluate(()=>window.openedFolders),['/test/']);
      assert.equal(deletions,0);
      await dialog.getByRole('button',{name:'取消',exact:true}).click();
      await openDelete('Song_1');
      await dialog.getByRole('button',{name:'删除记录',exact:true}).click();
      await dialog.waitFor({state:'detached'});
      assert.equal(await page.locator('.music-song').filter({hasText:'Song_1'}).count(),0);
      await openDelete('Song_0');
      await dialog.getByRole('button',{name:'放入回收站',exact:true}).click();
      await dialog.waitFor({state:'detached'});
      assert.equal(deletions,2);
      assert.equal(await page.locator('.music-song').filter({hasText:'Song_2'}).count(),1);
      assert.deepEqual(errors,[]);
      console.log('Song deletion verified: folder preview, cancel and both explicit actions.');
      return;
    }
    assert.deepEqual(await page.locator('.music-song .song-title>strong').allTextContents(),['Song_0','Song_1','Song_2']);
    assert.equal(await page.locator('.music-song').filter({hasText:'Song_0'}).locator('.song-title-tag').innerText(),'Cover');
    const timing=page.locator('.music-song').filter({hasText:'Song_2'}).locator('.song-timing');
    assert.equal(await timing.locator('.song-created-meta').count(),0);
    assert.equal((await timing.innerText()).includes('歌曲时长'),false);
    assert.equal(await timing.locator('.song-duration-meta strong').innerText(),'01:02.000');
    assert.ok(await timing.locator('.song-duration-meta strong').evaluate(node=>Number(getComputedStyle(node).fontWeight)>=700));
    await page.locator('.music-song').filter({hasText:'Song_2'}).getByRole('button',{name:'更多操作',exact:true}).click();
    await page.getByRole('menuitem',{name:'编辑音频',exact:true}).click();
    const audioEditor=page.getByRole('dialog',{name:'编辑音频 · Song_2',exact:true});
    const zoomSlider=audioEditor.locator('.audio-editor-tools label').filter({hasText:'波形缩放'}).locator('input[type=range]');
    await zoomSlider.waitFor();
    assert.equal(await zoomSlider.getAttribute('max'),'100');
    await zoomSlider.focus();await zoomSlider.press('End');
    await page.waitForFunction(()=>document.querySelector('.audio-editor-tools input[type=range]')?.value==='100');
    const wave=audioEditor.locator('.audio-wave-scroll'),waveCanvas=wave.locator('canvas');
    const dimensions=await wave.evaluate(node=>({view:node.clientWidth,full:node.scrollWidth,bitmap:node.querySelector('canvas').width}));
    assert.ok(Math.abs(dimensions.full/dimensions.view-100)<.02,JSON.stringify(dimensions));
    assert.equal(dimensions.bitmap,dimensions.view);
    await wave.evaluate(node=>{node.scrollLeft=(node.scrollWidth-node.clientWidth)/2;});
    await page.waitForFunction(()=>{const node=document.querySelector('.audio-wave-scroll');return node.scrollLeft>node.clientWidth;});
    const bounds=await waveCanvas.boundingBox(),viewBounds=await wave.boundingBox();
    assert.ok(Math.abs(bounds.x-viewBounds.x)<1,JSON.stringify({bounds,viewBounds}));
    await waveCanvas.click({position:{x:Math.floor(bounds.width/2),y:100}});
    const cursor=audioEditor.getByRole('spinbutton',{name:'定位',exact:true});
    assert.ok(Math.abs(Number(await cursor.inputValue())-10)<.02);
    const zoomPoint=async()=>wave.evaluate(node=>{
      const z=Number(document.querySelector('.audio-editor-tools input[type=range]').value);
      return (node.scrollLeft+node.clientWidth/2-20)/(node.clientWidth*z-40)*20;
    });
    const beforeWheel=await zoomPoint();
    await wave.dispatchEvent('wheel',{deltaY:200,ctrlKey:true,clientX:viewBounds.x+viewBounds.width/2,clientY:viewBounds.y+100});
    await page.waitForFunction(()=>Number(document.querySelector('.audio-editor-tools input[type=range]').value)<100);
    assert.ok(Math.abs((await zoomPoint())-beforeWheel)<.02);
    await wave.dispatchEvent('wheel',{deltaY:-200,ctrlKey:true,clientX:viewBounds.x+viewBounds.width/2,clientY:viewBounds.y+100});
    await wave.dispatchEvent('wheel',{deltaY:-200,ctrlKey:true,clientX:viewBounds.x+viewBounds.width/2,clientY:viewBounds.y+100});
    await page.waitForFunction(()=>document.querySelector('.audio-editor-tools input[type=range]')?.value==='100');
    await wave.evaluate(node=>{node.scrollLeft=node.scrollWidth;});
    await waveCanvas.click({position:{x:Math.floor(bounds.width/2),y:100}});
    assert.ok(Number(await cursor.inputValue())>19.8);
    await audioEditor.getByRole('button',{name:'取消',exact:true}).click();
    await page.locator('.music-song').filter({hasText:'Song_2'}).click({position:{x:8,y:8}});
    const panel = page.locator('.song-details-panel');
    await panel.waitFor();
    assert.equal(await panel.locator('.song-details-title').innerText(),'Song_2');
    assert.equal(await panel.locator('.song-details-text').filter({hasText:style}).innerText(),style);
    assert.equal(await panel.locator('.song-details-lyrics').innerText(),lyrics);
    assert.equal(await panel.locator('dl>div').filter({hasText:'随机种子'}).locator('dd').innerText(),'1');
    await panel.getByRole('button',{name:'复制提示词',exact:true}).click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),style);
    await panel.getByRole('button',{name:'复制歌词',exact:true}).click();
    assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replace(/\r\n/g,'\n'),lyrics);
    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    const translationCard=page.locator('.music-song').filter({hasText:'Song_2'});
    await translationCard.getByRole('button',{name:'更多操作',exact:true}).click();
    await page.getByRole('menuitem',{name:'添加歌词翻译',exact:true}).click();
    const shortcutAdd=page.getByRole('dialog',{name:'添加翻译',exact:true});
    await shortcutAdd.waitFor();
    assert.equal(await panel.locator('.song-details-title').innerText(),'Song_2');
    await shortcutAdd.getByRole('button',{name:'取消',exact:true}).click();
    // Translation workflows use the actual built UI and persistent per-track fixtures.
    const lyricSection=panel.getByRole('region',{name:'歌词',exact:true});
    await lyricSection.getByRole('button',{name:'添加翻译',exact:true}).waitFor();
    assert.equal(await lyricSection.getByRole('tab').count(),1);
    assert.equal(await lyricSection.getByRole('tabpanel').locator('button[title="修改翻译"]').count(),0);
    assert.equal(await lyricSection.getByRole('tab',{name:'原文',exact:true}).getAttribute('aria-selected'),'true');
    await lyricSection.getByRole('button',{name:'添加翻译',exact:true}).click();
    const addTranslation=page.getByRole('dialog',{name:'添加翻译',exact:true});
    assert.equal(await addTranslation.getByRole('button',{name:'保存',exact:true}).isDisabled(),true);
    const translatedLyrics='[Verse]\n中文翻译第一行\n\n[Chorus]\n中文翻译副歌';
    await addTranslation.getByRole('textbox',{name:'翻译歌词',exact:true}).fill(translatedLyrics);
    await addTranslation.getByRole('button',{name:'保存',exact:true}).click();
    await addTranslation.waitFor({state:'detached'});
    assert.equal(await lyricSection.getByRole('tab').count(),2);
    assert.equal(await lyricSection.locator('[role="tab"][aria-selected="true"]').innerText(),'简体中文');
    assert.equal(await lyricSection.getByRole('tabpanel').innerText(),translatedLyrics);
    await lyricSection.getByRole('button',{name:'复制歌词',exact:true}).click();
    assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replace(/\r\n/g,'\n'),translatedLyrics);
    await lyricSection.getByRole('tab',{name:'原文',exact:true}).click();
    assert.equal(await lyricSection.getByRole('tabpanel').innerText(),lyrics);
    await lyricSection.getByRole('tab',{name:'原文',exact:true}).press('ArrowRight');
    assert.equal(await lyricSection.getByRole('tabpanel').innerText(),translatedLyrics);
    await translationCard.getByRole('button',{name:'更多操作',exact:true}).click();
    await page.getByRole('menuitem',{name:'修改歌词翻译',exact:true}).click();
    const editTranslation=page.getByRole('dialog',{name:'编辑翻译',exact:true});
    assert.equal(await editTranslation.getByRole('combobox',{name:'翻译语言',exact:true}).isDisabled(),true);
    await editTranslation.getByRole('textbox').press('Escape');
    await editTranslation.waitFor({state:'detached'});
    assert.equal(await panel.isVisible(),true);
    await lyricSection.getByRole('tabpanel').hover();
    await lyricSection.getByRole('tabpanel').getByRole('button',{name:/^修改翻译 /}).click();
    await editTranslation.getByRole('textbox').fill('修订后的中文翻译');
    rejectNextTranslationSave=true;
    await editTranslation.getByRole('button',{name:'保存',exact:true}).click();
    await editTranslation.getByRole('alert').waitFor();
    assert.equal(await editTranslation.getByRole('textbox').inputValue(),'修订后的中文翻译');
    await editTranslation.getByRole('button',{name:'保存',exact:true}).click();
    await editTranslation.waitFor({state:'detached'});
    assert.equal(await lyricSection.getByRole('tabpanel').innerText(),'修订后的中文翻译');
    await lyricSection.getByRole('button',{name:'添加翻译',exact:true}).click();
    await addTranslation.getByRole('combobox',{name:'翻译语言',exact:true}).click();
    assert.equal(await addTranslation.getByRole('option',{name:'简体中文',exact:true}).getAttribute('aria-disabled'),'true');
    await addTranslation.getByRole('option',{name:'日语',exact:true}).click();
    await addTranslation.getByRole('textbox',{name:'翻译歌词',exact:true}).fill('日本語の歌詞');
    await addTranslation.getByRole('button',{name:'保存',exact:true}).click();
    await addTranslation.waitFor({state:'detached'});
    assert.equal(await lyricSection.getByRole('tab').count(),3);
    assert.equal(await lyricSection.getByRole('tabpanel').innerText(),'日本語の歌詞');
    for (const width of [1060,1380,1780]) {
      await page.setViewportSize({width,height:1000});
      const bounds = await panel.boundingBox();
      assert.ok(bounds.x>=0 && bounds.x+bounds.width<=width+1 && bounds.height>300,JSON.stringify({width,bounds}));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      assert.equal(await page.locator('.music-composer-panel>.music-pane-header input[type="checkbox"]').count(),0);
      const scoreToggle=await page.locator('.music-composer-footer .score-toggle-control').boundingBox();
      const generate=await page.locator('.composer-generate').boundingBox();
      assert.ok(scoreToggle.x+scoreToggle.width<=generate.x+1,JSON.stringify({width,scoreToggle,generate}));
      assert.equal(await page.locator('.music-creation-tabs').count(),0);
      assert.equal(await page.locator('.music-composer-panel .music-pane-header h2').evaluate(node=>node.scrollWidth<=node.clientWidth),true);
      if(width===1780){const list=await page.locator('.music-song-panel').boundingBox();assert.ok(bounds.x>=list.x+list.width-1);}
    }
    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    await page.locator('.music-song').filter({hasText:'Song_1'}).click({position:{x:8,y:8}});
    await panel.getByRole('button',{name:'添加翻译',exact:true}).waitFor();
    assert.equal(await panel.getByRole('tab').count(),1); // Same batch, different song.
    await page.locator('.music-song').filter({hasText:'Song_1'}).getByRole('button',{name:'更多操作',exact:true}).click();
    await page.getByRole('menuitem',{name:'修改歌词翻译',exact:true}).click();
    await panel.getByText('尚未添加翻译，请先添加。',{exact:true}).waitFor();
    assert.equal(await page.getByRole('dialog').count(),0);

    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    await page.locator('.music-song').filter({hasText:'Song_2'}).click({position:{x:8,y:8}});
    await panel.getByRole('tab',{name:'日语',exact:true}).waitFor();
    assert.equal(await panel.getByRole('tab',{name:'原文',exact:true}).getAttribute('aria-selected'),'true');
    await panel.getByRole('tab',{name:'简体中文',exact:true}).click();
    assert.equal(await lyricSection.getByRole('tabpanel').innerText(),'修订后的中文翻译');
    for(const language of ['日语','简体中文']){
      await panel.getByRole('tab',{name:language,exact:true}).click();
      await lyricSection.getByRole('tabpanel').hover();
      await lyricSection.getByRole('button',{name:'删除翻译 '+language,exact:true}).click();
      const dialog=page.getByRole('dialog',{name:'删除翻译',exact:true});
      await dialog.getByRole('button',{name:'取消',exact:true}).click();
      assert.equal(await panel.getByRole('tab',{name:language,exact:true}).count(),1);
      await lyricSection.getByRole('tabpanel').hover();
      await lyricSection.getByRole('button',{name:'删除翻译 '+language,exact:true}).click();
      await dialog.getByRole('button',{name:'确认删除',exact:true}).click();
      await dialog.waitFor({state:'detached'});
      assert.equal(await panel.getByRole('tab',{name:language,exact:true}).count(),0);
      assert.equal(await lyricSection.getByRole('tabpanel').innerText(),lyrics);
    }
    assert.equal(await panel.getByRole('tab').count(),1);
    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    await page.locator('.music-song').filter({hasText:'Song_0'}).click({position:{x:8,y:8}});
    const sourceSection=panel.getByRole('region',{name:'Cover 来源歌曲',exact:true});
    await sourceSection.getByRole('button',{name:'播放来源歌曲',exact:true}).waitFor();
    assert.match(await sourceSection.innerText(),/Song_2/);
    assert.match(await sourceSection.innerText(),/Original workspace/);
    assert.match(await sourceSection.innerText(),/YuE2/);
    assert.equal(await sourceSection.locator('time').getAttribute('datetime'),'1970-01-01T00:00:01.000Z');
    await sourceSection.locator('summary').click();
    assert.match(await sourceSection.innerText(),/Cinematic rock/);
    assert.match(await sourceSection.innerText(),/第一行歌词/);
    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    const seed = page.locator('input[min="-1"]');
    assert.equal(await seed.inputValue(),'-1');
    const seedLabel = seed.locator('xpath=ancestor::label');
    await seedLabel.locator('.ui-info-trigger').hover();
    assert.match(await page.getByRole('tooltip').innerText(),/只有 -1.*0/);
    await seedLabel.getByRole('button',{name:'生成随机种子',exact:true}).click();
    assert.ok(Number(await seed.inputValue())>=0 && Number(await seed.inputValue())<=4294967294);
    await seed.fill('-1');
    await page.getByRole('checkbox',{name:'曲谱',exact:true}).check();
    await page.getByRole('button',{name:'生成',exact:true}).click();
    const runningCard = page.locator('.music-song').filter({has:page.locator('.song-state.running')});
    await runningCard.getByRole('button',{name:'中止',exact:true}).waitFor();
    assert.equal(await page.locator('.music-composer-footer .song-cancel').count(),0);
    assert.equal(submitted.seed,-1);
    assert.equal(submitted.generate_score,true);
    await runningCard.getByRole('button',{name:'中止',exact:true}).click();
    await page.locator('.song-state.cancelled').waitFor();
    assert.equal(stopped,1);
    assert.deepEqual(cancelledIds,['b'.repeat(32)]);
    const queuedCard = page.locator('.music-song').filter({hasText:'Queued_2'});
    await queuedCard.getByRole('button',{name:'取消本批次',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('.song-state.cancelled').length===3);
    assert.deepEqual(cancelledIds,['b'.repeat(32),'d'.repeat(32)]);
    assert.equal(await page.locator('.music-song .song-error').count(),0);
    const first = page.locator('.music-song').filter({hasText:'Song_1'});
    await first.getByRole('button',{name:'更多操作',exact:true}).click();
    const deleteButton = page.getByRole('menuitem',{name:'删除歌曲',exact:true});
    const red = await deleteButton.evaluate(node=>getComputedStyle(node).color);
    assert.notEqual(red,await page.locator('.music-song').last().evaluate(node=>getComputedStyle(node).color));
    await deleteButton.click();
    const dialog = page.getByRole('dialog',{name:'删除歌曲',exact:true});
    await dialog.waitFor();
    assert.ok((await dialog.innerText()).includes('Song_1'));
    assert.ok(!(await dialog.innerText()).includes('Song_2'));
    await dialog.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(deletions,0);
    await first.getByRole('button',{name:'更多操作',exact:true}).click();
    await page.getByRole('menuitem',{name:'删除歌曲',exact:true}).click();
    await dialog.getByRole('button',{name:'删除记录',exact:true}).click();
    await page.getByText('歌曲记录已删除',{exact:true}).waitFor();
    assert.equal(deletions,1);
    assert.equal(await page.locator('.music-song').filter({hasText:'Song_1'}).count(),0);
    assert.equal(await page.locator('.music-song').filter({hasText:'Song_2'}).count(),1);
    await page.getByRole('button',{name:'Workspaces',exact:true}).click();
    await page.locator('.workspace-row').filter({hasText:'SUNO 测试'}).click();
    assert.equal(await page.locator('.music-song').count(),205);
    const imported = page.locator('.music-song').filter({has:page.getByText('Imported 204',{exact:true})});
    assert.equal(await page.locator('.music-song').filter({has:page.getByText('Imported 1',{exact:true})}).locator('.song-duration-meta strong').innerText(),'—');
    assert.match(await imported.innerText(),/03:09.720/);
    assert.equal(await imported.getByRole('button',{name:'播放',exact:true}).isDisabled(),true);
    assert.match(await imported.innerText(),/未找到本地音频/);
    await imported.click({position:{x:8,y:8}});
    await panel.waitFor();
    assert.equal(await panel.locator('.song-details-title').innerText(),'Imported 204');
    assert.match(await panel.innerText(),/SUNO v5/);
    assert.match(await panel.innerText(),/仅歌曲信息/);
    assert.match(await panel.innerText(),/Original SUNO prompt/);
    assert.match(await panel.innerText(),/Original SUNO description/);
    assert.equal(await panel.locator('.song-details-lyrics').innerText(),'[Verse]\n原始歌词');
    assert.ok((await panel.locator('time').getAttribute('datetime')).startsWith('2025-'));
    assert.equal(await panel.getByRole('button',{name:'播放',exact:true}).count(),0);
    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    await page.locator('.song-filter-dropdown summary').click();
    await page.getByRole('button',{name:'仅看有音频',exact:true}).click();
    assert.equal(await page.locator('.music-song').count(),1);
    await page.locator('.song-filter-dropdown summary').click();
    const playable=page.locator('.music-song');
    assert.equal(await playable.locator('.song-title-tag').innerText(),'Cover');
    assert.equal(await playable.locator('.song-duration-meta strong').innerText(),'03:09.720');
    assert.equal(await playable.getByRole('button',{name:'播放',exact:true}).isEnabled(),true);
    await playable.click({position:{x:8,y:8}});
    assert.equal(await panel.getByRole('button',{name:'播放',exact:true}).count(),0);
    await panel.getByText('未保存来源歌曲信息',{exact:true}).waitFor();
    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    await playable.getByRole('button',{name:'更多操作',exact:true}).click();
    assert.equal(await page.getByRole('menuitem',{name:'Cover',exact:true}).isEnabled(),true);
    assert.equal(await page.getByRole('menuitem',{name:'Remix',exact:true}).isEnabled(),true);
    await page.getByRole('menuitem',{name:'Cover',exact:true}).click();
    await page.locator('.source-song strong').waitFor();
    assert.equal(await page.locator('.source-song strong').innerText(),'Imported 0');
    await page.getByRole('button',{name:'Workspaces',exact:true}).click();
    const createButton=page.locator('.music-pane-header .workspace-create-button');
    assert.equal(await createButton.innerText(),'创建工作区');
    assert.equal(await page.locator('.workspace-list .workspace-create').count(),0);
    const buttonBounds=await createButton.boundingBox();
    const headerBounds=await page.locator('.music-song-panel>.music-pane-header').boundingBox();
    assert.ok(buttonBounds.x>headerBounds.x+headerBounds.width/2&&buttonBounds.y<headerBounds.y+headerBounds.height);
    await createButton.click();
    const createDialog=page.getByRole('dialog',{name:'创建工作区',exact:true});
    await createDialog.waitFor();
    const nameInput=createDialog.getByRole('textbox',{name:'工作区名称',exact:true});
    assert.equal(await nameInput.evaluate(node=>node===document.activeElement),true);
    assert.equal(await createDialog.getByRole('button',{name:'确定',exact:true}).isDisabled(),true);
    await createDialog.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(await createDialog.count(),0);
    await createButton.click();
    await nameInput.fill('Existing');
    await nameInput.press('Enter');
    await createDialog.getByRole('alert').waitFor();
    assert.match(await createDialog.getByRole('alert').innerText(),/工作区已存在/);
    assert.equal(await nameInput.inputValue(),'Existing');
    await nameInput.fill('  New workspace  ');
    await createDialog.getByRole('button',{name:'确定',exact:true}).click();
    await page.locator('.workspace-breadcrumb>strong').filter({hasText:'New workspace'}).waitFor();
    assert.equal(await createDialog.count(),0);
    await page.getByRole('button',{name:'Workspaces',exact:true}).click();
    assert.equal(await page.locator('.workspace-row').filter({hasText:'New workspace'}).count(),1);
    await createButton.click();
    await nameInput.press('Escape');
    assert.equal(await createDialog.count(),0);
    await page.getByRole('button',{name:'API 接入',exact:true}).click();
    const translationApi=page.getByRole('region',{name:'歌词翻译 API',exact:true});
    await translationApi.waitFor();
    assert.equal(await translationApi.locator('.endpoint').count(),4);
    assert.match(await translationApi.innerText(),/POST/);
    assert.match(await translationApi.innerText(),/PUT/);
    assert.match(await translationApi.locator('pre').innerText(),/"language": "zh-CN"/);
    assert.deepEqual(errors,[]);
    console.log('Built UI verified: actual 100x waveform zoom, pointer mapping and Ctrl-wheel anchoring, lyric translation tabs, add/edit/delete/retry, keyboard switching, per-song isolation, responsive details, copying, generation, deletion, all 205 SUNO imports, metadata-only songs, original prompt/lyrics/date/model/duration.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
