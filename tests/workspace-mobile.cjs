// Run against the generated workspace with Chrome touch emulation.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {execFileSync} = require('node:child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'mobile-workspace-'));
const movie = path.join(dir,'手机视频.mp4');
execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:duration=4:rate=25','-c:v','libx264','-pix_fmt','yuv420p',movie]);

(async()=>{
  const browser = await chromium.launch({channel:'chrome',args:['--disable-gpu']});
  const page = await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844}});
  const editor = page.frameLocator('#editor'), el = s=>editor.locator(s);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(10000);
  const snap = name=>page.screenshot({path:path.join(dir,name+'.png')});
  const tap = s=>page.locator(s).tap();
  const fit = async name=>{
    for (const [width,height] of [[320,640],[844,390],[390,844]]) {
      await page.setViewportSize({width,height});
      for (const body of [page.locator('body'),el('body')]) {
        const size=await body.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
        assert(size[0]<=width+1,name+' '+width+' overflow '+size);
      }
      assert(await page.isVisible('#tabOpen'));
    }
    await snap(name);
  };
  async function choose(selector,file) {
    const [input] = await Promise.all([page.waitForEvent('filechooser'),tap(selector)]);
    await input.setFiles(file);
    await page.waitForSelector('#name:enabled');
  }
  try {
    console.log(dir);
    await page.addInitScript(()=>{
      window.showOpenFilePicker=window.showSaveFilePicker=undefined;
      Object.defineProperty(navigator,'canShare',{value:()=>true});
      Object.defineProperty(navigator,'share',{value:async data=>{window.shared=data.files[0].name;}});
    });
    await page.goto(new URL('workspace/index.html',process.env.BASE || 'http://127.0.0.1:4286/').href);
    for (const width of [320,375,390]) {
      await page.setViewportSize({width,height:844});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && innerWidth===visualViewport.width));
    }
    await snap('home');
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:45000});
    await page.context().setOffline(true);
    await page.reload();
    await page.waitForSelector('#open');
    await tap('#install');
    assert(await page.isVisible('#phoneInstructions'));
    await tap('#guide .round');
    await tap('[data-new=write]');
    await page.waitForSelector('#name:enabled');
    await el('#paper').fill('手机文档内容');
    await fit('write');
    assert(await page.isHidden('#saveFile'));
    await tap('#saveAs');
    await tap('#copyCancel');
    await tap('#saveAs');
    await tap('#copyShare');
    assert.match(await page.evaluate(()=>window.shared),/docx$/);
    assert(await page.isVisible('.file-tab.dirty'));
    await tap('#saveAs');
    const [doc] = await Promise.all([page.waitForEvent('download'),tap('#copyDownload')]);
    assert(fs.readFileSync(await doc.path()).includes(Buffer.from('手机文档内容')));
    await tap('#tabOpen');
    await tap('[data-new=grid]');
    await page.waitForSelector('#name:enabled');
    await el('[aria-label="B2"]').fill('321');
    await el('[aria-label="A2"]').tap();
    await fit('grid');
    await tap('#tabOpen');
    await tap('[data-example=slides]');
    await page.waitForSelector('#name:enabled');
    await el('#start').waitFor();
    await fit('slides');
    await el('#start').tap();
    await el('#exit').waitFor();
    const deck=await el('#deck').boundingBox();
    const touch=await page.context().newCDPSession(page);
    for (const [type,x] of [['touchStart',.8],['touchMove',.4],['touchEnd',0]]) {
      await touch.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x:deck.x+x*deck.width,y:deck.y+deck.height/2}]:[]});
    }
    await el('#num').filter({hasText:'2 /'}).waitFor();
    await snap('show');
    await el('#exit').tap();
    await tap('#tabOpen');
    await choose('#open',{name:'手机文档.docx',mimeType:'application/octet-stream',buffer:fs.readFileSync(await doc.path())});
    assert.equal(await el('#paper').innerText(),'手机文档内容');
    await tap('#tabOpen');
    await choose('[data-media=pixel]','src/workspace/icon-128.png');
    await el('#rotate').tap();
    await fit('pixel');
    await tap('#tabOpen');
    await choose('[data-media=play]',movie);
    await fit('play');
    await tap('#switchTool');
    await page.waitForSelector('#name:enabled');
    await el('#start').fill('0.3');
    await el('#end').fill('2.4');
    await fit('cut');
    const [clip]=await Promise.all([page.waitForEvent('download'),el('#exportButton').tap()]);
    assert.match(clip.suggestedFilename(),/mp4$/);
    await tap('#tabListButton');
    await page.locator('#tabList button').first().tap();
    assert.equal(await el('#paper').innerText(),'手机文档内容');
    assert.deepEqual(errors,[]);
    console.log('PASS touch menus, download, share, tabs, six tools, swipe and clip');
  } catch (e) {
    await snap('error');
    console.error(errors,await page.locator('#toast').textContent());
    throw e;
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
