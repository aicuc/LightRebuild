const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const read = vm.runInNewContext(fs.readFileSync('src/workspace/compound.js','utf8')+';readCompoundFile',{TextDecoder,Blob});
const end = 0xfffffffe, free = 0xffffffff;
const put = (bytes,offset,value) => bytes.writeUInt32LE(value,offset);

// Put the stream in the last nine sectors, beyond the first 109 FAT blocks
// for v3. The storage's nested child is deliberately named like a workbook.
function fixture(version) {
  const size = version === 3 ? 512 : 4096;
  const count = version === 3 ? 110 : 1, total = count*size/4;
  const data = Buffer.alloc((total+1)*size);
  const sector = i => data.subarray((i+1)*size,(i+2)*size);
  data.set(Buffer.from('d0cf11e0a1b11ae1','hex'));
  data.writeUInt16LE(version,26); data.writeUInt16LE(0xfffe,28);
  data.writeUInt16LE(version === 3 ? 9 : 12,30); data.writeUInt16LE(6,32);
  put(data,40,version === 3 ? 0 : 1); put(data,44,count); put(data,48,count+1);
  put(data,56,4096); put(data,60,end);
  put(data,68,count > 109 ? count : end); put(data,72,count > 109 ? 1 : 0);
  data.fill(255,76,512);
  const fat = data.subarray(size,(count+1)*size);
  fat.fill(255);
  for (let i=0; i<count; i++) {
    if (i < 109) put(data,76+4*i,i);
    else {
      const list = sector(count);
      list.fill(255); put(list,0,i); put(list,size-4,end);
      put(fat,count*4,0xfffffffc);
    }
    put(fat,i*4,0xfffffffd);
  }
  put(fat,4*(count+1),end);
  const dir = sector(count+1);
  function entry(id,name,type,right,child,first,length) {
    const p = id*128;
    dir.write(name,p,'utf16le'); dir.writeUInt16LE((name.length+1)*2,p+64);
    dir[p+66] = type;
    put(dir,p+68,free); put(dir,p+72,right); put(dir,p+76,child);
    put(dir,p+116,first); put(dir,p+120,length);
  }
  entry(0,'Root Entry',5,free,1,end,0);
  entry(1,'Object',1,2,3,0,0);
  entry(2,'Pictures',2,free,free,total-9,9*size-9);
  entry(3,'Workbook',2,free,free,total-9,9*size-9);
  for (let i=total-9; i<total; i++) {
    sector(i).fill(total-i);
    put(fat,i*4,i===total-1 ? end : i+1);
  }
  return {data,dir,fat,total,size};
}

test('CFB v3 DIFAT and v4 streams exclude padding and embedded storages',async()=>{
  for (const version of [3,4]) {
    const {data,size} = fixture(version);
    const stream = await read(new Blob([data]));
    assert.equal(stream('Workbook'),null);
    const pictures = stream('PICTURES');
    assert.equal(pictures.length,9*size-9);
    assert.equal(pictures[0],9);
    assert.equal(pictures.at(-1),1);
  }
});
test('CFB rejects bad DIFAT references, directory cycles and short or cyclic streams',async()=>{
  const {data,size} = fixture(3);
  put(data,111*size,1);
  await assert.rejects(read(new Blob([data])),/损坏/);
  for (const change of [
    ({dir})=>put(dir,128+72,1),
    ({dir})=>put(dir,256+124,1),
    ({fat,total})=>put(fat,4*(total-7),end),
    ({fat,total})=>put(fat,4*(total-7),total-9)
  ]) {
    const sample = fixture(4);
    change(sample);
    await assert.rejects(async()=> (await read(new Blob([sample.data])))('Pictures'), /损坏/);
  }
  await assert.rejects(read({size:64*1024*1024+1}), /64 MiB/);
});

