const {chromium}=require('playwright-core'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url'),{execFileSync}=require('node:child_process');
const base=process.env.BASE||pathToFileURL(path.resolve('docs')+'/').href;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'light-formats-'));
const fixture=action=>execFileSync(process.env.PYTHON||'python3',['tests/formats.py',action,dir],{stdio:'inherit'});
(async()=>{
 console.log(dir);
 fixture('make');
 const browser=await chromium.launch({channel:'chrome'});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>{console.log(e);errors.push(e.message)});
 page.on('dialog',d=>d.accept());
 page.setDefaultTimeout(15000);
 const go=id=>page.goto(base+'apps/'+id+'.html');
 async function open(name){
  const [fc]=await Promise.all([page.waitForEvent('filechooser'),page.click('#open')]);
  await fc.setFiles(path.join(dir,name));
 }
 async function save(id,ext=id){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#'+id)]);
  await file.saveAs(path.join(dir,'out.'+ext));console.log('saved',ext);
 }
 try{
  await go('write');await open('in.docx');await page.waitForSelector('#paper b');
  await page.evaluate(()=>{let p=document.createElement('div');p.textContent='新增';document.getElementById('paper').append(p)});
  await save('docx');await go('write');await open('out.docx');await page.waitForSelector('#paper h1');
  assert.match(await page.innerText('#paper'),/新增/);
  await go('slides');await open('in.pptx');await page.waitForFunction(()=>document.querySelector('#outline').value.includes('第二站'));
  await page.fill('#outline',(await page.inputValue('#outline'))+'\n新增');await save('pptx');
  await go('slides');await open('out.pptx');await page.waitForFunction(()=>document.querySelector('#outline').value.includes('新增'));
  await go('grid');await open('in.xlsx');await page.waitForSelector('#sheets');
  assert.equal(await page.inputValue('[aria-label=D2]'),'27');
  await page.fill('[aria-label=B2]','4');await page.keyboard.press('Enter');
  await page.selectOption('#sheets','备注');await page.selectOption('#sheets','预算');
  assert.equal(await page.inputValue('[aria-label=D2]'),'36');await save('xlsx');
  await go('grid');await open('out.xlsx');await page.waitForSelector('#sheets');assert.equal(await page.inputValue('[aria-label=D2]'),'36');
  for(let i=0;i<4;i++){
   await go('pixel');await open('in'+i+'.psd');await page.waitForSelector('#image');
   const color=await page.evaluate(()=>[...document.querySelector('#image').getContext('2d').getImageData(5,6,1,1).data]);
   assert.deepEqual(color,[27,126,219,255]);
  }
  await page.click('#rotate');await page.selectOption('#format','PSD');await save('save','psd');
  await go('pixel');await open('out.psd');await page.waitForSelector('#image');
  assert.match(await page.innerText('#info'),/40 × 80/);
  assert.deepEqual(errors,[]);fixture('check');
 }catch(e){console.log('status',await page.innerText('#status'));throw e}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
