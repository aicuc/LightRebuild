'use strict';

// Adapters for the shared picker and toolbar. Image/MP4 processing and video
// playback are still performed by the standalone apps' unmodified scripts.
const mediaEditor = (() => {
  const tracks = new Map();
  const isSubtitle = file => /\.(srt|vtt)$/i.test(file.name);
  const isVideo = file => /\.(mp4|m4v|webm|mov|mkv|ogv)$/i.test(file.name);
  const stem = file => file.name.replace(/\.[^.]+$/, '').toLowerCase();
  const changed = () => { dirty = true; };

  function current() {
    if (!session.ready || !files[index]) return;
    send('current', {file:files[index], files:[...files, ...tracks.values()]});
  }

  // Use the player's existing SRT / VTT parser for sidecars, drops and the
  // caption button. Its picker consumes session.file synchronously.
  async function caption(file) {
    session.file = file;
    try {
      await $('captions').onclick();
    } catch (error) {
      say(error.message || '无法读取字幕，请检查文件。');
    } finally {
      session.file = null;
    }
  }

  function setCaption(file) {
    if (!files[index]) return say('请先打开视频。');
    tracks.set(files[index], file);
    caption(file);
    current();
  }

  function dropCaption(selection) {
    if (selection.length !== 1 || !isSubtitle(selection[0])) return false;
    setCaption(selection[0]);
    return true;
  }

  function pickCaption(accept) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => { if (input.files[0]) setCaption(input.files[0]); };
    input.click();
  }

  function playlist(selection, selected) {
    const videos = selection.filter(isVideo), subs = selection.filter(isSubtitle);
    if (!videos.length) {
      if (subs.length === 1 && files[index]) return setCaption(subs[0]);
      throw Error('请选择视频，可同时选择同名的 SRT 或 VTT 字幕。');
    }
    tracks.clear();
    const byName = new Map(subs.map(sub => [stem(sub), sub]));
    for (const video of videos) {
      const name = stem(video);
      if (byName.has(name)) {
        tracks.set(video, byName.get(name));
        byName.delete(name);
      }
    }
    const remaining = [...byName.values()];
    const unmatched = videos.filter(video => !tracks.has(video));
    if (remaining.length === unmatched.length || remaining.length === 1) {
      remaining.forEach((sub,i) => { if (unmatched[i]) tracks.set(unmatched[i], sub); });
    }
    show(videos);
    // Coming back from the clip editor should restore the active video without
    // moving it to the front of the user's playlist.
    const active = videos.indexOf(selected);
    if (active > 0) choose(active);
  }

  function preparePlayer() {
    $('open').textContent = '更换视频';
    // The workspace title already contains the current file name.
    $('now').hidden = true;
    $('now').after($('status'));
    $('files').accept = '.mp4,.m4v,.webm,.mov,.mkv,.ogv,.srt,.vtt';
    const update = selection => {
      try { playlist(Array.from(selection)); }
      catch (error) { say(error.message); }
    };
    $('files').onchange = e => { update(e.target.files); e.target.value = ''; };
    // editor.js routes drops to new tabs. The standalone player would replace
    // this playlist even when the drop is meant for a different file type.
    window.ondragover = window.ondragleave = window.ondrop = null;
    v.preload = 'auto';
    v.addEventListener('loadedmetadata', () => {
      current();
      const sub = tracks.get(files[index]);
      if (sub) caption(sub);
    });
  }

  function pause() {
    if (tool === 'cut') finish(); // also restore the button and cancel a preview
    else $('video').pause();
  }

  function loadVideo(load) {
    const element = $('video');
    // A pending play() may start after a tab switch. Never resume on activation.
    element.addEventListener('play', () => { if (!session.active) pause(); });
    return new Promise((resolve, reject) => {
      function done() {
        element.removeEventListener('loadeddata', done);
        element.removeEventListener('error', done);
        if (element.error || !element.videoWidth || !Number.isFinite(element.duration) || element.duration <= 0) {
          reject(Error('无法解码此视频，请尝试常规 H.264 / AAC 的 MP4 文件。'));
        } else resolve();
      }
      element.addEventListener('loadeddata', done);
      element.addEventListener('error', done);
      load();
      if (!session.active) pause();
    });
  }

  async function openImage(file) {
    // A dropped File sometimes has no MIME type. The browser still validates
    // the encoded pixels before creating the bitmap.
    const ext = file.name.split('.').pop().toLowerCase();
    const type = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'}[ext];
    session.file = type && file.type !== type ?
      new File([file],file.name,{type,lastModified:file.lastModified}) : file;
    try { await $('open').onclick(); }
    catch (error) {
      if (error instanceof DOMException || error instanceof RangeError) throw Error('无法读取图片，请检查格式或文件是否损坏。');
      throw error;
    }
    const format = {jpg:'JPEG',jpeg:'JPEG',webp:'WebP'}[ext] || 'PNG';
    const controls = $('editor').querySelector('.bar');
    document.querySelector('main > .bar').prepend(...controls.children);
    controls.remove();
    $('format').value = format;
    $('width').required = true;
    for (const id of ['crop','rotate']) $(id).addEventListener('click', changed);
    for (const id of ['light','width','format']) $(id).addEventListener('input', changed);
    $('reset').addEventListener('click', () => { $('format').value = format; dirty = false; });
    function formatNote() {
      const note = document.querySelector('main > p');
      note.hidden = ext !== 'psd' && $('format').value !== 'PSD';
      note.textContent = 'PSD 仅支持合成图，图层、蒙版和透明度不会保留，导出 PSD 为白底平面图。';
    }
    $('format').addEventListener('change', formatNote);
    $('reset').addEventListener('click', formatNote);
    formatNote();
  }

  async function open(file, selection) {
    if (tool === 'pixel') return openImage(file);
    if (tool === 'play') {
      preparePlayer();
      return loadVideo(() => playlist(selection?.length ? selection : [file], file));
    }
    session.file = file;
    await loadVideo(() => $('open').onclick());
    for (const id of ['play','preview']) {
      const start = $(id).onclick;
      $(id).onclick = async () => {
        try { await start(); }
        catch (error) {
          // Switching files while play() is pending deliberately aborts it.
          if (error.name !== 'AbortError') say('无法播放当前视频。');
        }
        if (!session.active || $('video').paused) pause();
      };
    }
    for (const id of ['start','end','mute']) $(id).addEventListener('input', changed);
    for (const id of ['markIn','markOut']) $(id).addEventListener('click', changed);
  }

  async function save() {
    if (tool === 'pixel') {
      if (!$('box').hidden) throw Error('请先应用裁剪，或轻点画面取消选区。');
      if (!$('width').reportValidity()) return;
      $('save').onclick();
    }
    if (tool === 'cut' && !$('export').disabled) {
      say('正在导出选段…');
      await $('export').onclick();
      const status = $('status').textContent;
      if (!status.startsWith('已生成')) throw Error(status);
    }
  }

  return {open, save, current, pickCaption, dropCaption, pause};
})();
