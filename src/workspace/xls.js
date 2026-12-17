'use strict';

// Excel 97–2003 (BIFF8). Only read workbook data. Never open embedded
// objects, follow external references or interpret VBA / macro sheets.
// https://learn.microsoft.com/openspecs/office_file_formats/ms-xls/
async function importLegacyXls(file) {
  const stream = await readCompoundFile(file, '无法读取此 XLS，请确认文件为 Excel 97–2003 格式。');
  const bytes = stream('Workbook') || stream('Book');
  ensure(bytes, '未找到 XLS 工作簿，请另存为 XLSX 后再打开。');
  let result;
  try { result = parseLegacyXls(bytes); }
  catch (e) {
    // DataView bounds every read to the record currently being decoded.
    if (e instanceof RangeError) throw Error('XLS 记录不完整，请检查文件。');
    throw e;
  }
  if (!newBook(result.sheets)) return;
  let note = '已导入 XLS 数据，普通单元格可直接保存。另存为 XLSX 时不保留样式、图表和宏，日期可能显示为序号。';
  if (result.cached) note += result.cached + ' 个公式仅保留缓存结果，无结果时留空。';
  if (result.hidden) note += '隐藏的工作表已显示。';
  say(note);
}

function parseLegacyXls(bytes, metadata) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (v, i) => v.getUint16(i, true), u32 = (v, i) => v.getUint32(i, true);
  const check = ok => ensure(ok, 'XLS 数据损坏或格式不受支持，请另存为 XLSX。');
  const bounds = [], strings = [], sheets = [];
  let pos = 0, limit = bytes.length, total = 0, cached = 0, hidden = false;
  let chars = 16 * 1024 * 1024;
  function next() {
    const id = u16(view, pos), size = u16(view, pos + 2);
    pos += 4 + size;
    check(size <= 8224 && pos <= limit);
    ensure(id !== 0x2f, '无法打开加密的 XLS。请先解密并另存为 XLSX。');
    return {id, data:new DataView(view.buffer, view.byteOffset + pos - size, size)};
  }
  function begin(type) {
    const {id, data} = next();
    ensure(id === 0x809 && u16(data, 0) === 0x600 && u16(data, 2) === type,
      '仅支持 Excel 97–2003 的 XLS 文件，请将更早版本另存为 XLSX。');
  }

  // A Continue record can change encoding midway through a string. Its
  // leading encoding byte is present only when character data continues.
  function textReader(data, i) {
    function more() {
      const part = next();
      check(part.id === 0x3c && part.data.byteLength);
      data = part.data;
      i = 0;
    }
    return function read(short = false) {
      if (i === data.byteLength) more();
      let n = short ? data.getUint8(i) : u16(data, i);
      check(n <= (short ? 31 : 32767));
      i += short ? 1 : 2;
      const flags = data.getUint8(i++);
      let wide = flags & 1, extra = 0, s = '';
      if (metadata && flags & 12) metadata.rich = true;
      if (flags & 8) { extra += 4 * u16(data, i); i += 2; }
      if (flags & 4) { extra += u32(data, i); i += 4; }
      while (n) {
        if (i === data.byteLength) { more(); wide = data.getUint8(i++) & 1; }
        const count = Math.min(n, (data.byteLength - i) >> wide);
        check(count > 0);
        if (wide) {
          const units = new Uint16Array(count);
          for (let j = 0; j < count; j++) units[j] = u16(data, i + 2*j);
          s += String.fromCharCode(...units);
        } else s += String.fromCharCode(...new Uint8Array(data.buffer, data.byteOffset + i, count));
        i += count << wide;
        n -= count;
      }
      // Skip inline formatting runs and phonetic annotations.
      while (extra > data.byteLength - i) { extra -= data.byteLength - i; more(); }
      i += extra;
      return s;
    };
  }

  begin(5);
  for (;;) {
    const {id, data} = next();
    if (id === 0x0a) break;
    if (id === 0x85) { // BoundSheet8, in workbook tab order
      ensure(bounds.length < 32, '请使用不超过 32 张工作表的文件');
      const name = textReader(data, 6)(true);
      check(name);
      bounds.push({name, offset:u32(data, 0), type:data.getUint8(5), hidden:data.getUint8(4)});
    } else if (id === 0xfc) { // SST
      const count = u32(data, 4), read = textReader(data, 8);
      check(!strings.length && count <= u32(data, 0) && count <= 100000);
      for (let i = 0; i < count; i++) strings.push(read());
    }
  }
  if (metadata) Object.assign(metadata,{bounds,strings});
  const offsets = bounds.map(s => s.offset).sort((a,b) => a-b);
  offsets.push(bytes.length);
  offsets.forEach((n, i) => check(n >= pos && (!i || n > offsets[i-1])));

  const rk = new DataView(new ArrayBuffer(8));
  function number(value) {
    check(Number.isFinite(value));
    return String(value);
  }
  function compact(bits) {
    rk.setUint32(4, bits & ~3, true);
    const value = bits & 2 ? bits >> 2 : rk.getFloat64(0, true);
    return number(bits & 1 ? value / 100 : value);
  }
  function literal(s) {
    check(s !== undefined);
    return s.startsWith('=') || s.startsWith("'") || numeric(s) ? "'" + s : s;
  }
  function flag(code, error) {
    if (!error) return code ? 'TRUE' : 'FALSE';
    return ({0:'#NULL!',7:'#DIV/0!',15:'#VALUE!',23:'#REF!',29:'#NAME?',36:'#NUM!',42:'#N/A'})[code] || '#ERROR!';
  }

  for (const sheet of bounds) {
    if (sheet.type !== 0) continue;
    hidden ||= !!sheet.hidden;
    pos = sheet.offset;
    limit = offsets[offsets.indexOf(pos) + 1];
    begin(0x10);
    const rows = [], shared = new Map();
    function formulaTokens(data, r, c) {
      const len = u16(data, 20);
      check(len + 22 <= data.byteLength);
      if ((u16(data, 14) & 8) && len === 5 && data.getUint8(22) === 1) {
        // PtgExp identifies a shared formula. Its first cell is followed
        // immediately by ShrFmla with relative tokens for the whole range.
        const row = u16(data, 23), col = u16(data, 25), key = row * 256 + col;
        if (r === row && c === col && pos+4 <= limit && u16(view, pos) === 0x4bc) {
          shared.set(key, next().data);
        }
        const def = shared.get(key);
        if (!def || r < u16(def, 0) || r > u16(def, 2) || c < def.getUint8(4) || c > def.getUint8(5)) return;
        const n = u16(def, 8);
        check(n + 10 <= def.byteLength);
        return new DataView(def.buffer, def.byteOffset + 10, n);
      }
      return new DataView(data.buffer, data.byteOffset + 22, len);
    }
    function put(r, c, value) {
      ensure(r < MAX && c < 26, '工作表超出 2000 行或 26 列，已取消导入');
      ensure(++total <= 100000, '工作簿最多 10 万个非空单元格');
      // A small SST may be referenced many times. Limit expanded data too.
      ensure((chars -= value.length) >= 0, 'XLS 单元格文字总量过大，请拆分工作簿。');
      (rows[r] ??= [])[c] = value;
    }
    let nested = 0, pending;
    for (;;) {
      const {id, data} = next();
      if (id === 0x809) nested++;
      if (id === 0x0a) {
        if (!nested) break;
        nested--;
        continue;
      }
      if (nested) continue; // e.g. an embedded chart
      if (id === 0x207) { // STRING follows a string-valued FORMULA
        check(pending);
        put(...pending, literal(textReader(data, 0)()));
        pending = null;
        continue;
      }
      if (![0xfd,0x204,0xd6,0x203,0x27e,0xbd,0x205,6].includes(id)) continue;
      check(!pending);
      const r = u16(data, 0), c = u16(data, 2);
      switch (id) {
        case 0xfd: put(r, c, literal(strings[u32(data, 6)])); break; // LabelSst
        case 0x204: case 0xd6: put(r, c, literal(textReader(data, 6)())); break;
        case 0x203: put(r, c, number(data.getFloat64(6, true))); break;
        case 0x27e: put(r, c, compact(u32(data, 6))); break;
        case 0xbd: { // MulRk: (format index, compact number) pairs
          const last = u16(data, data.byteLength - 2);
          check(last >= c && data.byteLength === 6 + (last-c+1)*6);
          for (let j = c; j <= last; j++) put(r, j, compact(u32(data, 6 + (j-c)*6)));
          break;
        }
        case 0x205: put(r, c, flag(data.getUint8(6), data.getUint8(7))); break;
        case 6: {
          const type = u16(data, 12) === 0xffff ? data.getUint8(6) : -1;
          const tokens = formulaTokens(data, r, c);
          check(type <= 3);
          const expr = (type === -1 || type === 3) && tokens && xlsFormula(tokens, r, c);
          if (expr) { put(r, c, '=' + expr); break; }
          // Calc may encode a literal boolean as a one-token formula.
          if (!(type === 1 && tokens?.byteLength === 2 && tokens.getUint8(0) === 0x1d)) cached++;
          if (type === 0) pending = [r, c];
          else if (type === -1) put(r, c, number(data.getFloat64(6, true)));
          else put(r, c, type === 3 ? '' : flag(data.getUint8(8), type === 2));
          break;
        }
      }
    }
    check(!pending);
    sheets.push({name:sheet.name, rows});
  }
  ensure(sheets.length, 'XLS 中未找到可导入的普通工作表。');
  return {sheets, cached, hidden};
}

