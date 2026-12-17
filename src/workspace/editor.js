'use strict';

// Public helpers used by the unmodified single-file tools.
const $ = id => document.getElementById(id);
const tool = document.body.dataset.tool;
const say = message => {
  if (tool === 'slides' && matchMedia('(pointer: coarse)').matches) {
    message = message.replace(/(?:放映时用 ← → 翻页，Esc 退出|用 ← → 翻页，放映时按 Esc 退出)/,'放映时左右滑动翻页');
  }
  // The file picker belongs to the workspace and accepts a narrower set.
  $('status').textContent = tool === 'write' ? message.replace(/可打开 .*?。/, '') : message;
};
const extension = {write:'docx', grid:'xlsx', slides:'pptx'}[tool];
const isMedia = ['pixel','cut','play'].includes(tool);
const local = location.protocol === 'file:';
const session = {ready:false, loading:false, active:true, modified:false, name:'', file:null, imported:false};
const send = (type, detail = {}) => {
  if (parent !== window) parent.postMessage({type, ...detail}, local ? '*' : location.origin);
};

// The standalone tools set "dirty" on edits, imports and exports. Relay only
// transitions. The parent owns the single beforeunload / navigation prompt.
Object.defineProperty(window, 'dirty', {
  get() { return session.modified; },
  set(value) {
    if (value === session.modified || (!value && session.capturing)) return;
    session.modified = value;
    if (session.ready) send('dirty', {value});
  }
});
const replaceOK = () => !dirty || confirm('当前编辑尚未保存，确定替换吗？');

function setActive(active) {
  session.active = active;
  if (active) return;
  session.closeExport?.();
  // A file launch can switch tabs without first focusing the parent toolbar.
  // Commit a formula or cell as we would when the user clicks away.
  if (tool === 'grid') document.activeElement?.blur();
  if (tool === 'play' || tool === 'cut') mediaEditor.pause();
}

// Drag events do not bubble across frame boundaries. Capture only file drops,
// leaving text selections and the native editing gestures in the current tab.
async function dropFiles(e) {
  const data = e.dataTransfer;
  if (!data.types.includes('Files')) return;
  e.preventDefault();
  e.stopPropagation();
  document.body.classList.remove('file-over');
  const files = Array.from(data.files);
  if (tool === 'play' && session.ready && mediaEditor.dropCaption(files)) return;
  // File handles must be requested synchronously while the drop is readable.
  const handles = await Promise.all(Array.from(data.items).filter(item => item.kind === 'file')
    .map(async item => {
      try { return await item.getAsFileSystemHandle?.(); }
      catch { return null; }
    }));
  try { send('dropFiles', {files, handles}); }
  catch { send('dropFiles', {files, handles:[]}); }
}

function pick(accept, handle) {
  const file = session.file;
  if (tool === 'play' && !file) return mediaEditor.pickCaption(accept);
  if (!file || !accept.split(',').some(type => type.startsWith('.') ?
      file.name.toLowerCase().endsWith(type) : file.type === type)) {
    throw Error('文件格式与编辑器不匹配，请重新选择文件。');
  }
  return handle(file);
}

