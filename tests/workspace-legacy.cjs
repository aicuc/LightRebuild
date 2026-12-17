// Optional integration test using LibreOffice only as an independent fixture writer.
const {chromium} = require('playwright-core');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {pathToFileURL} = require('node:url');
const base = process.env.BASE || pathToFileURL(path.resolve('docs') + '/').href;
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'light-legacy-'));
const fixture = action => execFileSync(process.env.PYTHON || 'python3',['tests/legacy.py',action,dir],{stdio:'inherit'});

(async () => {
  fixture('make');
  const browser = await chromium.launch({channel:'chrome',args:['--disable-gpu'],timeout:150000});
  const page = await browser.newPage({viewport:{width:1360,height:875}}), errors = [];
  page.setDefaultTimeout(30000);
  page.on('pageerror', e => errors.push(e.message));
  const editor = page.frameLocator('#editor');
  const cell = ref => editor.locator('[aria-label="'+ref+'"]');
  const select = async name => {
    await page.locator('.file-tab .tab-select').filter({hasText:name}).click();
    await page.waitForSelector('#name:enabled');
  };
  async function save(ext) {
    assert.equal(await page.innerText('#export span'),'导出 '+ext.toUpperCase()+' 副本');
    const [download] = await Promise.all([page.waitForEvent('download'),page.click('#export')]);
    assert.equal(download.suggestedFilename(),'sample - 副本.'+ext);
    await download.saveAs(path.join(dir,'out.'+ext));
  }
  try {
    await page.addInitScript(() => {
      if (window !== top) return;
      window.pickers = 0;
      window.showSaveFilePicker = () => { pickers++; throw Error('unexpected picker'); };
      Object.defineProperty(window,'launchQueue',{value:{setConsumer(consume) {
        window.launchLegacy = (bytes,name) => {
          window.original = new File([bytes],name);
          window.writes = 0;
          consume({files:[{name,kind:'file',getFile:async () => original,
            async queryPermission() { return 'granted'; },
            async createWritable() {
              let output;
              return {
                async write(blob) { output = blob; },
                async close() { window.original = new File([output],name); writes++; }
              };
            }
          }]});
        };
      }}});
    });
    await page.goto(new URL('workspace/index.html',base).href);
    const files = ['sample.xls','sample.ppt'].map(name=>path.join(dir,name));
    const originals = files.map(file=>fs.readFileSync(file));
    await page.setInputFiles('#pick',files);
    await page.waitForSelector('.file-tab:nth-child(2)');
    await select('sample.xls');
    assert.equal(await cell('A2').inputValue(),'铅笔');
    assert.equal(await cell('D4').inputValue(),'15');
    await editor.locator('#sheets').selectOption('清单');
    assert.equal(await cell('C1').inputValue(),'-87.25');
    await editor.locator('#sheets').selectOption('采购');
    await cell('B2').fill('6');
    // Switch before the old input blurs. Its edit still belongs to 采购.
    await editor.locator('#sheets').selectOption('清单');
    await editor.locator('#undo').click();
    assert.equal(await cell('D4').inputValue(),'15');
    await editor.locator('#redo').click();
    assert.equal(await cell('D4').inputValue(),'17.5');
    await select('sample.ppt');
    const runs = editor.locator('.original-page.active .layout-run');
    assert.equal(await runs.first().innerText(),'旧版演示测试');
    assert.equal(await editor.locator('.slide-thumb').count(),3);
    await editor.locator('.original-page.active img.layout-picture').waitFor();
    await editor.locator('.slide-thumb').nth(1).click();
    assert.equal(await runs.first().innerText(),'第二页标题');
    await runs.first().fill('改过的第二页');
    await save('pptx');
    await select('sample.xls');
    assert.equal(await cell('D4').inputValue(),'17.5');
    await save('xlsx');
    fixture('check');
    for (const [i,file] of files.entries()) {
      assert.deepEqual(fs.readFileSync(file),originals[i]);
      await page.setInputFiles('#pick',{name:'bad'+path.extname(file),mimeType:'application/octet-stream',buffer:Buffer.from('broken')});
      await page.locator('#toast').filter({hasText:/损坏|不支持|不受支持|无法/}).waitFor();
      assert.equal(await page.locator('.file-tab').count(),2);
    }
    // Native Office writes are limited to safe edits. Verify both the actual
    // file and a LibreOffice conversion instead of trusting the status text.
    const prompts = [];
    page.on('dialog',d => { prompts.push(d.message()); return d.dismiss(); });
    const launch = async ext => {
      const name = 'editable.'+ext;
      await page.evaluate(([bytes,n])=>window.launchLegacy(bytes,n),
        [new Uint8Array(fs.readFileSync(path.join(dir,'sample.'+ext))),name]);
      await select(name);
    };
    const readBack = async () => Buffer.from(await page.evaluate(async () => new Uint8Array(await original.arrayBuffer())));
    for (const ext of ['doc','xls']) {
      await launch(ext);
      const field = ext==='doc' ? editor.locator('#paper') : cell('A2');
      await field.fill(ext==='doc' ? '中文正文修改后' : '铅笔新名称');
      await field.press('Control+s');
      await page.waitForFunction(()=>writes===1);
      await page.locator('#state').filter({hasText:'已保存'}).waitFor();
      await (ext==='doc' ? field : cell('B2')).fill(ext==='doc' ? '中文正文修改后再次保存' : '20');
      await page.click('#saveFile');
      await page.waitForFunction(()=>writes===2);
      const result = await readBack();
      assert.equal(result.subarray(0,8).toString('hex'),'d0cf11e0a1b11ae1');
      fs.writeFileSync(path.join(dir,'edited.'+ext),result);
      if (ext==='xls') {
        await cell('D2').fill('123');
        await page.click('#saveFile');
        await page.locator('#toast').filter({hasText:'另存为 XLSX'}).waitFor();
        assert.equal(await page.evaluate(()=>writes),2);
        assert.deepEqual(await readBack(),result);
        await page.waitForSelector('.file-tab.active.dirty');
      }
    }
    fixture('check-write');
    await launch('ppt');
    await editor.locator('.slide-thumb').last().click();
    assert.equal(await runs.last().innerText(),'谢谢观看');
    await runs.last().fill('谢谢观看测试姓名');
    await runs.last().press('Control+s');
    await page.locator('#state').filter({hasText:'已保存'}).waitFor();
    assert.equal(await page.inputValue('#name'),'editable.ppt');
    const result = await readBack();
    assert.equal(result.subarray(0,8).toString('hex'),'d0cf11e0a1b11ae1');
    fs.writeFileSync(path.join(dir,'edited.ppt'),result);
    await editor.locator('#undo').click();
    await page.waitForSelector('.file-tab.active.dirty');
    await page.click('#saveFile');
    await page.waitForFunction(() => writes === 2);
    await page.locator('#state').filter({hasText:'已保存'}).waitFor();
    assert.deepEqual(await readBack(),originals[1]);
    await runs.last().fill('');
    await page.click('#saveFile');
    await page.locator('#toast').filter({hasText:'另存为 PPTX'}).waitFor();
    assert.equal(await page.evaluate(() => writes),2);
    assert.equal(await page.evaluate(() => pickers),0);
    assert.deepEqual(await readBack(),originals[1]);
    assert.deepEqual(prompts,[]);
    await page.waitForSelector('.file-tab.active.dirty');
    fixture('check-ppt');
    assert.deepEqual(errors,[]);
    console.log('PASS mixed legacy Office tabs, editing, export, intact originals and invalid inputs');
  } catch (e) {
    await page.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});
    console.error({dir,errors,toast:await page.textContent('#toast')});
    throw e;
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
