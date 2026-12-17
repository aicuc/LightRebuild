document.querySelector('main > .format').textContent =
  '用提纲创建演示。每页首行是标题，单独一行 --- 分页。';
let recordRunEdit;

// In the workspace, existing presentations are edited in place on a scaled
// slide canvas. The small outline creator remains available for new decks.
async function openPresentation(file) {
  const read = await unpack(file);
  const get = (node, key) => Array.from(node?.children || []).find(el => el.localName === key);
  const val = (node, key, fallback = '') => node?.getAttribute(key) ?? fallback;
  const num = (node, key, fallback = 0) => Number(val(node, key, fallback));
  const px = n => n / 9525;
  const root = 'ppt/presentation.xml';
  const presentation = await read(root), dimensions = first(presentation, 'sldSz');
  const width = px(num(dimensions, 'cx', 12192000)), height = px(num(dimensions, 'cy', 6858000));
  ensure(width >= 48 && width <= 5600 && height >= 48 && height <= 5600, '幻灯片大小超出支持范围。');
  const ids = tags(presentation, 'sldId');
  ensure(ids.length > 0 && ids.length <= 200, '支持 1 至 200 页 PPTX。');
  const parts = new Map(), media = new Map(), pages = [], changed = new Set();
  const palette = {dk1:'000000', lt1:'FFFFFF', dk2:'24334A', lt2:'F2F2F2', accent1:'4472C4', accent2:'ED7D31'};
  const aliases = {bg1:'lt1', bg2:'lt2', tx1:'dk1', tx2:'dk2'};
  const make = (tag, cls, parent) => {
    const el = document.createElement(tag);
    el.className = cls;
    if (parent) parent.append(el);
    return el;
  };

  // Resolve references against the package, never against the page URL.
  async function part(path) {
    if (!path) return null;
    if (parts.has(path)) return parts.get(path);
    const doc = path === root ? presentation : await read(path);
    const rels = await read(path.replace(/([^/]+)$/, '_rels/$1.rels'), true);
    const refs = new Map(), byType = new Map();
    for (const rel of tags(rels, 'Relationship')) {
      const target = val(rel, 'Target');
      if (!target || val(rel,'TargetMode') === 'External' || /^(?:[a-z]+:|\/\/)/i.test(target)) continue;
      const dst = new URL(target, 'https://package.invalid/' + path).pathname.slice(1);
      refs.set(val(rel,'Id'), dst);
      byType.set(val(rel, 'Type').split('/').pop(), dst);
    }
    const result = {doc, path, refs, byType, tree:first(doc,'spTree')};
    parts.set(path, result);
    return result;
  }

  function color(node, fallback = '') {
    const rgb = get(node,'srgbClr'), system = get(node,'sysClr'), scheme = get(node,'schemeClr');
    const key = val(scheme,'val');
    const hex = val(rgb,'val') || val(system,'lastClr') || palette[aliases[key] || key];
    if (!/^[0-9a-f]{6}$/i.test(hex || '')) return fallback;
    const base = rgb || scheme || system;
    const alpha = Math.min(1, Math.max(0, num(get(base,'alpha'),'val',100000) / 100000));
    return '#' + hex + Math.round(alpha*255).toString(16).padStart(2,'0');
  }

  function paint(el, props) {
    const fill = color(get(props, 'solidFill'));
    if (fill) el.style.backgroundColor = fill;
    const gradient = get(props,'gradFill');
    if (gradient) {
      const stops = tags(gradient,'gs').map(s => color(s,'transparent') + ' ' + num(s,'pos')/1000 + '%');
      if (stops.length > 1) el.style.backgroundImage = 'linear-gradient(' +
        (90 + num(get(gradient,'lin'),'ang')/60000) + 'deg,' + stops.join(',') + ')';
    }
    const line = get(props,'ln'), stroke = color(get(line,'solidFill'));
    if (stroke) el.style.boxShadow = 'inset 0 0 0 ' + Math.max(1,px(num(line,'w',12700))) + 'px ' + stroke;
    const geom = get(props,'prstGeom'), kind = val(geom,'prst');
    if (kind === 'roundRect') {
      const ratio = parseInt(val(first(geom,'gd'),'fmla').split(' ').pop(),10)/100000;
      el.style.borderRadius = Math.min(parseFloat(el.style.width),parseFloat(el.style.height)) * (ratio || .16) + 'px';
    }
    if (kind === 'ellipse') el.style.borderRadius = '50%';
    if (kind === 'triangle') el.style.clipPath = 'polygon(50% 0,100% 100%,0 100%)';
  }

  async function picture(el, fill, part, page) {
    const path = part.refs.get(attr(first(fill,'blip'),'embed'));
    const ext = path?.split('.').pop().toLowerCase();
    const mime = {png:'png', jpg:'jpeg', jpeg:'jpeg', gif:'gif', webp:'webp', bmp:'bmp', svg:'svg+xml'}[ext];
    if (!path || !mime) { page.partial = true; return; }
    try {
      if (!media.has(path)) {
        const data = await read.bytes(path);
        media.set(path, URL.createObjectURL(new Blob([data], {type:'image/'+mime})));
      }
      const img = make('img','layout-picture',el);
      img.alt = '';
      img.draggable = false;
      img.onerror = () => { page.partial = true; img.remove(); if (pages[index] === page) updateHint(); };
      img.src = media.get(path);
      const cut = get(fill, 'srcRect');
      if (cut) {
        const l = num(cut,'l'), t = num(cut,'t');
        const w = Math.max(100,100000-l-num(cut,'r')), h = Math.max(100,100000-t-num(cut,'b'));
        Object.assign(img.style,{left:-100*l/w+'%',top:-100*t/h+'%',width:10000000/w+'%',height:10000000/h+'%'});
      }
    } catch { page.partial = true; }
  }

  function textBox(shape, body, page, scale, title) {
    const props = get(body,'bodyPr');
    const box = make('div','layout-text',shape), content = make('div','layout-lines',box);
    const margin = (a,d) => px(num(props,a+'Ins',d))*scale + 'px';
    box.style.padding = [margin('t',45720),margin('r',91440),margin('b',45720),margin('l',91440)].join(' ');
    box.style.justifyContent = ({ctr:'center',b:'flex-end'})[val(props,'anchor')] || 'flex-start';
    if (val(props,'wrap') === 'none') content.style.whiteSpace = 'pre';
    for (const p of Array.from(body.children).filter(node => node.localName === 'p')) {
      const para = make('div','layout-line',content), fmt = get(p,'pPr');
      const defaults = get(fmt,'defRPr') || get(p,'endParaRPr');
      para.style.textAlign = ({ctr:'center',r:'right',just:'justify'})[val(fmt,'algn')] || (title?'center':'left');
      const line = get(fmt, 'lnSpc'), fixed = get(line, 'spcPts');
      para.style.lineHeight = fixed ? num(fixed,'val')*scale/75+'px' : num(get(line,'spcPct'),'val',115000)/100000;
      for (const [pos,key] of [['marginTop','spcBef'],['marginBottom','spcAft']]) {
        para.style[pos] = num(first(get(fmt,key),'spcPts'),'val')*scale/75+'px';
      }
      const bullet = val(get(fmt,'buChar'),'char');
      if (bullet) para.append(bullet+' ');
      let largest = 0;
      for (const run of p.children) {
        if (run.localName === 'br') { para.append(document.createElement('br')); continue; }
        const t = get(run,'t');
        if (!t) continue;
        const style = get(run,'rPr'), span = make('span','layout-run',para);
        const size = num(style,'sz',num(defaults,'sz',title?3200:1800))*scale/75;
        largest = Math.max(largest,size);
        span.style.fontSize = size+'px';
        const face = val(get(style,'ea'),'typeface') || val(get(style,'latin'),'typeface');
        if (face && !face.startsWith('+')) span.style.fontFamily = JSON.stringify(face) + ',"PingFang SC","Microsoft YaHei",sans-serif';
        if (num(style,'b',num(defaults,'b',title?1:0))) span.style.fontWeight = 'bold';
        if (num(style,'i')) span.style.fontStyle = 'italic';
        if (val(style,'u') && val(style,'u') !== 'none') span.style.textDecoration = 'underline';
        span.style.color = color(get(style,'solidFill'),color(get(defaults,'solidFill'),'inherit'));
        if (num(style,'spc')) span.style.letterSpacing = num(style,'spc')*scale/75+'px';
        span.textContent = t.textContent;
        if (run.localName === 'fld') continue;
        span.contentEditable = 'plaintext-only';
        span.spellcheck = false;
        span.setAttribute('role','textbox');
        span.setAttribute('aria-label', '第 '+(page.number+1)+' 页文本 '+(++page.runs));
        function setText(value) {
          t.textContent = value;
          changed.add(page);
          dirty = true;
          fit([box]);
          updateThumb(page);
        }
        span.oninput = event => {
          const value = span.innerText.replace(/\r/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
          if (value === t.textContent) return;
          recordRunEdit?.(event,t.textContent,value,restored => {
            go(page.number);
            span.innerText = restored;
            setText(restored);
          });
          setText(value);
        };
      }
      para.style.fontSize = (largest || num(defaults,'sz',1200)*scale/75)+'px';
      if (!para.hasChildNodes()) para.append(document.createElement('br'));
    }
    page.boxes.push(box);
  }

  // Fit a text box as a unit, retaining run-to-run size ratios. The XML keeps
  // the author's point sizes. No content from adjacent shapes is concatenated.
  function fit(boxes) {
    for (const box of boxes) box.firstChild.style.zoom = 1;
    let testing = boxes;
    for (let round=0; round<8 && testing.length; round++) {
      const adjustments = [];
      for (const box of testing) {
        const lines = box.firstChild;
        const available = box.clientHeight - parseFloat(box.style.paddingTop) - parseFloat(box.style.paddingBottom);
        const h = lines.offsetHeight * Number(lines.style.zoom);
        if (h <= available + 1 && lines.scrollWidth <= lines.clientWidth+1) continue;
        const ratio = Math.min(available/Math.max(1,h),lines.clientWidth/Math.max(1,lines.scrollWidth));
        adjustments.push([lines,Math.max(.25, Number(lines.style.zoom)*Math.max(.82, .991*ratio))]);
      }
      for (const [el,zoom] of adjustments) el.style.zoom = zoom;
      testing = adjustments.map(([lines])=>lines.parentElement);
    }
  }

  function fallbackTransform(node, ancestors) {
    const ph = first(node,'ph');
    if (!ph) return;
    for (const parent of ancestors) {
      const list = tags(parent?.tree,'sp').filter(sp => first(sp,'ph'));
      const other = list.find(sp=>val(first(sp,'ph'),'idx','0') === val(ph,'idx','0')) ||
        list.find(sp => val(first(sp,'ph'),'type') === val(ph,'type'));
      const xfrm = get(get(other,'spPr'),'xfrm');
      if (xfrm) return xfrm;
    }
  }

  async function drawTree(page, sheet, ancestors, tree, transform, depth = 0) {
    ensure(depth < 20, '幻灯片组合层级过多。');
    for (const obj of tree?.children || []) {
      const kind = obj.localName;
      if (!['sp','pic','grpSp','cxnSp','graphicFrame'].includes(kind)) continue;
      if (first(obj,'ph') && sheet !== page) continue;
      const props = get(obj,kind === 'grpSp' ? 'grpSpPr' : 'spPr');
      const loc = get(props,'xfrm') || get(obj,'xfrm') || fallbackTransform(obj, ancestors);
      if (!loc) { page.partial = true; continue; }
      const off = get(loc,'off'), ext = get(loc,'ext');
      const x = transform.x + px(num(off,'x'))*transform.sx, y = transform.y + px(num(off,'y'))*transform.sy;
      const w = px(num(ext,'cx'))*transform.sx, h = px(num(ext,'cy'))*transform.sy;
      if (kind === 'grpSp') {
        const origin = get(loc,'chOff'), size = get(loc,'chExt');
        const sx = w/px(num(size,'cx')) || 1, sy = h/px(num(size,'cy')) || 1;
        await drawTree(page, sheet, ancestors, obj, {x:x-px(num(origin,'x'))*sx,y:y-px(num(origin,'y'))*sy,sx,sy},depth+1);
        continue;
      }
      ensure(++page.shapes < 2500, '单页对象过多。');
      const shape = make('div','layout-shape',page.canvas);
      Object.assign(shape.style,{left:x+'px',top:y+'px',width:Math.max(1,w)+'px',height:Math.max(1,h)+'px'});
      if (num(loc,'rot')) shape.style.transform = 'rotate('+num(loc,'rot')/60000+'deg)';
      paint(shape,props);
      const pic = get(obj,'blipFill') || get(props,'blipFill');
      if (pic) await picture(shape,pic,sheet,page);
      const body = get(obj,'txBody');
      if (body && sheet === page) {
        const type = val(first(obj,'ph'),'type');
        textBox(shape,body,page,transform.sy,['title','ctrTitle'].includes(type));
      }
      if (kind === 'graphicFrame') {
        const table = first(obj,'tbl');
        if (!table) { page.partial = true; continue; }
        const t = make('table','layout-table',shape);
        for (const row of tags(table,'tr')) {
          const tr = t.insertRow();
          for (const cell of tags(row,'tc')) {
            const td = tr.insertCell();
            paint(td,get(cell,'tcPr'));
            td.textContent = tags(cell,'t').map(el=>el.textContent).join('');
          }
        }
      }
    }
  }

  const book = await part(root);
  const original = document.createDocumentFragment(), thumbs = make('div','filmstrip');
  thumbs.setAttribute('aria-label','幻灯片缩略图');
  const observer = new ResizeObserver(entries => {
    for (const {target,contentRect} of entries) {
      if (contentRect.width > 0) target.style.setProperty('--zoom',contentRect.width / width);
    }
  });
  function updateThumb(page) {
    const copy = page.canvas.cloneNode(true);
    copy.inert = true;
    copy.setAttribute('aria-hidden','true');
    page.preview.replaceChildren(copy);
  }
  for (const id of ids) {
    const rid = Array.from(id.attributes).find(a=>a.localName==='id' && a.namespaceURI)?.value;
    const path = book.refs.get(rid);
    ensure(path && /^ppt\/slides\/[^/]+\.xml$/i.test(path));
    const page = await part(path);
    const layout = await part(page.byType.get('slideLayout'));
    const master = await part(layout?.byType.get('slideMaster'));
    const theme = await part(master?.byType.get('theme'));
    for (const entry of first(theme?.doc,'clrScheme')?.children || []) {
      palette[entry.localName] = val(entry.firstElementChild,'lastClr') || val(entry.firstElementChild,'val');
    }
    Object.assign(page,{number:pages.length, boxes:[], shapes:0, runs:0});
    pages.push(page);
    page.view = make('article','original-page',original);
    page.canvas = make('div','layout-canvas',page.view);
    Object.assign(page.canvas.style,{width:width+'px',height:height+'px'});
    const layers = [master, layout, page].filter(Boolean);
    for (const layer of layers) {
      const bg = first(layer.doc,'bgPr');
      if (bg) {
        paint(page.canvas, bg);
        if (get(bg,'blipFill')) await picture(page.canvas,get(bg,'blipFill'),layer,page);
      }
    }
    for (const layer of layers) {
      if (layer === master && val(page.doc.documentElement,'showMasterSp') === '0') continue;
      await drawTree(page, layer, [layout,master], layer.tree, {x:0,y:0,sx:1,sy:1});
    }
    const button = make('button','slide-thumb',thumbs);
    button.setAttribute('aria-label','第 '+pages.length+' 页');
    const number = make('span','thumb-number',button);
    number.textContent = pages.length;
    page.preview = make('span','thumb-image',button);
    page.button = button;
    button.onclick = () => go(page.number);
    observer.observe(page.preview);
    observer.observe(page.view);
  }

  // Install this UI only after every page has parsed successfully.
  const outline = () => pages.map(page => tags(page.tree,'p').map(p => tags(p,'t').map(t=>t.textContent).join('')).join('\n')).join('\n---\n');
  input.value = outline();
  input.hidden = true;
  $('add').hidden = $('theme').hidden = true;
  const format = document.querySelector('main > .format');
  format.textContent = '按原版式预览，点击文字即可编辑。导出副本会保留原图和备注。';
  const title = make('strong','layout-mode');
  title.textContent = '原版式';
  $('open').after(title);
  document.body.classList.add('original');
  document.body.style.setProperty('--ratio',width/height);
  const pageStyle = make('style','print-size',document.head);
  pageStyle.textContent = '@page{size:'+width+'px '+height+'px;margin:0}';
  deck.replaceChildren(original);
  input.after(thumbs);
  const visible = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const page = pages.find(p=>p.preview===entry.target);
      if (!page.preview.firstChild) updateThumb(page);
      visible.unobserve(entry.target);
    }
  }, {root:thumbs,rootMargin:'180px'});
  for (const page of pages) visible.observe(page.preview);
  function updateHint() {
    const page = pages[index];
    say(page?.partial ? '本页部分图形或媒体无法预览，导出时仍保留原对象。' :
      '用 ← → 翻页，放映时按 Esc 退出。复杂字体、图表和动画的预览可能有差异。');
  }
  go = n => {
    index = Math.max(0,Math.min(n,pages.length-1));
    const active = pages[index], showing = document.body.classList.contains('show');
    for (const page of pages) {
      page.view.classList.toggle('active',page===active);
      page.button.setAttribute('aria-current',page===active ? 'page' : 'false');
    }
    active.canvas.inert = showing;
    if (!active.fitted) {
      fit(active.boxes);
      active.fitted = true;
      updateThumb(active);
    }
    if (!showing) active.button.scrollIntoView({block:'nearest',inline:'nearest'});
    $('num').textContent = (index+1)+' / '+pages.length;
    $('prev').disabled = index===0;
    $('next').disabled = index===pages.length-1;
    updateHint();
  };
  $('save').onclick = () => saveText(outline(),'提纲.txt');
  $('pptx').onclick = () => {
    const edits = new Map();
    for (const page of changed) edits.set(page.path, new XMLSerializer().serializeToString(page.doc));
    download(read.repack(edits), '演示.pptx');
  };
  document.onkeydown = e => {
    if (e.isComposing || e.target.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape' && document.body.classList.contains('show')) $('exit').click();
    if (['ArrowLeft','ArrowRight','PageUp','PageDown'].includes(e.key)) {
      e.preventDefault();
      go(index + (['ArrowRight','PageDown'].includes(e.key)?1:-1));
    }
  };
  addEventListener('beforeprint', () => {
    document.body.classList.add('printing');
    for (const page of pages) if (!page.fitted) fit(page.boxes);
  });
  addEventListener('afterprint', () => document.body.classList.remove('printing'));
  go(0);
  dirty = false;
}
