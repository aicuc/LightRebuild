const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');

const source = ['office.js','pptx.js','workspace/ppt.js','workspace/ppt-save.js']
  .map(name=>fs.readFileSync('src/'+name,'utf8')).join('\n');
const {convertLegacyPpt,unpack,rewritePptStreams} = vm.runInNewContext(source+';({convertLegacyPpt,unpack,rewritePptStreams})',
  {Blob,TextDecoder,TextEncoder,$:()=>({})});
const cat = (...parts) => Buffer.concat(parts);
const short = n => {const v = Buffer.alloc(2); v.writeUInt16LE(n); return v};
const long = n => {const v = Buffer.alloc(4); v.writeUInt32LE(n); return v};
function rec(type, data, instance = 0, version = 0) {
  return cat(short(instance*16+version),short(type),long(data.length),data);
}
const container = (type,...items) => rec(type,cat(...items),0,15);
const text = value => cat(rec(3999,long(4)),rec(4000,Buffer.from(value,'utf16le')));
const persist = id => rec(1011,cat(long(id),Buffer.alloc(16)));
const anchor = rec(0xf010,cat(short(288),short(576),short(2880),short(864)));
const shape = (...parts) => container(0xf004,rec(0xf00a,cat(long(1),long(0xa00)),1),...parts);
const slide = (...shapes) => container(1006,container(1036,container(0xf002,container(0xf003,...shapes))));
const png = fs.readFileSync('src/workspace/icon-128.png');

// A real incremental-save structure with synthetic streams. The newer edit
// replaces slide 3, while IDs 1 and 2 are inherited through the edit chain.
// Slide-list order, IDs and physical record order intentionally disagree.
function fixture() {
  const list = container(4080,persist(3),rec(3999,long(0)),rec(4008,Buffer.from('R&D')),persist(2));
  const notes = rec(4080,cat(persist(5),text('仅备注')),2,15);
  const table = container(1035,container(0xf000,container(0xf001,rec(0xf007,Buffer.alloc(36),6))));
  const doc = container(1000,rec(1001,cat(long(5760),long(4320),Buffer.alloc(32))),notes,table,list);
  const second = slide(shape(container(0xf00d,text('中文内容'))));
  const old = slide(shape(anchor,container(0xf00d,text('删除的历史版本'))));
  const first = slide(
    shape(anchor,container(0xf00d,rec(3998,long(0)))),
    shape(anchor,rec(0xf00b,cat(short(0x4104),long(1)),1)));
  const parts = [];
  function add(part) {
    const at = parts.reduce((p,v)=>p+v.length,0);
    parts.push(part);
    return at;
  }
  const edit = (last,dir) => rec(4085,cat(Buffer.alloc(8),long(last),long(dir),long(1),long(6),long(0)));
  const base = add(rec(6002,cat(long(0x300001),long(add(doc)),long(add(second)),long(add(old)))));
  const previous = add(edit(0,base));
  const changed = add(rec(6002,cat(long(0x100003),long(add(first)))));
  const latest = add(edit(previous,changed));
  const streams = {
    'Current User':rec(4086,cat(long(20),long(0xe391c05f),long(latest),Buffer.alloc(12))),
    'PowerPoint Document':cat(...parts),
    'Pictures':rec(0xf01e,cat(Buffer.alloc(17),png),0x6e0)
  };
  return {streams,latest,changed,convert:()=>convertLegacyPpt(name=>streams[name])};
}

test('PPT follows live slide references and exports an editable PPTX with the original raster media',async()=>{
  const {blob,simplified} = fixture().convert();
  assert.equal(blob.type,'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  assert.equal(simplified,true); // second slide has no anchor
  const read = await unpack(blob);
  const xml = async name=>new TextDecoder().decode(await read.bytes(name));
  assert.match(await xml('ppt/presentation.xml'),/sldSz cx="9144000" cy="6858000"/);
  const first = await xml('ppt/slides/slide1.xml'), second = await xml('ppt/slides/slide2.xml');
  assert.match(first,/<a:t>R&amp;D<\/a:t>/);
  assert.match(first,/<a:off x="914400" y="457200"/);
  assert.match(first,/<a:blip r:embed="rId2"/);
  assert.match(second,/<a:t>中文内容<\/a:t>/);
  assert.doesNotMatch(first+second,/仅备注|历史版本/);
  assert.match(await xml('[Content_Types].xml'),/ContentType="image\/png"/);
  assert.deepEqual(Buffer.from(await read.bytes('ppt/media/image1.png')),png);
});

test('PPT rejects encryption, cyclic edits, missing streams and broken persist references',()=>{
  for (const corrupt of [
    ({streams})=>streams['Current User'].writeUInt32LE(0xf3d1c4df,12),
    ({streams,latest})=>streams['PowerPoint Document'].writeUInt32LE(latest,latest+16),
    ({streams,changed})=>streams['PowerPoint Document'].writeUInt32LE(0x7fffffff,changed+12),
    ({streams})=>delete streams['Current User'],
    ({streams})=>streams['PowerPoint Document'].writeUInt32LE(0xffffffff,4)
  ]) {
    const data = fixture();
    corrupt(data);
    assert.throws(data.convert,/PPT/);
  }
});

test('PPT saves preserve later slide references when a text atom grows or shrinks',()=>{
  const doc = container(1000,rec(1001,cat(long(5760),long(4320),Buffer.alloc(32))),
    container(4080,persist(2),persist(3)));
  const first = slide(shape(anchor,container(0xf00d,rec(3999,long(4)),rec(4008,Buffer.from('ABC')))));
  const last = slide(shape(anchor,container(0xf00d,text('末页'))));
  const directory = rec(6002,cat(long(0x300001),long(0),long(doc.length),long(doc.length+first.length)));
  const offset = doc.length+first.length+last.length;
  const edit = rec(4085,cat(Buffer.alloc(12),long(offset),long(1),long(4),long(0)));
  const streams = {
    'Current User':rec(4086,cat(long(20),long(0xe391c05f),long(offset+directory.length),Buffer.alloc(12))),
    'PowerPoint Document':cat(doc,first,last,directory,edit)
  };
  const read = name => streams[name], mapping = [];
  convertLegacyPpt(read,mapping);
  const raw = Buffer.from(streams['PowerPoint Document']);
  for (const title of ['A','新的第一张幻灯片','一'.repeat(2048)]) {
    const changes = rewritePptStreams(read,mapping,[[title],['末页']]);
    const reopened = [];
    convertLegacyPpt(name=>changes.get(name),reopened);
    assert.equal(reopened[0][0].parts[0],title);
    assert.equal(reopened[1][0].parts[0],'末页');
  }
  assert.equal(rewritePptStreams(read,mapping,[['ABC'],['末页']]).size,0);
  for (const invalid of ['', '内容\n换行','a'.repeat(32768)]) {
    assert.throws(()=>rewritePptStreams(read,mapping,[[invalid],['末页']]));
  }
  assert.deepEqual(streams['PowerPoint Document'],raw);
  const incremental = fixture().streams, previous = name=>incremental[name], history = [];
  convertLegacyPpt(previous,history);
  assert.throws(()=>rewritePptStreams(previous,history,[['第一页'],['第二页']]));
});
