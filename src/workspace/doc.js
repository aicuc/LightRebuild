'use strict';

// Read only the two streams needed for the main story of Word 97–2003 files.
// No object activation, formatting, macro execution, or scanning of stale sectors.
// https://learn.microsoft.com/openspecs/office_file_formats/ms-doc/01d5d8c4-cf9c-4ef9-80fd-439e763cfe01
async function readLegacyDoc(file) {
  const unsupported = '无法读取此旧版 DOC，请用原软件另存为 DOCX。';
  function check(ok, message = unsupported) { if (!ok) throw Error(message); }
  check(file.size <= 6 * 1024 * 1024, '旧版 DOC 最大支持 6 MiB。请先另存为 DOCX。');
  const source = new Uint8Array(await file.arrayBuffer());
  const wide = new TextDecoder('utf-16le', {fatal:true, ignoreBOM:true});
  const narrow = new TextDecoder('windows-1252');
  const u16 = (b,p) => b[p] + b[p+1]*256;
  const u32 = (b,p) => u16(b,p) + u16(b,p+2)*65536;
  const end = 0xfffffffe;
  check(u32(source,0) === 0xe011cfd0 && u32(source,4) === 0xe11ab1a1);
  const sectorSize = 2 ** u16(source,30);
  check(u16(source,28) === 0xfffe && [512,4096].includes(sectorSize) && u16(source,32) === 6);
  check(source.length % sectorSize === 0 && u32(source,56) === 4096);
  const sectors = source.subarray(sectorSize);
  function block(bytes,index,size) {
    check(Number.isInteger(index) && (index+1)*size <= bytes.length);
    return bytes.subarray(index*size, (index+1)*size);
  }

  // Within the size budget, ordinary documents fit the header's 109 FAT slots.
  const count = u32(source,44);
  check(count > 0 && count <= 109 && !u32(source,72));
  const fat = new Uint8Array(count*sectorSize);
  for (let i=0; i<count; i++) {
    fat.set(block(sectors,u32(source,76+4*i),sectorSize), i*sectorSize);
  }
  function chain(index, length, bytes = sectors, links = fat, size = sectorSize) {
    const parts = [], seen = new Set();
    const limit = length ?? bytes.length;
    check(limit <= bytes.length);
    while (index !== end) {
      check(!seen.has(index) && parts.length*size < limit && (index+1)*4 <= links.length);
      seen.add(index);
      parts.push(block(bytes,index,size));
      index = u32(links,4*index);
    }
    if (length !== undefined) check(parts.length === Math.ceil(length/size));
    const data = new Uint8Array(parts.length*size);
    parts.forEach((part,i) => data.set(part,i*size));
    return data.subarray(0,length);
  }

  // Only inspect direct children of the root. Embedded documents have their own
  // storage trees and may also have streams named WordDocument or 1Table.
  const dir = chain(u32(source,48));
  check(dir[66] === 5);
  const entries = new Map(), ids = [u32(dir,76)], seen = new Set();
  while (ids.length) {
    const id = ids.pop();
    if (id === 0xffffffff) continue;
    check(id > 0 && !seen.has(id));
    seen.add(id);
    const entry = block(dir,id,128);
    ids.push(u32(entry,68),u32(entry,72));
    if (entry[66] !== 2) continue;
    const len = u16(entry,64);
    check(len >= 2 && len <= 64 && len % 2 === 0);
    entries.set(wide.decode(entry.subarray(0,len-2)),entry);
  }
  let mini, miniFat;
  function stream(name) {
    const entry = entries.get(name);
    check(entry);
    const size = u32(entry,120), first = u32(entry,116);
    if (size >= 4096) return chain(first,size);
    mini ??= chain(u32(dir,116),u32(dir,120));
    miniFat ??= chain(u32(source,60),u32(source,64)*sectorSize);
    return chain(first,size,mini,miniFat,64);
  }

  const word = stream('WordDocument');
  const flags = u16(word,10);
  check(u16(word,0) === 0xa5ec && u16(word,2) >= 0xc1 && u16(word,32) === 14 && u16(word,62) === 22);
  check(!(flags & 0x8100), '无法打开加密的 DOC。请先解密并另存为 DOCX。');
  const table = stream(flags & 0x200 ? '1Table' : '0Table');
  const chars = u32(word,76), start = u32(word,418), stop = start + u32(word,422);
  check(chars <= 1000000 && stop <= table.length && start < stop);
  let pos = start;
  while (pos < stop && table[pos] === 1) pos += 3 + u16(table,pos+1);
  check(table[pos] === 2 && pos+5 <= stop);
  const size = u32(table,pos+1), pieces = (size-4)/12;
  pos += 5;
  check(pos+size === stop && Number.isInteger(pieces) && pieces > 0 && pieces <= 50000);
  check(u32(table,pos) === 0 && u32(table,pos+4*pieces) >= chars);
  const parts = [];
  for (let i=0; i<pieces; i++) {
    const from = u32(table,pos+4*i), to = Math.min(chars,u32(table,pos+4*i+4));
    if (from >= chars) break;
    check(to > from);
    const fc = u32(table,pos+4*(pieces+1)+8*i+2);
    const compressed = !!(fc & 0x40000000);
    const offset = (fc & 0x3fffffff) / (compressed ? 2 : 1);
    const last = offset + (to-from)*(compressed ? 1 : 2);
    check(Number.isInteger(offset) && offset >= u32(word,24) && last <= word.length);
    parts.push((compressed ? narrow : wide).decode(word.subarray(offset,last)));
  }
  // Keep field results and discard field instructions, including nested ones.
  const fields = [];
  let hidden = 0, text = '';
  for (const ch of parts.join('')) {
    if (ch === '\x13') { fields.push(true); hidden++; }
    else if (ch === '\x14') {
      if (fields.at(-1)) { hidden--; fields[fields.length-1] = false; }
    } else if (ch === '\x15') { if (fields.pop()) hidden--; }
    else if (!hidden) text += ch;
  }
  text = text.replace(/[\x0b\x0c\r]/g,'\n').replaceAll('\x07','\t')
    .replace(/[\x00-\x08\x0e-\x1f]/g,'').replace(/\n$/,'');
  check(text.trim(), '这份旧版 DOC 没有可提取的正文。请尝试另存为 DOCX。');
  check(text.split('\n').length < 15000, '旧版 DOC 段落过多。请先拆分文稿。');
  return text;
}
