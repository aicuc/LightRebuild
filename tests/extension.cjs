const exportFile = require('./export-menu.cjs');
// Run after scripts/build.py using playwright-core and its matching full Chromium.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const folder = path.resolve('dist/LightRebuild-Chrome');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', timeout: 120000,
    headless: true,
    args: ['--disable-gpu', '--disable-extensions-except=' + folder, '--load-extension=' + folder]
  });
  try {
    context.setDefaultTimeout(60000);
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    assert.match(worker.url(), /^chrome-extension:\/\/[a-p]{32}\/background\.js$/);
    await context.setOffline(true);
    const errors = [];
    context.on('weberror', e => errors.push(e.error().message));
    context.on('console', msg => {if (msg.type() === 'error') errors.push(msg.text())});
    // Exercise the installed toolbar callback without changing any user profile.
    const [page, ids] = await Promise.all([
      context.waitForEvent('page'),
      worker.evaluate(async () => {
        if (!chrome.action.onClicked.hasListener(openWorkspace)) throw Error('No toolbar listener');
        const tabs = await Promise.all([openWorkspace(), openWorkspace()]);
        tabs.push(await openWorkspace());  // The first page may still be loading.
        return tabs.map(tab => tab.id);
      })
    ]);
    assert.equal(new Set(ids).size, 1, 'rapid clicks should create one workspace');
    await page.waitForURL(new URL('index.html', worker.url()).href);
    for (const [tool, ext] of [['write','docx'], ['grid','xlsx'], ['slides','pptx']]) {
      await page.click('[data-example=' + tool + ']');
      await page.waitForSelector('#saveFile:enabled');
      if (tool === 'write') {
        const text = '重新点击扩展图标时保留未导出的文字';
        const paper = page.frameLocator('#editor').locator('#paper');
        await paper.fill(text);
        const other = await context.newPage();
        const activated = await worker.evaluate(async () => {
          const tab = await openWorkspace();
          const [active] = await chrome.tabs.query({active:true, windowId:tab.windowId});
          return active.id;
        });
        assert.equal(activated, ids[0], 'toolbar should focus the existing tab');
        assert.equal(context.pages().filter(p => p.url() === page.url()).length, 1);
        assert.equal(await paper.innerText(), text);
        await other.close();
      }
      const [download] = await Promise.all([page.waitForEvent('download'), exportFile(page)]);
      assert.equal(path.extname(download.suggestedFilename()), '.' + ext);
      assert.equal(await download.failure(), null);
      await page.click('#back');
    }
    if (process.platform === 'darwin') {
      const {execFileSync} = require('node:child_process');
      const doc = execFileSync('textutil',['-convert','doc','-format','txt','-stdin','-stdout'],
        {input: '扩展离线打开旧版中文文档'});
      await page.setInputFiles('#pick', {name:'中文测试.doc', mimeType:'application/msword', buffer:doc});
      await page.waitForSelector('#saveFile:enabled');
      const paper = page.frameLocator('#editor').locator('#paper');
      assert.match(await paper.innerText(), /扩展离线打开旧版中文文档/);
      await paper.fill('扩展离线修改文档');
      const [download] = await Promise.all([page.waitForEvent('download'),exportFile(page)]);
      assert.equal(download.suggestedFilename(), '中文测试 - 副本.docx');
      assert.equal(await download.failure(), null);
    }
    assert.deepEqual(errors, []);
    console.log('MV3 in a temporary profile, toolbar tab reuse and offline DOCX/XLSX/PPTX exports OK');
  } finally {
    await context.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
