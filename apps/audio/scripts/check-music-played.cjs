const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('C:/Users/capri/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

// Real playback in the built UI, with isolated audio and API fixtures.
const dist = path.resolve(__dirname, '../dist');
const song = (id,title,imported=false,count=1) => ({id,service:'music',status:'succeeded',created:1,error:null,
  request:{title,count,...(imported?{import_source:'archive-library'}:{})},played_indices:[],
  result:{files:Array.from({length:count},(_,index)=>({title:count===1?title:`${title}_${index+1}`,path:`/test/${id}-${index}.wav`,url:`/v1/jobs/${id}/files/${index}`,duration:2}))}});
const native = song('a'.repeat(32),'Native',false,2);
native.lyrics_indices=[1];
const imported = song('archive-original','Imported');
imported.request.import_source='archive-library';
const cover = song('archive-cover','Imported Cover',true);
cover.request.variation_action='cover';
const imports=[imported,cover];
const jobs=[native];
cover.lyrics_indices=[0];
imported.request.lyrics='Plain lyrics';
const saved=[];
const audio=Buffer.alloc(44+8000*2*8);
audio.write('RIFF',0);audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);
audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);
audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);
audio.write('data',36);audio.writeUInt32LE(audio.length-44,40);
(async()=>{
  const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
  try{
    const context=await browser.newContext();
    const origin='http://127.0.0.1:1420';
    await context.route(origin+'/**',async route=>{
      const pathname=new URL(route.request().url()).pathname;
      const target=path.resolve(dist,'.'+(pathname==='/'?'/index.html':pathname));
      if(!target.startsWith(dist+path.sep)||!fs.existsSync(target))return route.fulfill({status:404,body:''});
      const contentType={'.html':'text/html','.js':'application/javascript','.css':'text/css'}[path.extname(target)];
      await route.fulfill({path:target,contentType});
    });
    await context.addInitScript(()=>{
      localStorage.setItem('local-ai-ui-language','zh-CN');
      localStorage.setItem('local-ai-draft-v1:main.tsx:page',JSON.stringify('music'));
      localStorage.setItem('local-ai-draft-v1:main.tsx:musicWorkspace',JSON.stringify(''));
    });
    await context.route('http://127.0.0.1:19876/**',async route=>{
      const request=route.request();const url=new URL(request.url());let body;
      const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'};
      const services=Object.fromEntries(['music','tts','vc','sfx','denoise','separation','auk','lyrics','library'].map(name=>[name,{status:'ready',message:'',busy:false,pending_restart:false}]));
      const played=url.pathname.match(/^\/v1\/music\/jobs\/([^/]+)\/songs\/(\d+)\/played$/);
      if(request.method()==='OPTIONS') body={};
      else if(url.pathname==='/v1/status') body={services,current_job:null,queued:0};
      else if(url.pathname==='/v1/config') body=Object.fromEntries(Object.keys(services).map(name=>[name,{}]));
      else if(url.pathname==='/v1/jobs') body=jobs;
      else if(/^\/v1\/jobs\/[^/]+$/.test(url.pathname)) body=[native,...imports].find(job=>job.id===url.pathname.split('/').pop());
      else if(url.pathname==='/v1/music/imports') body=imports;
      else if(['/v1/music/albums','/v1/music/library'].includes(url.pathname)) body=[];
      else if(url.pathname==='/v1/music/collections/annotations') body={annotations:[]};
      else if(url.pathname==='/v1/music/lora-options') body={directory:'',directory_exists:true,files:[]};
      else if(['/v1/voices','/v1/music/workspaces'].includes(url.pathname)) body=[];
      else if(url.pathname==='/v1/music/jobs/archive-cover/source') body=null;
      else if(url.pathname.endsWith('/covers')) body={covers:[]};
      else if(url.pathname.endsWith('/generation-model')) body={models:[],original_id:null,model_id:null};
      else if(url.pathname.endsWith('/playback-versions')) body={versions:[],default:null};
      else if(url.pathname.endsWith('/lyric-translations')) body={translations:[]};
      else if(/^\/v1\/music\/jobs\/[^/]+\/songs\/\d+\/lyrics$/.test(url.pathname)){
        const [,id,index]=url.pathname.match(/jobs\/([^/]+)\/songs\/(\d+)/);
        const file=[native,...imports].find(job=>job.id===id).result.files[Number(index)];
        const word={text:file.title,start_ms:0,end_ms:8000};
        body={job:{status:'succeeded',result:{karaoke:{duration_ms:8000,lines:[{...word,words:[word]}]}}}};
      }
      else if(url.pathname==='/v1/playback') body={url:'/v1/playback/test-audio-'+encodeURIComponent(request.postDataJSON().source)};
      else if(url.pathname.startsWith('/v1/playback/test-audio-')){
        await route.fulfill({status:200,body:audio,contentType:'audio/wav',headers});return;
      }else if(played){
        const job=[native,...imports].find(job=>job.id===played[1]);
        const index=Number(played[2]);job.played_indices=[...new Set([...job.played_indices,index])];
        saved.push([job.id,index]);body={played_indices:job.played_indices};
      }else throw Error(`Unexpected API: ${request.method()} ${url.pathname}`);
      await route.fulfill({json:body,headers});
    });
    const page=await context.newPage();const errors=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>errors.push(error.message));
    const card=title=>page.locator('.music-song').filter({has:page.locator('.song-title>strong').getByText(title,{exact:true})});
    const tag=title=>card(title).locator('.song-title-tag');
    const player=page.locator('.audio-player');
    const controls=player.locator('audio[controls]');
    async function advanceTo(title){
      await controls.evaluate(audio=>{audio.currentTime=audio.duration-.15;});
      await player.locator('.audio-player-heading strong').getByText(title,{exact:true}).waitFor();
      assert.equal(await controls.count(),1,'Only the current song has playback controls');
      await player.locator('.karaoke-current').getByText(title,{exact:true}).waitFor();
      await page.waitForFunction(()=>{const audio=document.querySelector('.audio-player audio');return audio&&!audio.paused&&audio.currentTime>0&&audio.currentTime<2;});
    }
    await page.goto(origin);
    await tag('Imported').waitFor();
    const lyricsBadge=title=>card(title).locator('.song-card-footer abbr[title="歌词已对齐"]');
    assert.equal(await lyricsBadge('Imported Cover').innerText(),'词');
    assert.equal(await lyricsBadge('Native_2').innerText(),'词');
    assert.equal(await lyricsBadge('Native_1').count(),0);
    assert.equal(await lyricsBadge('Imported').count(),0);
    jobs.unshift({id:'aligned-import',service:'lyrics',status:'succeeded',created:2,request:{source_job_id:imported.id,source_audio_index:0},result:{files:[],karaoke:{lines:[]}}});
    await lyricsBadge('Imported').waitFor();
    assert.equal(await tag('Imported').innerText(),'原曲');
    assert.equal(await tag('Imported Cover').innerText(),'Cover');
    const unplayedColor=await tag('Imported').evaluate(node=>getComputedStyle(node).backgroundColor);
    assert.ok((await tag('Imported').getAttribute('class')).includes('unplayed'));
    await card('Imported').locator('.actions>button').first().click();
    await page.waitForFunction(()=>[...document.querySelectorAll('.music-song')].some(card=>card.querySelector('.song-title>strong')?.textContent==='Imported'&&!card.querySelector('.song-title-tag').classList.contains('unplayed')));
    assert.notEqual(await tag('Imported').evaluate(node=>getComputedStyle(node).backgroundColor),unplayedColor);
    assert.deepEqual(saved,[['archive-original',0]]);
    assert.ok((await tag('Imported Cover').getAttribute('class')).includes('unplayed'));
    await advanceTo('Imported Cover');
    await tag('Imported Cover').locator('xpath=self::*[not(contains(@class,"unplayed"))]').waitFor();
    await advanceTo('Native_1');
    await tag('Native_1').locator('xpath=self::*[not(contains(@class,"unplayed"))]').waitFor();
    assert.ok((await tag('Native_2').getAttribute('class')).includes('unplayed'));
    assert.deepEqual(saved,[['archive-original',0],['archive-cover',0],[native.id,0]]);
    await page.reload();await tag('Imported').waitFor();
    for(const title of ['Imported','Imported Cover','Native_1'])assert.ok(!(await tag(title).getAttribute('class')).includes('unplayed'));
    assert.ok((await tag('Native_2').getAttribute('class')).includes('unplayed'));
    assert.deepEqual(errors,[]);
    console.log('Playback verified: imported Original/Cover badge colors update, persist after reload, and only the played batch track changes.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
