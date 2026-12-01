const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('C:/Users/capri/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

// Serve production assets and isolated fixtures entirely through Playwright.
// No request reaches the user's running library.
const dist = path.resolve(__dirname, '../dist');
const origin = 'http://127.0.0.1:19876';
async function assertSharedSelects(page){
  const controls=await page.locator('select').evaluateAll(items=>items.map(el=>({shared:el.classList.contains('ui-select'),arrow:getComputedStyle(el).backgroundImage,position:getComputedStyle(el).backgroundPosition,padding:parseFloat(getComputedStyle(el).paddingInlineEnd)})));
  assert.ok(controls.length>0);
  for(const control of controls){assert.ok(control.shared,'Native dropdowns use the shared Select');assert.notEqual(control.arrow,'none');assert.match(control.position,/8px/);assert.ok(control.padding>=32,'Text clears the arrow');}
}
async function assertSongSearchLayout(page){
  const bounds=await page.locator('.song-filter-toolbar').evaluate(toolbar=>{
    const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    return {toolbar:rect(toolbar),search:rect(toolbar.querySelector('.song-search')),filter:rect(toolbar.querySelector('.song-filter-dropdown')),order:rect(toolbar.querySelector('.song-date-order'))};
  });
  assert.ok(bounds.search.width>=180,'Search remains usable rather than collapsing to its icon');
  assert.ok(Math.abs(bounds.filter.y-bounds.order.y)<1,'Filter and sorting controls share a row');
  if(bounds.toolbar.width<=520){
    assert.ok(Math.abs(bounds.search.width-bounds.toolbar.width)<1,'A narrow workspace gives search its own full-width row');
    assert.ok(bounds.filter.y>=bounds.search.bottom+9,'Filter and sorting wrap below search');
  }else{
    assert.ok(Math.abs(bounds.search.y-bounds.order.y)<1,'A wide workspace retains the compact single row');
  }
  assert.ok(bounds.order.right<=bounds.toolbar.right+1,'Controls stay within the workspace');
}
const songs = [
  {job_id:'one',index:0,title:'晚风路过',workspace:'One More Replay',duration:125,playable:true,rating:0,favorite:false,in_album:true,position:0,language:'zh',created:20,cover_id:'song-art'},
  {job_id:'two',index:0,title:'Cute Little Problem',workspace:'One More Replay',duration:153,playable:true,rating:4,favorite:true,in_album:false,position:null,language:'en',created:10},
  {job_id:'missing',index:0,title:'暂缺音频',workspace:'One More Replay',duration:0,playable:false,rating:0,favorite:false,in_album:false,position:null},
];
const workspaces = [
  {name:'One More Replay',title:'One More Replay',description:'午后的旋律，留给下一次重播。',genre:'Pop',has_cover:false,count:3,rating:4,favorite:true,created:1,updated:20},
  {name:'国风',title:'长夜之外',description:'',genre:'Chinese Pop',has_cover:false,count:0,rating:5,favorite:false,created:2,updated:null},
];
const albums=[{...workspaces[0],count:1,rating:2},{...workspaces[1],count:0}];
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPoygj8DwAFBgJDZOIdAQAAAABJRU5ErkJggg==','base64');
const lyricLines=Array.from({length:9},(_,i)=>({text:`Original line ${i+1}`,start_ms:1000+i*2000,end_ms:2500+i*2000}));
let twoTranslations=[{language:'zh-cn',lyrics:'普通译文一\n普通译文二'},{language:'ja',lyrics:'日本語の一行目\n日本語の二行目'}];
const audio=Buffer.alloc(44+125*8000*2);
audio.write('RIFF');audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);audio.write('data',36);audio.writeUInt32LE(audio.length-44,40);

