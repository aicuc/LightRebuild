// Two isolated browser contexts, synthetic camera and mic. Never use personal files.
const {chromium}=require('playwright-core'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'light-media-'));
const server=http.createServer((req,res)=>{
  const name=req.url.split('?')[0].split('/').pop();
  if(!['play.html','meet.html'].includes(name)){res.writeHead(204);res.end();return}
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync('docs/apps/'+name));
});
(async()=>{
 console.log(dir);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=process.env.BASE||'http://127.0.0.1:'+server.address().port+'/';
 const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio','--auto-select-desktop-capture-source=Entire screen']});
 const a=await browser.newPage(),b=await browser.newPage(),errors=[];
 for(const p of [a,b]){
   p.setDefaultTimeout(25000);
   p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
   p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,120))});
 }
 try{
  await a.goto(base+'play.html');
  const movie=dir+'/sample.mp4';
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:duration=9:rate=25','-c:v','libx264',movie]);
  fs.copyFileSync(movie,dir+'/two.mp4');
  await a.setInputFiles('#files',[movie,dir+'/two.mp4']);
  await a.waitForFunction(()=>document.querySelector('video').currentTime>0);
  await a.selectOption('#speed','1.5');
  assert.equal(await a.evaluate(()=>document.querySelector('video').playbackRate),1.5);
  const [fc]=await Promise.all([a.waitForEvent('filechooser'),a.click('#captions')]);
  await fc.setFiles({name:'test.srt',mimeType:'text/plain',buffer:Buffer.from('1\n00:00:00,000 --> 00:00:08,000\n你好\n')});
  await a.waitForFunction(()=>document.querySelector('video').textTracks[0]?.cues?.length===1);
  await a.evaluate(()=>document.querySelector('video').currentTime=8.95);
  await a.waitForFunction(()=>document.querySelector('#now').textContent==='two.mp4');
  await a.screenshot({path:dir+'/play.png'});
  console.log('PASS playlist, speed, playback and SRT');
  await a.goto(base+'meet.html');
  await a.screenshot({path:dir+'/meet.png'});
  assert.match(await a.getAttribute('#jitsi','href'),/^https:\/\/meet\.jit\.si\/LightRebuild-/);
  await a.click('#create');await a.waitForSelector('#out');
  const invitation=await a.inputValue('#out');assert(invitation.includes('#LR1O'));
  await b.goto(invitation);await b.waitForSelector('#accept');
  await b.click('#accept');await b.waitForSelector('#out');
  await a.fill('#reply',await b.inputValue('#out'));await a.click('#connect');
  for(const p of [a,b])await p.waitForFunction(()=>document.querySelector('#state').textContent==='已连接');
  console.log('PASS offer, answer, connection');
  for(const p of [a,b]){
    await p.click('#mic');await p.click('#cam');
    await p.waitForFunction(()=>document.querySelector('#cam').getAttribute('aria-pressed')==='true');
  }
  for(const p of [a,b]){
    await p.waitForFunction(()=>document.querySelector('#remote').videoWidth>0&&!document.querySelector('#theirs').classList.contains('noCam'));
    await p.waitForFunction(async()=>[...await pc.getStats()].some(r=>r.type==='inbound-rtp'&&r.kind==='audio'&&r.bytesReceived>0));
  }
  console.log('PASS audio/video received both ways');
  await a.click('#cam');await b.waitForFunction(()=>document.querySelector('#theirs').classList.contains('noCam'));
  await a.click('#share');await a.waitForFunction(()=>document.getElementById('share').textContent==='停止共享');
  await b.waitForFunction(()=>!document.querySelector('#theirs').classList.contains('noCam'));
  await a.click('#share');console.log('PASS camera off and synthetic screen sharing');
  await a.click('#leave');
  for(const p of [a,b]){
    await p.waitForFunction(()=>document.querySelector('#leave').disabled);
    assert(await p.evaluate(()=>!pc&&!tracks.video&&!tracks.audio&&!screen&&!document.querySelector('#remote').srcObject));
  }
  assert.deepEqual(errors,[]);console.log('PASS teardown');
 }catch(e){
  for(const p of [a,b])console.log(await p.evaluate(()=>[document.querySelector('#status')?.textContent,document.querySelector('#state')?.textContent]));
  throw e;
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
