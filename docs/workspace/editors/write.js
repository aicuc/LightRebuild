'use strict';

const paper=$('paper');
const stats=()=>say(paper.innerText.replace(/\s/g,'').length+' 字 · 可打开 DOCX、UTF-8 TXT 或轻写 HTML。粘贴只保留文字。');
paper.oninput=()=>{dirty=true;stats()};
paper.onpaste=e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'))};
paper.ondrop=e=>e.preventDefault();
for(const b of document.querySelectorAll('[data-cmd],[data-block]')){
  b.onmousedown=e=>e.preventDefault();
  b.onclick=()=>{paper.focus();document.execCommand(b.dataset.cmd||'formatBlock',false,b.dataset.block||null);paper.oninput()};
}
function clean(node){
  if(node.nodeType===3)return document.createTextNode(node.data);
  const tag=node.nodeName;
  if(['SCRIPT','STYLE','TEMPLATE','IFRAME','OBJECT'].includes(tag))return document.createTextNode('');
  const el=/^(H[1-6]|DIV|P|BR|B|STRONG|I|EM|UL|OL|LI|U|S)$/.test(tag)?document.createElement(tag):document.createDocumentFragment();
  for(const child of node.childNodes)el.append(clean(child));
  return el;
}
$('open').onclick=()=>pick('.txt,.md,.html,.docx',async f=>{
  if(/\.docx$/i.test(f.name)){if(replaceOK())await importDocx(f);return}
  if(f.size>2**21)throw Error('请使用 2 MiB 以内的文稿');
  if(!replaceOK())return;
  const text=await f.text();
  if(/\.html$/i.test(f.name)){
    const template=document.createElement('template');template.innerHTML=text;
    const doc=template.content.querySelector('article');
    if(!doc)throw Error('请使用轻写导出的 HTML 文稿');
    paper.replaceChildren(clean(doc));
  }else paper.innerText=text;
  dirty=false;stats();
});
$('txt').onclick=()=>saveText(paper.innerText,'文稿.txt');
$('pdf').onclick=()=>window.print();
$('html').onclick=()=>{
  const article=document.createElement('article');article.append(clean(paper));
  saveText('<!doctype html><meta charset="utf-8"><title>文稿</title><style>article{max-width:42em;margin:8vh auto;padding:1em;font:17px/1.95 sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}</style>'+article.outerHTML,'文稿.html','text/html');
  dirty=false;
};
stats();paper.focus();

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
  const valid=i=>u32(i)===0x06054b50&&i+22+u16(i+20)===buf.byteLength;
  while(end>=0&&end>=buf.byteLength-65557&&!valid(end))end--;
  ensure(end>=0&&valid(end)&&!u32(end+4)&&u16(end+8)===u16(end+10)&&u16(end+10)<=8192);
  const central=u32(end+16),MiB=2**20;
  ensure(central+u32(end+12)===end);
  function classic(p,length){
    const stop=p+length;
    while(p<stop){
      ensure(p+4<=stop&&u16(p)!==1); // ZIP64 extra records use 64-bit sizes.
      p+=4+u16(p+2);
    }
    ensure(p===stop);
  }
  const entries=new Map();
  let off=central,budget=32*MiB,media=96*MiB;
  for(let n=u16(end+10);n--;){
    const i=off;
    ensure(i+46<=end&&u32(i)===0x02014b50&&!u16(i+34));
    const len=u16(i+28),flags=u16(i+8),at=u32(i+42),method=u16(i+10);
    off+=46+len+u16(i+30)+u16(i+32);
    ensure(off<=end&&at+30+len<=central&&u32(at)===0x04034b50);
    const name=decodeBytes.decode(new Uint8Array(buf,i+46,len));
    ensure(name&&!entries.has(name)&&!/(^\/|\\|\0|(^|\/)\.\.(\/|$))/.test(name));
    ensure(len===u16(at+26)&&name===decodeBytes.decode(new Uint8Array(buf,at+30,len)));
    ensure(!(flags&0x2041)&&flags===u16(at+6)&&(method===0||method===8)&&method===u16(at+8));
    const from=at+30+len+u16(at+28),packed=u32(i+20),size=u32(i+24),check=u32(i+16);
    let to=from+packed;
    ensure(to<=central&&size!==0xffffffff&&(method||packed===size));
    classic(i+46+len,u16(i+30));classic(at+30+len,u16(at+28));
    // A streaming ZIP can put the checksum and sizes after the compressed data.
    let meta=at+14;
    if(flags&8){
      meta=to+(u32(to)===0x08074b50?4:0);to=meta+12;
    }
    ensure(to<=central&&u32(meta)===check&&u32(meta+4)===packed&&u32(meta+8)===size);
    entries.set(name,{method,size,check,packed:new Uint8Array(buf,from,packed),
      local:new Uint8Array(buf,at,to-at),dir:new Uint8Array(buf,i,off-i)});
  }
  ensure(off===end);
  let boundary=0;
  for(const {local} of [...entries.values()].sort((a,b)=>a.local.byteOffset-b.local.byteOffset)){
    ensure(local.byteOffset>=boundary);boundary=local.byteOffset+local.length;
  }
  async function extract(name,image){
    ensure(entries.has(name));
    const {method,size,check,packed}=entries.get(name);
    if(image)ensure(size<=24*MiB&&(media-=size)>=0,'图片超过轻量版上限');
    else ensure(size<=12*MiB&&(budget-=size)>=0,'文档 XML 超过轻量版上限');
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
    ensure(bytes.length===size&&crc(bytes)===check);
    return bytes;
  }
  async function read(name,optional=false){
    if(optional&&!entries.has(name))return null;
    const xml=decodeBytes.decode(await extract(name));
    ensure(!/<!DOCTYPE|<!ENTITY/i.test(xml));
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    ensure(!doc.getElementsByTagName('parsererror').length);return doc;
  }
  read.bytes=async name=>{
    const bytes=await extract(name,true);
    return bytes.buffer===buf?bytes.slice():bytes;
  };
  read.has=name=>entries.has(name);
  read.repack=changes=>{
    if(!changes.size)return file;
    const [family,allowed]=entries.has('word/document.xml')?
      ['wordprocessingml.document',/^word\/document\.xml$/]:
      entries.has('xl/workbook.xml')?['spreadsheetml.sheet',/^xl\/(workbook|worksheets\/[^/]+)\.xml$/]:
      ['presentationml.presentation',/^ppt\/slides\/[^/]+\.xml$/i];
    for(const [name,xml] of changes)ensure(entries.has(name)&&typeof xml==='string'&&allowed.test(name));
    return zip(changes,'application/vnd.openxmlformats-officedocument.'+family,entries);
  };
  return read;
}
function zip(parts,type,original){
  let offset=0,central=0;
  const files=[],headers=[];
  for(const [path,part] of original||Object.entries(parts)){
    if(original&&!parts.has(path)){
      // Keep the exact local record, including compressed bytes and descriptors.
      const dir=part.dir.slice();
      new DataView(dir.buffer).setUint32(42,offset,true);
      files.push(part.local);headers.push(dir);offset+=part.local.length;central+=dir.length;
      continue;
    }
    const name=utf8.encode(path);
    const data=!original&&part instanceof Uint8Array?part:
      utf8.encode(original?parts.get(path):'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+part);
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
    Object.entries(types).map(([path,kind])=>`<Override PartName="/${path}" ContentType="${kind.includes("/")?kind:mime+kind+"+xml"}"/>`).join('')+'</Types>';
  const blob=zip(files,mime+family);
  if(!name)return blob;
  download(blob,name);
}

async function importDocx(file){
  const read=await unpack(file),doc=await read('word/document.xml');
  const body=first(doc,'body');ensure(body);
  const nodes=document.createDocumentFragment();
  const paragraphs=tags(body,'p');
  ensure(paragraphs.length<15000&&tags(body,'r').length<100000,'文稿段落或文本片段过多');
  for(const p of paragraphs){
    const style=attr(first(p,'pStyle'),'val')||'';
    const el=document.createElement(/^(title|heading1|标题1)$/i.test(style)?'h1':/^(heading2|标题2|subtitle)$/i.test(style)?'h2':'div');
    if(first(p,'numPr'))el.append('• ');
    for(const run of tags(p,'r')){
      let parent=el;
      for(const key of ['b','i','u']){
        const prop=first(first(run,'rPr'),key);
        if(prop&&!['0','false','none','off'].includes(attr(prop,'val'))){
          const wrapper=document.createElement(key);parent.append(wrapper);parent=wrapper;
        }
      }
      for(const child of run.children){
        if(child.localName==='t')parent.append(child.textContent);
        if(child.localName==='tab')parent.append('\t');
        if(['br','cr'].includes(child.localName))parent.append(document.createElement('br'));
      }
    }
    if(!el.textContent)el.append(document.createElement('br'));
    nodes.append(el);
  }
  ensure(nodes.textContent.trim()||!first(body,'drawing'),'此文件没有可编辑文字，无法导入纯图片文档');
  paper.replaceChildren(nodes);dirty=false;stats();
}
$('docx').onclick=()=>{
  let data='',runs='',style='';
  function finish(force=false){
    if(force||runs)data+='<w:p>'+(style?`<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`:'')+runs+'</w:p>';
    runs='';style='';
  }
  function textRun(text,props){
    const lines=text.split('\n');
    lines.forEach((t,i)=>{
      if(i)finish(true);
      if(t)runs+=`<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
    });
  }
  function walk(node,props=''){
    if(node.nodeType===3){textRun(node.data,props);return}
    const tag=node.nodeName;
    if(tag==='BR'){runs+='<w:r><w:br/></w:r>';return}
    const block=/^(H[1-6]|DIV|P|LI)$/.test(tag);
    if(block){finish();if(/^H/.test(tag))style=tag==='H1'?'Heading1':'Heading2'}
    if(tag==='LI')textRun('• ',props);
    if(['B','STRONG'].includes(tag))props+='<w:b/>';
    if(['I','EM'].includes(tag))props+='<w:i/>';
    if(tag==='U')props+='<w:u w:val="single"/>';
    for(const child of node.childNodes)walk(child,props);
    if(block)finish(true);
  }
  walk(paper);finish();
  const w='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  officeFile('文稿.docx','wordprocessingml.document','word/document.xml',{
    'word/document.xml':`<w:document xmlns:w="${w}"><w:body>${data||'<w:p/>'}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
    'word/_rels/document.xml.rels':relations([['styles','styles.xml']]),
    'word/styles.xml':`<w:styles xmlns:w="${w}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${[1,2].map(i=>`<w:style w:type="paragraph" w:styleId="Heading${i}"><w:name w:val="heading ${i}"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="${i-1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${i===1?40:30}"/></w:rPr></w:style>`).join('')}</w:styles>`
  },{'word/document.xml':'wordprocessingml.document.main','word/styles.xml':'wordprocessingml.styles'});
  dirty=false;
};


'use strict';

// MS-CFB, sections 2.2–2.6. Read only named streams directly under the root.
// Never descend into embedded documents, instantiate objects or run macros.
async function readCompoundFile(file, message = '旧版 Office 文件结构损坏或格式不受支持。') {
  function check(ok) { if (!ok) throw Error(message); }
  if (file.size > 64 * 1024 * 1024) throw Error('旧版 Office 文件最大支持 64 MiB。');
  const source = new Uint8Array(await file.arrayBuffer());
  const u16 = (b,p) => b[p] + b[p+1]*256;
  const u32 = (b,p) => u16(b,p) + u16(b,p+2)*65536;
  const end = 0xfffffffe, free = 0xffffffff;
  check(u32(source,0) === 0xe011cfd0 && u32(source,4) === 0xe11ab1a1);
  const version = u16(source,26), sectorSize = 2 ** u16(source,30);
  check((version === 3 && sectorSize === 512) || (version === 4 && sectorSize === 4096));
  check(u16(source,28) === 0xfffe && u16(source,32) === 6 && u32(source,56) === 4096);
  check(source.length % sectorSize === 0);
  const sectors = source.subarray(sectorSize), total = sectors.length / sectorSize;
  function block(bytes,index,size) {
    check(Number.isInteger(index) && (index+1)*size <= bytes.length);
    return bytes.subarray(index*size, (index+1)*size);
  }

  // The first 109 FAT sector numbers fit in the header. Presentations with
  // larger images may use multiple extra DIFAT sectors linked by their last word.
  const count = u32(source,44), extra = u32(source,72);
  check(count > 0 && count + extra <= total && count*sectorSize >= total*4);
  const fat = new Uint8Array(count*sectorSize), reserved = new Set(), fatIds = [];
  function tableBlock(id) {
    check(!reserved.has(id));
    reserved.add(id);
    return block(sectors,id,sectorSize);
  }
  let written = 0, next = u32(source,68);
  function addFat(list) {
    for (let p=0; p<list.length && written<count; p+=4) {
      const id = u32(list,p);
      fat.set(tableBlock(id), written++ * sectorSize);
      fatIds.push(id);
    }
  }
  addFat(source.subarray(76,512));
  for (let i=0; i<extra; i++) {
    const list = tableBlock(next);
    addFat(list.subarray(0,sectorSize-4));
    next = u32(list,sectorSize-4);
  }
  check(written === count && (!extra || next === end));

  function chainIds(index, length, bytes, links, size, seen = new Set()) {
    const ids = [];
    const limit = length ?? bytes.length;
    check(limit <= bytes.length);
    while (index !== end) {
      check(index < bytes.length/size && (index+1)*4 <= links.length);
      check(!seen.has(index) && ids.length*size < limit && (bytes !== sectors || !reserved.has(index)));
      seen.add(index);
      ids.push(index);
      index = u32(links,4*index);
    }
    if (length !== undefined) check(ids.length === Math.ceil(length/size));
    return ids;
  }
  function chain(index, length, bytes = sectors, links = fat, size = sectorSize) {
    const ids = chainIds(index,length,bytes,links,size);
    const data = new Uint8Array(ids.length*size);
    ids.forEach((id,i) => data.set(block(bytes,id,size),i*size));
    return data.subarray(0,length);
  }

  const dir = chain(u32(source,48),version === 4 ? u32(source,40)*sectorSize : undefined);
  check(dir[66] === 5);
  const wide = new TextDecoder('utf-16le', {fatal:true, ignoreBOM:true});
  const entries = new Map(), ids = [u32(dir,76)], seen = new Set();
  while (ids.length) {
    const id = ids.pop();
    if (id === free) continue;
    check(id > 0 && !seen.has(id) && seen.size < 16384);
    seen.add(id);
    const entry = block(dir,id,128);
    ids.push(u32(entry,68),u32(entry,72));
    if (entry[66] !== 2) continue;
    const len = u16(entry,64);
    check(len >= 2 && len <= 64 && len % 2 === 0 && u16(entry,len-2) === 0);
    const key = wide.decode(entry.subarray(0,len-2)).toLowerCase();
    check(!entries.has(key));
    entries.set(key,entry);
  }
  function length(entry) {
    check(version === 3 || !u32(entry,124));
    return u32(entry,120);
  }
  let mini, miniFat;
  function read(name) {
    const entry = entries.get(name.toLowerCase());
    if (!entry) return null;
    const size = length(entry), first = u32(entry,116);
    if (!size) return new Uint8Array();
    if (size >= 4096) return chain(first,size);
    mini ??= chain(u32(dir,116),length(dir));
    miniFat ??= chain(u32(source,60),u32(source,64)*sectorSize);
    return chain(first,size,mini,miniFat,64);
  }

  // Rewrite one main stream and optionally one fixed-size companion stream.
  // Keep the directory tree and unrelated data
  // intact, and never mutate the source used by subsequent saves and undo.
  read.repack = changes => {
    const word = changes.has('WordDocument'), excel = changes.has('Workbook') || changes.has('Book');
    const primary = word ? 'WordDocument' : excel ? (changes.has('Workbook') ? 'Workbook' : 'Book') : 'PowerPoint Document';
    const secondary = word ? (changes.has('1Table') ? '1Table' : '0Table') : 'Current User';
    const doc = entries.get(primary.toLowerCase()), user = entries.get(secondary.toLowerCase());
    const documentBytes = changes.get(primary), current = changes.get(secondary);
    const bytes = value => ArrayBuffer.isView(value) && value.BYTES_PER_ELEMENT === 1;
    check(doc && bytes(documentBytes) && changes.size === (current ? 2 : 1));
    check(documentBytes.length >= 4096 && (excel ? !current && length(doc)>0 : (word || length(doc)>=4096) && user));
    if (!excel && !word) check(length(user)>0 && length(user)<4096);
    check(!current || (bytes(current) && current.length === length(user)));
    check(!Array.from(entries.keys()).some(name => /digitalsignature|encryptedpackage/.test(name)));

    // Require a flat, fully accounted-for directory. Even a chain belonging
    // to an unrelated property stream must not share sectors with an edit.
    const perFat = sectorSize/4;
    check((count-1)*perFat < total && (extra || u32(source,68) === end));
    check(version !== 3 || u32(source,40) === 0);
    const used = new Set(reserved), usedMini = new Set();
    const regular = (start,len) => chainIds(start,len,sectors,fat,sectorSize,used);
    const directory = regular(u32(source,48),dir.length);
    const root = regular(u32(dir,116),length(dir));
    const miniLinks = regular(u32(source,60),u32(source,64)*sectorSize);
    check(length(dir)%64 === 0 && !u32(dir,124));
    mini ??= chain(u32(dir,116),length(dir));
    miniFat ??= chain(u32(source,60),u32(source,64)*sectorSize);
    for (let i=1; i<dir.length/128; i++) {
      const type = dir[i*128+66];
      check(type === 2 ? seen.has(i) : !type && !seen.has(i));
    }
    let documentIds, currentIds;
    for (const entry of entries.values()) {
      check(!u32(entry,124) && u32(entry,76) === free);
      const len = length(entry), start = u32(entry,116);
      if (!len) { check(start === end); continue; }
      const ids = len >= 4096 ? regular(start,len) : chainIds(start,len,mini,miniFat,64,usedMini);
      if (entry === doc) documentIds = ids;
      if (entry === user) currentIds = ids;
    }

    const tables = fatIds.slice(), tableSet = new Set(tables);
    // macOS textutil writes ENDOFCHAIN for its sole FAT sector and
    // zero-fills an unused mini-FAT. Normalize only that empty variant.
    const emptyMini = word && count===1 && !extra && !usedMini.size &&
      miniFat.length===sectorSize && miniFat.every(b=>!b) && u32(fat,4*tables[0])===end;
    if (!emptyMini) for (const id of reserved) check(u32(fat,4*id) === (tableSet.has(id) ? 0xfffffffd : 0xfffffffc));
    for (let id=0; id<count*perFat; id++) check(used.has(id) || u32(fat,4*id) === free);
    if (!emptyMini) for (let id=0; id<miniFat.length/4; id++) check(usedMini.has(id) || u32(miniFat,4*id) === free);

    // Allocate only at EOF. If the last FAT fills up, appended FAT sectors
    // also need an entry each. Do not try to move or enlarge a DIFAT chain.
    // A small Office document can outgrow its mini chain. Writers can use
    // zero padding after EOF, so promote it to a regular stream.
    const promoted = length(doc)<4096 ? documentIds : [];
    if (promoted.length) documentIds = [];
    const needed = Math.ceil(documentBytes.length/sectorSize);
    const append = Math.max(0,needed-documentIds.length);
    const moreFat = Math.max(0,Math.ceil((total+append-count*perFat)/(perFat-1)));
    check(!moreFat || (!extra && count+moreFat <= 109));
    const size = (1+total+append+moreFat)*sectorSize;
    check(size <= 64*1024*1024);
    const out = new Uint8Array(size);
    out.set(source);
    const view = new DataView(out.buffer);
    const put = (at,value) => view.setUint32(at,value,true);
    const start = id => (id+1)*sectorSize;
    const link = (id,value) => put(start(tables[Math.floor(id/perFat)]) + 4*(id%perFat),value);
    if (emptyMini) {
      link(tables[0],0xfffffffd);
      out.fill(255,start(miniLinks[0]),start(miniLinks[0]+1));
    }
    for (let i=0; i<moreFat; i++) {
      const id = total+append+i;
      check(u32(source,76+4*tables.length) === free);
      put(76+4*tables.length,id);
      tables.push(id);
      out.fill(255,start(id),start(id+1));
    }
    put(44,tables.length);
    for (let i=count; i<tables.length; i++) link(tables[i],0xfffffffd);
    for (let i=0; i<append; i++) documentIds.push(total+i);
    for (let i=0; i<documentIds.length; i++) {
      const id = documentIds[i], pos = start(id);
      link(id,i >= needed ? free : i+1 === needed ? end : documentIds[i+1]);
      if (documentBytes.length < length(doc) && (i+1)*sectorSize > documentBytes.length)
        out.fill(0,pos,pos+sectorSize);
      if (i < needed) out.set(documentBytes.subarray(i*sectorSize,(i+1)*sectorSize),pos);
    }
    const address = (ids,offset) => start(ids[Math.floor(offset/sectorSize)]) + offset%sectorSize;
    const entryOffset = doc.byteOffset-dir.byteOffset;
    if (promoted.length) {
      for (const id of promoted) {
        put(address(miniLinks,4*id),free);
        const at = address(root,id*64);
        out.fill(0,at,at+64);
      }
      put(address(directory,entryOffset+116),documentIds[0]);
    }
    put(address(directory,entryOffset+120),documentBytes.length);
    if (current) {
      const small = current.length<4096, size = small ? 64 : sectorSize;
      currentIds.forEach((id,i) =>
        out.set(current.subarray(i*size,(i+1)*size),small ? address(root,id*64) : start(id)));
    }
    return new Blob([out],{type:word ? 'application/msword' : excel ? 'application/vnd.ms-excel' : 'application/vnd.ms-powerpoint'});
  };
  return read;
}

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