function download(blob, name) {
  // The standalone tools normally download from their own export callbacks.
  // Capture the main output before it reaches the browser's download manager.
  if (session.capturing) {
    session.output = {blob,ext:name.split('.').pop().toLowerCase()};
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function saveText(text, name, type = 'text/plain') {
  download(new Blob([text], {type:type + ';charset=utf-8'}), name);
}

async function readTextFormat(file) {
  if (file.size > 2**21) throw Error('请使用 2 MiB 以内的 UTF-8 文件');
  let text;
  try {
    text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
  } catch {
    throw Error('文件编码不是 UTF-8，请先转换为 UTF-8 再编辑，以免保存时出现乱码。');
  }
  return {bom:text.startsWith('\ufeff') ? '\ufeff' : '', eol:text.match(/\r\n?|\n/)?.[0] || '\n',
    trailing:/[\r\n]$/.test(text)};
}

function plainOutput(ext) {
  const {bom,eol,trailing} = session.textFormat;
  let text, type, note;
  if (tool === 'grid') {
    const sep = ext === 'tsv' ? '\t' : ',';
    const quote = v => {
      const s = String(v ?? '').replace(/\r\n?|\n/g,eol);
      return s.includes(sep) || /["\n\r]/.test(s) ? '"' + s.replaceAll('"','""') + '"' : s;
    };
    text = Array.from(rows,row => Array.from(row || [],quote).join(sep)).join(eol) + (trailing ? eol : '');
    type = ext === 'tsv' ? 'text/tab-separated-values' : 'text/csv';
  } else {
    text = paper.innerText.replace(/\r\n?|\n/g,eol);
    type = 'text/plain';
    if (paper.querySelector('b,i,u,strong,em,h1,h2,li,span[style]')) note = '纯文本只保存文字，不保留排版。';
  }
  return {blob:new Blob([bom,text],{type:type+';charset=utf-8'}),ext,note};
}

async function generateOutput(format) {
  if (format === 'doc' || format === 'xls') {
    const blob = await session.buildLegacy();
    if (!blob) throw Error('无法安全写回旧版文件，原件未改动。请另存为 ' + extension.toUpperCase() + '。');
    return {blob,ext:format};
  }
  if (session.textFormat && format) return plainOutput(format);
  if (tool === 'slides' && deck.children.length > 200) throw Error('一次最多导出 200 页');
  let result;
  session.capturing = true;
  try {
    if (isMedia) await mediaEditor.save(format);
    else $(extension).onclick();
    result = session.output;
  } finally {
    session.capturing = false;
    session.output = null;
  }
  if (format === 'ppt' && result?.ext === 'pptx' && session.buildLegacy) {
    const blob = await session.buildLegacy(result.blob);
    if (!blob) throw Error('此修改无法安全写回旧版 PPT，原件未改动。请另存为 PPTX。');
    return {blob,ext:format};
  }
  if (!result || (format && result.ext !== format)) throw Error('文件格式已改变，请重新保存。');
  if (session.buildOriginal) {
    const patched = await session.buildOriginal(result.blob);
    if (patched) result.blob = patched;
    else result.warning = '当前修改需要重新生成文件，图片、样式、表格或复杂公式等内容可能丢失。';
  }
  return result;
}

async function saveEditor({token,format,direct,copyOnly,mobile}) {
  if (!session.ready || session.loading || session.pending || tool === 'play') {
    if (token) send(mobile ? 'mobileCopy' : 'prepared',{token,error:'编辑器正忙，请稍后重试。'});
    return;
  }
  try {
    const snapshot = session.step.snapshot();
    session.pending = {token,snapshot};
    if (direct && !session.step.changed(session.diskVersion)) {
      send('prepared',{token,unchanged:true});
      return;
    }
    const {blob,ext,warning,note} = await generateOutput(format);
    if (token) {
      send(mobile ? 'mobileCopy' : 'prepared',{token,blob,format,warning,note});
      return;
    }
    const stem = session.name.replace(/\.(docx?|xlsx?|pptx?|txt|md|csv|tsv|html|png|jpe?g|webp|psd|mp4)$/i, '')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || '未命名';
    const suffix = tool === 'cut' ? ' - 片段' : session.imported ? ' - 副本' : '';
    const name = stem + suffix + '.' + ext;
    download(blob,name);
    // Downloading a copy never commits edits to a writable original.
    if (!copyOnly) session.step.saved(snapshot);
    session.pending = null;
    send('saved',{name,value:dirty});
  } catch (error) {
    const message = error.message || '导出失败，请重试。';
    if (token) send(mobile ? 'mobileCopy' : 'prepared',{token,error:message});
    else send('error',{message});
    if (session.pending?.token === token) session.pending = null;
  }
}

function finishWrite({token,ok,name}) {
  if (!token || session.pending?.token !== token) return;
  const {snapshot} = session.pending;
  session.pending = null;
  if (!ok) return;
  session.name = name;
  session.imported = true;
  session.diskVersion = snapshot;
  session.step.saved(snapshot);
  send('written',{token,value:dirty});
}

async function openEditor({mode, file, files, name}) {
  session.loading = true;
  try {
    if (mode === 'file') {
      // A disk-backed File can become unreadable after the first overwrite.
      // Keep an immutable source package for later edits and undo.
      if (/\.(docx?|xlsx?|pptx?)$/i.test(file.name)) {
        if (file.size > 64*2**20) throw Error('请使用 64 MiB 以内的 Office 文件。');
        file = new File([await file.arrayBuffer()],file.name,{type:file.type,lastModified:file.lastModified});
      } else if (/\.(txt|md|csv|tsv)$/i.test(file.name)) {
        session.textFormat = await readTextFormat(file);
      }
      if (isMedia) {
        await mediaEditor.open(file, files);
      } else if (tool === 'grid' && /\.xls$/i.test(file.name)) {
        await importLegacyXls(file);
        session.buildLegacy = () => {
          keepSheet();
          return saveLegacyXls(file,workbook);
        };
      } else if (tool === 'slides' && /\.ppt$/i.test(file.name)) {
        await importLegacyPpt(file);
      } else if (tool === 'write' && /\.doc$/i.test(file.name)) {
        paper.innerText = await readLegacyDoc(file);
        session.buildLegacy = () => {
          if (paper.querySelector(':not(br,div,p),[style],[align]')) return null;
          return saveLegacyDoc(file,paper.innerText);
        };
        document.querySelector('main > .noPrint').textContent =
          '旧版 DOC 仅预览正文，可能包含隐藏文字或修订。简单改字可直接保存，复杂修改请另存为 DOCX。';
        stats();
      } else {
        session.file = file;
        await $('open').onclick();
        if (/\.(docx|xlsx)$/i.test(file.name)) session.buildOriginal = prepareOriginal(file);
      }
    } else if (mode === 'blank' || mode === 'example') {
      const example = mode === 'example';
      if (tool === 'write') {
        paper.replaceChildren();
        if (example) {
          paper.innerHTML = '<h1>项目会议纪要</h1><div>本次讨论聚焦新版本的首次使用体验。</div>' +
            '<h2>会议结论</h2><div>保留最常用的编辑功能，让用户打开文件就能开始工作。</div>' +
            '<h2>下一步</h2><ul><li>整理三份测试文件</li><li>邀请五位同事试用，记录操作中遇到的问题</li></ul>';
        }
        stats();
      } else if (!example && tool === 'grid') {
        load([]);
      } else if (!example && tool === 'slides') {
        input.value = '';
        index = 0;
        render();
      }
    } else throw Error('无法识别打开方式。');
    if (tool === 'write' && !/\.doc$/i.test(file?.name || '')) {
      document.querySelector('main > .noPrint').textContent = session.textFormat
        ? '保存为原格式的 UTF-8 纯文本。要保留标题、粗体等样式，请导出 DOCX 副本。'
        : '可编辑正文、标题、粗体和斜体。预览中表格显示为段落，图片、页眉和批注可能不显示。';
    }
    if (tool === 'grid' && !/\.xls$/i.test(file?.name || '')) {
      document.querySelector('main > p').textContent =
        '支持常用公式和区域计算，最多 2000 行 × 26 列。样式、图表和合并单元格无法完整预览，日期可能显示为序号。导出 CSV 只包含当前工作表，保留公式。';
    }
    session.imported = mode === 'file';
    session.name = name || file?.name || '未命名';
    if (tool !== 'play') {
      session.step = installHistory();
      session.diskVersion = session.step.snapshot();
    }
    const imageFormat = () => $('format').value.toLowerCase();
    if (tool !== 'play') installExports();
    session.ready = true;
    send('opened',{imageFormat:tool === 'pixel' ? imageFormat() : undefined,
      legacyWrite:!!session.buildLegacy,animated:!!session.animated});
    if (tool === 'play') mediaEditor.current();
    if (mode === 'blank' && session.active) {
      const field = $('paper') || $('outline') || document.querySelector('.cell');
      field.focus({preventScroll:true});
    }
  } catch (error) {
    send('error', {message:error.message || '文件无法打开，请检查格式。'});
  } finally {
    session.file = null;
    session.loading = false;
  }
}

addEventListener('DOMContentLoaded', () => {
  if (matchMedia('(pointer: coarse)').matches) installTouchControls();
  if (tool === 'slides') $('outline').placeholder = '第一行输入标题，下一行开始写正文。';
  addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing) return;
    const key = e.key.toLowerCase();
    if (!['s','o'].includes(key) && (!session.step || !['z','y'].includes(key))) return;
    e.preventDefault();
    if (key === 'z' || key === 'y') session.step(key === 'y' || e.shiftKey);
    else if (!e.repeat && key === 'o') send('chooseFiles');
    else if (!e.repeat) send('requestSave',{saveAs:e.shiftKey});
  });
  addEventListener('dragover', e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    document.body.classList.add('file-over');
  });
  addEventListener('dragleave', e => {
    if (!e.relatedTarget) document.body.classList.remove('file-over');
  });
  addEventListener('drop', dropFiles, true);
  addEventListener('message', e => {
    if (e.source !== parent || parent === window || !e.data) return;
    if (local ? !['null', 'file://'].includes(e.origin) : e.origin !== location.origin) return;
    const {type, name} = e.data;
    if ((type === 'visibility' || type === 'open') && typeof e.data.active === 'boolean') setActive(e.data.active);
    if (type === 'open' && !session.loading && !session.ready) openEditor(e.data);
    if (type === 'rename' && typeof name === 'string') session.name = name;
    if (type === 'save' || type === 'prepareWrite') saveEditor(e.data);
    if (type === 'writeResult') finishWrite(e.data);
    if (type === 'history') session.step?.(e.data.redo);
  });
  send('ready');
});

