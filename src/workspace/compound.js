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
  const fat = new Uint8Array(count*sectorSize), reserved = new Set();
  function tableBlock(id) {
    check(!reserved.has(id));
    reserved.add(id);
    return block(sectors,id,sectorSize);
  }
  let written = 0, next = u32(source,68);
  function addFat(list) {
    for (let p=0; p<list.length && written<count; p+=4) {
      fat.set(tableBlock(u32(list,p)), written++ * sectorSize);
    }
  }
  addFat(source.subarray(76,512));
  for (let i=0; i<extra; i++) {
    const list = tableBlock(next);
    addFat(list.subarray(0,sectorSize-4));
    next = u32(list,sectorSize-4);
  }
  check(written === count && (!extra || next === end));

  function chain(index, length, bytes = sectors, links = fat, size = sectorSize) {
    const ids = [], seen = new Set();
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
  return name => {
    const entry = entries.get(name.toLowerCase());
    if (!entry) return null;
    const size = length(entry), first = u32(entry,116);
    if (!size) return new Uint8Array();
    if (size >= 4096) return chain(first,size);
    mini ??= chain(u32(dir,116),length(dir));
    miniFat ??= chain(u32(source,60),u32(source,64)*sectorSize);
    return chain(first,size,mini,miniFat,64);
  };
}
