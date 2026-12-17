// Exercise the workspace menus in a disposable browser profile.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const exportFile = require('./export-menu.cjs');

(async()=>{
  const browser = await chromium.launch({channel:'chrome',args:['--disable-gpu']});
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const frame = page.frameLocator('#editor');
  const field = selector=>frame.locator(selector);
  const menu = field('#exportMenu'), button=field('#exportButton');
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.print=()=>{window.printCalled=true;};});
  try {
    await page.goto(new URL('workspace/index.html',process.env.BASE || 'http://127.0.0.1:4286/').href);
    for (const [tool,outputs] of Object.entries({
      write:['docx','pdf','txt','html'],grid:['xlsx','csv','values'],
      slides:['pptx','pdf','outline'],pixel:['png','jpeg','webp','psd']
    })) {
      if (tool==='pixel') await page.setInputFiles('#pick','src/workspace/icon-128.png');
      else await page.click('[data-example='+tool+']');
      await page.waitForSelector('#saveFile:enabled');
      assert.deepEqual(await page.locator('.editbar button:visible').allTextContents(),['另存为','保存']);
      if (tool==='write') await field('#paper').fill('菜单测试文字');
      if (tool==='grid') await field('[aria-label=A1]').fill('菜单测试文字');
      if (tool==='slides') await field('#outline').fill('菜单测试文字');
      for (const width of [320,1280]) {
        await page.setViewportSize({width,height:760});
        await button.press('ArrowDown');
        await menu.waitFor();
        assert.deepEqual(await menu.locator('button').evaluateAll(items=>items.map(i=>i.dataset.export)),outputs);
        const rect=await menu.boundingBox();
        assert(rect.x>=0 && rect.x+rect.width<=width && rect.y+rect.height<=760);
        await page.keyboard.press('Escape');
        assert(await menu.isHidden());
      }
      for (const key of outputs) {
        if (key==='pdf') {
          await exportFile(page,key);
          assert(await button.evaluate(()=>window.printCalled));
        } else if (!['docx','xlsx','pptx'].includes(key)) {
          const [download] = await Promise.all([page.waitForEvent('download'),exportFile(page,key)]);
          const bytes=fs.readFileSync(await download.path());
          assert(bytes.length>0);
          const ext = {values:'csv',outline:'txt'}[key] || key;
          assert(download.suggestedFilename().endsWith('.'+ext));
          if (tool!=='pixel') {
            assert(bytes.toString().includes('菜单测试文字'));
            assert(await page.locator('.file-tab.active.dirty').count());
          }
        }
        assert(await menu.isHidden());
      }
      await page.click('#back');
      console.log('PASS',tool,outputs.join(', '));
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });
