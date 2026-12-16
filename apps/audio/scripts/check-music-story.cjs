const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
  ? path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright') : 'playwright');
const dist=path.resolve(__dirname,'../dist'),id='a'.repeat(32),pid='b'.repeat(32);
const song={id,service:'music',status:'succeeded',created:1,error:null,request:{title:'MV UI Song',style:'Cinematic rock',lyrics:'Hello world',count:1},result:{model:'Test',files:[{title:'MV UI Song',path:'D:/test.wav',url:`/v1/jobs/${id}/files/0`,duration:62.84}]}};
const karaoke={duration_ms:62840,language:'en',review_count:0,warnings:[],lines:[{text:'Hello world',start_ms:0,end_ms:2000,needs_review:false,words:[{text:'Hello world',start_ms:0,end_ms:2000,needs_review:false}]}]};
let ready=false,alignment='queued',plans=[],sent=[];
const origin='http://127.0.0.1:1420';
(async()=>{
 const browser=await chromium.launch();
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await context.addInitScript(()=>{localStorage.setItem('local-ai-ui-language','zh-CN');localStorage.setItem('local-ai-draft-v1:main.tsx:page',JSON.stringify('music'));localStorage.setItem('local-ai-draft-v1:main.tsx:musicWorkspace',JSON.stringify(''));});
  await context.route('http://127.0.0.1:19876/**',async route=>{
   const request=route.request(),url=new URL(request.url()),services=Object.fromEntries(['music','tts','vc','sfx','denoise','separation','auk','lyrics','library'].map(name=>[name,{status:'ready',busy:false,pending_restart:false}]));let body;
   if(request.method()==='OPTIONS')body={};
   else if(url.pathname==='/v1/status')body={services,current_job:null,queued:0};
   else if(url.pathname==='/v1/config')body=Object.fromEntries(Object.keys(services).map(name=>[name,{}]));
   else if(url.pathname==='/v1/jobs')body=[song];
   else if(['/v1/music/imports','/v1/voices','/v1/music/workspaces','/v1/music/library','/v1/music/albums'].includes(url.pathname))body=[];
   else if(url.pathname==='/v1/music/collections/annotations')body={annotations:[]};
   else if(url.pathname.endsWith('/covers'))body={covers:[]};
   else if(url.pathname.endsWith('/lyric-translations'))body={translations:[]};
   else if(url.pathname.endsWith('/generation-model'))body={models:[],original_id:null,model_id:null};
   else if(url.pathname.endsWith('/playback-versions')||url.pathname.endsWith('/lyrics-versions'))body={versions:[],default:null};
   else if(url.pathname==='/v1/music/lora-options')body={files:[],directory_exists:true};
   else if(url.pathname.endsWith('/songs/0/story')){
    if(request.method()==='POST'){const payload=request.postDataJSON();sent.push(payload);const old=plans[0];plans=[{project_id:pid,project_name:'MV Test',episode_id:'c'.repeat(32),title:payload.title,revision:(old?.revision||0)+1,import_version:(old?.import_version||0)+1}];body={created:!old,overwritten:!!old,plan:plans[0]};}
    else body={projects:[{id:pid,name:'MV Test'}],plans,karaoke_ready:ready,title:'MV UI Song'};
   }else if(url.pathname.endsWith('/songs/0/lyrics'))body=request.method()==='GET'?{job:alignment==='idle'?null:{id:'aligned',status:alignment,result:ready?{karaoke,files:[]}:null}}:{id:'aligned',status:alignment,result:null};
   else if(url.pathname==='/v1/jobs/aligned')body={id:'aligned',status:alignment,result:ready?{karaoke,files:[]}:null};
   else if(url.pathname==='/v1/playback')body={url:'/preview.wav'};
   else if(url.pathname==='/preview.wav')return route.fulfill({status:200,body:'',headers:{'Access-Control-Allow-Origin':'*'}});
   else throw Error('Unexpected API '+request.method()+' '+url.pathname);
   await route.fulfill({status:200,json:body,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}});
  });
  await context.route(origin+'/**',async route=>{
   const pathname=new URL(route.request().url()).pathname;
   const file=path.resolve(dist,'.'+(pathname==='/'?'/index.html':pathname));
   if(!file.startsWith(dist+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
   return route.fulfill({path:file,contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[path.extname(file)]});
  });
  await page.goto(origin);
  const card=page.locator('.music-song').first();await card.waitFor();
  assert.equal(await card.locator('.song-created-meta').count(),0);
  assert.equal(await card.locator('.song-duration-meta').innerText(),'01:02.840');
  assert(!await card.innerText().then(text=>text.includes('歌曲时长')));
  await card.click({position:{x:8,y:8}});assert.equal(await page.locator('.song-details-panel .song-created-meta').count(),1);
  async function open(){await card.getByRole('button',{name:'更多操作',exact:true}).hover();const menu=page.getByRole('menu',{name:'更多操作',exact:true});await menu.waitFor();const labels=await menu.locator('button').allTextContents();assert(labels.findIndex(s=>s.includes('下载'))>labels.findIndex(s=>s.includes('人声分离')));await menu.getByRole('menuitem',{name:'发送到分镜管理',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:ready?'发送':'继续发送',exact:true}).waitFor();await page.waitForFunction(()=>!Array.from(document.querySelectorAll('dialog button')).find(b=>b.textContent.trim()==='继续发送'||b.textContent.trim()==='发送')?.disabled);}
  await open();let dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'继续发送',exact:true}).click();await dialog.getByText('已发送到分镜管理。',{exact:true}).waitFor();assert.equal(sent.length,1);assert.equal(sent[0].allow_without_karaoke,true);await dialog.getByRole('button',{name:'关闭',exact:true}).last().click();
  // Closing the alignment dialog discards the sending intent, even if the worker later succeeds.
  await open();dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'对齐歌词',exact:true}).click();await page.getByRole('dialog').getByText('排队中',{exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).last().click();ready=true;alignment='succeeded';await page.waitForTimeout(1800);assert.equal(sent.length,1);assert.equal(await page.getByRole('dialog').count(),0);
  ready=false;alignment='queued';await open();await page.getByRole('dialog').getByRole('button',{name:'对齐歌词',exact:true}).click();await page.getByRole('dialog').getByText('排队中',{exact:true}).waitFor();ready=true;alignment='succeeded';await page.getByRole('dialog').getByRole('button',{name:'继续发送',exact:true}).waitFor();assert.equal(sent.length,1);await page.getByRole('dialog').getByRole('button',{name:'继续发送',exact:true}).click();await page.getByRole('dialog').getByText('这首歌曲已经发送过，是否继续发送？',{exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'中止',exact:true}).click();assert.equal(sent.length,1);
  await open();dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'发送',exact:true}).click();await dialog.getByText('这首歌曲已经发送过，是否继续发送？',{exact:true}).waitFor();await dialog.getByRole('button',{name:'中止',exact:true}).click();assert.equal(sent.length,1);
  await open();dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'发送',exact:true}).click();await dialog.getByRole('button',{name:'继续发送',exact:true}).click();await dialog.getByText('已发送到分镜管理。',{exact:true}).waitFor();assert.equal(sent.length,2);assert.equal(sent[1].overwrite,true);assert.equal(sent[1].expected_revision,1);assert.equal(sent[1].allow_without_karaoke,false);assert.match(await dialog.innerText(),/v2/);
  assert.deepEqual(errors,[]);
  console.log('Music → Story UI passed: card timing, menu order, explicit Karaoke bypass, alignment close cancels send, duplicate abort and confirmed overwrite.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
