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

// Keep the FIB, piece table, section boundaries and formatting pages in
// agreement. Never guess character positions for fields or secondary stories.
async function saveLegacyDoc(file,text) {
  try {
    const stream = await readCompoundFile(file);
    let word = stream('WordDocument');
    const u16 = (b,p) => new DataView(b.buffer,b.byteOffset+p,2).getUint16(0,true);
    const u32 = (b,p) => new DataView(b.buffer,b.byteOffset+p,4).getUint32(0,true);
    const put = (b,p,n) => new DataView(b.buffer,b.byteOffset+p,4).setUint32(0,n,true);
    const check = ok => { if (!ok) throw Error(); };
    const name = u16(word,10)&512 ? '1Table' : '0Table', table = stream(name);
    const start = u32(word,24), end = u32(word,28), count = u32(word,76);
    const index = i => u32(word,154+8*i), size = i => u32(word,158+8*i);
    const clx = index(33);
    check(!(u16(word,10)&0x8100) && start>=512 && end<=word.length && count>0);
    check(size(33)===21 && table[clx]===2 && u32(table,clx+1)===16 &&
      !u32(table,clx+5) && u32(table,clx+9)===count);
    const fc = u32(table,clx+15), narrow = !!(fc&0x40000000), width = narrow ? 1 : 2;
    check(fc===(narrow ? 0x40000000+2*start : start) && start+count*width===end);
    const original = new TextDecoder(narrow?'windows-1252':'utf-16le',{fatal:true,ignoreBOM:true})
      .decode(word.subarray(start,end));
    const next = text.replace(/\n/g,'\r')+'\r';
    check(original.endsWith('\r') && !/[^\r\t\x20-\uffff]/.test(original+next) && text.trim());
    check(!narrow || !/[^\x00-\x7f]/.test(next));
    if (original===next) return file;
    const limit = start+width*next.length;
    if (limit!==end || original.replace(/[^\r]/g,'_')!==next.replace(/[^\r]/g,'_')) {
      // Map paragraph boundaries and the final paragraph mark. A style
      // change inside a paragraph requires a more detailed layout model.
      const allowed = new Set([0,1,6,12,13,15,31,33,86,93]);
      const fields = u16(word,152);
      check(fields>=34 && 154+8*fields<=start);
      for (let i=0;i<fields;i++) check(!size(i) || allowed.has(i));
      for (let i=80;i<=104;i+=4) check(!u32(word,i));
      const section = index(6);
      check(size(6)===20 && !u32(table,section) && u32(table,section+4)===count);
      put(table,section+4,next.length);
      if (fields>93 && size(93)) {
        const p = index(93);
        check(size(93)===12 && !u32(table,p) && u32(table,p+4)===count && !u32(table,p+8));
        put(table,p+4,next.length);
      }
      const boundaries = new Map([[start,start],[end,limit],[end-width,limit-width]]);
      const a=original.split('\r'), b=next.split('\r');
      if (a.length===b.length) {
        let left=start, right=start;
        for (let i=0;i<a.length-1;i++) {
          left+=(a[i].length+1)*width;
          right+=(b[i].length+1)*width;
          boundaries.set(left,right);
        }
      }
      const gap = Math.ceil(end/512)*512;
      const shift = Math.max(0,Math.ceil((limit-gap)/512)*512);
      check(limit<=6*1024*1024 && word.length+shift<=6*1024*1024);
      check(word.subarray(end,Math.min(gap,limit)).every(x=>!x));
      if (shift) {
        const sepx=u32(table,section+10);
        if (sepx!==0xffffffff) {
          check(sepx>=gap && sepx<word.length);
          put(table,section+10,sepx+shift);
        }
        check(u32(word,64)<=word.length);
        const expanded = new Uint8Array(word.length+shift);
        expanded.set(word.subarray(0,gap));
        expanded.set(word.subarray(gap),gap+shift);
        word = expanded;
        put(word,64,u32(word,64)+shift);
      }
      for (const i of [12,13,86]) {
        if (i>=fields || !size(i)) { check(i===86); continue; }
        const bin = index(i), page = u32(table,bin+8)*512;
        check(size(i)===12 && page>=gap && page+512<=word.length-shift);
        const at=page+shift, runs=word[at+511], last=u32(table,bin+4);
        check(runs && runs<102 && (last===end || (i===12 && last===end-width)));
        check(u32(table,bin)===start && u32(word,at)===start && u32(word,at+4*runs)===last);
        let previous=-1;
        for (let j=0;j<=runs;j++) {
          const offset=at+4*j, mapped=boundaries.get(u32(word,offset));
          check(mapped>previous);
          put(word,offset,mapped);
          previous=mapped;
        }
        put(table,bin+4,previous);
        put(table,bin+8,(page+shift)/512);
      }
      put(word,28,limit);
      put(word,76,next.length);
      put(table,clx+9,next.length);
    }
    word.fill(0,start,end);
    for (let i=0;i<next.length;i++) {
      word[start+width*i]=next.charCodeAt(i);
      if (!narrow) word[start+2*i+1]=next.charCodeAt(i)>>8;
    }
    if (word.length<4096) {
      const padded=new Uint8Array(4096);
      padded.set(word);
      word=padded;
    }
    const result = stream.repack(new Map([['WordDocument',word],[name,table]]));
    return await readLegacyDoc(result)===text ? result : null;
  } catch { return null; }
}
