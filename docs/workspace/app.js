'use strict';

const $ = id => document.getElementById(id);
const web = ['http:', 'https:'].includes(location.protocol);
const local = location.protocol === 'file:';
const tools = {
  write: {name:'文档', kind:'文字文档', types:['docx','doc','txt','md'], example:'项目会议纪要', info:'标题、段落与列表'},
  grid: {name:'表格', kind:'电子表格', types:['xlsx','csv','tsv'], example:'办公用品采购表', info:'单价计算与自动求和'},
  slides: {name:'演示', kind:'演示文稿', types:['pptx'], example:'周末旅行计划', info:'多页提纲与放映'},
  pixel: {kind:'图片', types:['png','jpg','jpeg','webp','psd']},
  cut: {kind:'视频剪辑', types:['mp4']},
  play: {kind:'视频', types:['mp4','webm','mov','m4v','mkv','ogv']}
};
// The shared picker always opens MP4 in the player. Cutting is an explicit action.
const format = new Map(Object.entries(tools).filter(([id]) => id !== 'cut')
  .flatMap(([id,t]) => t.types.map(ext => [ext,id])));
const subtitles = ['srt','vtt'];
const legacy = new Map([['xls','XLSX'], ['ppt','PPTX']]);
const extension = name => name.slice(name.lastIndexOf('.') + 1).toLowerCase();
const targetOrigin = local ? '*' : location.origin;
let session, toastTimer;

function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, 4800);
}

function fileRow(tool, name, info, example) {
  const row = document.createElement('button');
  if (example) row.dataset.example = tool;
  // Only the fixed tool identifiers go into markup, never a local file name.
  row.innerHTML = '<strong><svg class="paper '+tool+'"><use href="#'+tool+'"/></svg><b></b></strong>' +
    '<span class="kind"></span><span class="info"></span><svg class="icon"><use href="#arrow"/></svg>';
  row.title = name;
  row.querySelector('b').textContent = name;
  row.querySelector('.kind').textContent = tools[tool].kind;
  row.querySelector('.info').textContent = info;
  return row;
}

for (const [id,t] of Object.entries(tools)) {
  if (!t.example) continue;
  const name = t.example + '.' + t.types[0];
  const row = fileRow(id, name, t.info, true);
  row.onclick = () => edit(id, 'example', name);
  $('examples').append(row);
  document.querySelector('[data-new="'+id+'"]').onclick = () => edit(id, 'blank', '未命名'+t.name+'.'+t.types[0]);
}

function showRecent(show) {
  $('examplesTab').setAttribute('aria-pressed', !show);
  $('recentTab').setAttribute('aria-pressed', show);
  $('examples').hidden = show;
  $('recents').hidden = !show;
  $('clear').hidden = !show || !recent.length;
  $('empty').hidden = !show || recent.length > 0;
}
$('examplesTab').onclick = () => showRecent(false);
$('recentTab').onclick = () => showRecent(true);

function showGrid(grid) {
  $('listView').setAttribute('aria-pressed', !grid);
  $('gridView').setAttribute('aria-pressed', grid);
  for (const panel of document.querySelectorAll('.files')) panel.classList.toggle('cards', grid);
}
$('listView').onclick = () => showGrid(false);
$('gridView').onclick = () => showGrid(true);

