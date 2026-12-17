'use strict';

// File handles stay in the top-level window. Only an explicit save action can
// create a write job, and only the editor that owns that job can supply bytes.
let saveSequence = 0;
const fileFormat = name => extension(name) === 'jpg' ? 'jpeg' : extension(name);
const saveShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘S' : 'Ctrl+S';

function saveTarget(tab) {
  const file = tab.file, source = file && fileFormat(file.name);
  const format = tab.id === 'pixel' ? tab.imageFormat || source :
    ['txt','md','csv','tsv'].includes(source) ? source : tools[tab.id].types[0];
  const original = file && tab.handles.find(h => h?.name === file.name);
  const handle = original?.createWritable && format === source && tab.name === file.name &&
    !['psd','mp4'].includes(format) ? original : null;
  return {format,handle,original};
}

function saveStatus(tab) {
  if (tab.job) return '正在保存…';
  if (tab.dirty) return '有修改未保存';
  if (tab.written) return '已保存';
  if (tab.saved) return '已请求下载';
  return tab.id === 'play' ? '本机播放' : '本机编辑';
}

function showSaveAction(tab) {
  const button = $('saveFile');
  button.hidden = ['cut','play'].includes(tab.id);
  button.disabled = !tab.ready || !!tab.job;
  $('export').classList.toggle('primary',tab.id === 'cut');
  if (button.hidden) return;
  const {handle,format} = saveTarget(tab);
  const action = handle ? '保存' : '另存为';
  button.querySelector('span').textContent = action;
  button.title = handle ? '保存到原位置（' + saveShortcut + '），按住 Shift 点击可另存为' :
    '另存为 ' + format.toUpperCase() + '（' + saveShortcut + '）';
}

function saveError(tab, error) {
  const job = tab.job;
  if (!job) return;
  send(tab,{type:'writeResult',token:job.token,ok:false});
  tab.job = null;
  if (tab === session) updateToolbar();
  if (error.name === 'AbortError') return;
  const message = error.name === 'NotAllowedError' || error.name === 'SecurityError' ?
    '没有写入权限，请允许访问，或另存为新文件。' : error.name === 'NotFoundError' ?
    '原文件已移动或删除，请另存为新文件。' : error.message || '保存失败，请另存为新文件。';
  notify('「' + tab.label + '」' + message);
}

function suggestedName(tab,format,saveAs) {
  const stem = tab.name.replace(/\.(docx?|xlsx?|pptx?|txt|md|csv|tsv|png|jpe?g|webp|psd)$/i,'')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim() || '未命名';
  const ext = format === 'jpeg' && /\.jpg$/i.test(tab.name) ? 'jpg' : format;
  const copy = tab.file && tab.name === tab.file.name && (saveAs || fileFormat(tab.name) === format);
  return stem + (copy ? ' - 副本' : '') + '.' + ext;
}

// Request access while the click/keystroke still has transient activation.
// No writes on open, on tab changes, or after a rejected permission prompt.
async function requestSave(tab, saveAs = false) {
  if (!tab?.ready || tab.job || tab.id === 'play') return;
  if (tab.id === 'cut') return send(tab,{type:'save'});
  const {format,handle,original} = saveTarget(tab);
  const direct = !saveAs && !!handle;
  if (!direct && typeof window.showSaveFilePicker !== 'function') {
    notify('当前环境无法选择保存位置，将下载副本。');
    return send(tab,{type:'save',format});
  }
  const job = tab.job = {token:++saveSequence,format,direct};
  updateToolbar();
  try {
    if (direct) {
      if (handle.requestPermission && await handle.requestPermission({mode:'readwrite'}) !== 'granted') {
        throw new DOMException('未获写入权限','NotAllowedError');
      }
      job.handle = handle;
      job.before = tab.file;
    } else {
      const name = suggestedName(tab,format,saveAs);
      const ext = format === 'jpeg' ? ['.jpg','.jpeg'] : ['.'+format];
      const options = {suggestedName:name, types:[{description:format.toUpperCase(),
        accept:{'application/octet-stream':ext}}], excludeAcceptAllOption:true};
      if (original?.kind === 'file') options.startIn = original;
      job.handle = await window.showSaveFilePicker(options);
      if (fileFormat(job.handle.name) !== format) throw Error('扩展名不匹配，请保存为 ' + ext.join(' 或 ') + '。');
      const same = original && await job.handle.isSameEntry?.(original);
      if (same && !handle) throw Error('请另选文件名，保留原件。');
      for (const other of documents) {
        if (other === tab) continue;
        const target = other.job?.handle || other.handles?.find(h => h?.name === other.file?.name);
        if (target && await job.handle.isSameEntry?.(target)) throw Error('目标文件已在另一标签中打开，请另选文件名。');
      }
      job.before = same ? tab.file : await job.handle.getFile();
    }
    send(tab,{type:'prepareWrite',token:job.token,format,direct});
  } catch (error) { saveError(tab,error); }
}

async function writeResult(tab,data) {
  const job = tab.job;
  if (!job || job.token !== data.token || !job.before || job.writing) return;
  job.writing = true;
  const {handle,before} = job;
  let writer;
  async function checkVersion() {
    const current = await handle.getFile();
    if (current.size !== before.size || current.lastModified !== before.lastModified) {
      throw Error('文件已被其他程序修改，未覆盖。请用 Shift+' + saveShortcut + ' 另存为。');
    }
  }
  try {
    if (job.direct && data.unchanged) {
      await checkVersion();
      send(tab,{type:'writeResult',token:job.token,ok:true,name:before.name});
      return;
    }
    if (data.error || !(data.blob instanceof Blob)) throw Error(data.error || '无法生成文件。');
    if (data.warning && before.size && !confirm('保存「'+handle.name+'」会覆盖原文件。'+data.warning+
        '\n确定继续覆盖吗？取消后可用“导出副本”保留原文件。')) {
      throw new DOMException('已取消','AbortError');
    }
    await checkVersion();
    writer = await handle.createWritable({mode:'exclusive'});
    await writer.write(data.blob);
    await checkVersion();
    await writer.close();
    writer = null;
    const fresh = await handle.getFile();
    if (fresh.size !== data.blob.size) throw Error('无法核实写入结果，请检查磁盘上的文件。');
    tab.file = fresh;
    tab.files = [fresh];
    tab.handles = [handle];
    tab.mode = 'file';
    tab.initialName = tab.name = fresh.name;
    tab.lastFile = null;
    rememberCurrent(tab);
    send(tab,{type:'writeResult',token:job.token,ok:true,name:fresh.name});
    // The editor acknowledges the snapshot. Later edits remain dirty.
  } catch (error) {
    if (writer) { try { await writer.abort(); } catch { /* The stream may already be closed. */ } }
    saveError(tab,error);
  }
}
