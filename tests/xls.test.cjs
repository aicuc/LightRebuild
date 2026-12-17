const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const read = file => fs.readFileSync('src/' + file, 'utf8');

// Exercise the actual grid evaluator, workbook switcher and XLSX writer.
// The compound reader has separate tests. Here the fixture is a BIFF8 stream.
function editor() {
  const grid = read('grid.html'), ui = {sheets:{replaceChildren(){}},xlsx:{}};
  const result = {};
  const context = vm.createContext({
    TextDecoder, TextEncoder, Blob, $:id => ui[id], Option:class {},
    replaceOK:()=>true, draw(){}, say:note=>result.note=note, dirty:false,
    download:blob=>result.blob=blob,
    readCompoundFile:async streams=>name=>streams[name] || null
  });
  vm.runInContext([grid.slice(grid.indexOf('const MAX'), grid.indexOf('function selectCell')),
    read('office.js'), read('xlsx.js'), read('workspace/xls.js')].join('\n'), context);
  return {result, open:context.importLegacyXls, run:code=>vm.runInContext(code, context)};
}

const cat = (...parts) => Buffer.concat(parts), bytes = (...nums) => Buffer.from(nums);
function word(n) { const v = Buffer.alloc(2); v.writeUInt16LE(n); return v; }
function long(n) { const v = Buffer.alloc(4); v.writeUInt32LE(n >>> 0); return v; }
function f64(n) { const v = Buffer.alloc(8); v.writeDoubleLE(n); return v; }
function record(id, ...parts) {
  const data = cat(...parts);
  return cat(word(id), word(data.length), data);
}
function wide(s) { return Buffer.from(s, 'utf16le'); }
function text(s) { return cat(word(s.length), bytes(1), wide(s)); }
function cell(r,c) { return cat(word(r), word(c), word(0)); }
function formula(r,c,cache,code,flags=0) {
  return record(6, cell(r,c), cache, word(flags), long(0), word(code.length), code);
}
const bof = type=>record(0x809, word(0x600), word(type), Buffer.alloc(12));
const end = record(10);
function book(sheets, ...globals) {
  const tabs = sheets.map(({name, type=0, hidden=0})=>
    record(0x85, long(0), bytes(hidden,type,name.length,1), wide(name)));
  const body = sheets.map(s=>cat(bof(0x10),...s.cells,end));
  const header = [bof(5),...tabs,...globals,end];
  let pos = cat(...header).length;
  tabs.forEach((tab,i)=>{ tab.writeUInt32LE(pos,4); pos += body[i].length; });
  return cat(...header,...body);
}

test('XLS imports Chinese, rich SST with Continue records, RK, MulRK and multiple sheets', async()=>{
  const {open,run,result} = editor();
  const stream = book([
    {name:'采购',cells:[
      record(0xfd, cell(0,0), long(0)), record(0xfd, cell(0,1), long(1)),
      record(0xbd, word(1), word(0), word(0), long((-12<<2)|2), word(0), long((250<<2)|3), word(1)),
      record(0x27e, cell(2,0), f64(3.25).subarray(4)), record(0x203, cell(2,1), f64(1.234567)),
      formula(1,2,f64(-30),bytes(0x44,1,0,0,192,0x44,1,0,1,192,5)),
      formula(2,2,f64(-9.5),bytes(0x25,1,0,1,0,0,192,1,192,0x19,16,0,0))
    ]},
    {name:'宏',type:1,cells:[record(0x204, cell(0,0), text('excluded'))]},
    {name:'清单',hidden:1,cells:[record(0x205,cell(0,0),bytes(1,0)),record(0x204, cell(0,1), text('123'))]}
  ],record(0xfc, long(2),long(2),word(3),bytes(8),word(1),bytes(65)),
    record(0x3c,bytes(1),wide('商品'),word(0)),record(0x3c,word(0),text('=1+2')));
  await open({Workbook:stream});
  assert.equal(run("workbook.map(s=>s.name).join(',')"), '采购,清单');
  assert.equal(run('raw(0,0)'), 'A商品');
  assert.equal(run('raw(0,1)'), "'=1+2");
  assert.equal(run('raw(1,2)'), '=A2*B2');
  assert.equal(run('evaluator()(1,2)'), -30);
  assert.equal(run('raw(2,0)'), '3.25');
  assert.equal(run('raw(2,1)'), '1.234567');
  assert.equal(run('evaluator()(2,2)'), -9.5);
  assert.match(result.note,/隐藏/);
  run("commit(1,0,[['4']])");
  assert.equal(run('evaluator()(2,2)'), 6.5);
  run('keepSheet(); switchSheet(1)');
  assert.equal(run('raw(0,0)'), 'TRUE');
  assert.equal(run('raw(0,1)'), "'123");
  run("$('xlsx').onclick()");
  const file = await result.blob.text();
  assert.match(file, /<c r="A2"><v>4<\/v>/);
  assert.match(file, /<f>SUM\(A2:B2\)<\/f>/);
  assert.match(file, /<sheet name="清单"/);
  assert.doesNotMatch(file, /excluded|<f>1\+2<\/f>/);
});