// Translate only the subset of BIFF reverse-Polish tokens supported by
// the grid. Unknown and cross-sheet formulas use the saved result.
function xlsFormula(tokens, baseRow, baseCol) {
  if (!tokens.byteLength || tokens.byteLength > 1024) return;
  const stack = [], ops = ['+','-','*','/'], functions = ['SUM','AVERAGE','MIN','MAX'];
  const word = i => tokens.getUint16(i, true);
  function ref(row, col, relative) {
    const flags = word(col);
    const r = relative && (flags & 0x8000) ? (baseRow + word(row)) & 0xffff : word(row);
    const c = relative && (flags & 0x4000) ? (baseCol + flags) & 255 : flags & 0x3fff;
    if (c < 26 && r < MAX) return letter(c) + (r + 1);
  }
  let p = 0;
  while (p < tokens.byteLength) {
    const raw = tokens.getUint8(p++), id = raw >= 0x20 ? 0x20 | (raw & 0x1f) : raw;
    if (id === 0x24 || id === 0x2c) { // PtgRef or PtgRefN
      const cell = ref(p, p+2, id === 0x2c);
      if (!cell) return;
      stack.push(cell);
      p += 4;
    } else if (id === 0x25 || id === 0x2d) { // PtgArea or PtgAreaN
      const a = ref(p, p+4, id === 0x2d), b = ref(p+2, p+6, id === 0x2d);
      if (!a || !b) return;
      stack.push(a + ':' + b);
      p += 8;
    } else if (id === 0x1e) { stack.push(String(word(p))); p += 2; }
    else if (id === 0x1f) {
      const value = String(tokens.getFloat64(p, true));
      if (/[a-z]/i.test(value)) return;
      stack.push(value);
      p += 8;
    }
    else if (id >= 3 && id <= 6) {
      const right = stack.pop(), left = stack.pop();
      if (!left || !right) return;
      stack.push('(' + left + ops[id-3] + right + ')');
    } else if (id === 0x13) {
      if (!stack.length) return;
      stack.push('(-' + stack.pop() + ')');
    } else if (id === 0x19 || id === 0x22) { // PtgAttrSum or PtgFuncVar
      const attr = tokens.getUint8(p), fn = id === 0x19 ? 'SUM' : functions[word(p+1)-4];
      const range = stack.pop();
      if (attr !== (id === 0x19 ? 0x10 : 1) || !fn || !/^[A-Z]\d+:[A-Z]\d+$/.test(range)) return;
      stack.push(fn + '(' + range + ')');
      p += 3;
    } else if (id !== 0x15 && id !== 0x12) return; // PtgParen, unary plus
  }
  if (p !== tokens.byteLength || stack.length !== 1) return;
  const expr = stack[0].replace(/^\((.*)\)$/, '$1');
  if (safeFormula(expr) && !expr.replace(/(SUM|AVERAGE|MIN|MAX)\([A-Z]\d+:[A-Z]\d+\)/g, '').includes(':')) return expr;
}

