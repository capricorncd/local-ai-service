const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const {chromium} = require('C:/Users/capri/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

// Real playback in the built UI, with isolated audio and API fixtures.
const dist = path.resolve(__dirname, '../dist');
const song = (id,title,imported=false,count=1) => ({id,service:'music',status:'succeeded',created:1,error:null,
  request:{title,count,...(imported?{import_source:'suno-library'}:{})},played_indices:[],
  result:{files:Array.from({length:count},(_,index)=>({title:count===1?title:`${title}_${index+1}`,path:`/test/${id}-${index}.wav`,url:`/v1/jobs/${id}/files/${index}`,duration:2}))}});
const native = song('a'.repeat(32),'Native',false,2);
const imported = song('suno-original','Imported');
imported.request.import_source='suno-library';
const cover = song('suno-cover','Imported Cover',true);
cover.request.variation_action='cover';
const imports=[imported,cover];
const saved=[];
const audio=Buffer.alloc(32044);
audio.write('RIFF',0);audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);
audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);
audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);
audio.write('data',36);audio.writeUInt32LE(audio.length-44,40);
const server=http.createServer((request,response)=>{
  const url=new URL(request.url,'http://localhost');
  const target=path.resolve(dist,'.'+(url.pathname==='/'?'/index.html':url.pathname));
  if(!target.startsWith(dist+path.sep)||!fs.existsSync(target)){response.writeHead(404).end();return;}
  response.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'application/javascript','.css':'text/css'}[path.extname(target)]||'application/octet-stream'});
  fs.createReadStream(target).pipe(response);
});
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
  try{
    const context=await browser.newContext();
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
      else if(url.pathname==='/v1/jobs') body=[native];
      else if(/^\/v1\/jobs\/[^/]+$/.test(url.pathname)) body=[native,...imports].find(job=>job.id===url.pathname.split('/').pop());
      else if(url.pathname==='/v1/music/imports') body=imports;
      else if(url.pathname==='/v1/music/lora-options') body={directory:'',directory_exists:true,files:[]};
      else if(['/v1/voices','/v1/music/workspaces'].includes(url.pathname)) body=[];
      else if(url.pathname==='/v1/music/jobs/suno-cover/source') body=null;
      else if(/^\/v1\/music\/jobs\/[^/]+\/songs\/\d+\/lyrics$/.test(url.pathname)) body={job:null};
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
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await tag('Imported').waitFor();
    assert.equal(await tag('Imported').innerText(),'原曲');
    assert.equal(await tag('Imported Cover').innerText(),'Cover');
    const unplayedColor=await tag('Imported').evaluate(node=>getComputedStyle(node).backgroundColor);
    assert.ok((await tag('Imported').getAttribute('class')).includes('unplayed'));
    await card('Imported').locator('.actions>button').first().click();
    await page.waitForFunction(()=>[...document.querySelectorAll('.music-song')].some(card=>card.querySelector('.song-title>strong')?.textContent==='Imported'&&!card.querySelector('.song-title-tag').classList.contains('unplayed')));
    assert.notEqual(await tag('Imported').evaluate(node=>getComputedStyle(node).backgroundColor),unplayedColor);
    assert.deepEqual(saved,[['suno-original',0]]);
    assert.ok((await tag('Imported Cover').getAttribute('class')).includes('unplayed'));
    await card('Imported Cover').locator('.actions>button').first().click();
    await tag('Imported Cover').locator('xpath=self::*[not(contains(@class,"unplayed"))]').waitFor();
    await card('Native_1').locator('.actions>button').first().click();
    await tag('Native_1').locator('xpath=self::*[not(contains(@class,"unplayed"))]').waitFor();
    assert.ok((await tag('Native_2').getAttribute('class')).includes('unplayed'));
    assert.deepEqual(saved,[['suno-original',0],['suno-cover',0],[native.id,0]]);
    await page.reload();await tag('Imported').waitFor();
    for(const title of ['Imported','Imported Cover','Native_1'])assert.ok(!(await tag(title).getAttribute('class')).includes('unplayed'));
    assert.ok((await tag('Native_2').getAttribute('class')).includes('unplayed'));
    assert.deepEqual(errors,[]);
    console.log('Playback verified: imported Original/Cover badge colors update, persist after reload, and only the played batch track changes.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>server.close());
