'use strict';

// The top-level page holds file handles. Only "Save As" may pick a path.
// Normal Save always uses the opened handle, never a name-based lookup on disk.
let saveSequence = 0;
const fileFormat = name => extension(name) === 'jpg' ? 'jpeg' : extension(name);
const macShortcuts = /Mac|iPhone|iPad/.test(navigator.platform);
const saveShortcut = macShortcuts ? '⌘S' : 'Ctrl+S';
const saveAsShortcut = macShortcuts ? '⌘⇧S' : 'Ctrl+Shift+S';
const writeAccess = {mode:'readwrite'};

function saveTarget(tab) {
  const file = tab.file, source = file && fileFormat(file.name);
  const format = tab.id === 'pixel' ? tab.imageFormat || source :
    ['txt','md','csv','tsv'].includes(source) ? source : tools[tab.id].types[0];
  const original = file && tab.handles.find(h => h?.name === file.name);
  const compatible = ['doc','xls','ppt'].includes(source) ? tab.legacyWrite :
    tab.id === 'pixel' ? ['jpeg','png','webp'].includes(source) && !tab.animated :
    source === format && !['play','cut'].includes(tab.id);
  const handle = original?.createWritable && compatible ? original : null;
  return {source,format,handle,original};
}

function saveStatus(tab) {
  if (tab.job) return '正在保存…';
  if (tab.dirty) return '有修改未保存';
  if (tab.written) return '已保存';
  if (tab.saved) return '已请求下载';
  return tab.id === 'play' ? '本机播放' : '本机编辑';
}

function showSaveAction(tab) {
  const button = $('saveFile'), copy = $('saveAs'), grant = $('grantWrite');
  button.hidden = copy.hidden = ['cut','play'].includes(tab.id);
  button.disabled = copy.disabled = grant.disabled = !tab.ready || !!tab.job;
  grant.hidden = button.hidden || !tab.needsGrant;
  if (button.hidden) return;
  const {handle,format} = saveTarget(tab);
  const downloadOnly = phone && !handle;
  button.hidden = downloadOnly;
  copy.classList.toggle('primary',downloadOnly);
  button.title = handle ? '保存到原文件「' + handle.name + '」（' + saveShortcut + '）' :
    '无法直接写入，请使用「另存为」';
  copy.title = '另存为 ' + format.toUpperCase() + '（' + saveAsShortcut + '）';
}

function saveError(tab, error) {
  const job = tab.job;
  if (!job) return;
  send(tab,{type:'writeResult',token:job.token,ok:false});
  tab.job = null;
  const denied = error.name === 'NotAllowedError' || error.name === 'SecurityError';
  if (denied && job.direct) tab.needsGrant = true;
  if (tab === session) updateToolbar();
  if (error.name === 'AbortError') return;
  const message = denied ? (job.direct ?
    '没有写入权限。点「允许写入」授权并保存，或选择「另存为」。' : '没有写入权限，请另存为其他文件。') :
    error.name === 'NotFoundError' ? '原文件已移动或删除，请另存为新文件。' :
    error.message || '保存失败，请另存为新文件。';
  notify('「' + tab.label + '」' + message);
}

function suggestedName(tab,format) {
  const stem = tab.name.replace(/\.(docx?|xlsx?|pptx?|txt|md|csv|tsv|png|jpe?g|webp|psd)$/i,'')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim() || '未命名';
  const ext = format === 'jpeg' && /\.jpg$/i.test(tab.name) ? 'jpg' : format;
  const copy = tab.file && tab.name === tab.file.name && fileFormat(tab.name) === format;
  return stem + (copy ? ' - 副本' : '') + '.' + ext;
}

async function chooseDestination(tab,job,original) {
  const {format} = job;
  const ext = format === 'jpeg' ? ['.jpg','.jpeg'] : ['.'+format];
  const options = {suggestedName:suggestedName(tab,format), types:[{description:format.toUpperCase(),
    accept:{'application/octet-stream':ext}}], excludeAcceptAllOption:true};
  if (tab.id === 'pixel') {
    const formats = ['png','jpeg','webp','psd'];
    options.types = [format,...formats.filter(f=>f!==format)].map(f=>({
      description:f.toUpperCase(),accept:{'application/octet-stream':f==='jpeg' ? ['.jpg','.jpeg'] : ['.'+f]}
    }));
  }
  if (original?.kind === 'file') options.startIn = original;
  const handle = job.handle = await window.showSaveFilePicker(options);
  if (tab.id === 'pixel' && ['png','jpeg','webp','psd'].includes(fileFormat(handle.name))) {
    job.format = fileFormat(handle.name);
  } else if (fileFormat(handle.name) !== format) throw Error('扩展名不匹配，请保存为 ' + ext.join(' 或 ') + '。');
  if (original && await handle.isSameEntry?.(original)) throw Error('请选择其他文件名，保留原件。');
  for (const other of documents) {
    if (other === tab) continue;
    const current = other.handles?.find(h => h?.name === other.file?.name);
    for (const target of [current,other.job?.handle]) {
      if (target && await handle.isSameEntry?.(target)) throw Error('目标文件已在另一标签中打开，请另选文件名。');
    }
  }
  job.before = await handle.getFile();
}

