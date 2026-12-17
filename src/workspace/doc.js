'use strict';

// Read only the two streams needed for the main story of Word 97–2003 files.
// No object activation, formatting, macro execution, or scanning of stale sectors.
// https://learn.microsoft.com/openspecs/office_file_formats/ms-doc/01d5d8c4-cf9c-4ef9-80fd-439e763cfe01
async function readLegacyDoc(file) {
  const unsupported = '无法读取此旧版 DOC，请用原软件另存为 DOCX。';
  function check(ok, message = unsupported) { if (!ok) throw Error(message); }
  check(file.size <= 6 * 1024 * 1024, '旧版 DOC 最大支持 6 MiB。请先另存为 DOCX。');
  const stream = await readCompoundFile(file, unsupported);
  const wide = new TextDecoder('utf-16le', {fatal:true, ignoreBOM:true});
  const narrow = new TextDecoder('windows-1252');
  const u16 = (b,p) => b[p] + b[p+1]*256;
  const u32 = (b,p) => u16(b,p) + u16(b,p+2)*65536;
  const word = stream('WordDocument');
  check(word);
  const flags = u16(word,10);
  check(u16(word,0) === 0xa5ec && u16(word,2) >= 0xc1 && u16(word,32) === 14 && u16(word,62) === 22);
  check(!(flags & 0x8100), '无法打开加密的 DOC。请先解密并另存为 DOCX。');
  const table = stream(flags & 0x200 ? '1Table' : '0Table');
  check(table);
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
