const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
  ? path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright') : 'playwright');

// Check production assets against isolated fixtures; never contact the live service.
const dist = path.resolve(__dirname, '../dist');
const origin = 'http://127.0.0.1:1420';
const song = {id:'notes-fixture', service:'music', status:'succeeded', created:1, error:null,
  request:{title:'Notes fixture', count:2}, song_metadata:{},
  result:{files:[0,1].map(index=>({title:`Song ${index}`,url:`/v1/jobs/notes-fixture/files/${index}`,path:`fixture-${index}.wav`,duration:60}))}};
let rejectSave = false;

(async()=>{
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({viewport:{width:1600,height:1000}});
    await context.addInitScript(()=>{
      localStorage.setItem('local-ai-ui-language','zh-CN');
      localStorage.setItem('local-ai-draft-v1:main.tsx:page',JSON.stringify('music'));
      localStorage.setItem('local-ai-draft-v1:main.tsx:musicWorkspace',JSON.stringify(''));
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error=>errors.push(error.message));
    await context.route('http://127.0.0.1:19876/**', async route=>{
      const request = route.request();
      const url = new URL(request.url());
      let body;
      const match = url.pathname.match(/^\/v1\/music\/jobs\/notes-fixture\/songs\/(\d+)$/);
      if(request.method()==='OPTIONS') body = {};
      else if(match&&request.method()==='PUT') {
        if(rejectSave) {
          rejectSave = false;
          await route.fulfill({status:500,json:{detail:'Fixture save failure'},headers:{'Access-Control-Allow-Origin':'*'}});
          return;
        }
        const value = request.postDataJSON();
        song.song_metadata[match[1]] = {...song.song_metadata[match[1]],...value};
        body = song;
      } else if(url.pathname==='/v1/jobs') body = [song];
      else if(url.pathname==='/v1/jobs/notes-fixture') body=song;
      else if(url.pathname==='/v1/status') body = {services:Object.fromEntries(['music','tts','vc','sfx','denoise','separation','auk','lyrics','library'].map(name=>[name,{status:'ready',message:'',pending_restart:false}])),current_job:null,queued:0};
      else if(url.pathname==='/v1/config') body = {};
      else if(url.pathname.endsWith('/lyric-translations')) body = {translations:[]};
      else if(url.pathname.endsWith('/generation-model')) body = {models:[],original_id:null,model_id:null};
      else if(url.pathname.endsWith('/playback-versions')||url.pathname.endsWith('/lyrics-versions')) body = {versions:[],default:null};
      else if(url.pathname.endsWith('/covers')) body = {covers:[],selected_id:null,album_cover:null,effective_source:'none'};
      else if(url.pathname==='/v1/music/albums') body=[];
      else if(url.pathname==='/v1/music/library') body=[song];
      else if(url.pathname==='/v1/music/collections/annotations') body={annotations:[]};
      else if(url.pathname==='/v1/music/lora-options') body = {files:[],directory_exists:true};
      else if(['/v1/music/imports','/v1/music/workspaces','/v1/voices'].includes(url.pathname)) body = [];
      else throw new Error(`Unexpected request: ${request.method()} ${url.pathname}`);
      await route.fulfill({status:200,json:body,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}});
    });
    await context.route(origin+'/**',async route=>{
      const relative = decodeURIComponent(new URL(route.request().url()).pathname);
      const target = path.resolve(dist,'.'+(relative==='/'?'/index.html':relative));
      assert.ok(target.startsWith(dist+path.sep));
      await route.fulfill({status:200,contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css'})[path.extname(target)]||'application/octet-stream',body:fs.readFileSync(target)});
    });
    await page.goto(origin);
    await page.locator('.music-song').first().getByRole('button',{name:'更多操作',exact:true}).click();
    await page.getByRole('menuitem',{name:'编辑说明／备注',exact:true}).click();
    const panel = page.locator('.song-details-panel');
    const notes = panel.getByRole('region',{name:'说明／备注',exact:true});
    const edit = ()=>notes.getByRole('button',{name:'编辑说明／备注',exact:true}).click();
    const save = ()=>notes.getByRole('button',{name:'保存',exact:true}).click();
    const longText = '歌曲说明 🎵\n'+'中文・日本語・English\n'.repeat(300);
    const input = notes.getByRole('textbox');
    await input.waitFor({state:'visible'});
    assert.equal(await input.getAttribute('maxlength'),null);
    await input.fill(longText,{timeout:10000});
    await save();
    await input.waitFor({state:'detached'});
    assert.equal(song.song_metadata['0'].notes,longText);
    assert.equal(await notes.locator('.song-details-text').textContent(),longText);
    await panel.getByRole('button',{name:'关闭歌曲详情',exact:true}).click();
    await page.locator('.music-song').first().click({position:{x:8,y:8}});
    assert.equal(await notes.locator('.song-details-text').textContent(),longText);
    await edit();
    await input.fill('取消的修改');
    await notes.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(await notes.locator('.song-details-text').textContent(),longText);
    await edit();
    await input.fill('失败后保留草稿');
    rejectSave = true;
    await save();
    await notes.getByRole('alert').waitFor();
    assert.equal(await input.inputValue(),'失败后保留草稿');
    await save();
    await input.waitFor({state:'detached'});
    assert.equal(song.song_metadata['0'].notes,'失败后保留草稿');
    await page.locator('.music-song').nth(1).click({position:{x:8,y:8}});
    assert.equal(await notes.locator('.song-details-text').innerText(),'暂无说明／备注');
    await page.locator('.music-song').first().click({position:{x:8,y:8}});
    await edit();
    await input.fill('');
    await save();
    await input.waitFor({state:'detached'});
    assert.equal(song.song_metadata['0'].notes,'');
    assert.equal(await notes.locator('.song-details-text').innerText(),'暂无说明／备注');
    assert.deepEqual(errors,[]);
    console.log('Song notes UI: long text, persistence, cancellation, retry, per-track isolation and clearing passed.');
  } finally {
    await browser.close();
  }
})().catch(error=>{console.error(String(error).slice(-1800));process.exit(1);});