(async()=>{
  const browser=await chromium.launch();
  try{
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await context.addInitScript(()=>{
      // A legacy global preference and a removed per-song version must not hide available translations.
      localStorage.setItem('local-ai-mobile-translation','ja-x-furigana');
      if(!localStorage.getItem('local-ai-mobile-translation:one:0'))localStorage.setItem('local-ai-mobile-translation:one:0','removed-version');
    });
    const page=await context.newPage();
    const errors=[];
    const played=[];
    let playbackCount=0;
    page.on('pageerror',e=>errors.push(e.message));
    await context.route(origin+'/**',async route=>{
      const request=route.request();
      const url=new URL(request.url());
      if(url.pathname.startsWith('/mobile/api/')){
        assert.equal(request.headers().authorization,'Bearer fixture-access');
        if(url.pathname==='/mobile/api/library')return route.fulfill({json:{workspaces,albums,songs}});
        const song=songs.find(s=>url.pathname.includes('/songs/'+s.job_id+'/'));
        assert.ok(song);
        if(url.pathname.endsWith('/cover'))return route.fulfill({contentType:'image/png',body:png});
        if(url.pathname.endsWith('/lyrics'))return route.fulfill({json:song.job_id==='one'?{lyrics:lyricLines.map(l=>l.text).join('\n'),lines:lyricLines,translations:[{language:'zh-cn',lyrics:lyricLines.map((_,i)=>`中文译文 ${i+1}`).join('\n')},{language:'ja',lyrics:'行数が異なる翻訳'}]}:{lyrics:'Plain first line\nPlain second line',lines:[],translations:twoTranslations}});
        if(url.pathname.endsWith('/annotation')){Object.assign(song,request.postDataJSON());return route.fulfill({json:{rating:song.rating,favorite:song.favorite}});}
        if(url.pathname.endsWith('/playback')){playbackCount++;return route.fulfill({json:{url:'/mobile/stream/fixture-'+playbackCount}});}
        if(url.pathname.endsWith('/played')){played.push(song.job_id);return route.fulfill({json:{played_indices:[0]}});}
        throw new Error('Unexpected API: '+url.pathname);
      }
      if(url.pathname.startsWith('/mobile/stream/fixture')){
        const range=/bytes=(\d+)-(\d*)/.exec(request.headers().range||'');
        if(range){const start=Number(range[1]),end=Math.min(range[2]?Number(range[2]):audio.length-1,audio.length-1);return route.fulfill({status:206,contentType:'audio/wav',headers:{'Content-Range':`bytes ${start}-${end}/${audio.length}`,'Accept-Ranges':'bytes'},body:audio.subarray(start,end+1)});}
        return route.fulfill({contentType:'audio/wav',headers:{'Accept-Ranges':'bytes'},body:audio});
      }
      const relative=url.pathname==='/mobile/'?'/mobile.html':url.pathname.replace(/^\/mobile/,'');
      const target=path.resolve(dist,'.'+relative);
      assert.ok(target.startsWith(dist+path.sep));
      if(!fs.existsSync(target))return route.fulfill({status:404});
      return route.fulfill({contentType:{'.html':'text/html','.js':'application/javascript','.css':'text/css'}[path.extname(target)]||'application/octet-stream',body:fs.readFileSync(target)});
    });
    await page.goto(origin+'/mobile/#access=fixture-access');
    await page.locator('.mobile-album').nth(1).waitFor();
    assert.equal(new URL(page.url()).hash,'');
    assert.equal(await page.evaluate(()=>localStorage.getItem('local-ai-mobile-token')),'fixture-access');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await page.getByRole('combobox',{name:'歌曲排序'}).inputValue(),'rating-high');
    await assertSharedSelects(page);
    assert.equal(await page.locator('.mobile-album h2').first().innerText(),'国风');
    await page.getByRole('combobox',{name:'歌曲排序'}).selectOption('rating-low');
    assert.equal(await page.locator('.mobile-album h2').first().innerText(),'One More Replay');
    await page.getByRole('combobox',{name:'歌曲排序'}).selectOption('newest');
    assert.equal(await page.getByRole('combobox',{name:'歌曲排序'}).locator('option:checked').innerText(),'更新日期：最新在前');
    assert.equal(await page.locator('.mobile-album h2').first().innerText(),'One More Replay','Workspace date ordering uses latest song date, not workspace creation');
    await page.getByRole('combobox',{name:'歌曲排序'}).selectOption('oldest');
    assert.equal(await page.locator('.mobile-album h2').first().innerText(),'国风');
    await page.getByRole('combobox',{name:'歌曲排序'}).selectOption('rating-high');
    await page.getByRole('button',{name:'进入工作区 One More Replay',exact:true}).click();
    await page.locator('.mobile-song').nth(2).waitFor();
    await page.getByRole('combobox',{name:'歌曲语言筛选'}).selectOption('en');
    assert.equal(await page.locator('.mobile-song').count(),1);
    assert.match(await page.locator('.mobile-song h2').innerText(),/Cute/);
    await page.getByRole('combobox',{name:'歌曲语言筛选'}).selectOption('*');
    await page.getByRole('combobox',{name:'歌曲排序'}).selectOption('oldest');
    assert.equal(await page.locator('.mobile-song h2').first().innerText(),'暂缺音频');
    await page.getByRole('combobox',{name:'歌曲排序'}).selectOption('newest');
    const first=page.locator('.mobile-song').first();
    await first.getByRole('button',{name:'评为 5 星',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.mobile-song .mobile-stars button:last-child')?.getAttribute('aria-pressed')==='true');
    assert.equal(songs[0].rating,5);
    await first.getByRole('button',{name:'收藏 晚风路过',exact:true}).click();
    await first.getByRole('button',{name:'取消收藏 晚风路过',exact:true}).waitFor();
    assert.equal(songs[0].favorite,true);
    assert.equal(await page.getByRole('button',{name:'播放 暂缺音频',exact:true}).isDisabled(),true);
    await page.getByRole('navigation',{name:'音乐库导航'}).getByRole('button',{name:'专辑',exact:true}).click();
    await page.getByRole('button',{name:'进入专辑 One More Replay',exact:true}).click();
    assert.equal(await page.locator('.mobile-song').count(),1);
    await first.getByRole('button',{name:'清除评分',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('.mobile-song .mobile-stars button[aria-pressed=true]').length===0);
    await page.getByRole('navigation',{name:'音乐库导航'}).getByRole('button',{name:'工作区',exact:true}).click();
    await page.getByRole('button',{name:'进入工作区 One More Replay',exact:true}).click();
    await page.getByRole('button',{name:'播放 晚风路过',exact:true}).click();
    await page.waitForFunction(()=>!!document.querySelector('audio').currentSrc);
    await page.waitForFunction(()=>!document.querySelector('audio').paused);
    await page.waitForFunction(()=>document.querySelector('audio').currentTime>.03);
    assert.equal(playbackCount,1);
    await page.evaluate(()=>document.querySelector('audio').pause());
    await page.getByRole('button',{name:'显示歌词',exact:true}).click();
    const lyricPanel=page.getByRole('region',{name:'歌曲歌词',exact:true});
    await lyricPanel.locator('.mobile-lyric-line').nth(8).waitFor();
    assert.equal(await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).inputValue(),'zh-cn');
    assert.equal(await lyricPanel.getByText('NOW PLAYING',{exact:true}).count(),0);
    assert.equal(await lyricPanel.getByText('One More Replay',{exact:true}).count(),1);
    assert.equal(await page.locator('.mobile-player').getByText('One More Replay',{exact:true}).count(),0);
    assert.equal(await lyricPanel.locator('.mobile-lyrics-record-info h2').evaluate(node=>getComputedStyle(node).textAlign),'center');
    assert.equal(await lyricPanel.getByRole('button',{name:/收藏当前歌曲/}).count(),0);
    const player=page.getByRole('region',{name:'正在播放',exact:true});
    await player.getByRole('button',{name:'取消收藏当前歌曲',exact:true}).click();
    await player.getByRole('button',{name:'收藏当前歌曲',exact:true}).waitFor();
    assert.equal(songs[0].favorite,false);
    await player.getByRole('button',{name:'收藏当前歌曲',exact:true}).click();
    await player.getByRole('button',{name:'取消收藏当前歌曲',exact:true}).waitFor();
    assert.equal(songs[0].favorite,true);
    assert.equal(await lyricPanel.locator('option').filter({hasText:'仅原文'}).count(),0);
    await page.evaluate(()=>{const a=document.querySelector('audio');a.currentTime=1.2;a.dispatchEvent(new Event('timeupdate'));});
    await page.waitForFunction(()=>document.querySelector('.mobile-lyric-line.active>span')?.textContent==='Original line 1',{},{timeout:5000}).catch(async error=>{console.error(await page.evaluate(()=>({time:document.querySelector('audio').currentTime,duration:document.querySelector('audio').duration,ready:document.querySelector('audio').readyState,active:document.querySelector('.mobile-lyric-line.active')?.textContent})));throw error;});
    assert.equal(await lyricPanel.locator('.mobile-lyric-line.active>small').innerText(),'中文译文 1');
    await lyricPanel.getByRole('button',{name:'跳转到歌词：Original line 7',exact:true}).click();
    assert.ok(Math.abs(await page.locator('audio').evaluate(a=>a.currentTime)-13)<.2);
    await lyricPanel.locator('.mobile-lyrics-scroll').dispatchEvent('touchstart');
    await lyricPanel.getByRole('button',{name:'回到当前歌词',exact:true}).click();
    await lyricPanel.getByRole('button',{name:'跟随播放',exact:true}).waitFor();
    await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).selectOption('ja');
    await lyricPanel.getByText('译文行数与原文不同，已在原文下方单独显示。').waitFor();
    assert.equal(await lyricPanel.locator('.mobile-lyric-line>small').count(),0);
    await lyricPanel.getByRole('button',{name:'收起歌词',exact:true}).click();
    await page.getByRole('button',{name:'显示歌词',exact:true}).click();
    await lyricPanel.locator('.mobile-lyric-line').first().waitFor();
    assert.equal(await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).inputValue(),'ja');
    await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).selectOption('zh-cn');
    await page.waitForFunction(()=>{const box=document.querySelector('.mobile-lyrics-scroll')?.getBoundingClientRect(),line=document.querySelector('.mobile-lyric-line.active')?.getBoundingClientRect();return box&&line&&line.top>=box.top&&line.bottom<=box.bottom+1;});
    if(process.env.MUSIC_UI_SCREENSHOTS){fs.mkdirSync(process.env.MUSIC_UI_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'lyrics-portrait.png')});}
    await page.setViewportSize({width:844,height:390});
    const landscape=await lyricPanel.evaluate(panel=>{const art=panel.querySelector('.mobile-lyrics-record').getBoundingClientRect();const reading=panel.querySelector('.mobile-lyrics-reading').getBoundingClientRect();return {left:art.right,right:reading.left,height:panel.querySelector('.mobile-lyrics-scroll').clientHeight};});
    assert.ok(landscape.left<landscape.right&&landscape.height>30,JSON.stringify(landscape));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.waitForFunction(()=>{const box=document.querySelector('.mobile-lyrics-scroll')?.getBoundingClientRect(),line=document.querySelector('.mobile-lyric-line.active')?.getBoundingClientRect();return box&&line&&line.top>=box.top&&line.bottom<=box.bottom+1;});
    if(process.env.MUSIC_UI_SCREENSHOTS)await page.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'lyrics-landscape.png')});
    await page.setViewportSize({width:320,height:640});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.setViewportSize({width:390,height:844});
    await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).selectOption('ja');
    await page.getByRole('button',{name:'下一首',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.mobile-now strong')?.textContent==='Cute Little Problem');
    await lyricPanel.locator('.mobile-lyric-line').first().waitFor();
    assert.equal(await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).inputValue(),'zh-cn');
    assert.equal(await lyricPanel.getByText(/暂无歌词时间轴|本曲暂无.*译文/).count(),0);
    assert.equal(await lyricPanel.locator('.mobile-lyric-line.active').count(),0);
    assert.equal(await lyricPanel.locator('.mobile-lyric-line>small').first().innerText(),'普通译文一');
    await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).selectOption('zh-cn');
    await page.getByRole('button',{name:'上一首',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.mobile-now strong')?.textContent==='晚风路过');
    await lyricPanel.locator('.mobile-lyric-line').first().waitFor();
    assert.equal(await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).inputValue(),'ja');
    await page.getByRole('button',{name:'下一首',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.mobile-now strong')?.textContent==='Cute Little Problem');
    await lyricPanel.locator('.mobile-lyric-line').first().waitFor();
    assert.equal(await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).inputValue(),'zh-cn');
    const savedTranslations=twoTranslations;twoTranslations=[];
    await lyricPanel.getByRole('button',{name:'收起歌词',exact:true}).click();
    await page.getByRole('button',{name:'显示歌词',exact:true}).click();
    await lyricPanel.locator('.mobile-lyric-line').first().waitFor();
    assert.deepEqual(await lyricPanel.locator('option').allTextContents(),['仅原文']);
    twoTranslations=savedTranslations;
    await lyricPanel.getByRole('button',{name:'收起歌词',exact:true}).click();
    await page.getByRole('button',{name:'显示歌词',exact:true}).click();
    await lyricPanel.locator('.mobile-lyric-line').first().waitFor();
    assert.equal(await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).inputValue(),'zh-cn');
    await page.waitForFunction(()=>!document.querySelector('audio').paused);
    const requestsBeforeNavigation=playbackCount;
    await lyricPanel.getByRole('button',{name:'查看工作区歌曲：One More Replay',exact:true}).click();
    await page.locator('.mobile-song').nth(2).waitFor();
    assert.equal(await lyricPanel.count(),0);
    assert.equal(await page.locator('h1').innerText(),'One More Replay');
    assert.equal(await page.locator('audio').evaluate(a=>a.paused),false);
    assert.equal(playbackCount,requestsBeforeNavigation);
    await page.getByRole('button',{name:'我的收藏',exact:true}).click();
    assert.equal(await page.locator('.mobile-song').count(),2);
    await page.getByRole('searchbox',{name:'搜索',exact:true}).fill('晚风');
    assert.equal(await page.locator('.mobile-song').count(),1);
    await page.getByRole('combobox',{name:'歌曲排序'}).selectOption('rating-low');
    await page.locator('audio').evaluate(a=>{a.pause();a.currentTime=47.25;});
    await page.waitForFunction(()=>Math.abs(document.querySelector('audio').currentTime-47.25)<.1);
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    const oldStream=await page.locator('audio').getAttribute('src');
    const beforeRestore=playbackCount;
    await page.reload();
    await page.locator('.mobile-song').first().waitFor();
    assert.equal(await page.locator('h1').innerText(),'我的收藏');
    assert.equal(await page.getByRole('searchbox',{name:'搜索'}).inputValue(),'晚风');
    assert.equal(await page.getByRole('combobox',{name:'歌曲排序'}).inputValue(),'rating-low');
    await page.waitForFunction(()=>Math.abs(document.querySelector('audio').currentTime-47.25)<.2);
    assert.equal(await page.locator('audio').evaluate(a=>a.paused),true);
    assert.notEqual(await page.locator('audio').getAttribute('src'),oldStream);
    assert.equal(playbackCount,beforeRestore+1);
    await page.getByRole('searchbox',{name:'搜索'}).fill('');
    await page.getByRole('button',{name:'播放 Cute Little Problem',exact:true}).click();
    await page.getByRole('button',{name:'显示歌词',exact:true}).click();
    await lyricPanel.locator('.mobile-lyric-line').first().waitFor();
    await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).selectOption('ja');
    await page.locator('audio').evaluate(a=>{a.pause();a.currentTime=54.5;});
    await page.waitForFunction(()=>Math.abs(document.querySelector('audio').currentTime-54.5)<.1);
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    await page.reload();
    await lyricPanel.locator('.mobile-lyric-line').first().waitFor();
    assert.equal(await lyricPanel.getByRole('combobox',{name:'歌词翻译'}).inputValue(),'ja');
    await page.waitForFunction(()=>Math.abs(document.querySelector('audio').currentTime-54.5)<.2);
    assert.equal(await page.locator('audio').evaluate(a=>a.paused),true);
    await lyricPanel.getByRole('button',{name:'收起歌词',exact:true}).click();
    const favoriteTypes=page.getByLabel('收藏类型');
    await favoriteTypes.getByRole('button',{name:'工作区',exact:true}).click();
    assert.equal(await page.locator('.mobile-album').count(),1);
    await page.getByRole('button',{name:'进入工作区 One More Replay',exact:true}).click();
    assert.equal(await page.locator('.mobile-song').count(),3);
    await page.getByRole('button',{name:'返回工作区列表',exact:true}).click();
    await favoriteTypes.getByRole('button',{name:'专辑',exact:true}).click();
    assert.equal(await page.locator('.mobile-album').count(),1);
    await page.getByRole('button',{name:'进入专辑 One More Replay',exact:true}).click();
    assert.equal(await page.locator('.mobile-song').count(),1);
    await page.reload();
    await page.locator('.mobile-song').first().waitFor();
    assert.equal(await page.locator('.mobile-song').count(),1);
    assert.equal(await page.getByRole('combobox',{name:'歌曲排序'}).inputValue(),'rating-low');
    await page.setViewportSize({width:320,height:640});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    songs[1].playable=false;
    await page.reload();
    await page.locator('.mobile-song').first().waitFor();
    assert.equal(await page.locator('.mobile-player').isVisible(),false);
    assert.deepEqual(errors,[]);
    assert.ok(played.includes('one'));
    console.log('Mobile UI passed: player layout, workspace navigation without playback interruption, footer favorites, per-song translation memory/default/fallback, portrait/landscape lyrics and existing library actions.');
    const desktop=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']});
    const desktopJobs=[1,2].map(n=>({id:'cover-'+n,service:'music',status:'succeeded',created:n,error:null,request:{title:'Cover '+n,count:1},song_metadata:{'0':{title:'Cover '+n,group:'Album',notes:''}},song_languages:{'0':n===1?'ja':'en'},result:{files:[{title:'Cover '+n,path:'fixture.wav',url:`/v1/jobs/cover-${n}/files/0`,duration:125}]}}));
    let coverRows=[],selectedCover=null;
    const collectionMarks=new Map();
    const coverState=()=>({covers:coverRows.map(r=>({...r,is_selected:r.id===selectedCover})),selected_id:selectedCover,album_cover:'data:image/png;base64,'+png.toString('base64'),effective_source:selectedCover?'song':'album'});
    let accessToken='phone-first';
    let resetCount=0;
    await desktop.addInitScript(()=>{
      localStorage.setItem('local-ai-ui-language','zh-CN');
      localStorage.setItem('local-ai-draft-v1:main.tsx:page','"music"');
      localStorage.setItem('local-ai-draft-v1:main.tsx:musicWorkspace','null');
      sessionStorage.setItem('local-ai-token','admin-fixture');
    });
    await desktop.route(origin+'/**',async route=>{
      const url=new URL(route.request().url());
      const services=Object.fromEntries(['music','tts','vc','sfx','denoise','separation','auk','lyrics','asr','library'].map(name=>[name,{status:'ready',message:'',busy:false,pending_restart:false}]));
      let json={};
      if(url.pathname==='/fixture-desktop-audio'){
        const range=/bytes=(\d+)-(\d*)/.exec(route.request().headers().range||'');
        if(range){const start=Number(range[1]),end=Math.min(range[2]?Number(range[2]):audio.length-1,audio.length-1);return route.fulfill({status:206,contentType:'audio/wav',headers:{'Content-Range':`bytes ${start}-${end}/${audio.length}`,'Accept-Ranges':'bytes','Access-Control-Allow-Origin':'*'},body:audio.subarray(start,end+1)});}
        return route.fulfill({contentType:'audio/wav',headers:{'Accept-Ranges':'bytes','Access-Control-Allow-Origin':'*'},body:audio});
      }
      const coverBase='/v1/music/jobs/cover-1/songs/0/covers';
      if(url.pathname===coverBase){
        if(route.request().method()==='POST'){const value=route.request().postDataJSON();const id='version-'+(coverRows.length+1);coverRows.push({id,name:value.name,created:coverRows.length,url:coverBase+'/'+id});}
        json=coverState();
      }else if(url.pathname===coverBase+'/selection'){selectedCover=route.request().postDataJSON().cover_id;json=coverState();}
      else if(url.pathname.startsWith(coverBase+'/')){
        if(route.request().method()==='DELETE'){const id=url.pathname.split('/').pop();coverRows=coverRows.filter(r=>r.id!==id);if(selectedCover===id)selectedCover=null;json=coverState();}
        else json={cover:'data:image/png;base64,'+png.toString('base64')};
      }else if(url.pathname==='/v1/music/jobs/cover-1/songs/0/language'){
        const language=route.request().postDataJSON().language||'ja';desktopJobs[0].song_languages['0']=language;json={language,source:'manual'};
      }else if(url.pathname.endsWith('/lyric-translations'))json={translations:[]};
      else if(url.pathname==='/v1/music/workspaces/Album/songs')json=[{job_id:'cover-1',song_index:0,title:'Cover 1',position:0,is_lead:false}];
      else if(url.pathname==='/v1/music/albums')json=[{name:'Album',title:'Album release',count:1,created:1},{name:'Other',title:'Other release',count:0,created:2}];
      else if(url.pathname==='/v1/music/collections/annotations')json={annotations:[...collectionMarks.values()]};
      else if(url.pathname.includes('/v1/music/collections/')){const kind=url.pathname.split('/')[4],value=route.request().postDataJSON();const key=kind+':'+value.name;const prior=collectionMarks.get(key)||{kind,name:value.name,rating:0,favorite:false};const next={...prior,...value};collectionMarks.set(key,next);json={rating:next.rating,favorite:next.favorite};}
      else if(['/v1/music/mobile-access','/v1/music/mobile-access/reset'].includes(url.pathname)){if(url.pathname.endsWith('/reset')){resetCount++;accessToken='phone-reset';}json={token:accessToken,urls:['http://192.168.1.10:19876/mobile/'],local_url:origin+'/mobile/'};}
      else if(url.pathname==='/v1/music/mobile-access/qr'){
        const value=route.request().postDataJSON();
        if(!value.url.endsWith('/mobile/'))return route.fulfill({status:422,json:{detail:'请输入以 /mobile/ 结尾的手机访问地址'},headers:{'Access-Control-Allow-Origin':'*'}});
        json={url:value.url+'#access='+accessToken,matrix:[[false,false,false],[false,true,false],[false,false,false]]};
      }else if(url.pathname==='/v1/status')json={services,current_job:null,queued:0};
      else if(url.pathname==='/v1/playback')json={url:'/fixture-desktop-audio'};
      else if(url.pathname==='/v1/jobs/cover-1')json=desktopJobs[0];
      else if(url.pathname==='/v1/music/jobs/cover-1/songs/0/played')json={played_indices:[0]};
      else if(url.pathname==='/v1/music/jobs/cover-1/songs/0/lyrics')json={job:{id:'desktop-alignment',service:'lyrics',status:'succeeded',result:{files:[],karaoke:{duration_ms:125000,lines:lyricLines.map(line=>({...line,words:[{text:line.text,start_ms:line.start_ms,end_ms:line.end_ms}]}))}}}};
      else if(url.pathname==='/v1/config')json=Object.fromEntries(Object.keys(services).map(name=>[name,{}]));
      else if(url.pathname==='/v1/jobs'||url.pathname==='/v1/music/library')json=desktopJobs;
      else if(url.pathname==='/v1/music/workspaces')json=['Album','Other'];
      else if(['/v1/music/imports','/v1/voices'].includes(url.pathname))json=[];
      else if(url.pathname==='/v1/music/lora-options')json={providers:[],directory:'',directory_exists:true,files:[]};
      return route.fulfill({json,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}});
    });
    const desktopOrigin='http://127.0.0.1:1420';
    await desktop.route(desktopOrigin+'/**',async route=>{
      const url=new URL(route.request().url());
      const target=path.resolve(dist,'.'+(url.pathname==='/'?'/index.html':url.pathname));
      assert.ok(target.startsWith(dist+path.sep));
      if(!fs.existsSync(target))return route.fulfill({status:404});
      return route.fulfill({contentType:{'.html':'text/html','.js':'application/javascript','.css':'text/css'}[path.extname(target)]||'application/octet-stream',body:fs.readFileSync(target)});
    });
    const desktopPage=await desktop.newPage();
    desktopPage.on('pageerror',e=>errors.push(e.message));
    await desktopPage.goto(desktopOrigin);
    const phoneEntry=desktopPage.locator('header').getByRole('button',{name:'手机访问',exact:true});
    const phoneBounds=await phoneEntry.boundingBox();
    const configBounds=await desktopPage.locator('header').getByRole('button',{name:'配置',exact:true}).boundingBox();
    assert.ok(phoneBounds.x+phoneBounds.width<=configBounds.x,'Phone entry sits to the left of configuration in the app header');
    assert.equal(await desktopPage.locator('.music-song-panel').getByRole('button',{name:'手机访问',exact:true}).count(),0);
    await phoneEntry.click();
    const dialog=desktopPage.getByRole('dialog',{name:'手机访问',exact:true});
    await dialog.getByRole('img',{name:'扫码打开手机音乐库'}).waitFor();
    const copyIcon=await dialog.getByRole('button',{name:'复制访问链接',exact:true}).locator('svg').boundingBox();
    const qrBounds=await dialog.getByRole('img',{name:'扫码打开手机音乐库'}).boundingBox();
    assert.equal(copyIcon.width,15);assert.equal(copyIcon.height,15);
    assert.equal(qrBounds.width,250,'QR sizing does not leak to button icons');
    if(process.env.MUSIC_UI_SCREENSHOTS)await desktopPage.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'desktop-phone-access.png'),animations:'disabled'});
    await dialog.getByRole('button',{name:'复制访问链接',exact:true}).click();
    await dialog.getByRole('button',{name:'已复制',exact:true}).waitFor();
    assert.equal(await desktopPage.evaluate(()=>navigator.clipboard.readText()),'http://192.168.1.10:19876/mobile/#access=phone-first');
    await dialog.getByRole('button',{name:'重置访问链接',exact:true}).click();
    await dialog.getByRole('img',{name:'扫码打开手机音乐库'}).waitFor();
    assert.equal(resetCount,1);
    await dialog.getByRole('button',{name:'复制访问链接',exact:true}).click();
    assert.match(await desktopPage.evaluate(()=>navigator.clipboard.readText()),/#access=phone-reset$/);
    await dialog.getByRole('textbox',{name:'手机访问地址'}).fill('invalid');
    await dialog.getByRole('alert').waitFor();
    assert.equal(await dialog.getByRole('img').count(),0);
    await dialog.getByRole('button',{name:'关闭',exact:true}).last().click();
    assert.equal(await desktopPage.getByRole('dialog').count(),0);
    const workspaceCard=desktopPage.locator('.workspace-collection-card').filter({has:desktopPage.getByRole('button',{name:'进入工作区 Album',exact:true})});
    await workspaceCard.waitFor();
    await assertSharedSelects(desktopPage);
    const assertCollectionLayout=async()=>{
      const bounds=await workspaceCard.evaluate(card=>{
        const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
        const panel=card.closest('.music-song-panel');
        return {card:rect(card),count:rect(card.querySelector('.workspace-card-meta>small')),marks:rect(card.querySelector('.collection-marks')),tabs:rect(panel.querySelector('.collection-header-tabs')),tools:rect(panel.querySelector('.collection-list-tools')),search:rect(panel.querySelector('.workspace-search')),panel:rect(panel)};
      });
      assert.ok(Math.abs((bounds.count.y+bounds.count.height/2)-(bounds.marks.y+bounds.marks.height/2))<2,'Count and collection actions share one row');
      assert.ok(bounds.count.right<bounds.marks.x,'Count and actions do not overlap');
      assert.ok(Math.abs(bounds.card.right-bounds.marks.right-12)<2,'Collection actions align to the right of the card');
      assert.ok(bounds.tabs.x-bounds.panel.x>=24,'Collection tabs have an inset');
      assert.ok(Math.abs(bounds.tabs.x-bounds.search.x)<2,'Tabs align with search');
      assert.ok(Math.abs(bounds.tools.x-bounds.search.x)<2,'Favorite and sorting controls align with search');
    };
    await assertCollectionLayout();
    await desktopPage.setViewportSize({width:1100,height:900});
    await assertCollectionLayout();
    await desktopPage.setViewportSize({width:1440,height:1000});
    await workspaceCard.locator('.workspace-row').hover();
    const countUncovered=await workspaceCard.locator('.workspace-card-meta>small').evaluate(count=>{
      const before=count.style.pointerEvents;count.style.pointerEvents='auto';
      const rect=count.getBoundingClientRect(),top=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
      count.style.pointerEvents=before;
      return top===count;
    });
    assert.equal(countUncovered,true,'The hover surface must not cover the song count');
    if(process.env.MUSIC_UI_SCREENSHOTS)await desktopPage.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'desktop-collections.png'),animations:'disabled'});
    await workspaceCard.getByRole('button',{name:'收藏工作区 Album',exact:true}).click();
    await workspaceCard.getByRole('button',{name:'取消收藏工作区 Album',exact:true}).waitFor();
    await workspaceCard.getByRole('button',{name:'工作区 Album评为 5 星',exact:true}).click();
    await workspaceCard.getByRole('button',{name:'取消工作区 Album评分',exact:true}).waitFor();
    assert.equal(collectionMarks.get('workspace:Album').rating,5);
    assert.equal(collectionMarks.get('workspace:Album').favorite,true);
    await desktopPage.getByRole('button',{name:'仅看收藏',exact:true}).click();
    assert.equal(await desktopPage.locator('.workspace-collection-card').count(),1);
    await desktopPage.getByRole('button',{name:'仅看收藏',exact:true}).click();
    const collectionTabs=desktopPage.getByRole('tablist',{name:'工作区与专辑'});
    assert.equal(await desktopPage.locator('.music-collection-controls [role=tablist]').count(),0);
    assert.equal(await desktopPage.locator('.collection-tabs').count(),0);
    await collectionTabs.getByRole('tab',{name:'专辑',exact:true}).click();
    await collectionTabs.getByRole('tab',{name:'专辑',exact:true}).press('ArrowLeft');
    assert.equal(await collectionTabs.getByRole('tab',{name:'Workspaces',exact:true}).getAttribute('aria-selected'),'true');
    await collectionTabs.getByRole('tab',{name:'Workspaces',exact:true}).press('ArrowRight');
    assert.equal(await collectionTabs.getByRole('tab',{name:'专辑',exact:true}).getAttribute('aria-selected'),'true');
    const albumCard=desktopPage.locator('.workspace-collection-card').filter({has:desktopPage.getByRole('button',{name:'进入专辑 Album release',exact:true})});
    await albumCard.getByRole('button',{name:'收藏专辑 Album release',exact:true}).click();
    await albumCard.getByRole('button',{name:'取消收藏专辑 Album release',exact:true}).waitFor();
    await albumCard.getByRole('button',{name:'专辑 Album release评为 2 星',exact:true}).click();
    await albumCard.getByRole('button',{name:'取消专辑 Album release评分',exact:true}).waitFor();
    assert.equal(collectionMarks.get('album:Album').rating,2);
    assert.equal(collectionMarks.get('workspace:Album').rating,5);
    assert.equal(desktopJobs[0].song_annotations,undefined);
    const otherAlbum=desktopPage.locator('.workspace-collection-card').filter({has:desktopPage.getByRole('button',{name:'进入专辑 Other release',exact:true})});
    await otherAlbum.getByRole('button',{name:'专辑 Other release评为 5 星',exact:true}).click();
    await otherAlbum.getByRole('button',{name:'取消专辑 Other release评分',exact:true}).waitFor();
    assert.equal(await desktopPage.locator('.workspace-card-title').first().innerText(),'Other release');
    await desktopPage.getByRole('combobox',{name:'工作区或专辑排序'}).selectOption('rating-low');
    assert.equal(await desktopPage.locator('.workspace-card-title').first().innerText(),'Album release');
    await desktopPage.getByRole('combobox',{name:'工作区或专辑排序'}).selectOption('name-desc');
    assert.equal(await desktopPage.locator('.workspace-card-title').first().innerText(),'Other release');
    await desktopPage.getByRole('button',{name:'进入专辑 Album release',exact:true}).click();
    await desktopPage.locator('.music-song').first().waitFor();
    assert.equal(await desktopPage.locator('.music-song').count(),1);
    assert.equal(await desktopPage.locator('.music-song .song-title>strong').innerText(),'Cover 1');
    assert.equal(await collectionTabs.count(),0,'Song lists have no duplicate collection tabs');
    await desktopPage.locator('.song-filter-dropdown summary').click();
    assert.equal(await desktopPage.getByRole('radio',{name:'专辑',exact:true}).isChecked(),true,'Album entry keeps album membership scope');
    await desktopPage.locator('.song-filter-dropdown summary').click();
    await desktopPage.getByRole('button',{name:'取消专辑 Album release评分',exact:true}).click();
    await desktopPage.getByRole('button',{name:'专辑 Album release评为 2 星',exact:true}).waitFor();
    await desktopPage.getByRole('button',{name:'取消收藏专辑 Album release',exact:true}).click();
    await desktopPage.getByRole('button',{name:'收藏专辑 Album release',exact:true}).waitFor();
    assert.equal(collectionMarks.get('album:Album').rating,0);
    assert.equal(collectionMarks.get('album:Album').favorite,false);
    await desktopPage.locator('.workspace-back').click();
    await collectionTabs.getByRole('tab',{name:'Workspaces',exact:true}).click();
    await desktopPage.getByRole('button',{name:'进入工作区 Album',exact:true}).click();
    await desktopPage.locator('.music-song').nth(1).waitFor();
    assert.equal(await collectionTabs.count(),0);
    assert.equal(await desktopPage.locator('.collection-tabs').count(),0);
    await desktopPage.getByRole('searchbox',{name:'搜索歌名、风格'}).fill('Cover');
    await desktopPage.locator('.song-filter-dropdown summary').click();
    assert.equal(await desktopPage.getByRole('radio',{name:'工作区',exact:true}).isChecked(),true,'Workspace is the default song scope');
    await desktopPage.getByRole('radio',{name:'专辑',exact:true}).check();
    await desktopPage.waitForFunction(()=>document.querySelectorAll('.music-song').length===1);
    assert.equal(await desktopPage.locator('.music-song .song-title>strong').innerText(),'Cover 1');
    assert.equal(await desktopPage.getByRole('searchbox',{name:'搜索歌名、风格'}).inputValue(),'Cover','Scope switching keeps the current search');
    if(process.env.MUSIC_UI_SCREENSHOTS)await desktopPage.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'desktop-song-scope.png'),animations:'disabled'});
    await desktopPage.getByRole('button',{name:'重置筛选',exact:true}).click();
    assert.equal(await desktopPage.getByRole('radio',{name:'工作区',exact:true}).isChecked(),true,'Reset restores workspace scope');
    await desktopPage.waitForFunction(()=>document.querySelectorAll('.music-song').length===2);
    await desktopPage.locator('.song-filter-dropdown summary').click();
    await desktopPage.getByRole('searchbox',{name:'搜索歌名、风格'}).fill('');
    await assertSongSearchLayout(desktopPage);
    await desktopPage.setViewportSize({width:1100,height:900});
    await assertSongSearchLayout(desktopPage);
    await desktopPage.setViewportSize({width:1440,height:1000});
    assert.equal(await desktopPage.getByRole('combobox',{name:'歌曲排序'}).inputValue(),'name-asc');
    assert.equal(await desktopPage.locator('.music-song .song-title>strong').first().innerText(),'Cover 1');
    await desktopPage.getByRole('combobox',{name:'歌曲排序'}).selectOption('name-desc');
    assert.equal(await desktopPage.locator('.music-song .song-title>strong').first().innerText(),'Cover 2');
    await desktopPage.getByRole('combobox',{name:'歌曲排序'}).selectOption('oldest');
    assert.equal(await desktopPage.locator('.music-song .song-title>strong').first().innerText(),'Cover 1');
    await desktopPage.locator('.song-filter-dropdown summary').click();
    await desktopPage.getByRole('combobox',{name:'歌曲语言筛选'}).selectOption('ja');
    assert.equal(await desktopPage.locator('.music-song').count(),1);
    await desktopPage.getByRole('combobox',{name:'歌曲语言筛选'}).selectOption('*');
    await desktopPage.locator('.song-filter-dropdown summary').click();
    await desktopPage.locator('.music-song').first().click({position:{x:8,y:8}});
    await assertSongSearchLayout(desktopPage);
    const covers=desktopPage.getByRole('region',{name:'歌曲封面',exact:true});
    await covers.getByRole('button',{name:'使用专辑封面',exact:true}).waitFor();
    await covers.locator('input[type=file]').setInputFiles({name:'first.png',mimeType:'image/png',buffer:png});
    await covers.getByRole('button',{name:'设为封面',exact:true}).waitFor();
    assert.equal(selectedCover,null);
    await covers.getByRole('button',{name:'设为封面',exact:true}).click();
    await covers.getByRole('button',{name:'当前封面',exact:true}).waitFor();
    assert.equal(selectedCover,'version-1');
    await covers.locator('input[type=file]').setInputFiles({name:'second.png',mimeType:'image/png',buffer:png});
    await covers.getByRole('button',{name:'设为封面',exact:true}).waitFor();
    await covers.getByRole('button',{name:'设为封面',exact:true}).click();
    await desktopPage.waitForFunction(()=>document.querySelectorAll('.song-cover-version.selected strong')[0]?.textContent==='second.png');
    if(process.env.MUSIC_UI_SCREENSHOTS)await desktopPage.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'desktop-covers.png')});
    await covers.getByRole('button',{name:'移除封面 second.png',exact:true}).click();
    await desktopPage.waitForFunction(()=>document.querySelector('.song-cover-version.selected strong')?.textContent==='专辑封面');
    assert.equal(selectedCover,null);
    const language=desktopPage.getByRole('combobox',{name:'设置歌曲语言'});
    await assertSharedSelects(desktopPage);
    assert.equal(await language.inputValue(),'ja');
    await language.selectOption('en');
    await desktopPage.waitForFunction(()=>document.querySelector('.song-language-section select').value==='en');
    assert.equal(desktopJobs[0].song_languages['0'],'en');
    await desktopPage.getByRole('button',{name:'按歌词重新识别语言',exact:true}).click();
    await desktopPage.waitForFunction(()=>document.querySelector('.song-language-section select').value==='ja');
    await desktopPage.locator('.music-song').first().getByRole('button',{name:'播放',exact:true}).click();
    const mainPlayer=desktopPage.locator('.audio-player'),mainAudio=mainPlayer.locator('audio'),mainLyrics=mainPlayer.locator('.now-playing-lyrics');
    await mainLyrics.waitFor();
    assert.equal(await desktopPage.locator('.main-shell>.now-playing-lyrics').count(),0,'Main playback lyrics no longer appear beneath the header');
    await desktopPage.waitForFunction(()=>document.querySelector('.audio-player audio')?.readyState>=3);
    await mainAudio.evaluate(el=>{el.pause();el.currentTime=1.2;el.dispatchEvent(new Event('timeupdate'));});
    await mainLyrics.locator('.karaoke-current').filter({hasText:'Original line 1'}).waitFor();
    const assertMainPlayerLayout=async()=>{
      const bounds=await mainPlayer.evaluate(player=>{
        const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
        const style=getComputedStyle(player);
        return {player:rect(player),audio:rect(player.querySelector('audio')),lyrics:rect(player.querySelector('.now-playing-lyrics')),shell:rect(document.querySelector('.main-shell')),width:innerWidth,height:innerHeight,inset:parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+parseFloat(style.borderLeftWidth)+parseFloat(style.borderRightWidth)};
      });
      assert.ok(bounds.lyrics.y>=bounds.audio.bottom,'Main lyrics appear below the playback controls');
      assert.ok(Math.abs(bounds.audio.width-(bounds.player.width-bounds.inset))<2,'Playback controls occupy the full player width');
      assert.ok(bounds.player.width>bounds.shell.width*.9,'The main player spans the content area');
      assert.ok(bounds.player.bottom<=bounds.height&&bounds.player.y>bounds.height*.5,'Playback and lyrics are docked at the bottom');
      assert.ok(bounds.player.x>=bounds.shell.x&&bounds.player.right<=bounds.width,'The player remains inside the content area');
    };
    await assertMainPlayerLayout();
    if(process.env.MUSIC_UI_SCREENSHOTS)await desktopPage.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,'desktop-player-bottom.png'),animations:'disabled'});
    await desktopPage.setViewportSize({width:1100,height:900});
    await assertMainPlayerLayout();
    await desktopPage.getByRole('button',{name:'关闭播放器',exact:true}).click();
    await mainPlayer.waitFor({state:'detached'});
    assert.equal(await desktopPage.locator('.now-playing-lyrics').count(),0,'Closing the player removes its lyrics');
    await desktopPage.setViewportSize({width:1440,height:900});
    const composer=desktopPage.locator('.music-composer-panel');
    assert.equal(await composer.locator('.music-creation-tabs').count(),0,'Creation uses a plain heading, without manual mode tabs');
    await composer.getByRole('heading',{name:'创作歌曲',exact:true}).waitFor();
    const fieldBounds=await composer.locator('.form-grid>label').evaluateAll(labels=>labels.slice(0,2).map(label=>{const text=label.querySelector('.form-field-label'),input=label.querySelector('input');const a=text.getBoundingClientRect(),b=input.getBoundingClientRect();return {labelTop:a.top,labelHeight:a.height,inputTop:b.top,inputBottom:b.bottom};}));
    assert.ok(Math.abs(fieldBounds[0].labelTop-fieldBounds[1].labelTop)<1,'Generation count and random seed labels align');
    assert.ok(Math.abs(fieldBounds[0].labelHeight-fieldBounds[1].labelHeight)<1,'An info icon does not change the label row height');
    assert.ok(Math.abs(fieldBounds[0].inputTop-fieldBounds[1].inputTop)<1&&Math.abs(fieldBounds[0].inputBottom-fieldBounds[1].inputBottom)<1,'Generation count and seed controls align');
    assert.ok((await composer.locator('.music-pane-header').boundingBox()).height<=60,'Composer header is compact');
    assert.ok((await desktopPage.locator('.song-details-header').boundingBox()).height<=60,'Song details header is compact');
    assert.equal(await composer.getByRole('button',{name:/从参考音频生成歌谱/}).count(),0,'Reference action is hidden without audio');
    const upload=composer.locator('input[type=file]');
    assert.equal(await upload.count(),1,'Reference upload is available in text mode');
    assert.equal(await composer.locator('.dropzone').getByText(/WAV/).count(),0,'Format instructions do not occupy upload space');
    await composer.locator('label').filter({hasText:/^音乐风格/}).locator('textarea').fill('Keep this style');
    await composer.locator('label').filter({hasText:/^歌词/}).locator('textarea').fill('Keep these lyrics');
    await upload.setInputFiles({name:'reference.wav',mimeType:'audio/wav',buffer:audio});
    await composer.getByRole('heading',{name:'创作歌曲',exact:true}).waitFor();
    await composer.getByRole('button',{name:'生成',exact:true}).waitFor();
    assert.equal(await composer.getByRole('button',{name:'生成',exact:true}).isEnabled(),true);
    await composer.getByRole('button',{name:/从参考音频生成歌谱/}).waitFor();
    await composer.getByRole('button',{name:'移除参考音频',exact:true}).click();
    await composer.getByRole('heading',{name:'创作歌曲',exact:true}).waitFor();
    assert.equal(await composer.getByRole('button',{name:'生成',exact:true}).isEnabled(),true,'Removing reference enables standalone generation');
    assert.equal(await composer.getByRole('button',{name:/从参考音频生成歌谱/}).count(),0);
    assert.equal(await composer.locator('label').filter({hasText:/^音乐风格/}).locator('textarea').inputValue(),'Keep this style');
    assert.equal(await composer.locator('label').filter({hasText:/^歌词/}).locator('textarea').inputValue(),'Keep these lyrics');
    for(const width of [1440,1100]){
      await desktopPage.setViewportSize({width,height:900});
      await desktopPage.mouse.move(10,10);
      await composer.locator('.reference-info .ui-info-trigger').hover();
      const tip=desktopPage.getByRole('tooltip');
      await tip.waitFor();
      assert.match(await tip.innerText(),/WAV.*512 MB/s,'Tooltip includes accepted formats and size limit');
      assert.equal(await tip.evaluate(el=>el.parentElement===document.body),true,'Tooltip escapes clipped panels and sibling stacking contexts');
      const hit=await tip.evaluate(el=>{const r=el.getBoundingClientRect();const x=Math.min(innerWidth-1,r.right-8),y=r.top+Math.min(30,r.height/2);return {visible:el.contains(document.elementFromPoint(x,y)),inside:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight};});
      assert.ok(hit.visible,'The right side of the tooltip stays above the song panel');
      assert.ok(hit.inside,'Tooltip stays within viewport');
      if(process.env.MUSIC_UI_SCREENSHOTS)await desktopPage.screenshot({path:path.join(process.env.MUSIC_UI_SCREENSHOTS,`desktop-reference-tooltip-${width}.png`),animations:'disabled'});
      await composer.locator('.reference-info .ui-info-trigger').focus();
      await desktopPage.keyboard.press('Escape');
      await tip.waitFor({state:'detached'});
    }
    assert.deepEqual(errors,[]);
    console.log('Desktop UI passed: independent workspace/album favorites and rating/clear, strict album membership, bidirectional collection sorting, phone entry, covers and language settings.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
