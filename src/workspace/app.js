'use strict';

const $ = id => document.getElementById(id);
const web = ['http:', 'https:'].includes(location.protocol);
const local = location.protocol === 'file:';
const touchDevice = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
const phone = touchDevice && Math.min(screen.width,screen.height)<=1024;
if (phone) {
  document.documentElement.classList.add('touch');
  $('install').title = '添加到主屏幕';
  $('install').setAttribute('aria-label','添加到主屏幕');
  $('install').querySelector('span').textContent = '装到手机';
  $('phoneTips').hidden = $('phoneInstructions').hidden = false;
  $('desktopInstructions').hidden = true;
  $('prompt').textContent = '安装到主屏幕';
  // iOS can shrink just the visual viewport while a keyboard is open.
  function fitKeyboard() {
    const viewport = window.visualViewport;
    if (!viewport || Math.abs(viewport.scale-1)>0.02) return;
    const reduced = innerHeight-viewport.height>100;
    document.documentElement.classList.toggle('keyboard',reduced);
    document.documentElement.style.setProperty('--available',viewport.height+'px');
  }
  window.visualViewport?.addEventListener('resize',fitKeyboard);
  fitKeyboard();
}
const tools = {
  write: {name:'文档', kind:'文字文档', types:['docx','doc','txt','md'], example:'项目会议纪要', info:'标题、段落与列表'},
  grid: {name:'表格', kind:'电子表格', types:['xlsx','xls','csv','tsv'], example:'办公用品采购表', info:'单价计算与自动求和'},
  slides: {name:'演示', kind:'演示文稿', types:['pptx','ppt'], example:'周末旅行计划', info:'多页提纲与放映'},
  pixel: {kind:'图片', types:['png','jpg','jpeg','webp','psd']},
  cut: {kind:'视频剪辑', types:['mp4']},
  play: {kind:'视频', types:['mp4','webm','mov','m4v','mkv','ogv']}
};
// The shared picker always opens MP4 in the player. Cutting is an explicit action.
const format = new Map(Object.entries(tools).filter(([id]) => id !== 'cut')
  .flatMap(([id,t]) => t.types.map(ext => [ext,id])));
const subtitles = ['srt','vtt'];
const extension = name => name.slice(name.lastIndexOf('.') + 1).toLowerCase();
const targetOrigin = local ? '*' : location.origin;
let session = null, toastTimer;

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

// Keep up to eight file handles, never a copy of the file in persistent storage.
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

