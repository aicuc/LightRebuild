const {chromium}=require('playwright-core');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'lr-test-'));
const local=pathToFileURL(path.resolve('docs')+'/').href,base=process.env.BASE||local;
async function test(){
 const browser=await chromium.launch({channel:'chrome',headless:true});
 console.log('Chrome',browser.version(),tmp);
 try{
 const page=await browser.newPage({viewport:{width:1340,height:920}});
 const errors=[];
 page.setDefaultTimeout(45000);
 page.on('pageerror',e=>{errors.push(e.message);console.log('pageerror',e.message)});
 page.on('console',m=>{if(m.type()==='error')console.log(m.text())});
 page.on('dialog',d=>d.accept());
 const click=id=>page.click('#'+id);
 const open=async file=>{
   const [fc]=await Promise.all([page.waitForEvent('filechooser'),click('open')]);
   await fc.setFiles(file);
 };
 async function download(id,name){
   const [d]=await Promise.all([page.waitForEvent('download'),click(id)]).catch(async e=>{console.error(await page.innerText('#status'));throw e});
   const file=path.join(tmp,name);await d.saveAs(file);return file;
 }
 async function load(name){
   await page.goto(base+'apps/'+name+'.html');
   const client=await page.context().newCDPSession(page);
   await client.send('HeapProfiler.collectGarbage');
   console.log(name,await client.send('Runtime.getHeapUsage'));await client.detach();
 }
 if(fs.existsSync('docs/projects.html')){
   await page.goto(base+'projects.html');await page.waitForSelector('.card');
   const apps=[...require('../src/catalog.json'),...require('../src/online-apps.json')];
   assert.equal(await page.locator('.card').count(),apps.length);
   await page.screenshot({path:tmp+'/home.png',fullPage:true});
   await page.getByRole('button',{name:'Mac 原生'}).click();
   assert.equal(await page.locator('.card:visible').count(),apps.filter(a=>a.group==='Mac').length);
   await page.setViewportSize({width:390,height:844});await page.reload();
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.screenshot({path:tmp+'/phone.png'});await page.setViewportSize({width:1340,height:920});
 }
 for(const [tool,expected] of [['trip','可安排'],['laptop','780.00'],['study','已安排 90 分钟']]){
   await load(tool);
   assert((await page.innerText('#lines')).includes(expected));
   await click('add');assert(await page.isDisabled('#save'));
   await page.locator('.entry button').last().click();
   const file=await download('save',tool+'.txt');
   assert(fs.readFileSync(file,'utf8').includes(expected));
 }
 await load('play');
 await page.click('#sync summary');
 const sub=tmp+'/test.srt', original='1\n00:00:01,200 --> 00:00:03,400\n你好，\n世界！\n\n2\n00:00:59,800 --> 00:01:01,000\n再见。';
 fs.writeFileSync(sub,original);
 const [picker]=await Promise.all([page.waitForEvent('filechooser'),click('shift')]);
 await picker.setFiles(sub);
 await page.waitForSelector('#exportSrt:enabled');
 await page.fill('#offset','-1201');await click('exportSrt');
 assert.match(await page.innerText('#status'),/第 1 段/);
 await page.fill('#offset','+500');
 const corrected=await download('exportSrt','shifted.srt');
 assert.equal(fs.readFileSync(corrected,'utf8'),'1\n00:00:01,700 --> 00:00:03,900\n你好，\n世界！\n\n2\n00:01:00,300 --> 00:01:01,500\n再见。');
 assert.equal(fs.readFileSync(sub,'utf8'),original);
 await load('chapters');
 await page.fill('#notes','1:20 访谈\n00:00 开头');
 await page.fill('#link','https://www.bilibili.com/video/BV1234567890/?p=2');
 assert.equal(await page.locator('#results a').last().getAttribute('href'),'https://www.bilibili.com/video/BV1234567890/?p=2&t=80');
 await page.fill('#search','访谈');assert.equal(await page.locator('#results a').count(),1);
 assert.equal(fs.readFileSync(await download('save','chapters.txt'),'utf8'),'00:00 开头\n01:20 访谈');
 await page.fill('#notes','00:00 一\n00:00 二');assert(await page.isDisabled('#save'));
 await load('write');
 await page.fill('#paper','海岸笔记 <一>');
 await page.keyboard.press('ControlOrMeta+a');await page.click('[data-cmd=bold]');
 const doc=await download('html','paper.html');
 assert.match(fs.readFileSync(doc,'utf8'),/<b>海岸笔记 &lt;一&gt;<\/b>/i);
 await open(doc);await page.waitForSelector('#paper b');
 await load('slides');await click('add');assert.match(await page.innerText('#num'),/4 \/ 4/);
 await click('prev');await click('start');await page.keyboard.press('ArrowLeft');
 assert.match(await page.innerText('#num'),/^2 /);await click('exit');await download('save','slides.txt');
 const pdf=await page.pdf({preferCSSPageSize:true});assert(pdf.length>1000);
 await load('grid');
 assert.equal(await page.inputValue('[aria-label=D4]'),'86');
 await page.fill('[aria-label=B2]','4');await page.keyboard.press('Enter');
 assert.equal(await page.inputValue('[aria-label=D4]'),'98');await click('undo');
 assert.equal(await page.inputValue('[aria-label=D4]'),'86');
 const csv=await download('save','demo.csv');await click('new');await open(csv);
 await page.waitForFunction(()=>document.querySelector('[aria-label=D4]').value==='86');
 assert.deepEqual(await page.evaluate(()=>parse('"x,y","p""q"\r\n"r\ns",9',',')),[['x,y','p"q'],['r\ns','9']]);
 assert.deepEqual(await page.evaluate(()=>{rows=[['=B1','=A1'],['=AVERAGE(A3:B3)','=1+2*3'],['2','4']];const v=evaluator();return [v(0,0),v(1,0),v(1,1)]}),['#ERROR!',3,7]);
 const movie=tmp+'/input.mp4',image=tmp+'/input.png';
 execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:duration=4:rate=25','-f','lavfi','-i','sine=frequency=660:duration=4','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',movie]);
 execFileSync('ffmpeg',['-loglevel','error','-i',movie,'-frames:v','1',image]);
 await load('pixel');await open(image);await page.waitForSelector('#image');await click('rotate');
 const box=await page.locator('#image').boundingBox();
 await page.mouse.move(box.x+10,box.y+10);await page.mouse.down();
 await page.mouse.move(box.x+110,box.y+210);await page.mouse.up();await click('crop');
 await page.fill('#width','50');const png=fs.readFileSync(await download('save','crop.png'));
 assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[50,100]);
 await load('cut');await open(movie);await page.waitForSelector('#video');
 await page.fill('#start','0.4');await page.fill('#end','1.8');
 for(const mute of [false,true]){
   if(mute)await click('mute');
   const out=await download('export',mute?'mute.mp4':'clip.mp4');
   const tracks=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-count_frames','-of','json',out])).streams;
   console.log(tracks.map(t=>[t.codec_type,t.codec_name,t.nb_read_frames]));
   assert.equal(tracks.some(t=>t.codec_type==='audio'),!mute);
   const frames=+tracks.find(t=>t.codec_type==='video').nb_read_frames;
   assert.equal(frames,35);assert(tracks.every(t=>Math.abs(Number(t.duration)-1.4)<.01));
 }
 assert.deepEqual(errors,[]);console.log('PASS');
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