// Each frame owns its menu so print, focus and downloads stay with the
// selected document. Full-format exports use the workspace naming rules.
function installExports() {
  const bar = document.querySelector('main > .bar');
  const trigger = document.createElement('button');
  trigger.id = 'exportButton';
  bar.append(trigger);
  if (tool === 'cut') {
    trigger.textContent = '导出片段';
    trigger.onclick = () => send('requestExport');
    return;
  }
  const formats = {
    write:[['docx','Word 文档'],['pdf','打印 / PDF'],['txt','纯文本'],['html','网页']],
    grid:[['xlsx','Excel 工作簿'],['csv','当前表 · 保留公式'],['values','当前表 · 仅结果']],
    slides:[['pptx','演示文稿'],['pdf','打印 / PDF'],['outline','文字提纲']],
    pixel:[['png','透明背景可用'],['jpeg','白色背景'],['webp','网页图片'],['psd','白底合成图']]
  }[tool];
  trigger.textContent = '导出';
  trigger.setAttribute('aria-haspopup','menu');
  trigger.setAttribute('aria-expanded','false');
  trigger.setAttribute('aria-controls','exportMenu');
  const menu = document.createElement('div');
  menu.id = 'exportMenu';
  menu.hidden = true;
  menu.setAttribute('role','menu');
  menu.setAttribute('aria-label','导出格式');
  bar.append(menu);
  function close() {
    menu.hidden = true;
    trigger.setAttribute('aria-expanded','false');
  }
  function open(last=false) {
    menu.hidden = false;
    trigger.setAttribute('aria-expanded','true');
    position();
    (last ? menu.lastElementChild : menu.firstElementChild).focus({preventScroll:true});
  }
  function position() {
    if (menu.hidden) return;
    const rect = trigger.getBoundingClientRect();
    menu.style.right = Math.max(8,innerWidth-rect.right)+'px';
    menu.style.top = rect.bottom+5+'px';
    menu.style.maxHeight = Math.max(40,innerHeight-rect.bottom-14)+'px';
  }
  session.closeExport = close;
  trigger.onclick = () => menu.hidden ? open() : close();
  trigger.onkeydown = e => {
    if (['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault();
      open(e.key==='ArrowUp');
    }
  };
  menu.onkeydown = e => {
    const items = [...menu.children], index = items.indexOf(e.target);
    if (e.key==='Escape') { close(); trigger.focus(); }
    else if (e.key==='Tab') { close(); trigger.focus(); return; }
    else if (e.key==='Home') items[0].focus();
    else if (e.key==='End') items.at(-1).focus();
    else if (e.key==='ArrowDown') items[(index+1)%items.length].focus();
    else if (e.key==='ArrowUp') items.at(index-1).focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener('pointerdown',e=>{
    if (!menu.contains(e.target) && e.target!==trigger) close();
  },true);
  addEventListener('resize',position);
  addEventListener('blur',close);
  for (const [key,label] of formats) {
    const item = document.createElement('button');
    item.setAttribute('role','menuitem');
    item.tabIndex = -1;
    item.dataset.export = key;
    const ext = {outline:'TXT',values:'CSV',webp:'WebP'}[key] || key.toUpperCase();
    const badge = document.createElement('span');
    badge.textContent = ext;
    item.append(badge,label);
    menu.append(item);
    item.onclick = () => {
      close();
      trigger.focus({preventScroll:true});
      if (!session.active || session.pending) return;
      if (key==='pdf') return window.print();
      if (key===extension || tool==='pixel') {
        return send('requestExport',{format:tool==='pixel' ? key : undefined});
      }
      // Reuse the single-file serializers without marking the source saved.
      const action = ['outline','csv'].includes(key) ? 'save' : key;
      session.capturing = true;
      try {
        $(action).onclick();
        const stem = session.name.replace(/\.(docx?|xlsx?|pptx?|txt|md|csv|tsv|html)$/i,'') || '未命名';
        const suffix = {outline:' - 提纲',values:' - 结果'}[key] || '';
        const {blob,ext} = session.output;
        session.capturing = false;
        download(blob,stem+suffix+'.'+ext);
      } catch (error) {
        send('error',{message:error.message || '导出失败，请重试。'});
      } finally {
        session.capturing = false;
        session.output = null;
      }
    };
  }
}

function installTouchControls() {
  if (tool === 'play') document.querySelector('.tips').textContent = '轻点视频显示播放控件，点下方列表切换视频。';
  if (tool === 'slides') {
    let origin;
    deck.addEventListener('touchstart',e=>{
      origin = document.body.classList.contains('show') && e.touches.length===1 ? e.touches[0] : null;
    },{passive:true});
    deck.addEventListener('touchend',e=>{
      if (!origin || !document.body.classList.contains('show')) return;
      const end=e.changedTouches[0], dx=end.clientX-origin.clientX, dy=end.clientY-origin.clientY;
      origin=null;
      if (Math.abs(dx)>45 && Math.abs(dx)>Math.abs(dy)*1.6) go(index+(dx<0 ? 1 : -1));
    },{passive:true});
    deck.addEventListener('touchcancel',()=>{origin=null;});
  }
  // Keep the edited row inside the scrollable viewport after the keyboard
  // changes the frame size. Never move the caret or interrupt composition.
  function revealInput() {
    const el=document.activeElement;
    if (el?.matches('.cell,#fx,#outline,.layout-run,input[type=number]')) {
      el.scrollIntoView({block:'nearest',inline:'nearest'});
    }
  }
  addEventListener('resize',()=>requestAnimationFrame(revealInput));
  document.addEventListener('focusin',()=>requestAnimationFrame(revealInput));
}
