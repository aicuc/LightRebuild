'use strict';

// Adapters for the shared picker and toolbar. Image/MP4 processing and video
// playback are still performed by the standalone apps' unmodified scripts.
const mediaEditor = (() => {
  const tracks = new Map();
  const isSubtitle = file => /\.(srt|vtt)$/i.test(file.name);
  const isVideo = file => /\.(mp4|m4v|webm|mov|mkv|ogv)$/i.test(file.name);
  const stem = file => file.name.replace(/\.[^.]+$/, '').toLowerCase();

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
    pickCaption.el?.remove();
    const input = pickCaption.el = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.hidden = true;
    const done = () => {
      if (pickCaption.el === input) pickCaption.el = null;
      input.remove();
    };
    input.onchange = () => {
      const file = input.files[0];
      done();
      if (file) setCaption(file);
    };
    input.oncancel = done;
    document.body.append(input);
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
      // On phones a paused video can expose metadata before downloading
      // its first frame. Do not block the controls on a playback gesture.
      const ready = matchMedia('(pointer: coarse)').matches ? 'loadedmetadata' : 'loadeddata';
      function done() {
        element.removeEventListener(ready, done);
        element.removeEventListener('error', done);
        if (element.error || !element.videoWidth || !Number.isFinite(element.duration) || element.duration <= 0) {
          reject(Error('无法解码此视频，请尝试常规 H.264 / AAC 的 MP4 文件。'));
        } else resolve();
      }
      element.addEventListener(ready, done);
      element.addEventListener('error', done);
      load();
      if (!session.active) pause();
    });
  }

  // A canvas only holds one frame. Detect the animation flags before allowing
  // the original image to be overwritten. openImage has checked the size.
  async function animatedImage(file,ext) {
    if (ext !== 'png' && ext !== 'webp') return false;
    const data = new DataView(await file.arrayBuffer());
    if (ext === 'webp') return data.byteLength >= 21 && data.getUint32(12) === 0x56503858 && !!(data.getUint8(20)&2);
    for (let p=8; p+12<=data.byteLength; p+=12+data.getUint32(p)) {
      const type = data.getUint32(p+4);
      if (type === 0x6163544c) return true; // acTL
      if (type === 0x49444154) return false; // IDAT
    }
    return false;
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
    session.animated = await animatedImage(file,ext);
    const format = {jpg:'JPEG',jpeg:'JPEG',webp:'WebP'}[ext] || 'PNG';
    const controls = $('editor').querySelector('.bar');
    document.querySelector('main > .bar').prepend(...controls.children);
    controls.remove();
    $('format').value = format;
    $('width').required = true;
    function formatNote() {
      const note = document.querySelector('main > p');
      note.hidden = false;
      note.textContent = ext === 'psd' || $('format').value === 'PSD' ?
        'PSD 仅支持合成图，图层、蒙版和透明度不会保留，导出 PSD 为白底平面图。' :
        session.animated ? '动画图片只能另存为静态图，原图会保留。' :
        '保存会按原格式重新编码，可能丢失相机信息。更改格式请打开「导出」菜单。';
    }
    $('format').addEventListener('change', formatNote);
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
  }

  async function save(format) {
    if (tool === 'pixel') return saveImage(format);
    if (tool === 'cut') {
      if ($('export').disabled) throw Error('请等当前片段导出完成。');
      say('正在导出选段…');
      await $('export').onclick();
      const status = $('status').textContent;
      if (!status.startsWith('已生成')) throw Error(status);
    }
  }

  return {open, save, current, pickCaption, dropCaption, pause};
})();