// Read and serialize an immutable snapshot. The user can switch sheets or
// keep typing while the original file is being read.
async function saveLegacyXls(file,book) {
  try {
    const snapshot = book.map(({name,rows})=>({name,rows:rows.map(row=>row?.slice())}));
    const stream = await readCompoundFile(file);
    const workbookBytes = stream('Workbook');
    const name = workbookBytes ? 'Workbook' : 'Book';
    const result = rewriteLegacyXls(workbookBytes || stream(name),snapshot);
    if (!result) return file;
    const blob = stream.repack(new Map([[name,result]]));
    const reopened = parseLegacyXls((await readCompoundFile(blob))(name));
    return xlsEdits(reopened.sheets,snapshot).every(changes=>!changes.size) ? blob : null;
  } catch { return null; }
}

function xlsEdits(before,after) {
  ensure(before.length===after.length);
  return before.map((sheet,i)=>{
    ensure(sheet.name===after[i].name);
    const a=sheet.rows, b=after[i].rows, changes=new Map();
    for (let r=0;r<Math.max(a.length,b.length);r++) {
      for (let c=0;c<Math.max(a[r]?.length||0,b[r]?.length||0);c++) {
        const prev=a[r]?.[c]??'', value=b[r]?.[c]??'';
        if (prev!==value) {
          ensure(c<26 && r<MAX && !value.startsWith('='));
          changes.set(r*256+c,value);
        }
      }
    }
    return changes;
  });
}

