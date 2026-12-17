// MS-PPT 2.3 and 2.9. Only rewrite ordinary, single-paragraph slide text
// boxes in a complete (non-incremental) save. Reject any unmodelled range
// references, e.g. a hyperlink, rather than shifting them to the wrong text.
async function saveLegacyPpt(file,stream,mapping,exported) {
  try {
    const read = await unpack(exported), values = [];
    for (let i = 0; i < mapping.length; i++) {
      const slide = await read('ppt/slides/slide'+(i+1)+'.xml');
      values.push(tags(slide,'t').map(t=>t.textContent));
    }
    const changes = rewritePptStreams(stream,mapping,values);
    if (!changes.size) return file;
    const result = stream.repack(changes);
    // Check every visible run through the actual CFB/PPT reader before a
    // single byte reaches the original file. The source stays immutable.
    const reopened = [];
    convertLegacyPpt(await readCompoundFile(result),reopened);
    ensure(reopened.length === values.length);
    reopened.forEach((boxes,i)=>{
      const parts = boxes.flatMap(box=>box.parts);
      ensure(parts.length === values[i].length && parts.every((part,j)=>part === values[i][j]));
    });
    return result;
  } catch {
    return null;
  }
}

function rewritePptStreams(stream,mapping,values) {
  const edits = [];
  ensure(mapping.length === values.length);
  mapping.forEach((boxes,i)=>{
    let offset = 0;
    for (const box of boxes) {
      const parts = values[i].slice(offset,offset+box.parts.length);
      ensure(parts.length === box.parts.length);
      if (parts.some((s,j)=>s !== box.parts[j])) edits.push({box,parts});
      offset += parts.length;
    }
    ensure(offset === values[i].length);
  });
  if (!edits.length) return new Map();

  const current = Uint8Array.from(stream('Current User'));
  const bytes = Uint8Array.from(stream('PowerPoint Document'));
  const user = new DataView(current.buffer), doc = new DataView(bytes.buffer);
  const word = at => doc.getUint16(at,true), dword = at => doc.getUint32(at,true);
  const put = (at,v) => doc.setUint32(at,v,true);
  const type = at => word(at+2), length = at => dword(at+4);
  const edit = user.getUint32(16,true), directory = dword(edit+20);
  ensure(user.getUint16(2,true) === 4086 && user.getUint32(12,true) === 0xe391c05f);
  ensure(type(edit) === 4085 && length(edit) === 28 && !dword(edit+16) && edit+36 === bytes.length);
  ensure([6001,6002].includes(type(directory)) && directory+8+length(directory) === edit);

  const replacements = [], growth = new Map();
  let size = bytes.length;
  for (const {box,parts} of edits) {
    const {text,paragraphs,runs,complete} = box, atom = text.atom;
    const next = parts.join('');
    ensure(atom && box.parts.join('') === text.value && next.length <= 32767);
    ensure(parts.every(s=>s && !/[\x00-\x1f\ufeff\ufffd]/.test(s)));
    // Ascend through the textbox, shape, groups, drawing and slide. An
    // outline shared between multiple shapes is not an independent textbox.
    const parents = [];
    for (let v = atom.parent; v?.type; v = v.parent) parents.push(v);
    const slide = parents.at(-1), boxRecord = parents[0];
    ensure(boxRecord.type === 0xf00d && parents[1].type === 0xf004 &&
      parents.slice(2,-3).every(v=>v.type === 0xf003) && parents.at(-3).type === 0xf002 &&
      parents.at(-2).type === 1036 && slide.type === 1006);
    const at = v => v.byteOffset-slide.parent.byteOffset-8;
    const pos = at(atom), end = at(boxRecord)+8+boxRecord.byteLength;
    const seen = new Set();
    let spec;
    for (let p = at(boxRecord)+8; p < end; p += 8+length(p)) {
      const kind = type(p);
      ensure(!seen.has(kind) && p+8+length(p)<=end && !word(p));
      seen.add(kind);
      if (kind === 3999) ensure(p === at(boxRecord)+8 && length(p) === 4);
      else if (kind === 4000 || kind === 4008) ensure(p === pos);
      else if (kind === 4001) ensure(text.style && at(text.style) === p);
      else if (kind === 4010) spec = p;
      else ensure(kind === 4006); // TextRulerAtom, no character positions.
    }
    ensure(seen.has(3999) && seen.has(atom.type));
    // Paragraph/character runs cover the terminating paragraph mark as well
    // as the visible UTF-16 code units. Preserve all formatting exceptions.
    const oldCount = text.value.length+1, newCount = next.length+1;
    if (text.style) {
      ensure(complete && paragraphs.length === 1 && paragraphs[0].end === oldCount &&
        runs.length === parts.length && runs.at(-1).end === oldCount);
      const first = at(text.style)+8;
      put(first,newCount);
      runs.forEach(({at},i)=>put(first+at,parts[i].length+(i === parts.length-1 ? 1 : 0)));
    }
    if (spec !== undefined) {
      // Plain spelling/language ranges only. They must span the whole box or
      // coincide exactly with the character runs emitted by the importer.
      const limit = spec+8+length(spec);
      let count = 0, r = 0;
      for (let p = spec+8; p < limit;) {
        const flags = dword(p+4);
        ensure(!(flags & ~7) && dword(p));
        count += dword(p);
        if (!r && count === oldCount) put(p,newCount);
        else {
          ensure(count === runs[r]?.end);
          put(p,parts[r].length+(r === parts.length-1 ? 1 : 0));
        }
        r++;
        p += 8+2*((flags & 1)+((flags>>>1)&1)+((flags>>>2)&1));
        ensure(p <= limit);
      }
      ensure(count === oldCount);
    }

    const wide = atom.type === 4000 || /[^\x00-\xff]/.test(next);
    const data = new Uint8Array(next.length*(wide ? 2 : 1));
    for (let i = 0; i < next.length; i++) {
      const c = next.charCodeAt(i);
      if (wide) { data[2*i] = c; data[2*i+1] = c>>>8; }
      else data[i] = c;
    }
    const delta = data.length-atom.byteLength;
    size += delta;
    ensure(size <= 64*1024*1024);
    doc.setUint16(pos+2,wide ? 4000 : 4008,true);
    put(pos+4,data.length);
    replacements.push({start:pos+8,stop:pos+8+atom.byteLength,data});
    for (const parent of parents) growth.set(at(parent),(growth.get(at(parent)) || 0)+delta);
  }

  // The persist directory uses absolute byte offsets, not slide numbers.
  // Rebase entries in physical order, including unmodified masters and notes.
  const moved = new Map();
  let shift = 0;
  for (let p = 0; p < directory; p += 8+length(p)) {
    ensure(moved.size < 250000 && p+8+length(p) <= directory && ![4085,6001,6002].includes(type(p)));
    moved.set(p,p+shift);
    shift += growth.get(p) || 0;
  }
  ensure(size === bytes.length+shift);
  for (const [p,delta] of growth) put(p+4,length(p)+delta);
  const ids = new Set();
  for (let p = directory+8; p < edit;) {
    const count = dword(p)>>>20, first = dword(p)&0xfffff;
    p += 4;
    ensure(count && first && p+count*4 <= edit);
    for (let i = 0; i < count; i++,p+=4) {
      ensure(!ids.has(first+i) && moved.has(dword(p)));
      ids.add(first+i);
      put(p,moved.get(dword(p)));
    }
  }
  put(edit+20,directory+shift);
  user.setUint32(16,edit+shift,true);
  const result = new Uint8Array(size);
  let source = 0, target = 0;
  for (const {start,stop,data} of replacements.sort((a,b)=>a.start-b.start)) {
    ensure(start >= source && stop <= directory);
    result.set(bytes.subarray(source,start),target);
    target += start-source;
    result.set(data,target);
    target += data.length;
    source = stop;
  }
  result.set(bytes.subarray(source),target);
  ensure(target+bytes.length-source === size);
  return new Map([['PowerPoint Document',result],['Current User',current]]);
}
