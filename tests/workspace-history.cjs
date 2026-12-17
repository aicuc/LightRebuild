const exportFile = require('./export-menu.cjs');
// Run after scripts/build.py. Inputs are in-memory text and our own PPTX export.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {pathToFileURL} = require('node:url');
const base = process.env.BASE || pathToFileURL(path.resolve('docs') + '/').href;

(async () => {
  const browser = await chromium.launch({channel:'chrome',args:['--disable-gpu'],timeout:150000});
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const editor = page.frameLocator('#editor'), field = selector => editor.locator(selector);
  const paper = field('#paper'), outline = field('#outline');
  const cell = ref => field('[aria-label="' + ref + '"]');
  const undo = () => field('#undo').click(), redo = () => field('#redo').click();
  const ready = () => page.waitForSelector('#saveFile:enabled');
  const modified = yes => page.waitForSelector('.file-tab.active' + (yes ? '.dirty' : ':not(.dirty)'));
  const fixture = (name, text) => ({name,mimeType:'application/octet-stream',buffer:Buffer.from(text)});
  async function open(file) {
    await page.setInputFiles('#pick',file);
    await ready();
    assert(await field('#undo').isDisabled());
    assert(await field('#redo').isDisabled());
  }
  try {
    await page.goto(new URL('workspace/index.html',base).href);
    await open(fixture('记录.txt','原文'));
    await paper.fill('正文');
    await modified(true);
    await page.keyboard.press('ControlOrMeta+z');
    await modified(false);
    assert.equal(await paper.innerText(),'原文');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    assert.equal(await paper.innerText(),'正文');
    await paper.evaluate(el => getSelection().selectAllChildren(el));
    await field('[data-cmd=bold]').click();
    assert.match(await paper.innerHTML(),/<b>/);
    await undo();
    assert.equal(await paper.innerHTML(),'正文');

    await page.click('#tabOpen');
    await open(fixture('报价.csv','2,3,=A1*B1'));
    await cell('A1').fill('4');
    await page.keyboard.press('Control+z'); // The active cell has not blurred yet.
    assert.equal(await cell('A1').inputValue(),'2');
    await page.keyboard.press('Control+y');
    assert.equal(await cell('C1').inputValue(),'12');
    await field('#fx').fill('5');
    await undo();
    assert.equal(await cell('C1').inputValue(),'12');
    await redo();
    assert.equal(await cell('C1').inputValue(),'15');
    await cell('A1').evaluate(el => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain','7\t8\n9\t10');
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
    });
    assert.equal(await cell('B2').inputValue(),'10');
    await undo();
    assert.equal(await cell('C1').inputValue(),'15');
    assert.equal(await cell('B2').inputValue(),'');
    await field('#row').click();
    assert(await field('#redo').isDisabled());
    await field('#col').click();
    await undo();
    assert.equal(await field('.cell').count(),8);
    await undo();
    assert.equal(await cell('A1').inputValue(),'5');
    page.once('dialog', d => d.accept());
    await field('#new').click();
    assert.equal(await cell('A1').inputValue(),'');
    await undo();
    assert.equal(await cell('C1').inputValue(),'15');

    // The first tab still has its own redo transaction, even with focus in the shell.
    await page.locator('#tabs .tab-select').first().click();
    await ready();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await paper.locator('b').waitFor();
    await page.click('#tabOpen');
    await page.click('[data-new=slides]');
    await ready();
    // Accept a Chinese composition, undo it, then cancel a new composition.
    // Cancellation must not consume the redo entry or mark the tab modified.
    const ime = await page.context().newCDPSession(page);
    const compose = text => ime.send('Input.imeSetComposition',{text,selectionStart:text.length,selectionEnd:text.length});
    await outline.focus();
    await compose('di');
    await compose('di yi ye');
    await ime.send('Input.insertText',{text:'第一页'});
    await undo();
    assert.equal(await outline.inputValue(),'');
    await compose('qu');
    await compose('');
    await modified(false);
    await redo();
    assert.equal(await outline.inputValue(),'第一页');
    await field('#add').click();
    await field('#theme').selectOption({index:1});
    await undo();
    assert.equal(await field('#theme').evaluate(el => el.selectedIndex),0);
    await undo();
    assert.equal(await outline.inputValue(),'第一页');
    await redo();
    const [download] = await Promise.all([page.waitForEvent('download'),exportFile(page)]);
    await modified(false);
    await undo();
    await modified(true);
    await redo();
    await modified(false);
    await page.click('#tabOpen');
    await open(fixture('原版式.pptx',fs.readFileSync(await download.path())));
    const title = field('.original-page.active .layout-run').first();
    await title.fill('修改标题');
    await field('#next').click();
    await undo();
    assert.equal(await title.innerText(),'第一页');
    await modified(false);
    await redo();
    assert.equal(await title.innerText(),'修改标题');
    assert.deepEqual(errors,[]);
    console.log('OK: office history, saved state, shortcuts, independent tabs and PPTX layout');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
