'use strict';

// MS-CFB, sections 2.2–2.6. Read only named streams directly under the root.
// Never descend into embedded documents, instantiate objects or run macros.
async function readCompoundFile(file, message = '旧版 Office 文件结构损坏或格式不受支持。') {
  function check(ok) { if (!ok) throw Error(message); }
  if (file.size > 64 * 1024 * 1024) throw Error('旧版 Office 文件最大支持 64 MiB。');
  const source = new Uint8Array(await file.arrayBuffer());
  const u16 = (b,p) => b[p] + b[p+1]*256;
  const u32 = (b,p) => u16(b,p) + u16(b,p+2)*65536;
  const end = 0xfffffffe, free = 0xffffffff;
  check(u32(source,0) === 0xe011cfd0 && u32(source,4) === 0xe11ab1a1);
  const version = u16(source,26), sectorSize = 2 ** u16(source,30);
  check((version === 3 && sectorSize === 512) || (version === 4 && sectorSize === 4096));
  check(u16(source,28) === 0xfffe && u16(source,32) === 6 && u32(source,56) === 4096);
  check(source.length % sectorSize === 0);
  const sectors = source.subarray(sectorSize), total = sectors.length / sectorSize;
  function block(bytes,index,size) {
    check(Number.isInteger(index) && (index+1)*size <= bytes.length);
    return bytes.subarray(index*size, (index+1)*size);
  }

  // The first 109 FAT sector numbers fit in the header. Presentations with
  // larger images may use multiple extra DIFAT sectors linked by their last word.
  const count = u32(source,44), extra = u32(source,72);
  check(count > 0 && count + extra <= total && count*sectorSize >= total*4);
  const fat = new Uint8Array(count*sectorSize), reserved = new Set(), fatIds = [];
  function tableBlock(id) {
    check(!reserved.has(id));
    reserved.add(id);
    return block(sectors,id,sectorSize);
  }
  let written = 0, next = u32(source,68);
  function addFat(list) {
    for (let p=0; p<list.length && written<count; p+=4) {
      const id = u32(list,p);
      fat.set(tableBlock(id), written++ * sectorSize);
      fatIds.push(id);
    }
  }
  addFat(source.subarray(76,512));
  for (let i=0; i<extra; i++) {
    const list = tableBlock(next);
    addFat(list.subarray(0,sectorSize-4));
    next = u32(list,sectorSize-4);
  }
  check(written === count && (!extra || next === end));

  function chainIds(index, length, bytes, links, size, seen = new Set()) {
    const ids = [];
    const limit = length ?? bytes.length;
    check(limit <= bytes.length);
    while (index !== end) {
      check(index < bytes.length/size && (index+1)*4 <= links.length);
      check(!seen.has(index) && ids.length*size < limit && (bytes !== sectors || !reserved.has(index)));
      seen.add(index);
      ids.push(index);
      index = u32(links,4*index);
    }
    if (length !== undefined) check(ids.length === Math.ceil(length/size));
    return ids;
  }
  function chain(index, length, bytes = sectors, links = fat, size = sectorSize) {
    const ids = chainIds(index,length,bytes,links,size);
    const data = new Uint8Array(ids.length*size);
    ids.forEach((id,i) => data.set(block(bytes,id,size),i*size));
    return data.subarray(0,length);
  }

  const dir = chain(u32(source,48),version === 4 ? u32(source,40)*sectorSize : undefined);
  check(dir[66] === 5);
  const wide = new TextDecoder('utf-16le', {fatal:true, ignoreBOM:true});
  const entries = new Map(), ids = [u32(dir,76)], seen = new Set();
  while (ids.length) {
    const id = ids.pop();
    if (id === free) continue;
    check(id > 0 && !seen.has(id) && seen.size < 16384);
    seen.add(id);
    const entry = block(dir,id,128);
    ids.push(u32(entry,68),u32(entry,72));
    if (entry[66] !== 2) continue;
    const len = u16(entry,64);
    check(len >= 2 && len <= 64 && len % 2 === 0 && u16(entry,len-2) === 0);
    const key = wide.decode(entry.subarray(0,len-2)).toLowerCase();
    check(!entries.has(key));
    entries.set(key,entry);
  }
  function length(entry) {
    check(version === 3 || !u32(entry,124));
    return u32(entry,120);
  }
  let mini, miniFat;
  function read(name) {
    const entry = entries.get(name.toLowerCase());
    if (!entry) return null;
    const size = length(entry), first = u32(entry,116);
    if (!size) return new Uint8Array();
    if (size >= 4096) return chain(first,size);
    mini ??= chain(u32(dir,116),length(dir));
    miniFat ??= chain(u32(source,60),u32(source,64)*sectorSize);
    return chain(first,size,mini,miniFat,64);
  }

  // Rewrite one main stream and optionally one fixed-size companion stream.
  // Keep the directory tree and unrelated data
  // intact, and never mutate the source used by subsequent saves and undo.
  read.repack = changes => {
    const word = changes.has('WordDocument'), excel = changes.has('Workbook') || changes.has('Book');
    const primary = word ? 'WordDocument' : excel ? (changes.has('Workbook') ? 'Workbook' : 'Book') : 'PowerPoint Document';
    const secondary = word ? (changes.has('1Table') ? '1Table' : '0Table') : 'Current User';
    const doc = entries.get(primary.toLowerCase()), user = entries.get(secondary.toLowerCase());
    const documentBytes = changes.get(primary), current = changes.get(secondary);
    const bytes = value => ArrayBuffer.isView(value) && value.BYTES_PER_ELEMENT === 1;
    check(doc && bytes(documentBytes) && changes.size === (current ? 2 : 1));
    check(documentBytes.length >= 4096 && (excel ? !current && length(doc)>0 : (word || length(doc)>=4096) && user));
    if (!excel && !word) check(length(user)>0 && length(user)<4096);
    check(!current || (bytes(current) && current.length === length(user)));
    check(!Array.from(entries.keys()).some(name => /digitalsignature|encryptedpackage/.test(name)));

    // Require a flat, fully accounted-for directory. Even a chain belonging
    // to an unrelated property stream must not share sectors with an edit.
    const perFat = sectorSize/4;
    check((count-1)*perFat < total && (extra || u32(source,68) === end));
    check(version !== 3 || u32(source,40) === 0);
    const used = new Set(reserved), usedMini = new Set();
    const regular = (start,len) => chainIds(start,len,sectors,fat,sectorSize,used);
    const directory = regular(u32(source,48),dir.length);
    const root = regular(u32(dir,116),length(dir));
    const miniLinks = regular(u32(source,60),u32(source,64)*sectorSize);
    check(length(dir)%64 === 0 && !u32(dir,124));
    mini ??= chain(u32(dir,116),length(dir));
    miniFat ??= chain(u32(source,60),u32(source,64)*sectorSize);
    for (let i=1; i<dir.length/128; i++) {
      const type = dir[i*128+66];
      check(type === 2 ? seen.has(i) : !type && !seen.has(i));
    }
    let documentIds, currentIds;
    for (const entry of entries.values()) {
      check(!u32(entry,124) && u32(entry,76) === free);
      const len = length(entry), start = u32(entry,116);
      if (!len) { check(start === end); continue; }
      const ids = len >= 4096 ? regular(start,len) : chainIds(start,len,mini,miniFat,64,usedMini);
      if (entry === doc) documentIds = ids;
      if (entry === user) currentIds = ids;
    }

    const tables = fatIds.slice(), tableSet = new Set(tables);
    // macOS textutil writes ENDOFCHAIN for its sole FAT sector and
    // zero-fills an unused mini-FAT. Normalize only that empty variant.
    const emptyMini = word && count===1 && !extra && !usedMini.size &&
      miniFat.length===sectorSize && miniFat.every(b=>!b) && u32(fat,4*tables[0])===end;
    if (!emptyMini) for (const id of reserved) check(u32(fat,4*id) === (tableSet.has(id) ? 0xfffffffd : 0xfffffffc));
    for (let id=0; id<count*perFat; id++) check(used.has(id) || u32(fat,4*id) === free);
    if (!emptyMini) for (let id=0; id<miniFat.length/4; id++) check(usedMini.has(id) || u32(miniFat,4*id) === free);

    // Allocate only at EOF. If the last FAT fills up, appended FAT sectors
    // also need an entry each. Do not try to move or enlarge a DIFAT chain.
    // A small Office document can outgrow its mini chain. Writers can use
    // zero padding after EOF, so promote it to a regular stream.
    const promoted = length(doc)<4096 ? documentIds : [];
    if (promoted.length) documentIds = [];
    const needed = Math.ceil(documentBytes.length/sectorSize);
    const append = Math.max(0,needed-documentIds.length);
    const moreFat = Math.max(0,Math.ceil((total+append-count*perFat)/(perFat-1)));
    check(!moreFat || (!extra && count+moreFat <= 109));
    const size = (1+total+append+moreFat)*sectorSize;
    check(size <= 64*1024*1024);
    const out = new Uint8Array(size);
    out.set(source);
    const view = new DataView(out.buffer);
    const put = (at,value) => view.setUint32(at,value,true);
    const start = id => (id+1)*sectorSize;
    const link = (id,value) => put(start(tables[Math.floor(id/perFat)]) + 4*(id%perFat),value);
    if (emptyMini) {
      link(tables[0],0xfffffffd);
      out.fill(255,start(miniLinks[0]),start(miniLinks[0]+1));
    }
    for (let i=0; i<moreFat; i++) {
      const id = total+append+i;
      check(u32(source,76+4*tables.length) === free);
      put(76+4*tables.length,id);
      tables.push(id);
      out.fill(255,start(id),start(id+1));
    }
    put(44,tables.length);
    for (let i=count; i<tables.length; i++) link(tables[i],0xfffffffd);
    for (let i=0; i<append; i++) documentIds.push(total+i);
    for (let i=0; i<documentIds.length; i++) {
      const id = documentIds[i], pos = start(id);
      link(id,i >= needed ? free : i+1 === needed ? end : documentIds[i+1]);
      if (documentBytes.length < length(doc) && (i+1)*sectorSize > documentBytes.length)
        out.fill(0,pos,pos+sectorSize);
      if (i < needed) out.set(documentBytes.subarray(i*sectorSize,(i+1)*sectorSize),pos);
    }
    const address = (ids,offset) => start(ids[Math.floor(offset/sectorSize)]) + offset%sectorSize;
    const entryOffset = doc.byteOffset-dir.byteOffset;
    if (promoted.length) {
      for (const id of promoted) {
        put(address(miniLinks,4*id),free);
        const at = address(root,id*64);
        out.fill(0,at,at+64);
      }
      put(address(directory,entryOffset+116),documentIds[0]);
    }
    put(address(directory,entryOffset+120),documentBytes.length);
    if (current) {
      const small = current.length<4096, size = small ? 64 : sectorSize;
      currentIds.forEach((id,i) =>
        out.set(current.subarray(i*size,(i+1)*size),small ? address(root,id*64) : start(id)));
    }
    return new Blob([out],{type:word ? 'application/msword' : excel ? 'application/vnd.ms-excel' : 'application/vnd.ms-powerpoint'});
  };
  return read;
}
