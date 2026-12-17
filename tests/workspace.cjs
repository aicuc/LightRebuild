const exportFile = require('./export-menu.cjs');
// Run after scripts/build.py. Set BASE to the URL of docs/ to test the offline PWA too.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {pathToFileURL} = require('node:url');
const {execFileSync} = require('node:child_process');
const base = process.env.BASE || pathToFileURL(path.resolve('docs') + '/').href;
const home = new URL('workspace/index.html', base).href;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'light-workspace-'));

(async () => {
  const browser = await chromium.launch({channel: 'chrome', args: ['--disable-gpu'], timeout: 150000});
  const context = await browser.newContext();
  const page = await context.newPage(), errors = [], prompts = [];
  page.setDefaultTimeout(90000);
  page.on('pageerror', e => errors.push(e.message));
  let discard = false;
  page.on('dialog', d => {
    prompts.push(d.type());
    return discard ? d.accept() : d.dismiss();
  });
  const editor = page.frameLocator('#editor');
  const paper = editor.locator('#paper'), outline = editor.locator('#outline');
  const cell = ref => editor.locator('[aria-label="' + ref + '"]');
  const ready = () => page.waitForSelector('#saveFile:enabled');
  async function start(id, mode = 'new') {
    await page.click('[data-' + mode + '=' + id + ']');
    await ready();
  }
  async function closeOnlyTab() {
    await page.click('#tabs > .file-tab.active .tab-close');
    await page.waitForSelector('#open');
    assert.equal(await page.locator('#tabs > .file-tab').count(), 0);
  }
  async function save(file, shortcut = false) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      shortcut ? page.keyboard.press('ControlOrMeta+Shift+s') : exportFile(page)
    ]);
    assert.equal(path.extname(download.suggestedFilename()), path.extname(file));
    await download.saveAs(file);
    assert.equal(fs.readFileSync(file).toString('ascii', 0, 2), 'PK');
    return download.suggestedFilename();
  }
  async function open(file) {
    await page.setInputFiles('#pick', file);
    await ready();
  }
  const fixture = (name, text) => ({name, mimeType: 'application/octet-stream', buffer: Buffer.from(text)});
  const fits = () => document.documentElement.scrollWidth <= innerWidth;
  try {
    console.log(browser.version(), home, dir);
    await page.goto(home);
    await page.waitForSelector('#open');
    for (const width of [320, 390, 720, 1280]) {
      await page.setViewportSize({width, height: 820});
      assert(await page.evaluate(fits), 'homepage overflows at width ' + width);
    }
    await page.click('#help');
    await page.waitForSelector('#guide[open] #tips');
    await page.keyboard.press('Escape');
    await page.click('#gridView');
    assert.equal(await page.getAttribute('#gridView', 'aria-pressed'), 'true');
    await page.click('#listView');
    assert.equal(await page.getAttribute('#listView', 'aria-pressed'), 'true');
    // Simulate a launch from Finder. No system defaults or user files are touched.
    await page.addInitScript(() => {
      if (window !== top) return;
      // Without a native save dialog, only Save As may download a copy.
      Object.defineProperty(window,'showSaveFilePicker',{value:undefined});
      Object.defineProperty(window, 'launchQueue', {value: {
        setConsumer(consume) {
          const file = new File(['来自桌面'], '桌面文档.TXT', {type: 'text/plain'});
          consume({files: [{kind: 'file', name: file.name, getFile: async () => file}]});
        }
      }});
    });
    await page.reload();
    await ready();
    assert.equal(await paper.innerText(), '来自桌面');
    await closeOnlyTab();

    await start('write');
    assert.equal(await paper.textContent(), '');
    await paper.fill('保留尚未导出的内容');
    await page.locator('#state').filter({hasText:'未保存'}).waitFor();
    const downloads = [];
    const recordDownload = d => downloads.push(d.suggestedFilename());
    page.on('download', recordDownload);
    await paper.press('ControlOrMeta+s');
    await page.locator('#toast').filter({hasText:'另存为'}).waitFor();
    await page.locator('#state').filter({hasText:'未保存'}).waitFor();
    assert.deepEqual(downloads, []);
    page.off('download', recordDownload);
    // Going home suspends the editor. Only closing the tab discards changes.
    await page.click('#back');
    await page.waitForSelector('#open');
    assert.deepEqual(prompts, []);
    await page.click('#tabs .tab-select');
    await ready();
    assert.equal(await paper.innerText(), '保留尚未导出的内容');
    await page.click('#tabs .tab-close');
    assert.deepEqual(prompts, ['confirm']);
    assert.equal(await paper.innerText(), '保留尚未导出的内容');
    discard = true;
    await closeOnlyTab();
    discard = false;
    assert.deepEqual(prompts.splice(0), ['confirm', 'confirm']);

    await page.setViewportSize({width: 375, height: 800});
    for (const id of ['grid', 'slides']) {
      await start(id);
      assert.equal(await (id === 'grid' ? cell('A1') : outline).inputValue(), '');
      assert(await page.evaluate(fits), id + ' shell overflows');
      assert(await editor.locator('body').evaluate(fits), id + ' editor overflows');
      await closeOnlyTab();
    }
    await page.setViewportSize({width: 1280, height: 820});

    for (const [id, ext] of [['write', 'docx'], ['grid', 'xlsx'], ['slides', 'pptx']]) {
      const file = path.join(dir, '编辑结果.' + ext);
      await start(id, 'example');
      if (id === 'write') {
        assert((await paper.innerText()).trim());
        await page.fill('#name', '会议提案');
        await paper.fill('会议记录 <修订> & 提案');
      } else if (id === 'grid') {
        assert.equal(await cell('D4').inputValue(), '86');
        await cell('B2').fill('4'); // Save before leaving the cell.
      } else {
        assert((await outline.inputValue()).includes('---'));
        await outline.fill((await outline.inputValue()) + '\n---\n第四页\n新增内容');
      }
      const exported = await save(file, id === 'grid');
      if (id === 'write') assert.equal(exported, '会议提案.docx');
      await closeOnlyTab();
      await open(file);
      if (id === 'write') assert.equal(await paper.innerText(), '会议记录 <修订> & 提案');
      if (id === 'grid') assert.equal(await cell('D4').inputValue(), '98');
      if (id === 'slides') {
        assert.equal(await editor.locator('.slide-thumb').count(), 4);
        await editor.locator('.slide-thumb').last().click();
        const runs = editor.locator('.original-page.active .layout-run');
        assert.equal(await runs.first().innerText(), '第四页');
        assert.equal(await runs.last().innerText(), '新增内容');
        await runs.last().fill('改过的正文');
      }
      const name = await save(path.join(dir, 'copy.' + ext));
      assert(name.includes('编辑结果') && name.includes('副本'), name);
      await closeOnlyTab();
      if (id === 'slides') {
        await open(path.join(dir,'copy.pptx'));
        await editor.locator('.slide-thumb').last().click();
        assert.equal(await editor.locator('.original-page.active .layout-run').last().innerText(), '改过的正文');
        await closeOnlyTab();
      }
      console.log(ext, 'round-trip OK');
    }

    if (process.platform === 'darwin') {
      // Have macOS produce an independent Word 97–2003 file with Chinese text.
      const source = path.join(dir, '旧文稿.txt'), legacy = path.join(dir, '旧文稿.doc');
      fs.writeFileSync(source, '春季会议纪要\n第三章 ABC 123');
      execFileSync('textutil', ['-convert','doc','-output',legacy,source]);
      await open(legacy);
      assert.match(await paper.innerText(), /春季会议纪要\n第三章 ABC 123/);
      await paper.fill('春季会议纪要（已修订）');
      const result = path.join(dir, '新版文稿.docx');
      assert.equal(await save(result), '旧文稿 - 副本.docx');
      await closeOnlyTab();
      await open(result);
      assert.equal(await paper.innerText(), '春季会议纪要（已修订）');
      await closeOnlyTab();
      console.log('Word 97–2003 DOC → DOCX OK');
    }
    await page.setInputFiles('#pick', fixture('旧文档.doc', 'legacy'));
    await page.locator('#toast').filter({hasText: /旧版|\.doc\b|DOCX/i}).waitFor();
    const oldMessage = await page.textContent('#toast');
    await page.setInputFiles('#pick', fixture('损坏.docx', 'broken'));
    await page.waitForFunction(previous => {
      const toast = document.querySelector('#toast');
      return toast?.offsetWidth && toast.textContent.trim() && toast.textContent !== previous;
    }, oldMessage);
    await page.waitForSelector('#open');
    await open(fixture('预算.csv', '数量,单价,小计\n7,6,=A2*B2'));
    assert.equal(await cell('C2').inputValue(), '42');
    await closeOnlyTab();
    await page.locator('#open').evaluate(button => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['拖入的笔记'], '笔记.md', {type: 'text/markdown'}));
      for (const type of ['dragenter', 'dragover', 'drop']) {
        button.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer}));
      }
    });
    await ready();
    assert.equal(await paper.innerText(), '拖入的笔记');
    await closeOnlyTab();
    await page.click('#recentTab');
    await page.locator('#recents').filter({hasText: '笔记.md'}).waitFor();
    assert(!(await page.innerText('#recents')).includes('损坏.docx'));
    await page.getByRole('button', {name: /笔记.md/}).click();
    await ready();
    assert.equal(await paper.innerText(), '拖入的笔记');
    await closeOnlyTab();
    await page.click('#clear');
    assert.equal(await page.locator('#recents button').count(), 0);
    await page.waitForSelector('#empty');

    if (!home.startsWith('file:')) {
      assert(await page.evaluate(() => isSecureContext), 'Use localhost or HTTPS for service workers.');
      await page.waitForFunction(async () =>
        (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated');
      // A fresh tab has no launchQueue mock or cached page state.
      const offline = await page.context().newPage();
      offline.setDefaultTimeout(90000);
      await page.context().setOffline(true);
      await offline.goto(home);
      await offline.click('[data-new=write]');
      await offline.frameLocator('#editor').locator('#paper').fill('离线文稿');
      console.log('offline launch OK');
    }
    assert.deepEqual(prompts, []);
    assert.deepEqual(errors, []);
    console.log('PASS: desktop launch, mobile, edits, downloads, invalid files, CSV, drag and drop');
  } catch (e) {
    await page.screenshot({path: path.join(dir, 'failure.png')}).catch(() => {});
    console.error({errors, prompts, toast: await page.textContent('#toast', {timeout: 500}).catch(() => '')});
    throw e;
  } finally {
    await browser.close();
  }
})().catch(e => {console.error(e); process.exitCode = 1});
