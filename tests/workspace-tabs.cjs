const exportFile = require('./export-menu.cjs');
// Run after scripts/build.py. BASE can be the URL of docs/ or an extracted site.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {pathToFileURL} = require('node:url');

const base = process.env.BASE || pathToFileURL(path.resolve('docs') + '/').href;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-tabs-'));
const fixture = (name, text) => ({name, mimeType:'text/plain', buffer:Buffer.from(text)});

(async () => {
  const browser = await chromium.launch({channel:'chrome', args:['--disable-gpu'], timeout:150000});
  const page = await browser.newPage({viewport:{width:1280,height:820}});
  const prompts = [], errors = [];
  let discard = false, pickerOpens = 0;
  page.setDefaultTimeout(30000);
  page.on('filechooser', () => pickerOpens++);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', dialog => {
    prompts.push(dialog.type());
    return discard ? dialog.accept() : dialog.dismiss();
  });

  const tabs = page.locator('#tabs > .file-tab');
  const editor = page.frameLocator('#editor');
  const paper = editor.locator('#paper');
  const cell = ref => editor.locator('[aria-label="' + ref + '"]');
  const ready = id => page.waitForSelector('#work:has(#editor[src="editors/' + id + '.html"]) #name:enabled');
  const count = n => page.waitForFunction(n => document.querySelectorAll('#tabs > .file-tab').length === n,n);
  const dirty = n => page.waitForFunction(n => document.querySelectorAll('#tabs > .file-tab.dirty').length === n,n);
  async function addWorkspace() {
    const before = await tabs.count(), pickers = pickerOpens;
    await page.click('#tabOpen');
    await page.waitForSelector('#home:not([hidden]) #open');
    assert.equal(pickerOpens,pickers);
    assert.equal(page.context().pages().length,1);
    assert.equal(await tabs.count(),before+1);
    assert.equal(await tabs.last().locator('.tab-select').getAttribute('aria-pressed'),'true');
    assert.match(await tabs.last().innerText(),/工作台/);
    assert.equal(await page.locator('#editor').count(),0);
  }
  async function select(index, id) {
    await tabs.nth(index).locator('.tab-select').click();
    await ready(id);
    assert.equal(await tabs.nth(index).evaluate(t => t.classList.contains('active')),true);
    assert.equal(await page.locator('#editor').count(),1);
  }
  async function save(expected) {
    const [download] = await Promise.all([page.waitForEvent('download'),exportFile(page)]);
    assert.equal(download.suggestedFilename(),expected);
    const file = path.join(dir,expected);
    await download.saveAs(file);
    return file;
  }

  try {
    console.log(browser.version(), dir);
    // Simulate Chrome sending repeated launches into the same running window.
    await page.addInitScript(() => {
      if (window !== top) return;
      Object.defineProperty(window, 'launchQueue', {value:{
        setConsumer(consume) {
          window.launchDocuments = entries => consume({files:entries.map(([name,text]) => {
            const file = new File([text],name,{type:'text/plain'});
            return {kind:'file',name,getFile:async () => file};
          })});
        }
      }});
      // Use the ordinary file input to observe when a chooser is requested.
      Object.defineProperty(window,'showOpenFilePicker',{value:undefined});
    });
    await page.goto(new URL('workspace/index.html',base).href);
    await page.waitForSelector('#open');
    await page.evaluate(() => window.launchDocuments([
      ['笔记.txt','桌面打开的文档'], ['预算.csv','数量,单价,小计\n7,6,=A2*B2']
    ]));
    await count(2);
    await ready('write');
    assert.equal(await paper.innerText(),'桌面打开的文档');
    await page.fill('#name','归档记录');
    await paper.fill('保留的第一份修改');
    await dirty(1);
    await select(1,'grid');
    assert.equal(await cell('C2').inputValue(),'42');
    await cell('A2').fill('9');
    await dirty(2);
    await page.evaluate(() => window.launchDocuments([['补充.md','第二次启动']]));
    await count(3);
    await ready('write');
    assert.equal(await paper.innerText(),'第二次启动');
    assert.equal(page.context().pages().length,1);
    // Shift explicitly requests an independent workspace, without moving any files.
    const [other] = await Promise.all([
      page.context().waitForEvent('page'),
      page.click('#tabOpen',{modifiers:['Shift']})
    ]);
    await other.waitForSelector('#home:not([hidden]) #open');
    assert.equal(await other.locator('.file-tab').count(),0);
    assert.equal(await other.evaluate(() => window.opener),null);
    await other.close();
    await count(3);
    assert.equal(await paper.innerText(),'第二次启动');

    // Each "+" adds its own closable workspace. Creating a file in the first
    // one replaces it in place, leaving the second workspace and edits intact.
    await addWorkspace();
    await page.click('#examplesTab');
    await page.click('#gridView');
    await addWorkspace();
    assert.equal(await page.getAttribute('#listView','aria-pressed'),'true');
    await tabs.nth(3).locator('.tab-select').click();
    assert.equal(await page.getAttribute('#gridView','aria-pressed'),'true');
    assert(await page.isVisible('#examples'));
    await page.click('[data-new="write"]');
    await ready('write');
    assert.equal(await tabs.count(),5);
    assert.equal(await tabs.nth(3).locator('.tab-select').getAttribute('aria-pressed'),'true');
    assert.match(await tabs.last().innerText(),/工作台/);
    assert.equal(await paper.textContent(),'');
    await tabs.nth(3).locator('.tab-close').click();
    // A rejected file leaves the workspace usable. An already open recent
    // file goes back to its edited tab without leaving an empty tab behind.
    await page.setInputFiles('#pick',fixture('损坏的文档.docx','broken'));
    await page.locator('#toast').filter({hasText:'损坏的文档.docx'}).waitFor();
    assert(await page.isVisible('#open'));
    assert.equal(await tabs.count(),4);
    await page.click('#recentTab');
    await page.locator('#recents button').filter({hasText:'笔记.txt'}).click();
    await count(3);
    await dirty(2);
    await ready('write');
    assert.equal(await tabs.first().locator('.tab-select').getAttribute('aria-pressed'),'true');
    assert.equal(await page.inputValue('#name'),'归档记录');
    assert.equal(await paper.innerText(),'保留的第一份修改');
    const doc = await save('归档记录 - 副本.docx');
    await dirty(1);
    assert.equal(await tabs.nth(1).evaluate(t => t.classList.contains('dirty')),true);
    await select(1,'grid');
    assert.equal(await cell('C2').inputValue(),'54');
    const grid = await save('预算 - 副本.xlsx');
    await dirty(0);

    // Only an explicit Open action invokes the picker. Cancelling leaves the
    // workspace ready for a second choice, and multiple files use it just once.
    await addWorkspace();
    const [cancel] = await Promise.all([page.waitForEvent('filechooser'),page.keyboard.press('ControlOrMeta+o')]);
    await cancel.setFiles([]);
    assert.equal(await tabs.count(),4);
    assert(await page.isVisible('#open'));
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'),page.click('#open')]);
    assert(chooser.isMultiple());
    await chooser.setFiles([doc,grid]);
    await count(5);
    await ready('write');
    assert.equal(await paper.innerText(),'保留的第一份修改');
    await select(4,'grid');
    assert.equal(await cell('C2').inputValue(),'54');
    await page.click('#tabHome #back');
    await page.waitForSelector('#open');
    assert.equal(await tabs.count(),5);

    // Two different files can share a basename. They must retain distinct edits.
    await page.setInputFiles('#pick',[fixture('同名.txt','甲'),fixture('同名.txt','乙')]);
    await count(7);
    await ready('write');
    assert.equal(await paper.innerText(),'甲');
    const labels = await tabs.locator('.tab-label').allTextContents();
    assert.notEqual(labels[5],labels[6]);
    await paper.fill('甲改');
    await dirty(1);
    await select(6,'write');
    assert.equal(await paper.innerText(),'乙');
    await paper.fill('乙改');
    await dirty(2);
    await select(5,'write');
    assert.equal(await paper.innerText(),'甲改');

    // Dropping onto an editor should forward the files instead of navigating the frame.
    // A malformed background file must leave its successful neighbors alone.
    await paper.evaluate(el => {
      const dataTransfer = new DataTransfer();
      for (const [name,text] of [['有效.md','第一次拖入'],['无效.docx','broken'],['第二份.md','第二次拖入']]) {
        dataTransfer.items.add(new File([text],name,{type:'application/octet-stream'}));
      }
      for (const type of ['dragenter','dragover','drop']) {
        el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
      }
    });
    await page.waitForSelector('#toast:not([hidden])');
    await count(9);
    assert.equal((await tabs.allTextContents()).some(label => label.includes('无效.docx')),false);
    await ready('write');
    assert.equal(await paper.innerText(),'第一次拖入');
    await select(8,'write');
    assert.equal(await paper.innerText(),'第二次拖入');
    await select(6,'write');
    assert.equal(await paper.innerText(),'乙改');
    assert.deepEqual(prompts,[]);

    // Close an inactive dirty tab, cancel first and then accept. No other edit is lost.
    await tabs.nth(5).locator('.tab-close').click();
    assert.deepEqual(prompts,['confirm']);
    assert.equal(await tabs.count(),9);
    assert.equal(await paper.innerText(),'乙改');
    discard = true;
    await tabs.nth(5).locator('.tab-close').click();
    await count(8);
    await dirty(1);
    assert.equal(await paper.innerText(),'乙改');
    await page.setViewportSize({width:375,height:800});
    await select(0,'write');
    assert.equal(await paper.innerText(),'保留的第一份修改');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await addWorkspace();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await tabs.last().locator('.tab-close').click();
    await count(8);
    // An unsaved background tab must protect the window even on the home screen.
    await page.click('#back');
    await page.waitForSelector('#open');
    const protectsEdits = () => !window.dispatchEvent(new Event('beforeunload',{cancelable:true}));
    assert(await page.evaluate(protectsEdits));
    await page.click('#tabListButton');
    await page.waitForSelector('#tabList button');
    assert.equal(await page.locator('#tabList button').count(),8);
    await page.locator('#tabList button').filter({hasText:'第二份.md'}).click();
    await ready('write');
    assert.equal(await paper.innerText(),'第二次拖入');
    for (let i=8;i>0;i--) {
      await tabs.last().locator('.tab-close').click();
      await count(i-1);
    }
    assert.deepEqual(prompts,['confirm','confirm','confirm']);
    await page.waitForSelector('#open');
    assert.equal(await page.evaluate(protectsEdits),false);
    assert.equal(await page.locator('#surface iframe').count(),0);
    assert.deepEqual(errors,[]);
    assert.equal(page.context().pages().length,1);
    console.log('PASS: workspace tabs, repeated launches, multi-open, state, independent exports, duplicates, drops, errors and closing');
  } catch (error) {
    await page.screenshot({path:path.join(dir,'failure.png')}).catch(() => {});
    console.error({errors,prompts,tabs:await tabs.allTextContents(),toast:await page.textContent('#toast',{timeout:500}).catch(() => '')});
    throw error;
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
