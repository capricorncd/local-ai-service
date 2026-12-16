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
const workspaceNames=new Set(['','导入测试']);
const checkStartup=process.argv.includes('--startup');
const lyricTranslations = new Map();
const generationModels = [{id:1,name:'YuE2'}, {id:2,name:'Studio v5'}];
const songModels = new Map();
let rejectNextTranslationSave = false;
const musicRevision={catalog:0,lyrics:0,models:0,covers:0,recordings:0};

const imports = Array.from({length:205},(_,index)=>({
  id:`archive-${index}`,service:'music',status:'succeeded',created:1750000000+index,error:null,
  request:{import_source:'archive-library',title:`Imported ${index}`,style:'Original style prompt',lyrics:'[Verse]\n原始歌词',description_prompt:'Original song description',source_group:'导入测试',source_duration:189.72,count:1},
  song_metadata:{'0':{title:`Imported ${index}`,group:'导入测试'}},
  result:{model:'Studio v5',files:index===0?[{title:'Imported 0',path:'D:/source/original.mp3',url:'/v1/jobs/archive-0/files/0',duration:189.72}]:[]}
}));
imports[0].request.title='Imported-cover-0';
imports[0].result.files[0].duration=0; // Legacy result must fall back to known source duration.
imports[1].request.source_duration=0; // Unknown duration must never look like a zero-length song.
imports[0].result.model='Imported audio';
imports[1].result.model='Studio V5';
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
    await context.addInitScript(startup=>{
      localStorage.setItem('local-ai-ui-language','zh-CN');
      localStorage.setItem('local-ai-draft-v1:main.tsx:page',JSON.stringify('music'));
      const workspaceKey='local-ai-draft-v1:main.tsx:musicWorkspace';
      if(localStorage.getItem(workspaceKey)===null)localStorage.setItem(workspaceKey,JSON.stringify(startup?'导入测试':''));
    },checkStartup);
    const errors = [];
    const page = await context.newPage();
    const listRequests=[];
    let releaseBackground;
    const background=new Promise(resolve=>{releaseBackground=resolve;});
    page.on('pageerror',error=>errors.push(error.message));
    await context.route('http://127.0.0.1:19876/**',async route=>{
      const request = route.request();
      const url = new URL(request.url());
      const services = Object.fromEntries(['music','tts','vc','sfx','denoise','separation','auk','lyrics','library'].map(name=>[name,{status:'ready',message:'',busy:false,pending_restart:false}]));
      let body;
      if(checkStartup&&request.method()==='GET'&&['/v1/jobs','/v1/music/workspaces','/v1/music/collections/annotations'].includes(url.pathname))await background;
      if(request.method()==='GET'&&['/v1/music/imports','/v1/music/library'].includes(url.pathname))listRequests.push(url);
      if (request.method()==='OPTIONS') body = {};
      else if (url.pathname==='/v1/music/generation-models') {
        if(request.method()==='POST'){
          body={id:generationModels.length+1,name:request.postDataJSON().name};
          generationModels.push(body);
        }else body=generationModels;
      }
      else if(url.pathname.startsWith('/v1/music/generation-models/')){
        body=generationModels.find(model=>model.id===Number(url.pathname.split('/').pop()));
        body.name=request.postDataJSON().name;
      }
      else if(url.pathname.endsWith('/generation-model')){
        const original=url.pathname.includes('/archive-0/')?null:url.pathname.includes('/archive-')?2:1;
        if(request.method()==='PUT')songModels.set(url.pathname,request.postDataJSON().model_id);
        body={models:generationModels,original_id:original,model_id:songModels.get(url.pathname)??original};
      }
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
        const range=/^bytes=(\d+)-(\d*)$/.exec(request.headers().range || '');
        const start=range ? Number(range[1]) : 0;
        const end=range?.[2] ? Math.min(Number(range[2]),editorAudio.length-1) : editorAudio.length-1;
        const headers={'Access-Control-Allow-Origin':'*','Accept-Ranges':'bytes'};
        if(range)headers['Content-Range']=`bytes ${start}-${end}/${editorAudio.length}`;
        await route.fulfill({status:range?206:200,contentType:'audio/wav',body:editorAudio.subarray(start,end+1),headers});
        return;
      }
      else if (url.pathname==='/v1/status') body = {services,current_job:null,queued:0,music_revision:musicRevision};
      else if (url.pathname==='/v1/config') body = Object.fromEntries(Object.keys(services).map(name=>[name,{}]));
      else if (request.method()==='PATCH' && /^\/v1\/music\/jobs\/[^/]+\/songs\/\d+$/.test(url.pathname)) {
        const [,id,index]=url.pathname.match(/\/jobs\/([^/]+)\/songs\/(\d+)$/);
        const job=[...jobs,...imports].find(row=>row.id===id);
        job.song_metadata??={};
        job.song_metadata[index]={...job.song_metadata[index],...request.postDataJSON()};
        musicRevision.catalog++;
        body=job;
      }
      else if (url.pathname==='/v1/jobs') body = jobs;
      else if (url.pathname==='/v1/jobs/'+batchId) body=batch;
      else if (url.pathname==='/v1/music/imports') body = imports.filter(job=>!url.searchParams.has('workspace')||job.request.source_group===url.searchParams.get('workspace'));
      else if (url.pathname.endsWith('/covers')) body={covers:[]};
      else if (url.pathname.endsWith('/language') && request.method()==='PUT') {
        body={language:request.postDataJSON().language ?? 'zh'};
      }
      else if (url.pathname.endsWith('/playback-versions/refresh') && request.method()==='POST') {
        body={default:'alt',versions:[{id:'alt',name:'Refreshed.wav'}]};
      }
      else if (url.pathname.endsWith('/playback-versions')) body={default:null,versions:[]};
      else if (url.pathname.endsWith('/lyrics-versions')) body={default:null,versions:[]};
      else if (url.pathname.startsWith('/v1/music/workspaces/')&&url.pathname.endsWith('/songs')) body=[];
      else if (url.pathname===`/v1/music/jobs/${older.id}/source`) body={title:'Song_2',job_id:batchId,audio_index:1,group:'Original workspace',created:1,duration:62,model:'YuE2',style,lyrics,available:true,url:`/v1/jobs/${batchId}/files/1`};
      else if (url.pathname==='/v1/music/jobs/archive-0/source') body=null;
      else if (url.pathname==='/v1/music/workspaces'&&request.method()==='POST'){
        const name=request.postDataJSON().name;
        if(name==='Existing'){
          await route.fulfill({status:409,json:{detail:'工作区已存在'},headers:{'Access-Control-Allow-Origin':'*'}});
          return;
        }
        workspaceNames.add(name);body={name};
      }
      else if(url.pathname==='/v1/music/workspaces'&&url.searchParams.has('summary'))body=[...workspaceNames].map(name=>({name,count:name==='导入测试'?imports.length:name===''?3:0,updated:1}));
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
    if(checkStartup){
      await page.getByRole('article',{name:'查看歌曲详情：Imported 204',exact:true}).waitFor();
      assert.ok(listRequests.length>=2&&listRequests.every(url=>url.searchParams.get('workspace')==='导入测试'));
      assert.ok(listRequests.some(url=>url.pathname.endsWith('/imports')&&url.searchParams.get('metadata_only')==='true'));
      releaseBackground();
      await page.getByRole('button',{name:'Workspaces',exact:true}).click();
      const card=page.locator('.workspace-collection-card').filter({has:page.getByRole('button',{name:'进入工作区 导入测试',exact:true})});
      await card.getByText('205 首 / 音轨',{exact:true}).waitFor();
      assert.ok(listRequests.every(url=>url.searchParams.has('workspace')),'The overview loads counts without fetching the entire library');
      const search=page.getByRole('textbox',{name:'搜索工作区',exact:true});
      await search.fill('Imported 204');
      await card.waitFor();
      assert.ok(listRequests.some(url=>!url.searchParams.has('workspace')),'Searching across workspaces can still find song titles');
      assert.deepEqual(errors,[]);
      console.log('Verified scoped startup while jobs and catalog were stalled, overview counts, and cross-workspace search.');
      return;
    }
    await page.locator('.music-song').nth(2).waitFor();
    if(process.argv.includes('--lyrics-versions')){
      const endpoint='/v1/music/jobs/'+batchId+'/songs/1/lyrics-versions';
      const current={id:'current',name:'Song_2.karaoke.json',can_restore:false};
      const history={id:'previous',name:'Song_2.karaoke_20260101_113000.json',can_restore:true};
      const incompatible={id:'other',name:'Song_2.karaoke_20251230_181501.json',can_restore:false};
      const backup={id:'backup',name:'Song_2.karaoke_20260102_103300.json',can_restore:true};
      const headers={'Access-Control-Allow-Origin':'*'};
      let versions=[],rejectRestore=true,release;
      const loaded=new Promise(resolve=>{release=resolve;});
      await page.route('**'+endpoint+'**',async route=>{
        const request=route.request(),path=new URL(request.url()).pathname;
        if(request.method()==='OPTIONS')return route.fallback();
        if(path===endpoint+'/refresh'&&request.method()==='POST')versions=[current,history,incompatible];
        else if(path===endpoint+'/default'&&request.method()==='PUT'){
          assert.deepEqual(request.postDataJSON(),{version:history.id});
          if(rejectRestore){
            rejectRestore=false;
            return route.fulfill({status:409,json:{detail:'歌词对齐已变化，请刷新后重试'},headers});
          }
          versions.splice(1,0,backup);
        }else if(path===endpoint&&request.method()==='GET')await loaded;
        else throw Error('Unexpected version request: '+request.method()+' '+path);
        await route.fulfill({json:{default:versions.length?'current':null,versions},headers});
      });
      const card=n=>page.getByRole('article',{name:'查看歌曲详情：Song_'+n,exact:true});
      const panel=page.locator('.song-details-panel');
      const list=panel.getByRole('region',{name:'歌词对齐版本',exact:true});
      const row=item=>list.locator('.song-lyrics-version').filter({hasText:item.name});
      const refresh=list.getByRole('button',{name:'刷新目录',exact:true});
      const restore=row(history).getByRole('button',{name:'设为默认',exact:true});
      await card(2).press('Enter');
      await list.getByText('正在加载…',{exact:true}).waitFor();
      assert.ok(await refresh.isDisabled());
      release();
      await list.getByText('未找到歌词对齐文件').waitFor();
      await refresh.click();
      await row(current).getByText('默认',{exact:true}).waitFor();
      await row(incompatible).getByText('不可恢复').waitFor();
      assert.equal(await list.getByRole('button',{name:'设为默认'}).count(),1);
      await row(history).getByRole('button',{name:'复制文件名 '+history.name}).click();
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),history.name);
      await restore.click();
      await list.getByRole('alert').filter({hasText:'歌词对齐已变化'}).waitFor();
      await refresh.click();
      const synced=page.waitForResponse(response=>response.url().endsWith('/v1/jobs/'+batchId)&&response.request().method()==='GET');
      await restore.click();
      await synced;
      await list.getByRole('status').filter({hasText:'已恢复 '+history.name}).waitFor();
      await row(backup).waitFor();
      assert.equal(await list.getByRole('alert').count(),0);
      assert.equal(await row(current).locator('.song-version-default').count(),1);
      versions=Array.from({length:20},(_,i)=>({...history,id:'external-'+i,name:'external-'+i+'.json'}));
      versions.unshift(current);
      musicRevision.lyrics++;
      await list.getByText('external-19.json',{exact:true}).waitFor();
      assert.ok(await list.locator('.song-version-list').evaluate(el=>el.scrollHeight>el.clientHeight&&el.scrollWidth===el.clientWidth));
      versions=[{...current,name:'Refreshed.karaoke.json'}];
      await panel.getByRole('region',{name:'播放版本',exact:true}).getByRole('button',{name:'刷新目录'}).click();
      await list.getByText('Refreshed.karaoke.json',{exact:true}).waitFor();
      await card(1).press('Enter');
      await list.getByText('未找到歌词对齐文件').waitFor();
      assert.equal(await list.locator('.song-lyrics-version').count(),0);
      assert.deepEqual(errors,[]);
      console.log('Verified lyric alignment version loading, refresh, copy, restore, backups, incompatible history, external changes and song isolation.');
      return;
    }
    if(process.argv.includes('--list-settings')){
      const query=page.getByRole('searchbox',{name:'搜索歌名、风格'});
      const overviewQuery=page.getByRole('textbox',{name:'搜索工作区'});
      const order=page.getByRole('combobox',{name:'歌曲排序'});
      const trigger=page.locator('.song-filter-dropdown summary');
      const filters=page.locator('.song-filter-popover');
      await query.fill('Song_1');
      await order.selectOption('track-desc');
      await page.locator('.workspace-back').click();
      await overviewQuery.fill('Imported 0');
      const enter=page.getByRole('button',{name:'进入工作区 导入测试',exact:true});
      await enter.click();
      assert.equal(await query.inputValue(),'Imported 0');
      await query.fill('Imported');
      await trigger.click();
      await filters.getByRole('radio',{name:'专辑',exact:true}).check();
      await filters.getByRole('combobox',{name:'歌曲语言筛选'}).selectOption('ja');
      for(const name of ['原曲','4 星','仅看有音频','歌谱','仅看收藏']){
        await filters.getByRole('button',{name,exact:true}).click();
      }
      await page.reload();
      assert.equal(await query.inputValue(),'Imported');
      assert.equal(await order.inputValue(),'track-desc');
      await trigger.click();
      assert.ok(await filters.getByRole('radio',{name:'专辑',exact:true}).isChecked());
      assert.equal(await filters.getByRole('combobox',{name:'歌曲语言筛选'}).inputValue(),'ja');
      for(const name of ['原曲','4 星','仅看有音频','歌谱','仅看收藏']){
        assert.equal(await filters.getByRole('button',{name,exact:true}).getAttribute('aria-pressed'),'true');
      }
      await filters.getByRole('button',{name:'重置筛选'}).click();
      await filters.getByRole('button',{name:'仅看有音频',exact:true}).click();
      await page.reload();
      await page.getByRole('article',{name:'查看歌曲详情：Imported 0',exact:true}).waitFor();
      assert.equal(await page.locator('.music-song').count(),1);
      await page.locator('.workspace-back').click();
      await page.reload();
      assert.equal(await overviewQuery.inputValue(),'Imported 0');
      await overviewQuery.fill('');
      await page.getByRole('button',{name:'进入工作区 未分组',exact:true}).click();
      assert.equal(await query.inputValue(),'Song_1');
      await query.fill('');
      await trigger.click();
      await filters.getByRole('button',{name:'重置筛选'}).click();
      await page.reload();
      await page.locator('.music-song').nth(2).waitFor();
      assert.equal(await query.inputValue(),'');
      assert.equal(await order.inputValue(),'track-desc');
      await trigger.click();
      assert.ok(await filters.getByRole('button',{name:'重置筛选'}).isDisabled());
      assert.deepEqual(errors,[]);
      console.log('Song filters, sort order, workspace searches, overview search, and cleared settings survived reopening.');
      return;
    }
    if(process.argv.includes('--external-updates')){
      await page.getByRole('button',{name:'Workspaces',exact:true}).click();
      await page.getByRole('button',{name:'进入工作区 导入测试',exact:true}).click();
      await page.getByRole('combobox',{name:'歌曲排序'}).selectOption('track-desc');
      const row=title=>page.getByRole('article',{name:'查看歌曲详情：'+title,exact:true});
      await row('Imported 0').press('Enter');
      const panel=page.locator('.song-details-panel');
      await row('Imported 0').getByRole('button',{name:'重命名 歌名'}).click();
      await row('Imported 0').getByLabel('歌曲序号',{exact:true}).fill('053');
      // Issue a standalone API request, bypassing the application's save and refresh handlers.
      await page.evaluate(async()=>{
        const response=await fetch('http://127.0.0.1:19876/v1/music/jobs/archive-0/songs/0',{method:'PATCH',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'Remote rename',track_number:81,song_type:'original'})});
        if(!response.ok)throw Error('Fixture update failed');
      });
      await panel.getByRole('heading',{name:'Remote rename'}).waitFor({timeout:10000});
      await panel.getByRole('button',{name:'设置歌曲类型 · 原曲'}).waitFor();
      assert.equal(await page.locator('.music-song').first().getAttribute('aria-label'),'查看歌曲详情：Remote rename');
      assert.equal(await row('Remote rename').getByLabel('歌曲序号',{exact:true}).inputValue(),'053');
      const save=page.waitForRequest(req=>req.method()==='PATCH');
      await row('Remote rename').getByRole('button',{name:'保存',exact:true}).click();
      assert.deepEqual((await save).postDataJSON(),{track_number:53});
      await row('Remote rename').getByText('053',{exact:true}).waitFor();
      assert.deepEqual(errors,[]);
      console.log('External API edits refreshed imported rows, sort order and open details, preserving an independent draft.');
      return;
    }
    if(process.argv.includes('--track-numbers')){
      const card=title=>page.getByRole('article',{name:'查看歌曲详情：'+title,exact:true});
      const edit=async(title,value,newTitle)=>{
        const row=card(title);
        await row.getByRole('button',{name:'重命名 歌名'}).click();
        await row.getByLabel('歌曲序号',{exact:true}).fill(value);
        if(newTitle)await row.getByRole('textbox',{name:'歌名',exact:true}).fill(newTitle);
        const posted=page.waitForRequest(request=>request.method()==='PATCH');
        await row.getByRole('button',{name:'保存',exact:true}).click();
        const payload=(await posted).postDataJSON();
        assert.deepEqual(payload,newTitle?{title:newTitle,track_number:Number(value)}:{track_number:Number(value)});
        await card(newTitle||title).getByText(value.padStart(3,'0'),{exact:true}).waitFor();
      };
      await edit('Song_0','10');
      await edit('Song_2','2','Second');
      const order=page.getByRole('combobox',{name:'歌曲排序'});
      const titles=page.locator('.music-song .song-title>strong');
      await order.selectOption('track-asc');
      assert.deepEqual(await titles.allTextContents(),['Song_1','Second','Song_0']);
      await order.selectOption('track-desc');
      assert.deepEqual(await titles.allTextContents(),['Song_0','Second','Song_1']);
      await card('Song_0').press('Enter');
      const panel=page.locator('.song-details-panel');
      const tag=panel.getByRole('button',{name:'设置歌曲类型 · Cover'});
      assert.ok(await tag.evaluate(el=>el.previousElementSibling.getAttribute('aria-label').startsWith('设置歌曲语言')));
      await tag.click();
      const dialog=page.getByRole('dialog',{name:'设置歌曲类型'});
      await dialog.getByRole('combobox').selectOption('original');
      await dialog.getByRole('button',{name:'保存',exact:true}).click();
      await panel.getByRole('button',{name:'设置歌曲类型 · 原曲'}).waitFor();
      await page.reload();
      await card('Song_0').getByText('010',{exact:true}).waitFor();
      await card('Song_0').press('Enter');
      await panel.getByRole('button',{name:'设置歌曲类型 · 原曲'}).waitFor();
      assert.deepEqual(errors,[]);
      console.log('Verified track-number editing, numeric sorting and editable song type after reload.');
      return;
    }
    if(process.argv.includes('--generation-models')){
      const nav=page.locator('nav');
      const panel=page.locator('.song-details-panel');
      const card=page.getByRole('article',{name:'查看歌曲详情：Imported 0',exact:true});
      const tag=panel.getByRole('button',{name:/^编辑模型 · /});
      const dialog=page.getByRole('dialog',{name:'编辑模型',exact:true});
      const model=dialog.getByRole('combobox',{name:'模型名称',exact:true});
      const save=dialog.getByRole('button',{name:'保存',exact:true});
      const created=panel.locator('.song-details-meta time');
      const duration=panel.locator('.song-details-meta .song-duration-meta');
      const languageTag=panel.getByRole('button',{name:/^设置歌曲语言 · /});
      const languageDialog=panel.getByRole('dialog',{name:'设置歌曲语言',exact:true});
      const languageSelect=languageDialog.getByRole('combobox');
      const saveLanguage=languageDialog.getByRole('button',{name:'保存',exact:true});
      const settings=page.locator('details').filter({has:page.locator('summary').getByText('生成模型',{exact:true})});
      await page.getByRole('button',{name:'Workspaces',exact:true}).click();
      await page.getByRole('button',{name:'进入工作区 导入测试',exact:true}).click();
      const selectionUrl='**/v1/music/jobs/archive-1/songs/0/generation-model';
      let releaseSelection;
      const selectionGate=new Promise(resolve=>{releaseSelection=resolve;});
      await page.route(selectionUrl,async route=>{await selectionGate;await route.fallback();});
      await page.getByRole('article',{name:'查看歌曲详情：Imported 1',exact:true}).press('Enter');
      assert.equal(await tag.innerText(),'Studio v5');
      const initialTagBounds=await tag.boundingBox();
      const selectionResponse=page.waitForResponse(response=>response.url().endsWith('/archive-1/songs/0/generation-model'));
      releaseSelection();
      await selectionResponse;
      await tag.click();
      assert.equal(await model.locator('option:checked').innerText(),'Studio v5');
      await dialog.getByRole('button',{name:'取消',exact:true}).click();
      assert.equal(await tag.innerText(),'Studio v5');
      assert.deepEqual(await tag.boundingBox(),initialTagBounds);
      await page.unroute(selectionUrl);
      await card.press('Enter');
      assert.equal(await tag.innerText(),'未设置');
      assert.equal(await dialog.count(),0);
      assert.equal(await panel.locator('.song-details-meta select').count(),0);
      assert.doesNotMatch(await panel.innerText(),/生成模型|外部导入|音频引用原文件|Imported audio/);
      const icon=tag.locator('svg');
      assert.equal(await icon.evaluate(node=>getComputedStyle(node).opacity),'0');
      const before=await created.boundingBox();
      await tag.hover();
      assert.equal(await icon.evaluate(node=>getComputedStyle(node).opacity),'1');
      assert.deepEqual(await created.boundingBox(),before);
      for(const width of [1060,1380,1780]){
        await page.setViewportSize({width,height:1000});
        const length=await duration.boundingBox(),time=await created.boundingBox(),badge=await tag.boundingBox();
        const language=await languageTag.boundingBox();
        assert.ok(length.x+length.width<=time.x && Math.abs(length.y+length.height/2-time.y-time.height/2)<2 &&
          badge.y>=time.y+time.height && badge.x+badge.width<=language.x && Math.abs(badge.y-language.y)<2,
          JSON.stringify({width,length,time,badge,language}));
      }
      await languageTag.hover();
      assert.equal(await languageDialog.count(),0);
      await languageTag.click();
      assert.ok(await saveLanguage.isDisabled());
      await languageSelect.selectOption('ja');
      await languageDialog.getByRole('button',{name:'取消',exact:true}).click();
      await languageTag.click();
      assert.equal(await languageSelect.inputValue(),'und');
      await languageSelect.selectOption('ja');
      await saveLanguage.click();
      await languageTag.filter({hasText:'日语'}).waitFor();
      await languageTag.press('Enter');
      await languageSelect.selectOption({label:'按歌词重新识别语言'});
      await saveLanguage.click();
      await languageTag.filter({hasText:'中文'}).waitFor();
      await languageTag.click();
      await page.keyboard.press('Escape');
      await languageDialog.waitFor({state:'detached'});
      assert.ok(await panel.isVisible());
      const covers=panel.getByRole('region',{name:'歌曲封面',exact:true});
      assert.doesNotMatch(await covers.innerText(),/未指定歌曲封面/);
      await covers.getByRole('button',{name:'封面说明',exact:true}).hover();
      await page.getByRole('tooltip').filter({hasText:'未指定歌曲封面'}).waitFor();
      const refresh=panel.getByRole('region',{name:'播放版本',exact:true}).getByRole('button',{name:'刷新目录',exact:true});
      assert.equal(await refresh.innerText(),'');
      assert.equal(await refresh.locator('svg').count(),1);
      await refresh.click();
      await panel.getByText('Refreshed.wav',{exact:true}).waitFor();
      await page.getByRole('tooltip').waitFor({state:'hidden'});
      await tag.hover();
      await icon.click();
      assert.equal(await model.inputValue(),'');
      assert.ok(await save.isDisabled());
      await model.selectOption({label:'Studio v5'});
      await dialog.getByRole('button',{name:'取消',exact:true}).click();
      assert.equal(await tag.innerText(),'未设置');
      assert.equal(songModels.size,0);
      await tag.press('Enter');
      await model.press('Escape');
      await dialog.waitFor({state:'detached'});
      assert.ok(await panel.isVisible());
      await tag.click();
      await model.selectOption({label:'Studio v5'});
      await save.click();
      await tag.filter({hasText:'Studio v5'}).waitFor();
      await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
      await nav.getByRole('button',{name:'应用设置'}).click();
      await settings.locator('summary').click();
      await settings.getByRole('textbox',{name:'模型名称'}).fill('妙音 Studio');
      await settings.getByRole('button',{name:'添加模型'}).click();
      await settings.getByRole('button',{name:'编辑「妙音 Studio」'}).waitFor();
      await settings.getByRole('button',{name:'编辑「Studio v5」'}).click();
      await settings.getByRole('textbox',{name:'模型名称'}).fill('Studio v5 Pro');
      await settings.getByRole('button',{name:'保存',exact:true}).click();
      await settings.getByRole('button',{name:'编辑「Studio v5 Pro」'}).waitFor();
      await nav.getByRole('button',{name:'音乐生成'}).click();
      await card.press('Enter');
      await tag.filter({hasText:'Studio v5 Pro'}).waitFor();
      await tag.click();
      assert.equal(await model.locator('option:checked').textContent(),'Studio v5 Pro');
      await model.selectOption({label:'妙音 Studio'});
      await save.click();
      await tag.filter({hasText:'妙音 Studio'}).waitFor();
      assert.deepEqual(errors,[]);
      console.log('Verified the tag row, language editing and detection, cover help, icon-only rescan, and model editing.');
      return;
    }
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
      await page.getByRole('button',{name:'进入工作区 导入测试',exact:true}).click();
      await checkCopy('Imported 204','导入测试');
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
    assert.equal(await page.locator('.music-song').filter({hasText:'Song_0'}).locator('.song-title-tag').innerText(),'000');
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
    assert.equal(await zoomSlider.inputValue(),'100','The desktop audio editor opens at maximum zoom');
    const wave=audioEditor.locator('.audio-wave-scroll'),waveCanvas=wave.locator('canvas');
    const dimensions=await wave.evaluate(node=>({view:node.clientWidth,full:node.scrollWidth,bitmap:node.querySelector('canvas').width}));
    assert.ok(Math.abs(dimensions.full/dimensions.view-100)<.02,JSON.stringify(dimensions));
    assert.equal(dimensions.bitmap,dimensions.view);
    await wave.evaluate(node=>{node.scrollLeft=(node.scrollWidth-node.clientWidth)/2;});
    await page.waitForFunction(()=>{const node=document.querySelector('.audio-wave-scroll');return node.scrollLeft>node.clientWidth;});
    const bounds=await waveCanvas.boundingBox(),viewBounds=await wave.boundingBox();
    assert.ok(Math.abs(bounds.x-viewBounds.x)<1,JSON.stringify({bounds,viewBounds}));
    await waveCanvas.click({position:{x:Math.floor(bounds.width/2),y:100}});
    const player=audioEditor.locator('audio');
    assert.ok(Math.abs(await player.evaluate(node=>node.currentTime)-10)<.02);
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
    assert.ok(await player.evaluate(node=>node.currentTime)>19.8);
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
    await lyricSection.getByRole('tabpanel').hover();
    await lyricSection.getByRole('button',{name:/^修改翻译 /}).click();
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
    assert.equal(await panel.getByRole('button',{name:/^修改翻译 /}).count(),0);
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
    await page.getByRole('button',{name:'关闭提示',exact:true}).click();
    assert.equal(deletions,1);
    assert.equal(await page.locator('.music-song').filter({hasText:'Song_1'}).count(),0);
    assert.equal(await page.locator('.music-song').filter({hasText:'Song_2'}).count(),1);
    await page.getByRole('button',{name:'Workspaces',exact:true}).click();
    await page.getByRole('button',{name:'进入工作区 导入测试',exact:true}).click();
    await page.getByRole('article',{name:'查看歌曲详情：Imported 204',exact:true}).waitFor();
    assert.equal(await page.locator('.music-song').count(),205);
    const imported = page.locator('.music-song').filter({has:page.getByText('Imported 204',{exact:true})});
    assert.equal(await page.locator('.music-song').filter({has:page.getByText('Imported 1',{exact:true})}).locator('.song-duration-meta strong').innerText(),'—');
    assert.match(await imported.innerText(),/03:09.720/);
    assert.equal(await imported.getByRole('button',{name:'播放',exact:true}).isDisabled(),true);
    assert.match(await imported.innerText(),/未找到本地音频/);
    await imported.click({position:{x:8,y:8}});
    await panel.waitFor();
    assert.equal(await panel.locator('.song-details-title').innerText(),'Imported 204');
    await panel.getByRole('button',{name:'编辑模型 · Studio v5',exact:true}).waitFor();
    assert.match(await panel.innerText(),/仅歌曲信息/);
    assert.match(await panel.innerText(),/Original style prompt/);
    assert.match(await panel.innerText(),/Original song description/);
    assert.equal(await panel.locator('.song-details-lyrics').innerText(),'[Verse]\n原始歌词');
    assert.ok((await panel.locator('time').getAttribute('datetime')).startsWith('2025-'));
    assert.equal(await panel.getByRole('button',{name:'播放',exact:true}).count(),0);
    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    await page.locator('.song-filter-dropdown summary').click();
    await page.getByRole('button',{name:'仅看有音频',exact:true}).click();
    assert.equal(await page.locator('.music-song').count(),1);
    await page.locator('.song-filter-dropdown summary').click();
    const playable=page.locator('.music-song');
    assert.equal(await playable.locator('.song-title-tag').innerText(),'000');
    assert.equal(await playable.locator('.song-duration-meta strong').innerText(),'03:09.720');
    assert.equal(await playable.getByRole('button',{name:'播放',exact:true}).isEnabled(),true);
    await playable.click({position:{x:8,y:8}});
    assert.equal(await panel.getByRole('button',{name:'播放',exact:true}).count(),0);
    await panel.getByText('未保存来源歌曲信息',{exact:true}).waitFor();
    assert.deepEqual(await panel.getByRole('heading',{name:/^(歌词|播放版本|歌词对齐版本|歌曲封面|生成描述)$/}).allTextContents(),
      ['歌词','播放版本','歌词对齐版本','歌曲封面','生成描述']);
    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    await playable.getByRole('button',{name:'更多操作',exact:true}).click();
    assert.equal(await page.getByRole('menuitem',{name:'Cover',exact:true}).isEnabled(),true);
    assert.equal(await page.getByRole('menuitem',{name:'Remix',exact:true}).isEnabled(),true);
    await page.getByRole('menuitem',{name:'Cover',exact:true}).click();
    await page.locator('.source-song strong').waitFor();
    assert.equal(await page.locator('.source-song strong').innerText(),'Imported 0');
    await page.getByRole('button',{name:'Workspaces',exact:true}).click();
    const createButton=page.locator('.music-pane-header .workspace-create-button');
    assert.equal(await createButton.getAttribute('aria-label'),'创建工作区');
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
    await page.locator('.workspace-current-line .workspace-title').filter({hasText:'New workspace'}).waitFor();
    assert.equal(await createDialog.count(),0);
    await page.getByRole('button',{name:'Workspaces',exact:true}).click();
    await page.getByRole('button',{name:'进入工作区 New workspace',exact:true}).waitFor();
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
    console.log('Built UI verified: actual 100x waveform zoom, pointer mapping and Ctrl-wheel anchoring, lyric translation tabs, add/edit/delete/retry, keyboard switching, per-song isolation, responsive details, copying, generation, deletion, all 205 imported songs, metadata-only songs, original prompt/lyrics/date/model/duration.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