function rememberCurrent(tab) {
  const {file,handles} = tab;
  const handle = handles.find(h => h?.name === file.name);
  if (tab.lastFile === file.name) return;
  tab.lastFile = file.name;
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

// One browsing context per document keeps the selection, undo history, media
// time and unsaved changes intact. Moving a live iframe would reload its page.
const documents = [];
// Home tabs share the launcher, but each remembers its own view and scroll.
const pinnedHome = {};
function homeView() {
  return {recent:!$('recents').hidden, grid:$('examples').classList.contains('cards'), top:scrollY};
}
function send(tab, data) {
  tab.frame.contentWindow?.postMessage(data, targetOrigin);
}

function fileIcon(id) {
  if (id === 'home') return '<img src="mark.svg" width="18" height="18" alt="">';
  return '<svg aria-hidden="true" class="paper '+id+'"><use href="#'+id+'"/></svg>';
}

function updateTab(tab) {
  const {button,select,close,label,dirty} = tab;
  button.classList.toggle('dirty',dirty);
  button.classList.toggle('active',session === tab);
  select.setAttribute('aria-pressed',session === tab);
  select.title = label + (dirty ? ' · 有修改未保存' : '');
  select.setAttribute('aria-label',select.title);
  close.title = '关闭「'+label+'」';
  close.setAttribute('aria-label',close.title);
  select.querySelector('.tab-label').textContent = label;
}

// Only the tab caption gets a suffix. Two folders may contain identically
// named files, and an export should keep the filename chosen in that editor.
function labelTabs() {
  const names = new Map();
  for (const tab of documents) {
    const n = (names.get(tab.name) || 0)+1;
    names.set(tab.name,n);
    tab.label = tab.name + (n > 1 ? ' (' + n + ')' : '');
    updateTab(tab);
  }
  $('tabbar').hidden = !documents.length;
  $('tabCount').textContent = documents.length;
  $('tabMenu').hidden = documents.length < 2;
  if (!$('tabList').hidden) showList(documents.length > 1);
}

function showList(open) {
  $('tabListButton').setAttribute('aria-expanded',open);
  $('tabList').hidden = !open;
  $('tabList').replaceChildren();
  if (!open) return;
  for (const tab of documents) {
    const row = document.createElement('button');
    row.innerHTML = fileIcon(tab.id) + '<span></span>';
    row.lastChild.textContent = tab.label;
    row.classList.toggle('dirty',tab.dirty);
    row.setAttribute('aria-pressed',session === tab);
    row.onclick = () => { activate(tab); tab.select.focus({preventScroll:true}); };
    $('tabList').append(row);
  }
}
$('tabListButton').onclick = () => showList($('tabList').hidden);
document.addEventListener('click', e => {
  if (!$('tabList').hidden && !$('tabMenu').contains(e.target)) showList(false);
});
addEventListener('blur', () => {
  if (!$('tabList').hidden) showList(false);
});
$('tabMenu').onkeydown = e => {
  if (e.key === 'Escape') { showList(false); $('tabListButton').focus(); }
};
$('tabs').addEventListener('wheel', e => {
  const strip = $('tabs');
  if (!e.deltaX && !e.ctrlKey && strip.scrollWidth > strip.clientWidth) {
    strip.scrollLeft += e.deltaY;
    e.preventDefault();
  }
},{passive:false});

function updateToolbar() {
  if (!session) return;
  const {id,file,name,ready} = session;
  const playable = id === 'play' && extension(file.name) === 'mp4';
  const button = $('switchTool');
  button.hidden = !(playable || id === 'cut');
  button.disabled = !ready || !!session.job;
  button.dataset.next = playable ? 'cut' : 'play';
  button.textContent = playable ? '剪辑视频' : '返回播放';
  showSaveAction(session);
  $('name').readOnly = id === 'play';
  $('name').title = id === 'play' ? name : '更改另存为或导出时的文件名';
  $('name').value = name;
  $('name').disabled = !ready || !!session.job;
  $('fileIcon').setAttribute('class','paper ' + id);
  $('fileIcon').innerHTML = '<use href="#' + id + '"/>';
  $('state').textContent = !ready ? '正在打开…' : saveStatus(session);
  document.title = name + ' · 轻重构';
}

function revealTab() {
  if (!session) return;
  const strip = $('tabs').getBoundingClientRect();
  const item = session.button.getBoundingClientRect();
  if (item.left < strip.left) $('tabs').scrollLeft += item.left - strip.left;
  else if (item.right > strip.right) $('tabs').scrollLeft += item.right - strip.right;
}
new ResizeObserver(revealTab).observe($('tabs'));

function activate(tab) {
  const previous = session;
  if (!$('home').hidden && !previous?.frame) (previous || pinnedHome).view = homeView();
  session = tab;
  showList(false);
  if (previous && previous !== tab) {
    if (previous.frame) {
      previous.frame.removeAttribute('id');
      previous.frame.inert = true;
      if (previous.frame.isConnected) send(previous,{type:'visibility',active:false});
    }
    updateTab(previous);
  }
  $('home').hidden = !!tab?.frame;
  $('work').hidden = !tab?.frame;
  $('back').setAttribute('aria-pressed',!tab);
  $('drop').hidden = true;
  if (tab) {
    updateTab(tab);
    revealTab();
  }
  if (!tab?.frame) {
    const view = (tab || pinnedHome).view;
    if (view) {
      showRecent(view.recent);
      showGrid(view.grid);
      scrollTo(0,view.top);
    }
    document.title = '轻重构 · 工作台';
    return;
  }
  tab.frame.id = 'editor';
  tab.frame.inert = phone && !tab.ready;
  if (tab.started) send(tab,{type:'visibility',active:true});
  updateToolbar();
}

function closeTab(tab, failed = false) {
  if (tab.job) return notify('「'+tab.label+'」正在保存，请稍后再关闭。');
  if (!failed && tab.dirty && !confirm('「'+tab.label+'」还有修改未保存，确定放弃并关闭吗？')) return;
  const index = documents.indexOf(tab);
  if (index < 0) return;
  clearTimeout(tab.timeout);
  tab.frame?.remove();
  if (failed && tab.view) {
    // A failed import should leave the launcher ready for another choice.
    setupHome(tab);
    labelTabs();
    if (session === tab) activate(tab);
    return;
  }
  documents.splice(index,1);
  tab.button.remove();
  labelTabs();
  if (session === tab) activate(documents[index] || documents[index-1] || null);
}

// Switching between player and cutter changes just the contents of this tab.
function loadFrame(tab, id) {
  const frame = document.createElement('iframe');
  frame.title = tab.name + ' · ' + (id === 'play' ? '视频播放器' : tools[id].kind + '编辑器');
  frame.allowFullscreen = true;
  frame.inert = true;
  frame.src = 'editors/' + id + '.html';
  tab.frame?.remove();
  clearTimeout(tab.timeout);
  Object.assign(tab,{id,frame,started:false,ready:false,dirty:false,saved:false});
  tab.select.innerHTML = fileIcon(id) + '<span class="tab-label"></span>';
  $('surface').append(frame);
  tab.timeout = setTimeout(() => {
    notify('「'+tab.name+'」打开超时，请重试。');
    closeTab(tab,true);
  },90000);
}

function appendTab() {
  const button = document.createElement('div');
  button.className = 'file-tab';
  button.innerHTML = '<button class="tab-select"></button><button class="tab-close"><svg class="icon"><use href="#close"/></svg></button>';
  const [select,close] = button.children;
  const tab = {button,select,close};
  select.onclick = () => activate(tab);
  close.onclick = () => closeTab(tab);
  button.onauxclick = e => { if (e.button === 1) { e.preventDefault(); closeTab(tab); } };
  select.onkeydown = e => {
    const i = documents.indexOf(tab), n = documents.length;
    const target = {ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n,Home:0,End:n-1}[e.key];
    if (!Number.isInteger(target)) return;
    e.preventDefault();
    activate(documents[target]);
    session.select.focus({preventScroll:true});
  };
  documents.push(tab);
  $('tabs').append(button);
  return tab;
}

function setupHome(tab) {
  Object.assign(tab,{id:'home',mode:'home',name:'新工作台',frame:null,file:null,files:[],handles:[],
    dirty:false,ready:false,started:false});
  tab.select.innerHTML = fileIcon('home') + '<span class="tab-label"></span>';
}

function createTab(id,mode,name,file=null,files=[],handles=[],source=session) {
  // Only the first file takes the empty tab. Other files keep their own editors.
  const reuse = source?.mode === 'home' && documents.includes(source);
  const tab = reuse ? source : appendTab();
  if (reuse && tab === session) tab.view = homeView();
  Object.assign(tab,{mode,name,initialName:name,file,files,handles});
  loadFrame(tab,id);
  return tab;
}

function edit(id,mode,name) {
  const tab = createTab(id,mode,name);
  labelTabs();
  activate(tab);
}

$('back').onclick = () => activate(null);
$('tabOpen').onclick = event => {
  if (event.shiftKey) {
    window.open('./index.html','_blank','popup,noopener,width=1160,height=800');
    return;
  }
  const tab = appendTab();
  setupHome(tab);
  tab.view = {recent:recent.length > 0,grid:false,top:0};
  labelTabs();
  activate(tab);
  tab.select.focus({preventScroll:true});
};
// The original home navigation would reload the app and discard live frames.
for (const link of document.querySelectorAll('.brand, nav a[aria-current]')) {
  link.onclick = e => { e.preventDefault(); activate(null); scrollTo(0,0); };
}
$('store').onclick = () => { $('store').target = documents.length ? '_blank' : '_self'; };
$('switchTool').onclick = () => {
  const {file,dirty,label} = session;
  const id = $('switchTool').dataset.next;
  if (id === 'cut' && file.size > 2**31) return notify('视频超过 2 GiB，无法使用轻剪。');
  if (dirty && !confirm('「'+label+'」还有修改未保存，确定放弃并返回播放器吗？')) return;
  session.name = session.initialName = file.name;
  loadFrame(session,id);
  labelTabs();
  activate(session);
};
$('saveFile').onclick = () => requestSave(session);
$('saveAs').onclick = () => requestSave(session,true);
$('grantWrite').onclick = () => requestSave(session,false,true);
$('name').oninput = () => {
  session.name = $('name').value.trim() || session.initialName;
  document.title = session.name + ' · 轻重构';
  labelTabs();
  showSaveAction(session);
  send(session,{type:'rename',name:session.name});
};
$('name').onblur = () => {
  if (session) $('name').value = session.name;
};
$('name').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) e.target.blur(); };

