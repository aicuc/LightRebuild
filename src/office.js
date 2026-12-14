// ZIP entries are read on demand. Only XML parts ever reach the parser.
const utf8=new TextEncoder(),decodeBytes=new TextDecoder('utf-8',{fatal:true});
function ensure(ok,message='文件结构损坏、已加密或不受支持'){if(!ok)throw Error(message)}
const crcTable=Uint32Array.from({length:256},(_,v)=>{
  for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);
  return v;
});
function crc(bytes){
  let v=-1;
  for(const b of bytes)v=crcTable[(v^b)&255]^(v>>>8);
  return (v^-1)>>>0;
}
async function unpack(file){
  ensure(file.size<=64*1024*1024,'Office 文件上限为 64 MiB');
  const buf=await file.arrayBuffer(),v=new DataView(buf);
  const u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
  let end=buf.byteLength-22;
  while(end>=0&&end>=buf.byteLength-65557&&u32(end)!==0x06054b50)end--;
  ensure(end>=0&&u32(end)===0x06054b50&&u16(end+10)<=8192);
  const entries=new Map();
  let off=u32(end+16),budget=32*1024*1024;
  for(let n=u16(end+10);n--;){
    ensure(u32(off)===0x02014b50);
    const len=u16(off+28),name=decodeBytes.decode(new Uint8Array(buf,off+46,len));
    ensure(!entries.has(name)&&!(u16(off+8)&1));
    entries.set(name,off);off+=46+len+u16(off+30)+u16(off+32);
  }
  return async(name,optional=false)=>{
    if(optional&&!entries.has(name))return null;
    const i=entries.get(name);ensure(i!==undefined);
    const method=u16(i+10),size=u32(i+24),at=u32(i+42);
    budget-=size;
    ensure(budget>=0&&size<=12*1024*1024,'文档 XML 超过轻量版上限');
    ensure(u32(at)===0x04034b50&&(method===0||method===8));
    const packed=new Uint8Array(buf,at+30+u16(at+26)+u16(at+28),u32(i+20));
    let bytes=packed;
    if(method===8){
      const reader=new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      bytes=new Uint8Array(size);let cursor=0;
      try{
        while(true){
          const {value,done}=await reader.read();if(done)break;
          ensure(cursor+value.length<=size);bytes.set(value,cursor);cursor+=value.length;
        }
        ensure(cursor===size);
      }finally{await reader.cancel()}
    }
    ensure(bytes.length===size&&crc(bytes)===u32(i+16));
    const xml=decodeBytes.decode(bytes);
    ensure(!/<!DOCTYPE|<!ENTITY/i.test(xml));
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    ensure(!doc.getElementsByTagName('parsererror').length);return doc;
  };
}
function zip(parts,type){
  let offset=0,central=0;
  const files=[],headers=[];
  for(const [path,xml] of Object.entries(parts)){
    const name=utf8.encode(path),data=utf8.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+xml);
    function header(dir){
      const n=dir?46:30,bytes=new Uint8Array(n+name.length),view=new DataView(bytes.buffer);
      const s=(i,x)=>view.setUint16(i,x,true),l=(i,x)=>view.setUint32(i,x,true);
      l(0,dir?0x02014b50:0x04034b50);
      if(dir){s(4,20);l(42,offset)}
      const b=dir?6:4;
      s(b,20);s(b+8,33);l(b+10,crc(data));l(b+14,data.length);l(b+18,data.length);s(b+22,name.length);
      bytes.set(name,n);return bytes;
    }
    const local=header(false),dir=header(true);
    files.push(local,data);headers.push(dir);offset+=local.length+data.length;central+=dir.length;
  }
  const tail=new DataView(new ArrayBuffer(22));
  tail.setUint32(0,0x06054b50,true);
  for(const pos of [8,10])tail.setUint16(pos,headers.length,true);
  tail.setUint32(12,central,true);tail.setUint32(16,offset,true);
  return new Blob([...files,...headers,tail.buffer],{type});
}
const tags=(node,name)=>Array.from(node?.getElementsByTagNameNS('*',name)||[]);
const first=(node,name)=>node?.getElementsByTagNameNS('*',name)[0];
const attr=(node,name)=>Array.from(node?.attributes||[]).find(a=>a.localName===name)?.value;
const esc=s=>String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const officeNS='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
function relations(items){
  return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+items.map(([kind,path],i)=>`<Relationship Id="rId${i+1}" Type="${officeNS}/${kind}" Target="${esc(path)}"/>`).join('')+'</Relationships>';
}
async function targets(read,dir,doc){
  const map=new Map();
  for(const rel of tags(await read(dir+'/_rels/'+doc+'.rels'),'Relationship')){
    if(attr(rel,'TargetMode')==='External')continue;
    const path=attr(rel,'Target');
    if(path&&!path.includes('..'))map.set(attr(rel,'Id'),path.startsWith('/')?path.slice(1):dir+'/'+path);
  }
  return map;
}
function officeFile(name,family,root,files,types){
  const mime='application/vnd.openxmlformats-officedocument.';
  files['_rels/.rels']=relations([['officeDocument',root]]);
  files['[Content_Types].xml']='<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+
    Object.entries(types).map(([path,kind])=>`<Override PartName="/${path}" ContentType="${mime+kind}+xml"/>`).join('')+'</Types>';
  download(zip(files,mime+family),name);
}