// Keep up to eight read handles, never a copy of the file in persistent storage.
// A file chosen through a plain input is available only for this tab's lifetime.
let recent = [];
const database = new Promise(resolve => {
  const req = indexedDB.open('LightRebuild-Office', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('recent');
  req.onsuccess = () => resolve(req.result);
  req.onerror = req.onblocked = () => resolve(null);
}).catch(() => null);

async function record(action) {
  const db = await database;
  if (!db) return;
  const tx = db.transaction('recent', action === 'read' ? 'readonly' : 'readwrite');
  const store = tx.objectStore('recent');
  if (action === 'read') {
    const req = store.get('files');
    req.onsuccess = () => {
      if (recent.length || !Array.isArray(req.result)) return;
      recent = req.result.filter(r => r.handle?.kind === 'file' && format.has(extension(r.handle.name)));
      renderRecent();
    };
  } else if (!recent.length) store.clear();
  else store.put(recent.filter(r => r.handle), 'files');
  return new Promise((resolve,reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

function renderRecent() {
  $('recents').replaceChildren();
  for (const item of recent) {
    const name = (item.handle || item.file).name;
    const info = new Date(item.time).toLocaleString('zh-CN', {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'});
    const row = fileRow(format.get(extension(name)), name, info);
    row.onclick = () => item.handle ? fromHandles([item.handle]) : openFiles([item.file]);
    $('recents').append(row);
  }
  showRecent(!$('recents').hidden);
}

function rememberCurrent() {
  const {file,handles} = session;
  const handle = handles.find(h => h?.name === file.name);
  if (session.lastFile === file.name) return;
  session.lastFile = file.name;
  recent = recent.filter(r => (r.handle || r.file).name !== file.name);
  recent.unshift({time:Date.now(), ...(handle ? {handle} : {file})});
  recent.length = Math.min(8, recent.length);
  renderRecent();
  record('write').catch(() => {});
}
record('read').catch(() => {});
$('clear').onclick = () => {
  recent = [];
  renderRecent();
  record('write').catch(() => notify('未能清除浏览器记录，请在网站设置中清除本地数据。'));
};

function send(data) {
  session.frame.contentWindow.postMessage(data, targetOrigin);
}

function updateSwitch() {
  const {id, file, ready} = session;
  const button = $('switchTool');
  const playable = id === 'play' && extension(file.name) === 'mp4';
  button.hidden = !(playable || id === 'cut');
  button.disabled = !ready;
  button.dataset.next = playable ? 'cut' : 'play';
  button.textContent = playable ? '剪辑视频' : '返回播放';
}

function edit(id, mode, name, file = null, files = [], handles = []) {
  if (session) return notify('请先返回工作台，再打开另一个文件。');
  const frame = document.createElement('iframe');
  frame.id = 'editor';
  frame.title = id === 'play' ? '视频播放器' : tools[id].kind + '编辑器';
  frame.allowFullscreen = true;
  frame.src = 'editors/' + id + '.html';
  session = {id, frame, mode, name, file, files, handles, dirty:false, ready:false, trigger:document.activeElement};
  updateSwitch();
  $('export').hidden = id === 'play';
  $('name').readOnly = id === 'play';
  $('name').title = id === 'play' ? name : '修改导出文件名';
  $('export').disabled = true;
  $('name').value = name;
  $('name').disabled = true;
  $('fileIcon').setAttribute('class','paper ' + id);
  $('fileIcon').innerHTML = '<use href="#' + id + '"/>';
  $('state').textContent = '正在打开…';
  const mediaLabel = {cut:'导出片段',pixel:'导出图片'}[id];
  $('export').querySelector('span').textContent = mediaLabel || (mode === 'file' ? '导出副本' : '导出 ' + tools[id].types[0].toUpperCase());
  $('toast').hidden = $('home').hidden = true;
  $('work').hidden = false;
  $('surface').replaceChildren(frame);
  document.title = name + ' · 轻重构';
  session.timeout = setTimeout(() => {
    closeEditor();
    notify('编辑器加载超时，请刷新页面后重试。');
  }, 90000);
}

function closeEditor(switching = false) {
  if (!session) return false;
  const action = switching ? '返回播放器' : '返回工作台';
  if (session.dirty && !confirm('还有修改未导出，确定放弃并' + action + '吗？')) return false;
  const previous = session;
  session = null;
  clearTimeout(previous.timeout);
  previous.frame.remove();
  $('work').hidden = $('toast').hidden = true;
  $('home').hidden = false;
  $('export').disabled = true;
  document.title = '轻重构 · 工作台';
  if (previous.trigger?.isConnected) previous.trigger.focus({preventScroll:true});
  return true;
}
$('back').onclick = () => closeEditor();
$('switchTool').onclick = () => {
  const {file,files,handles,trigger} = session;
  const id = $('switchTool').dataset.next;
  if (id === 'cut' && file.size > 2**31) return notify('视频超过 2 GiB，无法使用轻剪。');
  if (!closeEditor(true)) return;
  edit(id, 'file', file.name, file, files, handles);
  session.trigger = trigger;
};
$('export').onclick = () => send({type:'save'});
$('name').oninput = () => {
  const name = $('name').value.trim() || session.name;
  document.title = name + ' · 轻重构';
  send({type:'rename',name});
};
$('name').onblur = () => {
  if (!$('name').value.trim() && session) $('name').value = session.name;
};
$('name').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) e.target.blur(); };

addEventListener('message', event => {
  if (!session || event.source !== session.frame.contentWindow || !event.data) return;
  if (local ? !['null','file://'].includes(event.origin) : event.origin !== location.origin) return;
  const {type, value, name, message} = event.data;
  if (type === 'ready' && !session.ready) {
    const {mode,name,file,files} = session;
    send({type:'open',mode,name,file,files});
  } else if (type === 'opened') {
    clearTimeout(session.timeout);
    session.ready = true;
    $('name').disabled = false;
    $('export').disabled = session.id === 'play';
    $('state').textContent = session.id === 'play' ? '本机播放' : '本机编辑';
    updateSwitch();
    if (session.file) rememberCurrent();
  } else if (type === 'current' && session.id === 'play') {
    // The player reports changes from its playlist, autoplay and additional drops.
    const {file,files} = event.data;
    if (!(file instanceof File) || format.get(extension(file.name)) !== 'play') return;
    session.file = file;
    session.files = files || [file];
    session.name = $('name').value = $('name').title = file.name;
    document.title = file.name + ' · 轻重构';
    updateSwitch();
    if (session.ready) rememberCurrent();
  } else if (type === 'dirty') {
    session.dirty = !!value;
    $('state').textContent = session.dirty ? '有修改未导出' : '本机编辑';
  } else if (type === 'saved') {
    $('state').textContent = '已请求下载';
    notify('正在下载「' + name + '」');
  } else if (type === 'error') {
    if (!session.ready) closeEditor();
    notify(message || '无法处理该文件，请检查文件格式。');
  }
});

addEventListener('beforeunload', e => {
  if (session?.dirty) { e.preventDefault(); e.returnValue = ''; }
});

function openFiles(files, handles = [], preferred) {
  if (!files.length) return;
  for (const file of files) {
    const ext = extension(file.name);
    if (legacy.has(ext)) return notify('暂不支持旧版 .' + ext + ' 文件，请先另存为 ' + legacy.get(ext) + '。');
    if (!format.has(ext) && !subtitles.includes(ext)) return notify('暂不支持「' + file.name + '」。点击右上角帮助查看支持的格式。');
  }
  const primary = files.find(file => !subtitles.includes(extension(file.name)));
  if (!primary) return notify('请将字幕与视频一起打开，或在播放器中选择「添加字幕」。');
  const ext = extension(primary.name);
  if (files.length > 1 && (preferred === 'cut' || !files.every(file => {
    const type = extension(file.name);
    return format.get(type) === 'play' || subtitles.includes(type);
  }))) return notify('多选仅适用于播放视频和字幕。其他文件请一次打开一个。');
  if (preferred && !tools[preferred].types.includes(ext)) {
    return notify('请选择 ' + tools[preferred].types.join('、').toUpperCase() + ' 文件。');
  }
  edit(preferred || format.get(ext), 'file', primary.name, primary, files, handles);
}

async function fromHandles(handles, preferred) {
  try {
    const files = await Promise.all(handles.map(async handle => {
      if (handle.requestPermission && await handle.requestPermission({mode:'read'}) !== 'granted') {
        throw new DOMException('未授权', 'NotAllowedError');
      }
      return handle.getFile();
    }));
    openFiles(files, handles, preferred);
  } catch (e) {
    notify(e.name === 'NotAllowedError'
      ? '没有读取权限。请点击「打开本地文件」重新选择。'
      : '无法读取文件，可能已移动或权限已失效。请重新选择。');
  }
}

function extensionsFor(id) {
  const types = id ? tools[id].types : [...format.keys()];
  return (id && id !== 'play' ? types : types.concat(subtitles)).map(ext => '.'+ext);
}

const picker = $('pick');
function configurePicker(id) {
  picker.accept = extensionsFor(id).join(',');
  picker.multiple = !id || id === 'play';
  picker.dataset.tool = id || '';
}
configurePicker();
picker.onchange = () => {
  const files = [...picker.files], tool = picker.dataset.tool;
  picker.value = '';
  configurePicker();
  openFiles(files, [], tool);
};
picker.oncancel = () => configurePicker();

async function chooseFiles(id) {
  if ('showOpenFilePicker' in window) {
    try {
      const handles = await showOpenFilePicker({
        multiple: !id || id === 'play',
        types:[{description:id ? tools[id].kind : '支持的文件', accept:{'application/octet-stream':extensionsFor(id)}}]
      });
      return await fromHandles(handles, id);
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  configurePicker(id);
  picker.click();
}
$('open').onclick = () => chooseFiles();
for (const button of document.querySelectorAll('[data-media]')) {
  button.onclick = () => chooseFiles(button.dataset.media);
}

if (!/Mac|iPhone|iPad/.test(navigator.platform)) $('shortcut').textContent = 'Ctrl O';
addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing || $('guide').open) return;
  const key = e.key.toLowerCase();
  if (!session && key === 'o') { e.preventDefault(); if (!e.repeat) $('open').click(); }
  if (session && session.id !== 'play' && key === 's') { e.preventDefault(); if (!e.repeat) $('export').click(); }
});
addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = session ? 'none' : 'copy';
  $('drop').hidden = !!session;
});
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').hidden = true; });
addEventListener('drop', async e => {
  e.preventDefault();
  $('drop').hidden = true;
  if (session) return;
  // A drop's file list is only readable synchronously. Capture every file and
  // start each optional handle request before the first await.
  const files = [...e.dataTransfer.files];
  const pending = [...e.dataTransfer.items].filter(item => item.kind === 'file')
    .map(item => item.getAsFileSystemHandle?.().catch(() => null));
  const handles = await Promise.all(pending);
  if (handles.some(h => h?.kind === 'directory')) return notify('请拖入文件，暂不支持文件夹。');
  openFiles(files, handles);
});

if (window.launchQueue?.setConsumer) {
  window.launchQueue.setConsumer(({files}) => {
    if (!files?.length) return;
    fromHandles(files);
  });
}

let installer;
function guide(setup) {
  $('guideTitle').textContent = setup ? '在桌面打开文件' : '使用帮助';
  $('tips').hidden = setup;
  $('setup').hidden = !setup;
  $('guide').showModal();
}
$('guide').querySelector('button').onclick = () => $('guide').close();
$('guide').onclick = e => {
  if (e.target !== $('guide')) return;
  const r = e.target.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
};
$('install').onclick = () => guide(true);
$('help').onclick = () => guide(false);
if (!web) {
  $('sourceNote').textContent = '此入口支持选择或拖入文件。要关联桌面文件，请先用 Chrome 访问通过 HTTPS 或本机 localhost 打开的网页版。Mac 源码版可双击「打开办公台.command」启动。';
  if (!local) $('store').href = 'https://aicuc.github.io/LightRebuild/store.html';
}
if (web && isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => notify('未能启用离线缓存，仍可在线使用。'));
}
addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installer = e;
  $('prompt').hidden = false;
});
$('prompt').onclick = async () => {
  if (!installer) return;
  const prompt = installer;
  installer = null;
  $('prompt').hidden = true;
  await prompt.prompt();
  if ((await prompt.userChoice).outcome === 'accepted') $('guide').close();
};
function installed() {
  $('install').querySelector('span').textContent = '设置打开方式';
  $('install').setAttribute('aria-label', '设置打开方式');
  $('install').title = '设置打开方式';
  $('setup').querySelector('li').hidden = true;
}
addEventListener('appinstalled', installed);
if (matchMedia('(display-mode: standalone)').matches) installed();
