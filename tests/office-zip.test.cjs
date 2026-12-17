// Use a different ZIP implementation for input and output validation.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),vm=require('node:vm');
const {unpack,zip}=vm.runInNewContext(fs.readFileSync('src/office.js','utf8')+';({unpack,zip})',
  {Blob,TextEncoder,TextDecoder,DecompressionStream});
const python=(code,input)=>execFileSync('python3',['-c',code],{input});
const slide='ppt/slides/slide1.xml',image='ppt/media/image1.png';
const make=String.raw`
import io, sys, zipfile
class Stream(io.BytesIO):
    def seek(self, *args): raise io.UnsupportedOperation
out = Stream()
with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED) as z:
    z.writestr('ppt/slides/slide1.xml','<slide>第一页</slide>')
    z.writestr('ppt/slides/slide2.xml','<slide>第二页</slide>')
    z.writestr('ppt/notesSlides/notesSlide1.xml','<notes/>',zipfile.ZIP_STORED)
    z.writestr('ppt/media/image1.png',bytes(range(256))*3)
`;
test('PPTX edits reuse unchanged ZIP records, including stream descriptors',async()=>{
  const source=new Blob([python(make+'\nsys.stdout.buffer.write(out.getvalue())')]);
  const read=await unpack(source);
  assert.equal(read.repack(new Map()),source);
  assert.equal(await read('absent.xml',true),null);
  assert.deepEqual(Array.from(await read.bytes(image)),Array.from({length:768},(_,i)=>i%256));
  assert.throws(()=>read.repack(new Map([[image,'override']])));
  const text='<slide>修改 &amp; 测试</slide>';
  const edited=read.repack(new Map([[slide,text]]));
  assert.equal(new TextDecoder().decode(await (await unpack(edited)).bytes(slide)),text);
  // Compare with the actual input. Regenerating the ZIP changes its timestamps.
  python(`
import io, sys, zipfile
out = io.BytesIO(sys.stdin.buffer.read(${source.size}))
before = zipfile.ZipFile(out)
after = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert before.namelist() == after.namelist() and not after.testzip()
assert after.read('ppt/slides/slide1.xml').decode() == '${text}'
# Compare local headers, compressed data and data descriptors byte for byte.
assert out.getvalue()[before.infolist()[1].header_offset:before.start_dir] == after.fp.getvalue()[after.infolist()[1].header_offset:after.start_dir]
`,Buffer.from(await new Blob([source,edited]).arrayBuffer()));
});
test('reject duplicate names, damaged offsets, ZIP64, encryption and invalid CRC',async()=>{
  const data=Buffer.from(await zip({a:'ABC',b:'DEF'}).arrayBuffer());
  const eocd=data.length-22,first=data.readUInt32LE(eocd+16),second=first+47;
  for(const change of [
    b=>{b[second+46]=b[b.readUInt32LE(second+42)+30]=97},
    b=>b.writeUInt32LE(first-1,first+42),
    b=>b.writeUInt32LE(0xffffffff,first+24),
    b=>b.writeUInt16LE(0xffff,eocd+10),
    b=>{b[6]=b[first+8]=1},
    b=>b.writeUInt16LE(0xffff,first+30),
  ]){
    const bytes=Buffer.from(data);change(bytes);
    await assert.rejects(unpack(new Blob([bytes])),/文件结构/);
  }
  data[32]^=1;
  const damaged=await unpack(new Blob([data]));
  await assert.rejects(damaged.bytes('a'),/文件结构/);
});
test('separate XML and image size limits are checked before decompression',async()=>{
  const bytes=python(make+'\nsys.stdout.buffer.write(out.getvalue())');
  const first=bytes.readUInt32LE(bytes.length-6),offset=bytes.indexOf(Buffer.from('PK\x07\x08'));
  bytes.writeUInt32LE(25*2**20,first+24);bytes.writeUInt32LE(25*2**20,offset+12);
  const read=await unpack(new Blob([bytes]));
  await assert.rejects(read.bytes(slide),/图片/);
  await assert.rejects(read(slide),/文档 XML/);
});