test('XLS uses cached results for unsupported, text, error and boolean formulas', async()=>{
  const {open,run,result} = editor();
  const special = (type,n=0)=>bytes(type,0,n,0,0,0,255,255);
  const unknown = bytes(0x41,74,0);
  const stream = book([{name:'S',cells:[
    formula(0,0,f64(42),unknown), formula(0,1,special(0),unknown),record(0x207,text('=外部引用')),
    formula(0,2,special(2,7),unknown), formula(0,3,special(1),unknown),
    formula(0,4,special(3),unknown),
    formula(0,5,f64(21),bytes(0x25,0,0,0,0,0,0,0,0,0x42,1,5,0))
  ]}]);
  await open({Book:stream});
  assert.equal(run('rows[0].join("|")'),"42|'=外部引用|#DIV/0!|FALSE||=AVERAGE(A1:A1)");
  assert.match(result.note,/5 个公式/);
});

test('XLS shared formulas expand relative references for each editable cell', async()=>{
  const {open,run,result} = editor();
  const anchor = bytes(1,1,0,3,0);
  // As emitted by Calc for adjacent formulas =B2*C2 and =B3*C3.
  const shared = bytes(0x4c,0,0,254,192,0x4c,0,0,255,192,5);
  const stream = book([{name:'S',cells:[
    record(0x203,cell(1,1),f64(5)), record(0x203,cell(1,2),f64(2.5)),
    formula(1,3,f64(12.5),anchor,8),
    record(0x4bc,word(1),word(2),bytes(3,3,0,2),word(shared.length),shared),
    record(0x203,cell(2,1),f64(2)), record(0x203,cell(2,2),f64(1.25)),
    formula(2,3,f64(2.5),anchor,8)
  ]}]);
  await open({Workbook:stream});
  assert.equal(run('raw(1,3)'), '=B2*C2');
  assert.equal(run('raw(2,3)'), '=B3*C3');
  run("commit(2,1,[['8']])");
  assert.equal(run('evaluator()(2,3)'), 10);
  assert.doesNotMatch(result.note,/缓存/);
});

test('malformed, encrypted, unsupported or oversized XLS never replaces the open workbook', async()=>{
  const {open,run} = editor();
  const sample = (...cells)=>book([{name:'S',cells}]);
  const old = sample(); old.writeUInt16LE(0x500,4);
  for (const [data,re] of [
    [null,/工作簿/], [old,/97–2003/], [sample().subarray(0,-1),/XLS/],
    [book([{name:'S',cells:[]}],record(0x2f)),/加密/],
    [sample(record(0xfd, cell(0,0),long(99))),/XLS/],
    [sample(record(0x203,cell(0,0))),/XLS/],
    [sample(record(0x203,cell(2000,0),f64(1))),/2000/],
    [sample(record(0x203,cell(0,26),f64(1))),/26 列/],
    [sample(record(0xbd,cell(0,0),long(2),word(10))),/XLS/],
    [book([{name:'S',cells:[]}],record(0xfc,long(1),long(1),word(100),bytes(1))),/XLS/],
    [book(Array.from({length:33},(_,i)=>({name:'S'+i,cells:[]}))),/32/]
  ]) {
    await assert.rejects(open({Workbook:data}),re);
    assert.equal(run('raw(0,0)'), '项目');
  }
});

test('XLS native writes isolate shared strings, fill gaps and preserve other sheets',async()=>{
  const {open,run}=editor();
  const sample=book([
    {name:'S',cells:[record(0x208,word(0),word(0),word(3),Buffer.alloc(10)),
      record(0xfd,cell(0,0),long(0)),record(0xfd,cell(0,2),long(0))]},
    {name:'T',cells:[record(0xfd,cell(0,0),long(0))]}
  ],record(0xfc,long(3),long(1),text('相同')));
  await open({Workbook:sample});
  run('commit(0,0,[["新文字","23"]]);keepSheet()');
  const out=run('rewriteLegacyXls(Uint8Array.from(['+Array.from(sample)+']),workbook)');
  await open({Workbook:out});
  assert.equal(run('raw(0,0)'),'新文字');
  assert.equal(run('raw(0,1)'),'23');
  assert.equal(run('raw(0,2)'),'相同');
  assert.equal(run('workbook[1].rows[0][0]'),'相同');
});

test('XLS refuses protected sheets or unsupported formula edits',async()=>{
  for (const locked of [true,false]) {
    const {open,run}=editor();
    const sample=book([{name:'S',cells:[record(0x12,word(+locked)),record(0x203,cell(0,0),f64(8))]}]);
    await open({Workbook:sample});
    run(locked ? 'commit(0,0,[["9"]])' : 'commit(0,0,[["=2+2"]])');
    assert.throws(()=>run('rewriteLegacyXls(Uint8Array.from(['+Array.from(sample)+']),workbook)'));
  }
});
