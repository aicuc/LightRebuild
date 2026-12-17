const exportFile = require('./export-menu.cjs');
// Run after scripts/build.py. BASE, if set, is the URL of the docs/ directory.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {pathToFileURL} = require('node:url');
const base = process.env.BASE || pathToFileURL(path.resolve('docs') + '/').href;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-media-'));
const file = name => path.join(dir, name);
const movie = file('海岸.MP4'), second = file('海岛.mp4'), image = file('照片.png');
const subtitle = file('海岸.srt');
execFileSync('ffmpeg', ['-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:duration=8:rate=25',
  '-f','lavfi','-i','sine=frequency=660:duration=8','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',movie]);
execFileSync('ffmpeg', ['-loglevel','error','-i',movie,'-frames:v','1',image]);
fs.copyFileSync(movie, second);
fs.writeFileSync(subtitle, '1\n00:00:00,100 --> 00:00:04,000\n海岸字幕\n');

(async () => {
  const browser = await chromium.launch({channel:'chrome', args:['--disable-gpu'], timeout:150000});
  const page = await browser.newPage({viewport:{width:1280,height:820}});
  page.setDefaultTimeout(60000);
  const editor = page.frameLocator('#editor'), errors = [], prompts = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => { prompts.push(dialog.message()); return dialog.dismiss(); });
  const ready = id => page.waitForSelector('#work:has(#editor[src="editors/' + id + '.html"]) #name:enabled');
  const pause = () => editor.locator('#video').evaluate(v => v.pause());
  const tabs = page.locator('#tabs > .file-tab');

  async function drop(files) {
    // Use real File objects so no large media bytes have to be serialized in JavaScript.
    const input = await page.evaluateHandle(() => {
      const el = document.createElement('input');
      el.type = 'file'; el.multiple = true; el.hidden = true;
      document.body.append(el);
      return el;
    });
    await input.setInputFiles(files);
    await input.evaluate(el => {
      const dataTransfer = new DataTransfer();
      for (const f of el.files) dataTransfer.items.add(f);
      el.remove();
      for (const type of ['dragenter','dragover','drop']) {
        document.querySelector('#open').dispatchEvent(new DragEvent(type, {dataTransfer,bubbles:true,cancelable:true}));
      }
    });
    await input.dispose();
  }

  async function closeOnlyTab() {
    await page.click('#tabs > .file-tab.active .tab-close');
    await page.waitForSelector('#open');
    assert.equal(await page.locator('#tabs > .file-tab').count(), 0);
  }

  async function save(name) {
    const [download] = await Promise.all([page.waitForEvent('download'), exportFile(page,path.extname(name).slice(1))]);
    assert.equal(download.suggestedFilename(), name);
    await download.saveAs(file(name));
    await page.locator('#state').filter({hasText:'已请求下载'}).waitFor();
    return file(name);
  }

  try {
    console.log(browser.version(), dir);
    await page.goto(new URL('workspace/index.html',base).href);
    await drop([image]);
    await ready('pixel');
    await editor.locator('#rotate').click();
    await editor.locator('#info').filter({hasText:'180 × 320'}).waitFor();
    await editor.locator('#rotate').press('ControlOrMeta+z');
    assert.match(await editor.locator('#info').textContent(), /320 × 180/);
    assert(await editor.locator('#undo').isDisabled());
    await editor.locator('#redo').click();
    assert.equal(await editor.locator('#width').inputValue(),'180');
    const psd = await save('照片 - 副本.psd');
    await editor.locator('#undo').click();
    assert.match(await editor.locator('#info').textContent(), /320 × 180/);
    await page.locator('.file-tab.dirty').waitFor();
    await editor.locator('#redo').click();
    await page.locator('.file-tab.dirty').waitFor({state:'detached'});
    await closeOnlyTab();
    await page.setInputFiles('#pick',psd);
    await ready('pixel');
    assert.match(await editor.locator('#info').textContent(), /180 × 320/);
    await closeOnlyTab();

    // A subtitle can be the first dropped item. The first video must still be primary.
    await drop([subtitle,movie,second]);
    await ready('play');
    await pause();
    assert.equal(await page.inputValue('#name'),'海岸.MP4');
    assert(await editor.locator('#exportButton').isHidden());
    assert.equal(await editor.locator('#list li').count(),2);
    await editor.locator('#status').filter({hasText:'字幕已加载'}).waitFor();
    const cue = await editor.locator('#video').evaluate(v => v.textTracks[0].cues[0].text);
    assert.equal(cue,'海岸字幕');

    await editor.locator('#list li button').last().click();
    await page.waitForFunction(() => document.querySelector('#name').value === '海岛.mp4');
    await pause();
    await page.click('#switchTool');
    await ready('cut');
    assert.equal(await page.inputValue('#name'),'海岛.mp4');
    const originalEnd = await editor.locator('#end').inputValue();
    await editor.locator('#start').fill('0.4');
    await editor.locator('#end').fill('1.8');
    await page.locator('#state').filter({hasText:'有修改'}).waitFor();
    assert.equal(await tabs.count(),1,'switching between player and clip editor should reuse its tab');
    await page.click('#back');
    await page.waitForSelector('#open');
    await page.click('#tabs .tab-select');
    await ready('cut');
    assert.equal(await editor.locator('#end').inputValue(),'1.8');
    await editor.locator('#undo').click();
    assert.equal(await editor.locator('#end').inputValue(),originalEnd);
    assert.equal(await editor.locator('#start').inputValue(),'0.4');
    await editor.locator('#undo').press('Control+y');
    assert.equal(await editor.locator('#end').inputValue(),'1.8');
    await editor.locator('#mute').check();
    await editor.locator('#undo').click();
    assert.equal(await editor.locator('#mute').isChecked(),false);
    assert.equal(prompts.length,0,'switching tabs should not discard the edit');
    await page.click('#switchTool');
    assert.equal(prompts.length,1,'switching tools must not silently discard an edit');
    assert.match(prompts[0], /未保存/);
    assert.equal(await editor.locator('#start').inputValue(),'0.4');
    const clip = await save('海岛 - 片段.mp4');
    const probe = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_streams','-of','json',clip]));
    assert(probe.streams.some(stream => stream.codec_type === 'video' && Math.abs(+stream.duration - 1.4) < .01));
    await page.click('#switchTool');
    await ready('play');
    await pause();
    assert.equal(await page.inputValue('#name'),'海岛.mp4');
    assert.equal(await editor.locator('#list li').count(),2);
    await closeOnlyTab();
    await page.click('#recentTab');
    await page.locator('#recents button').filter({hasText:'海岛.mp4'}).click();
    await ready('play');
    await closeOnlyTab();

    // Test the dedicated clip shortcut via the standard file-input fallback.
    await page.evaluate(() => Object.defineProperty(window,'showOpenFilePicker',{value:undefined}));
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-media=cut]')]);
    assert.equal(chooser.isMultiple(),false);
    await chooser.setFiles(movie);
    await ready('cut');
    await closeOnlyTab();
    await drop([subtitle]);
    await page.locator('#toast').filter({hasText:'字幕'}).waitFor();

    // Ordinary mixed drops use independent editors, including after a caption-only error.
    await drop([image,movie]);
    await ready('pixel');
    assert.equal(await tabs.count(),2);
    await editor.locator('#rotate').click();
    await editor.locator('#info').filter({hasText:'180 × 320'}).waitFor();
    await tabs.last().locator('.tab-select').click();
    await ready('play');
    assert.equal(await page.inputValue('#name'),'海岸.MP4');
    const player = page.frames().find(f => f.url().endsWith('/play.html'));
    const video = player.locator('#video');
    await video.evaluate(async v => { v.muted = true; await v.play(); });
    await tabs.first().locator('.tab-select').click();
    await ready('pixel');
    await player.waitForFunction(() => document.querySelector('#video').paused);
    assert.match(await editor.locator('#info').textContent(),/180 × 320/);
    await tabs.last().locator('.tab-close').click();
    await editor.locator('#reset').click();
    await editor.locator('#undo').click();
    assert.match(await editor.locator('#info').textContent(),/180 × 320/);
    await editor.locator('#redo').click();
    await page.locator('.file-tab.dirty').waitFor({state:'detached'});
    await closeOnlyTab();

    // The general opener creates one tab per video. The explicit player retains playlists.
    await drop([movie,second]);
    await ready('play');
    assert.equal(await tabs.count(),2);
    assert.equal(await editor.locator('#list li').count(),1);
    await tabs.last().locator('.tab-select').click();
    await ready('play');
    assert.equal(await page.inputValue('#name'),'海岛.mp4');
    assert.equal(await editor.locator('#list li').count(),1);
    await tabs.first().locator('.tab-close').click();
    await closeOnlyTab();
    const [playlist] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-media=play]')]);
    assert.equal(playlist.isMultiple(),true);
    await playlist.setFiles([movie,second]);
    await ready('play');
    assert.equal(await tabs.count(),1);
    assert.equal(await editor.locator('#list li').count(),2);
    await closeOnlyTab();
    assert.equal(prompts.length,1);
    assert.deepEqual(errors,[]);
    console.log('PASS: image and clip undo/redo, PNG and PSD, MP4 playlist and captions, clip export, switch and reopen, mixed input');
  } catch (err) {
    console.error({errors,prompts,toast:await page.textContent('#toast',{timeout:1000}).catch(() => '')});
    await page.screenshot({path:file('failure.png')}).catch(() => {});
    throw err;
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
