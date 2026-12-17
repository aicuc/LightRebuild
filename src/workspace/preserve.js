// Patch the original in-memory package rather than replacing it with the
// simplified export. Each save starts from the same snapshot, including undo.
function prepareOriginal(file) {
  const grid = /\.xlsx$/i.test(file.name);
  const initial = grid && workbook.map(({name,rows}) => ({name,rows:rows.map(row=>row?.slice())}));
  const xml = node => new XMLSerializer().serializeToString(node);
  const children = (node,name) => Array.from(node.children).filter(c=>c.localName===name);
  const only = (node,names) => Array.from(node.children).every(c=>c.namespaceURI===node.namespaceURI && names.includes(c.localName));

  // Compare the imported values, not the raw worksheet XML. The grid may
  // display the saved result of a formula, an absolute reference or a date.
  function changedCells() {
    keepSheet();
    ensure(initial.length === workbook.length);
    return initial.map(({name,rows:before},i) => {
      const {name:current,rows:after} = workbook[i];
      ensure(current === name);
      const modified = new Map();
      for (let r=0; r<Math.max(before.length,after.length); r++) {
        for (let c=0; c<Math.max(before[r]?.length || 0,after[r]?.length || 0); c++) {
          const old = before[r]?.[c] ?? '', value = after[r]?.[c] ?? '';
          if (old === value) continue;
          if (!modified.has(r+1)) modified.set(r+1,[]);
          modified.get(r+1).push({col:letter(c),empty:!value});
        }
      }
      return modified;
    });
  }

  function patchSheet(doc, exported, modified, hasChain) {
    const data = first(doc,'sheetData'), ns = data.namespaceURI;
    ensure(ns === first(exported,'sheetData').namespaceURI && !first(doc,'sheetProtection'));
    function bounds(node) {
      const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(attr(node,'ref'));
      ensure(m);
      return {left:m[1],top:+m[2],right:m[3] || m[1],bottom:+(m[4] || m[2])};
    }
    const dimension = first(doc,'dimension'), size = dimension && bounds(dimension);
    const output = new Map(tags(exported,'c').map(cell=>[attr(cell,'r'),cell]));
    const rows = new Map(children(data,'row').map(row=>[Number(attr(row,'r')),row]));
    ensure(rows.size === data.childElementCount && !rows.has(NaN));
    // Never overwrite part of a spilled/array formula or a merged range.
    const ranges = [...tags(data,'f').filter(f=>attr(f,'ref')), ...tags(doc,'mergeCell')];
    let budget = 250000;
    for (const range of ranges) {
      const {left,top,right,bottom} = bounds(range);
      if (left.length > 1) continue;
      for (const [r,cells] of modified) {
        ensure(--budget>=0);
        if (r < top || r > bottom) continue;
        for (const {col} of cells) {
          if (col < left || (right.length === 1 && col > right)) continue;
          ensure(range.localName==='mergeCell' && r===top && col===left);
        }
      }
    }
    let nextRow = data.firstElementChild;
    for (const [r,changes] of modified) {
      let row = rows.get(r);
      if (!row) {
        while (nextRow && +attr(nextRow,'r') < r) nextRow = nextRow.nextElementSibling;
        row = doc.createElementNS(ns,'row');
        row.setAttribute('r',r);
        data.insertBefore(row,nextRow);
      }
      const cells = children(row,'c');
      const existing = new Map(cells.map(c=>[attr(c,'r'),c]));
      ensure(existing.size === cells.length && !existing.has(undefined));
      for (const {col,empty} of changes) {
        const ref = col+r, value = output.get(ref);
        let cell = existing.get(ref);
        ensure(empty === !value);
        if (cell) {
          ensure(only(cell,['v','f','is']) && !cell.hasAttribute('cm') && !cell.hasAttribute('vm'));
          const formula = first(cell,'f');
          if (formula) ensure(!hasChain && (attr(formula,'t') || 'normal')==='normal');
          cell.removeAttribute('t');
          cell.replaceChildren();
        } else {
          const next = cells.find(c=>{
            const key = attr(c,'r').replace(/\d+$/,'');
            return key.length > 1 || key > col;
          });
          cell = doc.createElementNS(ns,'c');
          cell.setAttribute('r',ref);
          row.insertBefore(cell,next || children(row,'extLst')[0] || null);
          row.removeAttribute('spans');
          // The grid only inserts columns A-Z. Keep the original bounds if
          // they already cover the new cell, including formatted blank cells.
          if (size) {
            if (size.left.length>1 || col<size.left) size.left = col;
            if (size.right.length===1 && col>size.right) size.right = col;
            size.top = Math.min(size.top,r);
            size.bottom = Math.max(size.bottom,r);
          }
        }
        if (!value) continue;
        if (hasChain) ensure(!first(value,'f'));
        if (value.hasAttribute('t')) cell.setAttribute('t',value.getAttribute('t'));
        for (const child of value.children) cell.append(doc.importNode(child,true));
      }
    }
    if (size && (size.top!==size.bottom || size.left!==size.right))
      dimension.setAttribute('ref',size.left+size.top+':'+size.right+size.bottom);
  }

  async function patchWorkbook(read, exported, diff) {
    const path = 'xl/workbook.xml', book = await read(path);
    const links = await targets(read,'xl','workbook.xml'), sheets = tags(book,'sheet');
    const edits = new Map();
    ensure(sheets.length === diff.length);
    for (let i=0;i<diff.length;i++) {
      if (!diff[i].size) continue;
      const name = links.get(attr(sheets[i],'id'));
      ensure(/^xl\/worksheets\/[^/]+\.xml$/i.test(name) && !edits.has(name));
      const doc = await read(name);
      patchSheet(doc,await exported('xl/worksheets/sheet'+(i+1)+'.xml'),diff[i],read.has('xl/calcChain.xml'));
      edits.set(name,xml(doc));
    }
    if (edits.size) {
      let calc = first(book,'calcPr');
      if (!calc) {
        const root = book.documentElement;
        calc = book.createElementNS(root.namespaceURI,'calcPr');
        const next = Array.from(root.children).find(el=>['oleSize','customWorkbookViews','pivotCaches','smartTagPr',
          'smartTagTypes','webPublishing','fileRecoveryPr','webPublishObjects','extLst'].includes(el.localName));
        root.insertBefore(calc,next || null);
      }
      calc.setAttribute('fullCalcOnLoad','1');
      calc.setAttribute('forceFullCalc','1');
      edits.set(path,xml(book));
    }
    return edits;
  }

  // Mirror the limited formatting seen in importDocx. Adjacent identical
  // runs can be coalesced by contenteditable without changing the document.
  function paragraph(p, original = false) {
    const style = attr(first(p,'pStyle'),'val') || '';
    const heading = /^(title|heading1|标题1)$/i.test(style) ? 1 : /^(heading2|标题2|subtitle)$/i.test(style) ? 2 : 0;
    const parts = [];
    function add(mark,text,node) {
      if (!text) return;
      const prev = parts.at(-1);
      if (prev?.mark === mark) {
        prev.text += text;
        prev.node = null;
      } else parts.push({mark,text,node});
    }
    if (first(p,'numPr')) add(0,'• ');
    for (const run of tags(p,'r')) {
      const props = first(run,'rPr');
      let mark = 0;
      for (const [i,name] of ['b','i','u'].entries()) {
        const prop = first(props,name);
        if (prop && !['0','false','none','off'].includes(attr(prop,'val'))) mark |= 1<<i;
      }
      for (const item of run.children) {
        if (item.localName==='t') add(mark,item.textContent,item);
        if (item.localName==='tab') add(mark,'\t');
        if (['br','cr'].includes(item.localName)) add(0,'\n');
      }
    }
    // The importer uses a BR as a placeholder for an empty paragraph.
    if (original && parts.length===1 && /^\n+$/.test(parts[0].text)) add(0,'\n');
    if (parts.length===1 && parts[0].text==='\n') parts.length = 0;
    const key = JSON.stringify([heading,parts.map(x=>[x.mark,x.text])]);
    return {p,parts,key,heading};
  }

  function simple(p) {
    return only(p,['pPr','r']) && !first(p,'numPr') && !first(p,'sectPr') &&
      tags(p,'br').every(br=>!attr(br,'type') || attr(br,'type')==='textWrapping') &&
      children(p,'r').every(r=>only(r,['rPr','t','br','cr','tab']));
  }
  function patchParagraph(before,after) {
    const {p,parts,heading} = before;
    if (before.key === after.key) return;
    // A text-only change can retain every original run property and other
    // siblings (drawings, bookmarks, etc.) in their original positions.
    if (heading===after.heading && parts.length===after.parts.length && parts.every(({mark,text,node},i)=>{
      const next = after.parts[i];
      return mark===next.mark && (text===next.text || (node && node.parentElement.parentElement===p &&
        !/[\t\n]/.test(next.text) && !first(p,'fldChar')));
    })) {
      parts.forEach(({text,node},i)=>{
        if (text===after.parts[i].text) return;
        node.setAttributeNS('http://www.w3.org/XML/1998/namespace','xml:space','preserve');
        node.textContent = after.parts[i].text;
      });
      return;
    }
    // Rebuild a changed plain paragraph, keeping its spacing, alignment and
    // custom fonts where possible. Never discard non-text runs or anchors.
    ensure(simple(p));
    const old = children(p,'r'), runs = children(after.p,'r').map(r=>p.ownerDocument.importNode(r,true));
    const custom = old.map(r=>first(r,'rPr')).map(props=>{
      if (!props) return '';
      const copy = props.cloneNode(true);
      for (const key of ['b','i','u']) for (const node of children(copy,key)) node.remove();
      return copy.childElementCount ? xml(copy) : '';
    });
    if (custom.some(Boolean) && runs.length) {
      ensure(custom.every(s=>s===custom[0]));
      for (const run of runs) {
        const props = first(old[0],'rPr').cloneNode(true);
        for (const key of ['b','i','u']) for (const node of children(props,key)) node.remove();
        const marks = first(run,'rPr');
        if (marks) {
          for (const node of Array.from(marks.children)) props.append(node);
          marks.remove();
        }
        run.prepend(props);
      }
    }
    if (heading !== after.heading) {
      let props = first(p,'pPr');
      if (!props) {
        props = p.ownerDocument.createElementNS(p.namespaceURI,'w:pPr');
        p.prepend(props);
      }
      first(props,'pStyle')?.remove();
      const style = first(after.p,'pStyle');
      if (style) props.prepend(p.ownerDocument.importNode(style,true));
    }
    old.forEach(node=>node.remove());
    p.append(...runs);
  }

  async function patchDocument(read, exported) {
    const path = 'word/document.xml', doc = await read(path), body = first(doc,'body');
    const updated = first(await exported(path),'body');
    ensure(body.namespaceURI===updated.namespaceURI);
    const old = tags(body,'p').map(p=>paragraph(p,true)), next = tags(updated,'p').map(p=>paragraph(p));
    let start = 0, a = old.length, b = next.length;
    while (start<a && start<b && old[start].key===next[start].key) start++;
    if (start===a && start===b) return new Map();
    while (a>start && b>start && old[a-1].key===next[b-1].key) { a--; b--; }
    for (let i=start; i<Math.min(a,b); i++) patchParagraph(old[i],next[i]);
    if (a>b) {
      for (let i=b; i<a; i++) {
        const {p} = old[i];
        ensure(p.parentElement===body && simple(p));
        p.remove();
      }
    } else if (b>a) {
      const anchor = old[a]?.p || children(body,'sectPr')[0] || null;
      ensure(!anchor || anchor.parentElement===body);
      for (let i=a; i<b; i++) body.insertBefore(doc.importNode(next[i].p,true),anchor);
    }
    return new Map([[path,xml(doc)]]);
  }

  return async exportedBlob => {
    try {
      const diff = grid && changedCells();
      if (grid && !diff.some(row=>row.size)) return file;
      const [read,exported] = await Promise.all([unpack(file),unpack(exportedBlob)]);
      if (read.has('_xmlsignatures/origin.sigs') || read.has('xl/vbaProject.bin') || read.has('word/vbaProject.bin')) return null;
      const edits = grid ? await patchWorkbook(read,exported,diff) : await patchDocument(read,exported);
      for (const part of edits.values()) ensure(utf8.encode(part).length<=12*1024*1024);
      const result = read.repack(edits);
      return result.size<=64*1024*1024 ? result : null;
    } catch {
      // Unrecognized structures require a copy or explicit consent to simplify.
      return null;
    }
  };
}