// queryPermission never prompts. An explicit click on the separate grant
// button is the only action that may ask Chrome for permission to write.
async function requestSave(tab, saveAs = false, grant = false) {
  if (!tab?.ready || tab.job || tab.id === 'play') return;
  if (tab.id === 'cut') {
    if (saveAs) return send(tab,{type:'save'});
    return notify('剪辑不会覆盖原视频，请点「导出片段」。');
  }
  const {source,format,handle,original} = saveTarget(tab);
  if (!saveAs && !handle) {
    const reason = tab.animated ? '保存会丢失动画' : !tab.file ? '新文件还没有保存位置' :
      !original?.createWritable ? '未取得原文件的写入位置' : '当前格式无法安全写回';
    return notify(reason + '，请点「另存为」保存为 ' + format.toUpperCase() + '。');
  }
  if (saveAs && typeof window.showSaveFilePicker !== 'function') {
    if (phone) {
      tab.job = {token:++saveSequence,mobile:true};
      updateToolbar();
      return send(tab,{type:'prepareWrite',token:tab.job.token,format,mobile:true});
    }
    notify('当前环境无法选择保存位置，将下载副本。');
    return send(tab,{type:'save',format,copyOnly:!!handle});
  }
  const job = tab.job = {token:++saveSequence,format:saveAs ? format : source,direct:!saveAs};
  updateToolbar();
  try {
    if (saveAs) {
      await chooseDestination(tab,job,original);
    } else {
      const permission = grant ? await handle.requestPermission(writeAccess) :
        handle.queryPermission ? await handle.queryPermission(writeAccess) :
        handle.requestPermission ? 'prompt' : 'granted';
      if (permission !== 'granted') throw new DOMException('未获写入权限','NotAllowedError');
      tab.needsGrant = false;
      job.handle = handle;
      job.before = tab.file;
    }
    send(tab,{type:'prepareWrite',token:job.token,format:job.format,direct:job.direct});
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
      throw Error('文件已被其他程序修改，未覆盖。请用「另存为」保存修改。');
    }
  }
  try {
    if (job.direct && data.unchanged) {
      await checkVersion();
      send(tab,{type:'writeResult',token:job.token,ok:true,name:tab.name});
      return;
    }
    if (data.error || !(data.blob instanceof Blob)) throw Error(data.error || '无法生成文件。');
    if (data.warning && job.direct) throw Error(data.warning + '原文件未改动，请使用「另存为」。');
    job.note = data.warning || data.note;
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
    tab.needsGrant = false;
    if (!job.direct) {
      tab.initialName = tab.name = fresh.name;
      tab.animated = false;
      if (tab.id === 'pixel') tab.imageFormat = job.format;
    }
    tab.lastFile = null;
    rememberCurrent(tab);
    send(tab,{type:'writeResult',token:job.token,ok:true,name:tab.name});
    // The editor acknowledges the snapshot. Later edits remain dirty.
  } catch (error) {
    if (writer) { try { await writer.abort(); } catch { /* The stream may already be closed. */ } }
    saveError(tab,error);
  }
}


// Generate before opening the chooser. The second tap supplies fresh user
// activation for Web Share, including after asynchronous image encoding.
function offerMobileCopy(tab,{blob,token,format,error}) {
  tab.job = null;
  send(tab,{type:'writeResult',token,ok:false});
  if (tab===session) updateToolbar();
  if (error || !(blob instanceof Blob)) return notify(error || '无法生成副本。');
  const dialog = $('mobileSave');
  if (tab!==session || dialog.open) return notify('请回到原标签重新另存。');
  const file = new File([blob],suggestedName(tab,format),{type:blob.type});
  $('copyName').textContent = file.name;
  const payload = {files:[file]};
  let share = false;
  try { share = !!navigator.share && !!navigator.canShare?.(payload); } catch {}
  $('copyShare').hidden = !share;
  $('copyShare').onclick = async () => {
    try { await navigator.share(payload); dialog.close(); }
    catch (e) { if (e.name!=='AbortError') notify('此设备无法分享该格式，请下载副本。'); }
  };
  $('copyDownload').onclick = () => {
    const link = document.createElement('a');
    const url = URL.createObjectURL(file);
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    dialog.close();
    notify('已请求下载「'+file.name+'」，原文件未改动。');
  };
  $('copyCancel').onclick = () => dialog.close();
  dialog.onclose = () => {
    if (!dialog.open) $('copyDownload').onclick = $('copyShare').onclick = null;
  };
  dialog.showModal();
}
