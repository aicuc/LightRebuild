const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const read = vm.runInNewContext(fs.readFileSync('src/workspace/compound.js','utf8') + '\n' +
  fs.readFileSync('src/workspace/doc.js','utf8') + ';readLegacyDoc', {TextDecoder});

// Synthetic CFB containing a normal WordDocument and a short 0Table mini-stream.
// Two text pieces use different encodings. A trailing note is outside ccpText.
function fixture() {
  const end = 0xfffffffe, free = 0xffffffff;
  const data = Buffer.alloc(13*512);
  data.set(Buffer.from('d0cf11e0a1b11ae1','hex'));
  const word = data.subarray(512,9*512), dir = data.subarray(9*512,10*512);
  const fat = data.subarray(10*512,11*512), miniFat = data.subarray(11*512,12*512);
  const clx = data.subarray(12*512);
  const put = (b,i,n) => b.writeUInt32LE(n,i);
  data.writeUInt16LE(3,26);data.writeUInt16LE(0xfffe,28);
  data.writeUInt16LE(9,30);data.writeUInt16LE(6,32);
  put(data,44,1);put(data,48,8);put(data,56,4096);put(data,60,10);put(data,64,1);put(data,68,end);
  data.fill(255,76,512);put(data,76,9);
  fat.fill(255);miniFat.fill(255);
  for(let i=0;i<7;i++)put(fat,i*4,i+1);
  for(const i of [7,8,10,11])put(fat,i*4,end);
  put(fat,36,0xfffffffd);put(miniFat,0,end);
  function entry(id,name,first,length) {
    const base = 128*id;
    dir.write(name,base,'utf16le');dir.writeUInt16LE((name.length+1)*2,base+64);
    dir[base+66] = id ? 2 : 5;
    put(dir,base+68,free);put(dir,base+72,id===1 ? 2 : free);
    put(dir,base+76,id ? free : 1);put(dir,base+116,first);put(dir,base+120,length);
  }
  entry(0,'Root Entry',11,64);entry(1,'WordDocument',0,4096);entry(2,'0Table',0,33);
  word.writeUInt16LE(0xa5ec,0);word.writeUInt16LE(0xc1,2);
  put(word,24,1024);word.writeUInt16LE(14,32);word.writeUInt16LE(22,62);
  const a='Note: ', b='正文\r\x13TIME\x14下午三点\x15\r', extra='脚注';
  word.write(a,1024,'ascii');word.write(b+extra,1536,'utf16le');
  put(word,76,a.length+b.length);put(word,418,0);put(word,422,33);
  clx[0]=2;put(clx,1,28);put(clx,5,0);put(clx,9,a.length);
  put(clx,13,a.length+b.length+extra.length);put(clx,19,0x40000000+2048);put(clx,27,1536);
  return {data,word,clx,fat};
}

test('extract DOC main story and field results from a mini-stream piece table',async()=>{
  const {data} = fixture();
  assert.equal(await read(new Blob([data])), 'Note: 正文\n下午三点');
});
test('reject unsupported DOC sizes, malformed chains, offsets and encryption',async()=>{
  for(const change of [
    ({fat})=>fat.writeUInt32LE(0,0),
    ({clx})=>clx.writeUInt32LE(999999,27),
    ({word})=>word.writeUInt16LE(0x100,10),
    ({data})=>data.fill(0,0,8)
  ]){
    const file=fixture();change(file);
    await assert.rejects(read(new Blob([file.data])), /DOC/);
  }
  await assert.rejects(read({size:6*1024*1024+1}), /6 MiB/);
});
