const exportFile = require('./export-menu.cjs');
// Run on localhost in a temporary Chrome profile. Real writable streams live
// in that profile's private filesystem. No files on the desktop are opened.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const base = process.env.BASE || 'http://127.0.0.1:4286/';

(async () => {
  const browser = await chromium.launch({channel:'chrome',args:['--disable-gpu'],timeout:150000});
  const page = await browser.newPage(), errors = [], downloads = [], prompts = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('download', d => downloads.push(d.suggestedFilename()));
  page.on('dialog', d => { prompts.push(d.message()); return d.dismiss(); });
  const editor = page.frameLocator('#editor');
  const paper = editor.locator('#paper');
  const state = text => page.locator('#state').filter({hasText:text}).waitFor();
  const toast = text => page.locator('#toast').filter({hasText:text}).waitFor();
  const current = name => page.waitForFunction(n => document.querySelector('#name:enabled')?.value === n,name);
  const read = name => page.evaluate(async n => (await (await disk(n)).getFile()).text(),name);
  const launch = async (name,content) => {
    await page.evaluate(async ([n,c]) => window.launch({files:[await write(n,c)]}),[name,content]);
    await current(name);
  };

  try {
    await page.addInitScript(() => {
      if (window !== top) return;
      Object.defineProperty(window,'launchQueue',{value:{setConsumer(cb){ window.launch = cb; }}});
      window.disk = async name => (await navigator.storage.getDirectory()).getFileHandle(name,{create:true});
      window.write = async (name,content) => {
        const file = await disk(name), stream = await file.createWritable();
        await stream.write(content);
        await stream.close();
        return file;
      };
      window.pickers = [];
      window.showSaveFilePicker = async opts => {
        pickers.push(opts.suggestedName);
        if (window.cancelSave) throw new DOMException('取消','AbortError');
        return disk(window.saveName || opts.suggestedName);
      };
      // Keep normal Chrome FileSystemFileHandles and intercept only the
      // permission response or the specific point in a write being tested.
      const prototype = FileSystemFileHandle.prototype, create = prototype.createWritable;
      window.permission = 'granted';
      window.writeRequests = 0;
      prototype.queryPermission = async ({mode}) => mode === 'readwrite' ? window.permission : 'granted';
      prototype.requestPermission = async ({mode}) => {
        if (mode !== 'readwrite') return 'granted';
        window.writeRequests++;
        return window.permission = window.grantResult;
      };
      prototype.createWritable = async function(options) {
        const stream = await create.call(this,options);
        if (window.delay || window.fail) {
          const write = stream.write.bind(stream);
          stream.write = async blob => {
            await write(blob);
            if (window.fail) throw Error('模拟写入失败');
            await new Promise(resolve => window.release = resolve);
          };
        }
        return stream;
      };
    });
    await page.goto(new URL('workspace/index.html',base).href);
    await launch('notes.txt','旧文字');
    assert.equal(await page.innerText('#saveFile span'),'保存');
    assert.equal((await page.innerText('#saveAs')).trim(),'另存为');
    await paper.fill('第一版');
    await paper.press('Control+s');
    await state('已保存');
    assert.equal(await read('notes.txt'),'第一版');
    assert.equal(await page.evaluate(() => writeRequests),0);
    await paper.fill('第二版');
    await Promise.all([page.waitForEvent('download'),exportFile(page)]);
    await state('未保存');
    assert.equal(await read('notes.txt'),'第一版');
    // Neither Save nor its keyboard shortcuts may open a permission dialog.
    // A separate user action can grant access and finish the pending save.
    await page.evaluate(() => { window.permission = 'prompt'; window.grantResult = 'denied'; });
    await paper.press('Meta+s');
    await toast('允许写入');
    await page.waitForSelector('#grantWrite:enabled');
    assert.equal(await page.evaluate(() => writeRequests),0);
    assert.equal(await read('notes.txt'),'第一版');
    await page.click('#grantWrite');
    await toast(/没有写入权限|未获.*权限|拒绝/);
    await state('未保存');
    assert.equal(await page.evaluate(() => writeRequests),1);
    assert.equal(await read('notes.txt'),'第一版');
    await page.click('#saveFile');
    await toast(/允许写入|没有写入权限|拒绝/);
    await state('未保存');
    assert.equal(await page.evaluate(() => writeRequests),1);
    assert.equal(await read('notes.txt'),'第一版');
    await page.evaluate(() => { window.permission = 'prompt'; window.grantResult = 'granted'; });
    await paper.press('Control+s');
    await toast('允许写入');
    await page.click('#grantWrite');
    await state('已保存');
    assert.equal(await page.evaluate(() => writeRequests),2);
    assert.equal(await read('notes.txt'),'第二版');
    assert.deepEqual(await page.evaluate(() => pickers),[]);
    await paper.fill('第二版修订');
    await state('未保存');
    await page.evaluate(() => window.fail = true);
    await page.click('#saveFile');
    await toast('模拟写入失败');
    await state('未保存');
    assert.equal(await read('notes.txt'),'第二版');

    await page.evaluate(() => { window.fail = false; window.delay = true; });
    await paper.press('Control+s');
    await page.waitForFunction(() => !!window.release);
    await paper.fill('第三版');
    await page.evaluate(() => { window.delay = false; window.release(); });
    await toast('仍有新修改');
    await state('未保存');
    assert.equal(await read('notes.txt'),'第二版修订');
    await paper.press('Meta+s');
    await state('已保存');
    assert.equal(await read('notes.txt'),'第三版');
    assert.equal(await page.evaluate(() => writeRequests),2);
    await page.evaluate(() => write('notes.txt','外部编辑后的内容'));
    await paper.fill('保留我的编辑');
    await paper.press('Control+s');
    await toast('其他程序修改');
    await state('未保存');
    assert.equal(await read('notes.txt'),'外部编辑后的内容');

    await page.evaluate(() => window.cancelSave = true);
    await paper.press('Control+Shift+s');
    await page.waitForFunction(() => pickers.length === 1);
    await state('未保存');
    await page.evaluate(() => window.cancelSave = false);
    await paper.press('Meta+Shift+s');
    await current('notes - 副本.txt');
    assert.equal(await read('notes - 副本.txt'),'保留我的编辑');
    await paper.fill('修改新文件');
    await page.click('#saveFile');
    await state('已保存');
    assert.equal(await read('notes - 副本.txt'),'修改新文件');
    assert.equal(await read('notes.txt'),'外部编辑后的内容');
    // Renaming the proposed copy must never silently redirect a regular save.
    await page.fill('#name','归档.txt');
    await paper.fill('原地更新');
    await state('未保存');
    await page.click('#saveFile');
    await state('已保存');
    assert.equal(await read('notes - 副本.txt'),'原地更新');
    assert.equal(await page.inputValue('#name'),'归档.txt');
    assert.deepEqual(await page.evaluate(() => pickers),['notes - 副本.txt','notes - 副本.txt']);
    await page.click('#saveAs');
    await page.waitForFunction(() => pickers.length === 3);
    await state('已保存');
    assert.equal(await read('归档.txt'),'原地更新');

    for (const [name,sep] of [['数量.csv',','],['采购.tsv','\t']]) {
      await launch(name,'\uFEFFA'+sep+'B'+sep+'C\r\n1'+sep+'7'+sep+'=B2*2\r\n');
      const cell = editor.locator('[aria-label="A2"]');
      await cell.fill('a'+sep+'"b');
      await cell.press('Control+s');
      await state('已保存');
      const expected = 'A'+sep+'B'+sep+'C\r\n"a'+sep+'""b"'+sep+'7'+sep+'=B2*2\r\n';
      assert.equal(await read(name),expected);
      assert.equal(await page.evaluate(async n => (await (await disk(n)).getFile()).size,name),Buffer.byteLength(expected)+3);
    }

    await page.click('#tabOpen');
    await page.click('[data-new=write]');
    await current('未命名文档.docx');
    await paper.fill('新建内容');
    await paper.press('Control+s');
    await toast('另存为');
    await state('未保存');
    assert.equal(await paper.innerText(),'新建内容');
    assert.equal(await page.innerText('#saveFile span'),'保存');
    assert.equal(await page.evaluate(() => pickers.length),3);
    await page.click('#saveAs');
    await state('已保存');
    assert.equal(await page.innerText('#saveFile span'),'保存');
    await paper.fill('再次保存');
    await state('未保存');
    await paper.press('Meta+s');
    await state('已保存');
    assert.equal((await read('未命名文档.docx')).slice(0,2),'PK');
    assert.deepEqual(await page.evaluate(() => pickers),['notes - 副本.txt','notes - 副本.txt','归档.txt','未命名文档.docx']);
    await page.click('.file-tab.active .tab-close');
    await page.evaluate(async () => window.launch({files:[await disk('未命名文档.docx')]}));
    await current('未命名文档.docx');
    assert.equal((await paper.innerText()).trim(),'再次保存');
    // Save a new deck, reopen it in layout mode and edit the same run twice.
    await page.click('#tabOpen');
    await page.click('[data-new=slides]');
    const deck = '未命名演示.pptx';
    await current(deck);
    const outline = editor.locator('#outline');
    await outline.fill('原始标题\n第一段');
    await outline.press('Control+Shift+s');
    await state('已保存');
    async function reopenDeck() {
      await page.click('.file-tab.active .tab-close');
      await page.evaluate(async name => window.launch({files:[await disk(name)]}),deck);
      await current(deck);
    }
    await reopenDeck();
    const title = editor.locator('.original-page.active .layout-run').first();
    for (const text of ['修改标题','第二次修改']) {
      await title.fill(text);
      await state('未保存');
      await title.press('Meta+s');
      await state('已保存');
    }
    await reopenDeck();
    assert.equal(await title.innerText(),'第二次修改');
    // Images used to display a confirmation for each overwrite. Check the
    // encoded file itself to ensure a silent save actually applied the edit.
    await page.evaluate(async () => {
      const source = new OffscreenCanvas(32,18);
      source.getContext('2d').fillRect(0,0,12,8);
      window.launch({files:[await write('旋转.png',await source.convertToBlob())]});
    });
    await current('旋转.png');
    await editor.locator('#rotate').click();
    await state('未保存');
    await page.click('#saveFile');
    await state('已保存');
    assert.deepEqual(await page.evaluate(async () => {
      const image = await createImageBitmap(await (await disk('旋转.png')).getFile());
      return [image.width,image.height];
    }),[18,32]);

    // Exporting a different format must not retarget Save. Only Save As
    // switches to another file, including a different image extension.
    const [imageExport] = await Promise.all([page.waitForEvent('download'),exportFile(page,'webp')]);
    assert.equal(imageExport.suggestedFilename(),'旋转 - 副本.webp');
    assert.equal(await page.inputValue('#name'),'旋转.png');
    await page.evaluate(()=>{ window.saveName='新图片.jpg'; });
    await page.click('#saveAs');
    await current('新图片.jpg');
    await state('已保存');
    assert.deepEqual(await page.evaluate(async()=>Array.from(new Uint8Array(
      await (await (await disk('新图片.jpg')).getFile()).slice(0,2).arrayBuffer()))),[255,216]);
    await page.evaluate(()=>{ delete window.saveName; });

    // A plain File has a name but no original write handle. A regular save
    // must never trigger the picker, download a copy or discard its changes.
    await page.setInputFiles('#pick',{name:'只读.txt',mimeType:'text/plain',buffer:Buffer.from('只读内容')});
    await current('只读.txt');
    await paper.fill('继续编辑');
    await page.click('#saveFile');
    await toast('另存为');
    await state('未保存');
    assert.equal(await paper.innerText(),'继续编辑');
    assert.equal(await page.evaluate(() => pickers.length),6);
    assert.equal(await page.evaluate(() => writeRequests),2);
    assert.deepEqual(errors,[]);
    assert.deepEqual(downloads,['notes - 副本.docx','旋转 - 副本.webp']);
    assert.deepEqual(prompts,[]);
    console.log('PASS: silent save, explicit permission and Save As, abort, concurrent edits, external conflict, CSV/TSV, DOCX/PPTX reopen');
  } catch (error) {
    console.error(errors,prompts,await page.locator('#state,#toast').allTextContents());
    throw error;
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode = 1;});