addEventListener('message', event => {
  if (!event.data || (local ? !['null','file://'].includes(event.origin) : event.origin !== location.origin)) return;
  // Replies can arrive after another file has already taken focus.
  const tab = documents.find(t => t.frame?.contentWindow === event.source);
  if (!tab) return;
  const {type,value,name,message,files,handles} = event.data;
  if (type === 'ready' && !tab.started) {
    tab.started = true;
    send(tab,{type:'open',mode:tab.mode,name:tab.name,file:tab.file,files:tab.files,active:tab === session});
  } else if (type === 'opened') {
    clearTimeout(tab.timeout);
    delete tab.view;
    tab.ready = true;
    tab.frame.inert = tab!==session;
    tab.legacyWrite = !!event.data.legacyWrite;
    tab.animated = !!event.data.animated;
    tab.imageFormat = event.data.imageFormat;
    if (tab.file) rememberCurrent(tab);
    if (tab === session) updateToolbar();
  } else if (type === 'current' && tab.id === 'play') {
    const {file} = event.data;
    if (!(file instanceof File) || format.get(extension(file.name)) !== 'play') return;
    tab.file = file;
    tab.files = files || [file];
    tab.name = tab.initialName = file.name;
    labelTabs();
    if (tab.ready) rememberCurrent(tab);
    if (tab === session) updateToolbar();
  } else if (type === 'mobileCopy' && phone && tab.job?.mobile && tab.job.token===event.data.token) {
    offerMobileCopy(tab,event.data);
  } else if (type === 'requestExport' && tab === session && tab.ready && !tab.job) {
    const format = tab.id === 'pixel' ? event.data.format : undefined;
    if (tab.id === 'pixel' && !['png','jpeg','webp','psd'].includes(format)) return;
    send(tab,{type:'save',format,copyOnly:!!saveTarget(tab).handle});
  } else if (type === 'requestSave' && tab === session) {
    requestSave(tab,event.data.saveAs);
  } else if (type === 'prepared') {
    writeResult(tab,event.data);
  } else if (type === 'written' && tab.job?.token === event.data.token && tab.job?.writing) {
    const note = tab.job.note;
    tab.job = null;
    tab.dirty = !!value;
    tab.written = !tab.dirty;
    tab.saved = false;
    labelTabs();
    if (tab === session) updateToolbar();
    notify('已保存「'+tab.file.name+'」'+(tab.dirty ? '，仍有新修改未保存。' : note || ''));
  } else if (type === 'dirty' || type === 'saved') {
    tab.dirty = !!value;
    tab.written = false;
    tab.saved = type === 'saved';
    updateTab(tab);
    if (tab === session) $('state').textContent = saveStatus(tab);
    if (tab.saved) notify('正在下载「' + name + '」');
  } else if (type === 'error') {
    notify('「'+tab.name+'」'+(message || '无法处理该文件，请检查文件格式。'));
    if (!tab.ready) closeTab(tab,true);
  } else if (type === 'chooseFiles' && tab === session) {
    chooseFiles();
  } else if (type === 'dropFiles') {
    $('drop').hidden = true;
    openFiles(files,handles);
  }
});

