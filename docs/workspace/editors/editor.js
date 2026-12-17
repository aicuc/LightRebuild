'use strict';

// Public helpers used by the unmodified single-file tools.
const $ = id => document.getElementById(id);
const tool = document.body.dataset.tool;
const say = message => {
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
    if (value === session.modified) return;
    session.modified = value;
    if (session.ready) send('dirty', {value});
  }
});
const replaceOK = () => !dirty || confirm('当前编辑尚未导出，确定替换吗？');

function setActive(active) {
  session.active = active;
  if (active) return;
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
  const ext = isMedia ? name.split('.').pop() : extension;
  const main = name.endsWith('.' + ext);
  if (main) {
    const stem = session.name.replace(/\.(docx?|xlsx?|pptx?|txt|md|csv|tsv|html|png|jpe?g|webp|psd|mp4)$/i, '')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || '未命名';
    const suffix = tool === 'cut' ? ' - 片段' : session.imported ? ' - 副本' : '';
    name = stem + suffix + '.' + ext;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  if (main) {
    dirty = false;
    send('saved', {name});
  }
}

function saveText(text, name, type = 'text/plain') {
  download(new Blob([text], {type:type + ';charset=utf-8'}), name);
}

async function saveEditor() {
  if (!session.ready || session.loading) return;
  // Commit the active cell or formula bar even if Ctrl/Cmd+S bypassed blur.
  if (tool === 'grid') document.activeElement.blur();
  try {
    if (isMedia) return await mediaEditor.save();
    if (tool === 'slides' && deck.children.length > 200) throw Error('一次最多导出 200 页');
    $(extension).onclick();
  } catch (error) {
    send('error', {message:error.message || '导出失败，请重试。'});
  }
}

async function openEditor({mode, file, files, name}) {
  session.loading = true;
  try {
    if (mode === 'file') {
      if (isMedia) {
        await mediaEditor.open(file, files);
      } else if (tool === 'grid' && /\.xls$/i.test(file.name)) {
        await importLegacyXls(file);
      } else if (tool === 'slides' && /\.ppt$/i.test(file.name)) {
        await importLegacyPpt(file);
      } else if (tool === 'write' && /\.doc$/i.test(file.name)) {
        paper.innerText = await readLegacyDoc(file);
        document.querySelector('main > .noPrint').textContent =
          '旧版 DOC 仅提取正文，可能包含隐藏文字或修订。请核对后导出 DOCX 副本。';
        stats();
      } else {
        session.file = file;
        await $('open').onclick();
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
    session.imported = mode === 'file';
    session.name = name || file?.name || '未命名';
    session.ready = true;
    send('opened');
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
  if (tool === 'write') {
    $('html').textContent = '导出 HTML';
    $('txt').textContent = '导出 TXT';
  }
  if (tool === 'grid') {
    // Typing in a cell is an unsaved change even before the change event.
    document.addEventListener('input', e => {
      if (e.target.matches('.cell,#fx')) dirty = true;
    });
    $('new').onclick = () => {
      if (!confirm('确定清空所有工作表？此操作无法撤销。')) return;
      // The explicit confirmation above already covers the old workbook.
      session.modified = false;
      load([]);
      dirty = true;
    };
  }
  if (tool === 'slides') {
    $('outline').placeholder = '第一行输入标题，下一行开始写正文。';
    $('theme').addEventListener('change', () => { dirty = true; });
  }

  addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing) return;
    const key = e.key.toLowerCase();
    if (key !== 'o' && key !== 's') return;
    e.preventDefault();
    if (e.repeat) return;
    if (key === 'o') send('chooseFiles');
    else saveEditor();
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
    if (type === 'save') saveEditor();
  });
  send('ready');
});