// A flat presentation with a non-contiguous mini stream for Current User.
// v3 fills its first FAT exactly, so even a small growth needs a second FAT.
function presentation(version) {
  const size = version === 3 ? 512 : 4096;
  const total = version === 3 ? 128 : 9;
  const data = Buffer.alloc((total+1)*size);
  const sector = id => data.subarray((id+1)*size,(id+2)*size);
  data.set(Buffer.from('d0cf11e0a1b11ae1','hex'));
  data.writeUInt16LE(version,26); data.writeUInt16LE(0xfffe,28);
  data.writeUInt16LE(version === 3 ? 9 : 12,30); data.writeUInt16LE(6,32);
  put(data,40,version === 3 ? 0 : 1); put(data,44,1); put(data,48,1);
  put(data,56,4096); put(data,60,2); put(data,64,1); put(data,68,end);
  data.fill(255,76,512); put(data,76,0);
  const fat = sector(0), dir = sector(1), miniFat = sector(2), mini = sector(3);
  fat.fill(255); put(fat,0,0xfffffffd);
  for (const id of [1,2,3]) put(fat,4*id,end);
  miniFat.fill(255); put(miniFat,8,0); put(miniFat,0,end);
  mini.fill(1,128,192); mini.fill(2,0,64);
  function entry(id,name,first,length,left=free,right=free) {
    const p = id*128;
    dir.write(name,p,'utf16le'); dir.writeUInt16LE((name.length+1)*2,p+64);
    dir[p+66] = id ? 2 : 5; dir[p+67] = 1;
    put(dir,p+68,left); put(dir,p+72,right); put(dir,p+76,id ? free : 1);
    put(dir,p+116,first); put(dir,p+120,length);
  }
  const first = 4+4096/size;
  entry(0,'Root Entry',3,192);
  entry(1,'Current User',2,80,2,3);
  entry(2,'Pictures',4,4096);
  entry(3,'PowerPoint Document',first,(total-first)*size-10);
  for (let i=4; i<total; i++) {
    sector(i).fill(i);
    put(fat,4*i,i === first-1 || i === total-1 ? end : i+1);
  }
  return {data,dir,fat,miniFat,size,first};
}

test('PPT saves resize the document, update the mini stream, and retain all other streams',async()=>{
  for (const version of [3,4]) {
    const {data,size} = presentation(version);
    const stream = await read(new Blob([data]));
    const key = 'PowerPoint Document', doc = stream(key), user = stream('Current User');
    assert.equal(user[0],1); assert.equal(user[64],2);
    const save = (content,cur) => stream.repack(new Map([[key,content],['Current User',cur]]));
    const changed = Buffer.from(user);
    changed[16] = 12; changed[70] = 5;
    for (const length of [doc.length+size+20,4096]) {
      const content = Buffer.alloc(length,0x42);
      const blob = save(content,changed);
      assert.equal(blob.type,'application/vnd.ms-powerpoint');
      const result = await read(blob);
      assert.deepEqual(Buffer.from(result(key)),content);
      assert.deepEqual(Buffer.from(result('Current User')),changed);
      assert.deepEqual(result('Pictures'),stream('Pictures'));
      const saved = Buffer.from(await blob.arrayBuffer());
      assert.equal(saved.readUInt32LE(44),version === 3 && length > doc.length ? 2 : 1);
      // The rewritten container is valid input to another in-place save.
      const next = result.repack(new Map([[key,doc]]));
      assert.deepEqual((await read(next))(key),doc);
    }
    assert.deepEqual(Buffer.from(await save(doc,user).arrayBuffer()),data);
    assert.throws(()=>save(Buffer.alloc(4000),user),/损坏/);
    assert.throws(()=>save(doc,user.slice(1)),/损坏/);
    assert.throws(()=>stream.repack(new Map([[key,doc],['Pictures',user]])),/损坏/);
  }
});

test('PPT saves refuse aliased streams, nested storage and invalid allocation metadata',async()=>{
  for (const change of [
    ({dir,first,size})=>put(dir,2*128+116,first),
    ({dir})=>{put(dir,2*128+116,2);put(dir,2*128+120,80)},
    ({dir})=>{dir[2*128+66]=1},
    ({fat})=>put(fat,0,end),
    ({miniFat})=>put(miniFat,8,2),
    ({data})=>put(data,80,0),
  ]) {
    const sample = presentation(3);
    change(sample);
    const stream = await read(new Blob([sample.data]));
    const changes = new Map([['PowerPoint Document',Buffer.alloc(sample.data.length)]]);
    assert.throws(()=>stream.repack(changes),/损坏/);
  }
});