addEventListener('beforeunload', e => {
  if (documents.some(tab => tab.dirty || tab.job)) { e.preventDefault(); e.returnValue = ''; }
});

// Only use an actual handle or a File object's identity to reuse a document.
// Matching by basename alone would lose distinct files from different folders.
async function existingTab(file,handle) {
  for (const tab of documents) {
    if (tab.file === file) return tab;
    if (!handle || tab.file?.name !== file.name) continue;
    const other = tab.handles.find(h => h?.name === file.name);
    if (!other) continue;
    if (other === handle) return tab;
    try { if (await handle.isSameEntry?.(other)) return tab; }
    catch { /* A stale handle shouldn't prevent the file from opening. */ }
  }
}

async function openFiles(files, handles = [], preferred) {
  if (!files?.length) return;
  const source = session;
  $('toast').hidden = true;
  const pending = [], rejected = [];
  for (const [i,file] of files.entries()) {
    const ext = extension(file.name);
    if (handles[i]?.kind === 'directory') rejected.push('请拖入文件，暂不支持文件夹。');
    else if (subtitles.includes(ext)) pending.push({file,handle:handles[i],id:'caption'});
    else if (!format.has(ext)) rejected.push('暂不支持「'+file.name+'」。');
    else if (preferred && !tools[preferred].types.includes(ext)) rejected.push('请选择 '+tools[preferred].types.join('、').toUpperCase()+' 文件。');
    else pending.push({file,handle:handles[i],id:preferred || format.get(ext)});
  }
  const media = pending.filter(p => p.id === 'play' || p.id === 'caption');
  const captions = media.some(p => p.id === 'caption');
  const playlist = preferred === 'play' || captions;
  if (captions && !media.some(p => p.id === 'play')) rejected.push('请将字幕与视频一起打开，或在播放器中选择「添加字幕」。');
  let first, grouped = false;
  for (const {file,handle,id} of pending) {
    if (id === 'caption') continue;
    const group = id === 'play' && playlist;
    if (group && grouped) continue;
    if (group) grouped = true;
    const existing = !group && !preferred && await existingTab(file,handle);
    const tab = existing && documents.includes(existing) ? existing :
      createTab(id,'file',file.name,file,group ? media.map(p=>p.file) : [file],
        group ? media.map(p=>p.handle) : [handle],source);
    first ||= tab;
  }
  if (first && documents.includes(first)) {
    labelTabs();
    activate(first);
    // Choosing an already-open file reuses its editor, including unsaved edits.
    if (source?.mode === 'home') closeTab(source);
  }
  if (rejected.length) notify(rejected[0]+(rejected.length>1 ? ' 共跳过 '+rejected.length+' 项。' : ''));
}

