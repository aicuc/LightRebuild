const {chromium}=require('playwright-core');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url'),{createHash}=require('node:crypto');
const base=process.env.BASE||pathToFileURL(path.resolve('docs')+'/').href;
(async()=>{
 const b=await chromium.launch({channel:'chrome',args:['--disable-gpu'],timeout:120000}),p=await (await b.newContext({locale:'zh-CN',viewport:{width:1280,height:860}})).newPage();
 try{
  const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(60000);
  const file=base.startsWith('file:');
  const root=file?base+'index.html':base;
  const home=base+'store.html';
  await p.goto(root,{waitUntil:'commit'});
  await p.waitForSelector('article');
  assert.equal(p.url(),home);
  assert.equal(await p.locator('h1').innerText(),'轻应用商店');
  await p.click('#lang');
  assert.equal(await p.locator('h1').innerText(),'Light App Store');
  assert.equal(await p.locator('.tabs button').last().innerText(),'AI Pro Apps');
  assert.equal(await p.locator('[data-id=write] .title').innerText(),'Write');
  await p.click('#lang');
  assert.equal(await p.locator('h1').innerText(),'轻应用商店');
  await p.click('nav .workspace');
  await p.waitForSelector('#open');
  assert.equal(p.url(),base+'workspace/index.html');
  await p.click('#store');
  await p.waitForSelector('article');
  assert.equal(p.url(),home);
  await p.click('#origin');
  await p.waitForSelector('.card');
  assert.equal(await p.locator('.card').count(),19);
  assert.equal(await p.locator('.card h3').first().innerText(),'轻写');
  assert.equal(await p.locator('.card h3').last().innerText(),'构想 LAB');
  await p.locator('.hero a[href="store.html"]').click();
  await p.waitForSelector('article');
  for(const fragment of ['#tools','#more']){
    await p.goto(root+'?old=1'+fragment,{waitUntil:'commit'});
    await p.waitForURL(base+'projects.html?old=1'+fragment);
    await p.waitForSelector(fragment);
  }
  for(const legacy of file?['store/index.html']:['store/index.html','store/']){
    await p.goto(base+legacy+'?from=qr',{waitUntil:'commit'});
    await p.waitForURL(home+'?from=qr');
    await p.waitForSelector('article');
  }
  await p.waitForSelector('article');
  const count=async n=>assert.equal(await p.locator('article').count(),n);
  await count(15);
  assert.equal(await p.locator('article').first().getAttribute('data-id'),'write');
  assert.equal(await p.locator('article').last().getAttribute('data-id'),'ideaLab');
  assert.equal(await p.locator('.tabs button').last().innerText(),'AI 专业应用');
  const lab='https://idea-lab-canvas-518.workspace-750676.chatgpt.site/';
  await p.getByRole('button',{name:'AI 专业应用',exact:true}).click();await count(1);
  const launch=p.locator('[data-id=ideaLab] .get');
  assert.equal(await launch.getAttribute('href'),lab);
  assert.equal(await launch.getAttribute('target'),'_blank');
  await p.click('[data-id=ideaLab] .info');
  assert.equal(await p.locator('#detail .main').getAttribute('href'),lab);
  assert.equal(await p.locator('#detail [download], #detail details:visible, #source:visible').count(),0);
  await p.keyboard.press('Escape');
  await p.getByRole('button',{name:'全部',exact:true}).click();
  for(const w of [320,375,390,720,980,1240]){
   await p.setViewportSize({width:w,height:800});
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await p.keyboard.press('/');assert.equal(await p.evaluate(()=>document.activeElement.id),'search');
  for(const [q,id] of [['构想LAB','ideaLab'],['商业画布','ideaLab'],['Word','write'],['Excel','grid'],['PS','pixel'],['剪映','cut'],['mac 清理','LightClean']]){
   await p.fill('#search',q);await count(1);assert.equal(await p.locator('article').getAttribute('data-id'),id);
  }
  await p.fill('#search','empty___');await count(0);await p.click('#reset');
  await p.getByRole('button',{name:'Mac 原生',exact:true}).click();await count(3);
  for(const a of require('../src/catalog.json').filter(a=>a.asset&&!a.sourceOnly)){
   await p.click('[data-id="'+a.id+'"] .get');
   assert.equal(await p.locator('#name').textContent(),a.title);
   const href=await p.locator('#detail .main').getAttribute('href');
   assert(href.endsWith('/'+a.asset));assert(!href.includes('latest'));
   assert.match(await p.locator('#hash').textContent(),/^[a-f0-9]{64}$/);
   await p.keyboard.press('Escape');
  }
  await p.getByRole('button',{name:'全部',exact:true}).click();
  await p.selectOption('#sort','size');assert.equal(await p.locator('article').first().getAttribute('data-id'),'chapters');
  await p.click('[data-id=write] .info');await p.click('.star');await p.click('#detail .close');await p.reload();await p.click('#saved');await count(1);
  assert.equal(await p.locator('article').getAttribute('data-id'),'write');
  await p.setViewportSize({width:390,height:720});await p.click('.info');await p.click('.star');await p.click('#detail .close');await count(0);
  await p.click('#reset');await p.click('#about');assert(await p.isVisible('#rules'));await p.keyboard.press('Escape');
  for(const a of require('../src/catalog.json').filter(a=>a.group!=='Mac')){
   const selector='[data-id="'+a.id+'"]';
   const url=await p.locator(selector+' .get').evaluate(el=>el.href);
   assert(url.endsWith('/apps/'+a.id+'.html'));
   await p.click(selector+' .info');
   if(a.id!=='meet'&&base.startsWith('file:')){
    assert.equal(await p.locator('#detail .main').textContent(),'打开本地应用');
    const data=fs.readFileSync(new URL(url));
    assert.equal(createHash('sha256').update(data).digest('hex'),await p.locator('#hash').textContent());
   }else if(a.id==='meet'){assert.equal(await p.locator('#detail [download]').count(),0)}
   else{
    const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#detail [download]')]);
    const bytes=fs.readFileSync(await dl.path());
    assert.equal(createHash('sha256').update(bytes).digest('hex'),await p.locator('#hash').textContent());
   }
   await p.click('#detail .close');
  }
  await p.click('[data-id=write] .get');await p.waitForSelector('#paper');
  if(!file){
   await p.click('#home');
   await p.waitForSelector('#open');assert.equal(p.url(),base+'workspace/index.html');
  }
  assert.deepEqual(errors,[]);console.log('PASS: discovery, 15 listings, search, favorites, mobile, 3 Mac links, 10 verified HTML files, live launch');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