// BIFF8. Preserve XF indexes, formula tokens and all unrelated records.
// Rebuild the shared string table for plain strings so editing one occurrence
// cannot modify another cell. INDEX/DBCELL and ExtSST are optional caches.
function rewriteLegacyXls(bytes,book) {
  const meta={}, {sheets}=parseLegacyXls(bytes,meta), edits=xlsEdits(sheets,book);
  if (edits.every(m=>!m.size)) return null;
  const {bounds,strings}=meta;
  ensure(bounds.every(b=>!b.type) && !meta.rich);
  const view=b=>new DataView(b.buffer,b.byteOffset,b.length);
  const u16=(b,i)=>view(b).getUint16(i,true), u32=(b,i)=>view(b).getUint32(i,true);
  const put=(b,i,v)=>view(b).setUint32(i,v,true), word=(b,i,v)=>view(b).setUint16(i,v,true);
  function record(id,n) {
    const b=new Uint8Array(n+4);
    word(b,0,id); word(b,2,n);
    return b;
  }
  function* records(start,end) {
    for (let i=start;i<end;) {
      const n=u16(bytes,i+2)+4;
      ensure(n<=8228 && i+n<=end);
      yield bytes.subarray(i,i+n);
      i+=n;
    }
  }
  const pool=new Map();
  let refs=0, textSize=0;
  function label(s) {
    if (!pool.has(s)) {
      ensure(s.length<=4100 && pool.size<100000 && (textSize+=s.length)<=16*1024*1024);
      pool.set(s,pool.size);
    }
    refs++;
    return pool.get(s);
  }
  function cell(r,c,xf,value) {
    const number=numeric(value), id=!value ? 0x201 : number ? 0x203 : 0xfd;
    const b=record(id,!value ? 6 : number ? 14 : 10);
    word(b,4,r); word(b,6,c); word(b,8,xf);
    if (number) view(b).setFloat64(10,Number(value),true);
    else if (value) put(b,10,label(value.startsWith("'") ? value.slice(1) : value));
    return b;
  }
  const offsets=bounds.map(b=>b.offset).sort((a,b)=>a-b);
  const sections=[];
  for (const [i,tab] of bounds.entries()) {
    const changes=edits[i], parts=[];
    const stop=offsets[offsets.indexOf(tab.offset)+1]??bytes.length;
    let ended=false, skipContinue=false;
    const rows=new Map();
    // A blank gap inside a populated row may have no BIFF record at all.
    // Fill gaps only inside the declared row span, in column order.
    function fillGaps(r,c) {
      const row=rows.get(r);
      if (!row) return;
      while (row.next<c && row.next<row.end) {
        const col=row.next++, key=r*256+col;
        if (changes.has(key)) {
          parts.push(cell(r,col,15,changes.get(key)));
          changes.delete(key);
        }
      }
    }
    for (const b of records(tab.offset,stop)) {
      const id=u16(b,0);
      if (id===10) {
        const end=b.byteOffset-bytes.byteOffset+b.length;
        ensure(bytes.subarray(end,stop).every(v=>!v));
        parts.push(b); ended=true; break;
      }
      if (id===0x12) ensure(!u16(b,4));
      if (id===0x208) {
        const next=u16(b,6), end=u16(b,8);
        ensure(next<=end && end<=256);
        rows.set(u16(b,4),{next,end});
      }
      if ([0xfd,0x204,0xd6,0x203,0x27e,0x205,0x201,0xbd,0xbe,6].includes(id)) {
        const r=u16(b,4), c=u16(b,6), row=rows.get(r);
        ensure(c<256);
        if (row) {
          fillGaps(r,c);
          row.next=(id===0xbd || id===0xbe ? u16(b,b.length-2) : c)+1;
        }
      }
      ensure(!parts.length || id!==0x809);
      if (id===0x20b || id===0xd7) continue;
      if (id===0x3c) ensure(!skipContinue);
      skipContinue=false;
      if (id===6) {
        ensure(!changes.has(u16(b,4)*256+u16(b,6)));
        word(b,18,u16(b,18)|3); // recalculate cached results on open
      }
      if (id===0x5e) word(b,4,1);
      if (id===0xbd || id===0xbe) {
        const r=u16(b,4), first=u16(b,6), last=u16(b,b.length-2), stride=id===0xbd ? 6 : 2;
        ensure(last>=first && last<256 && b.length===10+(last-first+1)*stride);
        for (let c=first;c<=last;c++) {
          const key=r*256+c, at=8+(c-first)*stride;
          if (changes.has(key)) {
            parts.push(cell(r,c,u16(b,at),changes.get(key)));
            changes.delete(key);
          } else {
            const single=record(id===0xbd ? 0x27e : 0x201,4+stride);
            word(single,4,r); word(single,6,c);
            single.set(b.subarray(at,at+stride),8);
            parts.push(single);
          }
        }
        continue;
      }
      if ([0xfd,0x204,0x203,0x27e,0x205,0x201].includes(id)) {
        const r=u16(b,4), c=u16(b,6), key=r*256+c;
        if (changes.has(key)) {
          ensure(c<256);
          parts.push(cell(r,c,u16(b,8),changes.get(key)));
          changes.delete(key);
          skipContinue=true;
          continue;
        }
        if (id===0xfd) put(b,10,label(strings[u32(b,10)]));
      }
      parts.push(b);
    }
    ensure(ended && !changes.size);
    sections.push(parts);
  }
  function sharedStrings() {
    if (!refs) return [];
    const sst=record(0xfc,8);
    put(sst,4,refs); put(sst,8,pool.size);
    const chunks=[];
    let block=new Uint8Array(8224), n=0;
    function flush() {
      const b=record(chunks.length ? 0x3c : 0xfc,n);
      b.set(block.subarray(0,n),4);
      chunks.push(b); n=0;
    }
    block.set(sst.subarray(4)); n=8;
    for (const text of pool.keys()) {
      if (n+3+text.length*2>8224) flush();
      word(block,n,text.length); block[n+2]=1; n+=3;
      for (let i=0;i<text.length;i++,n+=2) word(block,n,text.charCodeAt(i));
    }
    flush();
    return chunks;
  }
  const header=[], tabs=[];
  let skipping=false, inserted=false;
  for (const b of records(0,offsets[0])) {
    const id=u16(b,0);
    if (skipping && id===0x3c) continue;
    skipping=false;
    if (id===0x12) ensure(!u16(b,4));
    if (id===0x85) tabs.push(b);
    if (id===0xfc || id===0xff) {
      if (id===0xfc) { header.push(...sharedStrings()); inserted=true; }
      skipping=true;
      continue;
    }
    if (id===10 && !inserted) header.push(...sharedStrings());
    header.push(b);
  }
  const length=parts=>parts.reduce((sum,b)=>sum+b.length,0);
  let total=length(header);
  sections.forEach((parts,i)=>{ put(tabs[i],4,total); total+=length(parts); });
  ensure(total<=64*1024*1024);
  const out=new Uint8Array(Math.max(total,4096));
  let pos=0;
  for (const parts of [header,...sections]) for (const b of parts) { out.set(b,pos); pos+=b.length; }
  return out;
}