async function fromHandles(handles, preferred) {
  const files = [], readable = [];
  let skipped = 0;
  for (const handle of handles) {
    try {
      if (handle.requestPermission && await handle.requestPermission({mode:'read'}) !== 'granted') {
        throw new DOMException('未授权', 'NotAllowedError');
      }
      files.push(await handle.getFile());
      readable.push(handle);
    } catch { skipped++; }
  }
  await openFiles(files,readable,preferred);
  if (skipped) notify(skipped+' 个文件无法读取，请检查文件位置和读取权限。');
}

function extensionsFor(id) {
  const types = id ? tools[id].types : [...format.keys()];
  return (id && id !== 'play' ? types : types.concat(subtitles)).map(ext => '.'+ext);
}

const picker = $('pick');
function configurePicker(id) {
  picker.accept = extensionsFor(id).join(',');
  if (phone && id) {
    const media = {pixel:'image/jpeg,image/png,image/webp',cut:'video/mp4',play:'video/*'};
    if (media[id]) picker.accept += ','+media[id];
  }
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
  if (typeof window.showOpenFilePicker === 'function') {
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
  if (key === 'o') { e.preventDefault(); if (!e.repeat) $('open').click(); }
  if (key === 's') {
    e.preventDefault();
    if (!e.repeat && session?.frame) requestSave(session,e.shiftKey);
    return;
  }
  if (!session?.frame || session.id === 'play') return;
  if ((key === 'z' || key === 'y') && e.target !== $('name')) {
    e.preventDefault();
    if (session.ready) send(session,{type:'history',redo:key === 'y' || e.shiftKey});
  }
});
addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  $('drop').hidden = false;
});
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').hidden = true; });
addEventListener('drop', async e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  $('drop').hidden = true;
  // A drop's file list is only readable synchronously. Capture every file and
  // start each optional handle request before the first await.
  const files = [...e.dataTransfer.files];
  const pending = [...e.dataTransfer.items].filter(item => item.kind === 'file')
    .map(item => item.getAsFileSystemHandle?.().catch(() => null));
  const handles = await Promise.all(pending);
  openFiles(files, handles);
});

if (window.launchQueue?.setConsumer) {
  let launches = Promise.resolve();
  window.launchQueue.setConsumer(({files}) => {
    if (!files?.length) return;
    launches = launches.then(() => fromHandles(files)).catch(() => notify('无法打开桌面文件，请重新选择。'));
  });
}

let installer;
function guide(setup) {
  $('guideTitle').textContent = setup ? (phone ? '添加到主屏幕' : '在桌面打开文件') : '使用帮助';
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
  if (phone) { $('install').hidden = true; return; }
  $('install').querySelector('span').textContent = '设置打开方式';
  $('install').setAttribute('aria-label', '设置打开方式');
  $('install').title = '设置打开方式';
  $('setup').querySelector('li').hidden = true;
}
addEventListener('appinstalled', installed);
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) installed();
