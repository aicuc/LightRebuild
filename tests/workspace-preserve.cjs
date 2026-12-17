// Run after scripts/build.py. Use an in-memory writable handle for both file:// and localhost.
const {chromium} = require('playwright-core');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {pathToFileURL} = require('node:url');
const base = process.env.BASE || pathToFileURL(path.resolve('docs') + '/').href;
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'light-preserve-'));
const fixture = action => execFileSync(process.env.PYTHON || 'python3',['tests/preserve.py',action,dir],{stdio:'inherit'});

(async () => {
  fixture('make');
  const browser = await chromium.launch({channel:'chrome',args:['--disable-gpu'],timeout:150000});
  const page = await browser.newPage(), errors = [], warnings = [], downloads = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('download', d => downloads.push(d.suggestedFilename()));
  page.on('dialog', d => { warnings.push(d.message()); return d.dismiss(); });
  const field = selector => page.frameLocator('#editor').locator(selector);
  const paper = field('#paper'), cell = ref => field('[aria-label="'+ref+'"]');
  const bytes = async () => Buffer.from(await page.evaluate(async () => new Uint8Array(await disk.file.arrayBuffer())));
  try {
    await page.addInitScript(() => {
      if (window !== top) return;
      window.pickers = 0;
      window.showSaveFilePicker = async () => {
        window.pickers++;
        throw new DOMException('取消','AbortError');
      };
      Object.defineProperty(window,'launchQueue',{value:{setConsumer(consume) {
        window.launch = ({name,data}) => {
          const disk = window.disk = {file:new File([data],name),writes:0};
          consume({files:[{kind:'file',name,getFile:async () => disk.file,queryPermission:async () => 'granted',async createWritable() {
            let pending;
            return {
              async write(blob) { pending = blob; },
              async close() { disk.file = new File([pending],name); disk.writes++; }
            };
          }}]});
        };
      }}});
    });
    await page.goto(new URL('workspace/index.html',base).href);
    for (const ext of ['docx','xlsx']) {
      const name = 'in.' + ext, original = fs.readFileSync(path.join(dir,name));
      await page.evaluate(input => window.launch(input),{name,data:new Uint8Array(original)});
      await page.locator('.file-tab.active').filter({hasText:name}).waitFor();
      await page.waitForSelector('#saveFile:enabled');
      let writes = 0;
      async function save() {
        await page.waitForSelector('.file-tab.active.dirty');
        await page.keyboard.press('Control+s');
        await page.waitForFunction(n => disk.writes === n,++writes);
        await page.waitForSelector('.file-tab.active:not(.dirty)');
        assert.deepEqual(warnings,[]);
        return bytes();
      }
      if (ext === 'docx') {
        await paper.getByText('正文',{exact:true}).evaluate(el => getSelection().selectAllChildren(el));
        await page.keyboard.insertText('正文修改');
      } else await cell('B2').fill('20');
      fs.writeFileSync(path.join(dir,'first.'+ext),await save());

      if (ext === 'docx') {
        await paper.getByText('强调',{exact:true}).evaluate(el => getSelection().selectAllChildren(el));
        await field('[data-cmd=bold]').click();
      } else {
        await cell('A3').fill('');
        await cell('D7').fill('=B2*10');
      }
      fs.writeFileSync(path.join(dir,'second.'+ext),await save());
      for (let i=0; i<(ext==='docx' ? 2 : 3); i++) await field('#undo').click();
      assert.deepEqual(await save(),original);

      // Unsafe edits must leave the original untouched, with a non-modal hint.
      if (ext==='docx') await paper.fill('只剩文字');
      else await cell('B5').fill('覆盖合并区域');
      await page.keyboard.press('Control+s');
      await page.locator('#toast').filter({hasText:'另存为'}).waitFor();
      await page.waitForSelector('#saveFile:enabled');
      assert.deepEqual(warnings,[]);
      assert.deepEqual(downloads,[]);
      assert.equal(await page.evaluate(() => window.pickers),0);
      assert.equal(await page.evaluate(() => disk.writes),writes);
      assert.deepEqual(await bytes(),original);
      await page.waitForSelector('.file-tab.active.dirty');
    }
    fixture('check');
    assert.deepEqual(errors,[]);
    console.log('PASS DOCX and XLSX original saves, formatting, repeated writes, undo and silent protection against unsafe edits');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(dir,{recursive:true,force:true}));
