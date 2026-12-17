'use strict';

const input=$('outline'),deck=$('deck');
if(location.protocol==='file:')$('workspace').href='https://aicuc.github.io/LightRebuild/workspace/';
let index=0;
function go(n){
  index=Math.max(0,Math.min(n,deck.children.length-1));
  [...deck.children].forEach((s,i)=>s.classList.toggle('active',i===index));
  $('num').textContent=(index+1)+' / '+deck.children.length;
  $('prev').disabled=index===0;$('next').disabled=index===deck.children.length-1;
  const s=deck.children[index];
  say(s.scrollHeight>s.clientHeight+2?'本页内容过长，建议拆页后再打印。':'每页首行是标题，单独一行 --- 分页。放映时用 ← → 翻页，Esc 退出。');
}
function render(){
  deck.replaceChildren();
  const pages=input.value.split(/^---[ \t]*$/m);
  pages.forEach((text,i)=>{
    const s=document.createElement('article');s.className='slide';
    const [title,...lines]=text.trim().split('\n');
    for(const [tag,value] of [['b',String(i+1).padStart(2,'0')+' / '+pages.length],['h1',title],['div',lines.join('\n')]]){
      const el=document.createElement(tag);el.textContent=value;s.append(el);
    }
    deck.append(s);
  });
  go(index);
}
function current(){go(input.value.slice(0,input.selectionStart).split(/^---[ \t]*$/m).length-1)}
input.oninput=()=>{dirty=true;render();current()};input.onclick=input.onkeyup=current;
$('theme').onchange=()=>{
  const colors=[['#fff8e8','#2b2926','#cf4b20'],['#162743','#fff','#6ecefe'],['#143a30','#fff9dc','#d6f16f']][$('theme').selectedIndex];
  ['bg','fg','mark'].forEach((v,i)=>deck.style.setProperty('--'+v,colors[i]));
};
$('add').onclick=()=>{input.value+='\n---\n新标题\n';input.focus();input.oninput();input.scrollTop=input.scrollHeight};
$('open').onclick=()=>pick('.txt,.md,.pptx',async f=>{
  if(/\.pptx$/i.test(f.name)){if(replaceOK())await importPptx(f);return}
  if(f.size>100000)throw Error('提纲上限为 100 KB');
  if(replaceOK()){input.value=await f.text();index=0;render();dirty=false}
});
$('save').onclick=()=>{saveText(input.value,'提纲.txt');dirty=false};
$('pdf').onclick=()=>window.print();
$('prev').onclick=()=>go(index-1);$('next').onclick=()=>go(index+1);
function show(on){document.body.classList.toggle('show',on);$('exit').hidden=!on;go(index)}
$('start').onclick=async()=>{show(true);try{await document.documentElement.requestFullscreen()}catch{}};
$('exit').onclick=()=>{show(false);if(document.fullscreenElement)document.exitFullscreen()};
document.onfullscreenchange=()=>{if(!document.fullscreenElement)show(false)};
document.onkeydown=e=>{
  if(!document.body.classList.contains('show'))return;
  if(e.key==='Escape')$('exit').click();
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();go(index+(e.key==='ArrowRight'?1:-1))}
};
$('theme').onchange();render();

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

async function importPptx(file){
  if(typeof openPresentation==='function')return openPresentation(file);
  const read=await unpack(file),presentation=await read('ppt/presentation.xml');
  const refs=await targets(read,'ppt','presentation.xml'),pages=[];
  const list=tags(presentation,'sldId');
  ensure(list.length&&list.length<=200,'支持 1 至 200 页 PPTX');
  for(const id of list){
    const key=Array.from(id.attributes).find(a=>a.localName==='id'&&a.namespaceURI)?.value;
    const doc=await read(refs.get(key));
    const lines=tags(doc,'p').map(p=>tags(p,'t').map(t=>t.textContent).join('')).filter(t=>t.trim());
    pages.push(lines.map(s=>s.trim()==='---'?'— — —':s).join('\n'));
  }
  ensure(pages.some(Boolean),'没有可编辑的幻灯片文本');
  input.value=pages.join('\n---\n');index=0;render();dirty=false;
}
$('pptx').onclick=()=>{
  const pages=[...deck.children];
  if(pages.length>200)return say('一次最多导出 200 页');
  const [bg,fg,mark]=['bg','fg','mark'].map(k=>deck.style.getPropertyValue('--'+k).trim().slice(1));
  function shape(id,text,top,height,size,color){
    const ps=text.split('\n').map(line=>`<a:p><a:r><a:rPr lang="zh-CN" sz="${size}" b="${id===2?1:0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr><a:t>${esc(line)}</a:t></a:r></a:p>`).join('');
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="800000" y="${top}"/><a:ext cx="10500000" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/>${ps}</p:txBody></p:sp>`;
  }
  const content=pages.map(slide=>({shapes:shape(2,slide.querySelector('h1').textContent,850000,1800000,4000,mark)+shape(3,slide.querySelector('div').textContent,2700000,3200000,2300,fg)}));
  packPptx(content,12192000,6858000,[bg,fg,mark],{}, {},'演示.pptx');dirty=false;
};

// Shared by the outline editor and the workspace's local PPT converter.
function packPptx(pages,width,height,[bg,fg,mark],files,types,name){
  const ns=`xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${officeNS}"`;
  function part(path,type,xml){files['ppt/'+path]=xml;types['ppt/'+path]='presentationml.'+type}
  const tree=shapes=>`<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree>`;
  const ids=pages.map((_,i)=>`<p:sldId id="${256+i}" r:id="rId${i+2}"/>`).join('');
  part('presentation.xml','presentation.main',`<p:presentation ${ns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${ids}</p:sldIdLst><p:sldSz cx="${width}" cy="${height}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  files['ppt/_rels/presentation.xml.rels']=relations([['slideMaster','slideMasters/slideMaster1.xml'],...pages.map((_,i)=>['slide','slides/slide'+(i+1)+'.xml'])]);
  const cmap='bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
  part('slideMasters/slideMaster1.xml','slideMaster',`<p:sldMaster ${ns}><p:cSld>${tree('')}</p:cSld><p:clrMap ${cmap}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`);
  files['ppt/slideMasters/_rels/slideMaster1.xml.rels']=relations([['slideLayout','../slideLayouts/slideLayout1.xml'],['theme','../theme/theme1.xml']]);
  part('slideLayouts/slideLayout1.xml','slideLayout',`<p:sldLayout ${ns} type="blank" preserve="1"><p:cSld name="Blank">${tree('')}</p:cSld></p:sldLayout>`);
  files['ppt/slideLayouts/_rels/slideLayout1.xml.rels']=relations([['slideMaster','../slideMasters/slideMaster1.xml']]);
  const colors=['dk1','lt1','dk2','lt2','accent1','accent2','accent3','accent4','accent5','accent6','hlink','folHlink'].map((k,i)=>`<a:${k}><a:srgbClr val="${[fg,bg,'202020','EEEEEE'][i]||mark}"/></a:${k}>`).join('');
  const fonts=['majorFont','minorFont'].map(k=>`<a:${k}><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/></a:${k}>`).join('');
  const fill='<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  files['ppt/theme/theme1.xml']=`<a:theme ${ns} name="Light"><a:themeElements><a:clrScheme name="Light">${colors}</a:clrScheme><a:fontScheme name="Light">${fonts}</a:fontScheme><a:fmtScheme name="Light"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${('<a:ln w="12700">'+fill+'</a:ln>').repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  types['ppt/theme/theme1.xml']='theme';
  pages.forEach(({shapes,background,images=[]},i)=>{
    const paint=background||`<a:solidFill><a:srgbClr val="${bg}"/></a:solidFill>`;
    part('slides/slide'+(i+1)+'.xml','slide',`<p:sld ${ns}><p:cSld><p:bg><p:bgPr>${paint}</p:bgPr></p:bg>${tree(shapes)}</p:cSld></p:sld>`);
    files['ppt/slides/_rels/slide'+(i+1)+'.xml.rels']=relations([['slideLayout','../slideLayouts/slideLayout1.xml'],...images]);
  });
  return officeFile(name,'presentationml.presentation','ppt/presentation.xml',files,types);
}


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

document.querySelector('main > .format').textContent =
  '用提纲创建演示。每页首行是标题，单独一行 --- 分页。';
let recordRunEdit;

// In the workspace, existing presentations are edited in place on a scaled
// slide canvas. The small outline creator remains available for new decks.
async function openPresentation(file) {
  const read = await unpack(file);
  const get = (node, key) => Array.from(node?.children || []).find(el => el.localName === key);
  const val = (node, key, fallback = '') => node?.getAttribute(key) ?? fallback;
  const num = (node, key, fallback = 0) => Number(val(node, key, fallback));
  const px = n => n / 9525;
  const root = 'ppt/presentation.xml';
  const presentation = await read(root), dimensions = first(presentation, 'sldSz');
  const width = px(num(dimensions, 'cx', 12192000)), height = px(num(dimensions, 'cy', 6858000));
  ensure(width >= 48 && width <= 5600 && height >= 48 && height <= 5600, '幻灯片大小超出支持范围。');
  const ids = tags(presentation, 'sldId');
  ensure(ids.length > 0 && ids.length <= 200, '支持 1 至 200 页 PPTX。');
  const parts = new Map(), media = new Map(), pages = [], changed = new Set();
  const palette = {dk1:'000000', lt1:'FFFFFF', dk2:'24334A', lt2:'F2F2F2', accent1:'4472C4', accent2:'ED7D31'};
  const aliases = {bg1:'lt1', bg2:'lt2', tx1:'dk1', tx2:'dk2'};
  const make = (tag, cls, parent) => {
    const el = document.createElement(tag);
    el.className = cls;
    if (parent) parent.append(el);
    return el;
  };

  // Resolve references against the package, never against the page URL.
  async function part(path) {
    if (!path) return null;
    if (parts.has(path)) return parts.get(path);
    const doc = path === root ? presentation : await read(path);
    const rels = await read(path.replace(/([^/]+)$/, '_rels/$1.rels'), true);
    const refs = new Map(), byType = new Map();
    for (const rel of tags(rels, 'Relationship')) {
      const target = val(rel, 'Target');
      if (!target || val(rel,'TargetMode') === 'External' || /^(?:[a-z]+:|\/\/)/i.test(target)) continue;
      const dst = new URL(target, 'https://package.invalid/' + path).pathname.slice(1);
      refs.set(val(rel,'Id'), dst);
      byType.set(val(rel, 'Type').split('/').pop(), dst);
    }
    const result = {doc, path, refs, byType, tree:first(doc,'spTree')};
    parts.set(path, result);
    return result;
  }

  function color(node, fallback = '') {
    const rgb = get(node,'srgbClr'), system = get(node,'sysClr'), scheme = get(node,'schemeClr');
    const key = val(scheme,'val');
    const hex = val(rgb,'val') || val(system,'lastClr') || palette[aliases[key] || key];
    if (!/^[0-9a-f]{6}$/i.test(hex || '')) return fallback;
    const base = rgb || scheme || system;
    const alpha = Math.min(1, Math.max(0, num(get(base,'alpha'),'val',100000) / 100000));
    return '#' + hex + Math.round(alpha*255).toString(16).padStart(2,'0');
  }

  function paint(el, props) {
    const fill = color(get(props, 'solidFill'));
    if (fill) el.style.backgroundColor = fill;
    const gradient = get(props,'gradFill');
    if (gradient) {
      const stops = tags(gradient,'gs').map(s => color(s,'transparent') + ' ' + num(s,'pos')/1000 + '%');
      if (stops.length > 1) el.style.backgroundImage = 'linear-gradient(' +
        (90 + num(get(gradient,'lin'),'ang')/60000) + 'deg,' + stops.join(',') + ')';
    }
    const line = get(props,'ln'), stroke = color(get(line,'solidFill'));
    if (stroke) el.style.boxShadow = 'inset 0 0 0 ' + Math.max(1,px(num(line,'w',12700))) + 'px ' + stroke;
    const geom = get(props,'prstGeom'), kind = val(geom,'prst');
    if (kind === 'roundRect') {
      const ratio = parseInt(val(first(geom,'gd'),'fmla').split(' ').pop(),10)/100000;
      el.style.borderRadius = Math.min(parseFloat(el.style.width),parseFloat(el.style.height)) * (ratio || .16) + 'px';
    }
    if (kind === 'ellipse') el.style.borderRadius = '50%';
    if (kind === 'triangle') el.style.clipPath = 'polygon(50% 0,100% 100%,0 100%)';
  }

  async function picture(el, fill, part, page) {
    const path = part.refs.get(attr(first(fill,'blip'),'embed'));
    const ext = path?.split('.').pop().toLowerCase();
    const mime = {png:'png', jpg:'jpeg', jpeg:'jpeg', gif:'gif', webp:'webp', bmp:'bmp', svg:'svg+xml'}[ext];
    if (!path || !mime) { page.partial = true; return; }
    try {
      if (!media.has(path)) {
        const data = await read.bytes(path);
        media.set(path, URL.createObjectURL(new Blob([data], {type:'image/'+mime})));
      }
      const img = make('img','layout-picture',el);
      img.alt = '';
      img.draggable = false;
      img.onerror = () => { page.partial = true; img.remove(); if (pages[index] === page) updateHint(); };
      img.src = media.get(path);
      const cut = get(fill, 'srcRect');
      if (cut) {
        const l = num(cut,'l'), t = num(cut,'t');
        const w = Math.max(100,100000-l-num(cut,'r')), h = Math.max(100,100000-t-num(cut,'b'));
        Object.assign(img.style,{left:-100*l/w+'%',top:-100*t/h+'%',width:10000000/w+'%',height:10000000/h+'%'});
      }
    } catch { page.partial = true; }
  }

  function textBox(shape, body, page, scale, title) {
    const props = get(body,'bodyPr');
    const box = make('div','layout-text',shape), content = make('div','layout-lines',box);
    const margin = (a,d) => px(num(props,a+'Ins',d))*scale + 'px';
    box.style.padding = [margin('t',45720),margin('r',91440),margin('b',45720),margin('l',91440)].join(' ');
    box.style.justifyContent = ({ctr:'center',b:'flex-end'})[val(props,'anchor')] || 'flex-start';
    if (val(props,'wrap') === 'none') content.style.whiteSpace = 'pre';
    for (const p of Array.from(body.children).filter(node => node.localName === 'p')) {
      const para = make('div','layout-line',content), fmt = get(p,'pPr');
      const defaults = get(fmt,'defRPr') || get(p,'endParaRPr');
      para.style.textAlign = ({ctr:'center',r:'right',just:'justify'})[val(fmt,'algn')] || (title?'center':'left');
      const line = get(fmt, 'lnSpc'), fixed = get(line, 'spcPts');
      para.style.lineHeight = fixed ? num(fixed,'val')*scale/75+'px' : num(get(line,'spcPct'),'val',115000)/100000;
      for (const [pos,key] of [['marginTop','spcBef'],['marginBottom','spcAft']]) {
        para.style[pos] = num(first(get(fmt,key),'spcPts'),'val')*scale/75+'px';
      }
      const bullet = val(get(fmt,'buChar'),'char');
      if (bullet) para.append(bullet+' ');
      let largest = 0;
      for (const run of p.children) {
        if (run.localName === 'br') { para.append(document.createElement('br')); continue; }
        const t = get(run,'t');
        if (!t) continue;
        const style = get(run,'rPr'), span = make('span','layout-run',para);
        const size = num(style,'sz',num(defaults,'sz',title?3200:1800))*scale/75;
        largest = Math.max(largest,size);
        span.style.fontSize = size+'px';
        const face = val(get(style,'ea'),'typeface') || val(get(style,'latin'),'typeface');
        if (face && !face.startsWith('+')) span.style.fontFamily = JSON.stringify(face) + ',"PingFang SC","Microsoft YaHei",sans-serif';
        if (num(style,'b',num(defaults,'b',title?1:0))) span.style.fontWeight = 'bold';
        if (num(style,'i')) span.style.fontStyle = 'italic';
        if (val(style,'u') && val(style,'u') !== 'none') span.style.textDecoration = 'underline';
        span.style.color = color(get(style,'solidFill'),color(get(defaults,'solidFill'),'inherit'));
        if (num(style,'spc')) span.style.letterSpacing = num(style,'spc')*scale/75+'px';
        span.textContent = t.textContent;
        if (run.localName === 'fld') continue;
        span.contentEditable = 'plaintext-only';
        span.spellcheck = false;
        span.setAttribute('role','textbox');
        span.setAttribute('aria-label', '第 '+(page.number+1)+' 页文本 '+(++page.runs));
        function setText(value) {
          t.textContent = value;
          changed.add(page);
          dirty = true;
          fit([box]);
          updateThumb(page);
        }
        span.oninput = event => {
          const value = span.innerText.replace(/\r/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
          if (value === t.textContent) return;
          recordRunEdit?.(event,t.textContent,value,restored => {
            go(page.number);
            span.innerText = restored;
            setText(restored);
          });
          setText(value);
        };
      }
      para.style.fontSize = (largest || num(defaults,'sz',1200)*scale/75)+'px';
      if (!para.hasChildNodes()) para.append(document.createElement('br'));
    }
    page.boxes.push(box);
  }

  // Fit a text box as a unit, retaining run-to-run size ratios. The XML keeps
  // the author's point sizes. No content from adjacent shapes is concatenated.
  function fit(boxes) {
    for (const box of boxes) box.firstChild.style.zoom = 1;
    let testing = boxes;
    for (let round=0; round<8 && testing.length; round++) {
      const adjustments = [];
      for (const box of testing) {
        const lines = box.firstChild;
        const available = box.clientHeight - parseFloat(box.style.paddingTop) - parseFloat(box.style.paddingBottom);
        const h = lines.offsetHeight * Number(lines.style.zoom);
        if (h <= available + 1 && lines.scrollWidth <= lines.clientWidth+1) continue;
        const ratio = Math.min(available/Math.max(1,h),lines.clientWidth/Math.max(1,lines.scrollWidth));
        adjustments.push([lines,Math.max(.25, Number(lines.style.zoom)*Math.max(.82, .991*ratio))]);
      }
      for (const [el,zoom] of adjustments) el.style.zoom = zoom;
      testing = adjustments.map(([lines])=>lines.parentElement);
    }
  }

  function fallbackTransform(node, ancestors) {
    const ph = first(node,'ph');
    if (!ph) return;
    for (const parent of ancestors) {
      const list = tags(parent?.tree,'sp').filter(sp => first(sp,'ph'));
      const other = list.find(sp=>val(first(sp,'ph'),'idx','0') === val(ph,'idx','0')) ||
        list.find(sp => val(first(sp,'ph'),'type') === val(ph,'type'));
      const xfrm = get(get(other,'spPr'),'xfrm');
      if (xfrm) return xfrm;
    }
  }

  async function drawTree(page, sheet, ancestors, tree, transform, depth = 0) {
    ensure(depth < 20, '幻灯片组合层级过多。');
    for (const obj of tree?.children || []) {
      const kind = obj.localName;
      if (!['sp','pic','grpSp','cxnSp','graphicFrame'].includes(kind)) continue;
      if (first(obj,'ph') && sheet !== page) continue;
      const props = get(obj,kind === 'grpSp' ? 'grpSpPr' : 'spPr');
      const loc = get(props,'xfrm') || get(obj,'xfrm') || fallbackTransform(obj, ancestors);
      if (!loc) { page.partial = true; continue; }
      const off = get(loc,'off'), ext = get(loc,'ext');
      const x = transform.x + px(num(off,'x'))*transform.sx, y = transform.y + px(num(off,'y'))*transform.sy;
      const w = px(num(ext,'cx'))*transform.sx, h = px(num(ext,'cy'))*transform.sy;
      if (kind === 'grpSp') {
        const origin = get(loc,'chOff'), size = get(loc,'chExt');
        const sx = w/px(num(size,'cx')) || 1, sy = h/px(num(size,'cy')) || 1;
        await drawTree(page, sheet, ancestors, obj, {x:x-px(num(origin,'x'))*sx,y:y-px(num(origin,'y'))*sy,sx,sy},depth+1);
        continue;
      }
      ensure(++page.shapes < 2500, '单页对象过多。');
      const shape = make('div','layout-shape',page.canvas);
      Object.assign(shape.style,{left:x+'px',top:y+'px',width:Math.max(1,w)+'px',height:Math.max(1,h)+'px'});
      if (num(loc,'rot')) shape.style.transform = 'rotate('+num(loc,'rot')/60000+'deg)';
      paint(shape,props);
      const pic = get(obj,'blipFill') || get(props,'blipFill');
      if (pic) await picture(shape,pic,sheet,page);
      const body = get(obj,'txBody');
      if (body && sheet === page) {
        const type = val(first(obj,'ph'),'type');
        textBox(shape,body,page,transform.sy,['title','ctrTitle'].includes(type));
      }
      if (kind === 'graphicFrame') {
        const table = first(obj,'tbl');
        if (!table) { page.partial = true; continue; }
        const t = make('table','layout-table',shape);
        for (const row of tags(table,'tr')) {
          const tr = t.insertRow();
          for (const cell of tags(row,'tc')) {
            const td = tr.insertCell();
            paint(td,get(cell,'tcPr'));
            td.textContent = tags(cell,'t').map(el=>el.textContent).join('');
          }
        }
      }
    }
  }

  const book = await part(root);
  const original = document.createDocumentFragment(), thumbs = make('div','filmstrip');
  thumbs.setAttribute('aria-label','幻灯片缩略图');
  const observer = new ResizeObserver(entries => {
    for (const {target,contentRect} of entries) {
      if (contentRect.width > 0) target.style.setProperty('--zoom',contentRect.width / width);
    }
  });
  function updateThumb(page) {
    const copy = page.canvas.cloneNode(true);
    copy.inert = true;
    copy.setAttribute('aria-hidden','true');
    page.preview.replaceChildren(copy);
  }
  for (const id of ids) {
    const rid = Array.from(id.attributes).find(a=>a.localName==='id' && a.namespaceURI)?.value;
    const path = book.refs.get(rid);
    ensure(path && /^ppt\/slides\/[^/]+\.xml$/i.test(path));
    const page = await part(path);
    const layout = await part(page.byType.get('slideLayout'));
    const master = await part(layout?.byType.get('slideMaster'));
    const theme = await part(master?.byType.get('theme'));
    for (const entry of first(theme?.doc,'clrScheme')?.children || []) {
      palette[entry.localName] = val(entry.firstElementChild,'lastClr') || val(entry.firstElementChild,'val');
    }
    Object.assign(page,{number:pages.length, boxes:[], shapes:0, runs:0});
    pages.push(page);
    page.view = make('article','original-page',original);
    page.canvas = make('div','layout-canvas',page.view);
    Object.assign(page.canvas.style,{width:width+'px',height:height+'px'});
    const layers = [master, layout, page].filter(Boolean);
    for (const layer of layers) {
      const bg = first(layer.doc,'bgPr');
      if (bg) {
        paint(page.canvas, bg);
        if (get(bg,'blipFill')) await picture(page.canvas,get(bg,'blipFill'),layer,page);
      }
    }
    for (const layer of layers) {
      if (layer === master && val(page.doc.documentElement,'showMasterSp') === '0') continue;
      await drawTree(page, layer, [layout,master], layer.tree, {x:0,y:0,sx:1,sy:1});
    }
    const button = make('button','slide-thumb',thumbs);
    button.setAttribute('aria-label','第 '+pages.length+' 页');
    const number = make('span','thumb-number',button);
    number.textContent = pages.length;
    page.preview = make('span','thumb-image',button);
    page.button = button;
    button.onclick = () => go(page.number);
    observer.observe(page.preview);
    observer.observe(page.view);
  }

  // Install this UI only after every page has parsed successfully.
  const outline = () => pages.map(page => tags(page.tree,'p').map(p => tags(p,'t').map(t=>t.textContent).join('')).join('\n')).join('\n---\n');
  input.value = outline();
  input.hidden = true;
  $('add').hidden = $('theme').hidden = true;
  const format = document.querySelector('main > .format');
  format.textContent = '按原版式预览，点击文字即可编辑。导出副本会保留原图和备注。';
  const title = make('strong','layout-mode');
  title.textContent = '原版式';
  $('open').after(title);
  document.body.classList.add('original');
  document.body.style.setProperty('--ratio',width/height);
  const pageStyle = make('style','print-size',document.head);
  pageStyle.textContent = '@page{size:'+width+'px '+height+'px;margin:0}';
  deck.replaceChildren(original);
  input.after(thumbs);
  const visible = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const page = pages.find(p=>p.preview===entry.target);
      if (!page.preview.firstChild) updateThumb(page);
      visible.unobserve(entry.target);
    }
  }, {root:thumbs,rootMargin:'180px'});
  for (const page of pages) visible.observe(page.preview);
  function updateHint() {
    const page = pages[index];
    say(page?.partial ? '本页部分图形或媒体无法预览，导出时仍保留原对象。' :
      '用 ← → 翻页，放映时按 Esc 退出。复杂字体、图表和动画的预览可能有差异。');
  }
  go = n => {
    index = Math.max(0,Math.min(n,pages.length-1));
    const active = pages[index], showing = document.body.classList.contains('show');
    for (const page of pages) {
      page.view.classList.toggle('active',page===active);
      page.button.setAttribute('aria-current',page===active ? 'page' : 'false');
    }
    active.canvas.inert = showing;
    if (!active.fitted) {
      fit(active.boxes);
      active.fitted = true;
      updateThumb(active);
    }
    if (!showing) active.button.scrollIntoView({block:'nearest',inline:'nearest'});
    $('num').textContent = (index+1)+' / '+pages.length;
    $('prev').disabled = index===0;
    $('next').disabled = index===pages.length-1;
    updateHint();
  };
  $('save').onclick = () => saveText(outline(),'提纲.txt');
  $('pptx').onclick = () => {
    const edits = new Map();
    for (const page of changed) edits.set(page.path, new XMLSerializer().serializeToString(page.doc));
    download(read.repack(edits), '演示.pptx');
  };
  document.onkeydown = e => {
    if (e.isComposing || e.target.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape' && document.body.classList.contains('show')) $('exit').click();
    if (['ArrowLeft','ArrowRight','PageUp','PageDown'].includes(e.key)) {
      e.preventDefault();
      go(index + (['ArrowRight','PageDown'].includes(e.key)?1:-1));
    }
  };
  addEventListener('beforeprint', () => {
    document.body.classList.add('printing');
    for (const page of pages) if (!page.fitted) fit(page.boxes);
  });
  addEventListener('afterprint', () => document.body.classList.remove('printing'));
  go(0);
  dirty = false;
}

// PowerPoint 97–2003. Resolve the live presentation through the edit chain
// (MS-PPT 2.1.2), then translate its slide tree into the editable PPTX subset.
// Never scan for text in old revisions, notes, VBA, or embedded OLE objects.
async function importLegacyPpt(file) {
  const stream = await readCompoundFile(file), mapping = [];
  const converted = convertLegacyPpt(stream,mapping);
  await openPresentation(converted.blob);
  session.buildLegacy = exported => saveLegacyPpt(file,stream,mapping,exported);
  document.querySelector('.layout-mode').textContent = 'PPT 兼容模式';
  document.querySelector('main > .format').textContent =
    (converted.simplified ? '部分内容已简化。' : '') +
    '普通文本框可直接保存到 PPT。复杂修改请另存为 PPTX，转换后备注、动画和宏可能丢失。';
}

function convertLegacyPpt(stream,mapping) {
  const invalid = 'PPT 文件损坏或格式不受支持，请用 PowerPoint 97–2003 格式或 PPTX。';
  const check = (ok, message = invalid) => ensure(ok, message);
  function view(bytes) {
    check(bytes);
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  }
  const u16 = (v,i) => v.getUint16(i,true), u32 = (v,i) => v.getUint32(i,true);
  const i16 = (v,i) => v.getInt16(i,true), i32 = (v,i) => v.getInt32(i,true);
  let records = 0, characters = 0, rendered = 0, fragments = 0, shapes = 0, simplified = false;
  const dense = 'PPT 的文字或对象过多，请拆分后再打开。';
  function record(v, at, type) {
    check(++records <= 250000, dense);
    check(at >= 0 && at+8 <= v.byteLength);
    const length = u32(v,at+4);
    check(at+8+length <= v.byteLength && (!type || u16(v,at+2) === type));
    const data = new DataView(v.buffer,v.byteOffset+at+8,length);
    data.type = u16(v,at+2);
    data.instance = u16(v,at) >>> 4;
    if (mapping) data.parent = v;
    return data;
  }
  function children(v) {
    const result = [];
    for (let pos = 0; pos < (v?.byteLength || 0);) {
      const item = record(v,pos);
      result.push(item);
      pos += item.byteLength+8;
    }
    return result;
  }
  const get = (items,type) => items.find(item=>item.type === type);
  const doc = view(stream('PowerPoint Document'));
  const current = record(view(stream('Current User')),0,4086);
  check(current.byteLength >= 12);
  check(u32(current,4) === 0xe391c05f, '暂不支持加密的 PPT，请先解密。');
  const offsets = new Map();
  let pos = u32(current,8), root, edits = 0, entries = 0;
  while (pos) {
    const edit = record(doc,pos,4085);
    check(edit.byteLength >= 28 && ++edits <= 4096);
    check(edit.byteLength < 32 || !u32(edit,28), '暂不支持加密的 PPT，请先解密。');
    root ??= u32(edit,16);
    const dir = record(doc,u32(edit,12));
    check(dir.type === 6002 || dir.type === 6001);
    for (let i = 0; i < dir.byteLength;) {
      check(i+4 <= dir.byteLength);
      const descriptor = u32(dir,i), count = descriptor >>> 20, first = descriptor & 0xfffff;
      i += 4;
      check(count && i+count*4 <= dir.byteLength && (entries+=count) <= 250000);
      for (let n = 0; n < count; n++, i+=4) {
        if (!offsets.has(first+n)) offsets.set(first+n,u32(dir,i));
      }
    }
    if (dir.type === 6001) break;
    const previous = u32(edit,8);
    check(previous < pos);
    pos = previous;
  }
  const documentParts = children(record(doc,offsets.get(root),1000));
  const dimensions = get(documentParts,1001);
  check(dimensions?.byteLength >= 8);
  // A master unit is 1/576 inch. DrawingML dimensions use 914400 EMUs/inch.
  const emu = value => Math.round(value * 1587.5);
  const width = emu(u32(dimensions,0)), height = emu(u32(dimensions,4));
  check([width,height].every(n=>n>=457200 && n<=53340000), 'PPT 页面尺寸超出支持范围。');
  const list = documentParts.find(item=>item.type === 4080 && item.instance === 0);
  const slides = [];
  const utf16 = new TextDecoder('utf-16le');
  function readText(item, block) {
    if (item.type === 3999) {
      check(item.byteLength >= 4);
      block.push({kind:u32(item,0), value:''});
      return;
    }
    const text = block.at(-1);
    if (!text) return;
    if (item.type === 4001) text.style = item;
    if (item.type !== 4000 && item.type !== 4008) return;
    if (mapping) text.atom = text.atom === undefined ? item : null;
    check((characters+=item.byteLength) <= 4*1024*1024, dense);
    const data = new Uint8Array(item.buffer,item.byteOffset,item.byteLength);
    if (item.type === 4000) {
      check(data.length%2 === 0);
      text.value += utf16.decode(data);
    }
    else {
      // MS-PPT TextBytesAtom stores each Unicode code unit's low byte.
      for (let i = 0; i < data.length; i+=8192) text.value += String.fromCharCode(...data.subarray(i,i+8192));
    }
  }
  for (const item of children(list)) {
    if (item.type === 1011) {
      check(item.byteLength >= 4);
      slides.push({ref:u32(item,0), outline:[]});
    } else if (slides.length) readText(item,slides.at(-1).outline);
  }
  check(slides.length && slides.length <= 200, '支持 1 至 200 页 PPT。');

  // Resolve only the blips referenced by live shapes. A BSE can hold the
  // picture inline or point into Pictures. Preserve the original PNG/JPEG.
  const dgg = get(children(get(documentParts,1035)),0xf000);
  const store = children(get(children(dgg),0xf001));
  const files = {}, types = {}, media = new Map();
  let pictures, mediaBytes = 0;
  function image(index) {
    if (media.has(index)) return media.get(index);
    const bse = store[index-1];
    if (bse?.type !== 0xf007 || bse.byteLength < 36) return;
    const inline = 36+bse.getUint8(33);
    let blip;
    if (inline+8 <= bse.byteLength) blip = record(bse,inline);
    else {
      pictures ??= stream('Pictures');
      if (!pictures || u32(bse,28)+8 > pictures.length) return;
      blip = record(view(pictures),u32(bse,28));
    }
    const start = blip.instance & 1 ? 33 : 17;
    if (blip.byteLength < start+8 || blip.byteLength > 24*1024*1024) return;
    const data = new Uint8Array(blip.buffer,blip.byteOffset+start,blip.byteLength-start);
    const png = blip.type === 0xf01e && u32(blip,start) === 0x474e5089;
    if (!png && !(blip.type === 0xf01d && u16(blip,start) === 0xd8ff)) return;
    check((mediaBytes+=data.length) <= 48*1024*1024, 'PPT 图片过大，请压缩图片后再打开。');
    const name = 'media/image'+index+(png ? '.png' : '.jpg');
    files['ppt/'+name] = data;
    types['ppt/'+name] = png ? 'image/png' : 'image/jpeg';
    media.set(index,name);
    return name;
  }

  // Paragraph exceptions precede all character runs in StyleTextPropAtom.
  // Unknown optional styling must not prevent text recovery.
  function styles(text) {
    const data = text.style, paragraphs = [], runs = [];
    if (!data) return {paragraphs,runs};
    let offset = 0, understood = true;
    const word = () => {offset+=2; return u16(data,offset-2)};
    const dword = () => {offset+=4; return u32(data,offset-4)};
    try {
      for (let end = 0; end <= text.value.length;) {
        const count = dword();
        if (!count) throw new RangeError();
        end += count;
        word(); // indent level
        const mask = dword(), bullet = mask & 15 ? word() & 1 : false;
        if (mask & ~0x3ffdff) understood = false;
        if (mask & 128) word();
        if (mask & 16) word();
        if (mask & 64) word();
        if (mask & 32) dword();
        const align = mask & 0x800 ? word() : undefined;
        for (const bit of [0x1000,0x2000,0x4000,0x100,0x400,0x8000]) if (mask & bit) word();
        if (mask & 0x100000) {
          const tabs = word();
          offset += tabs*4;
        }
        if (mask & 0x10000) word();
        if (mask & 0xe0000) word();
        if (mask & 0x200000) word();
        check(paragraphs.length<40000,dense);
        paragraphs.push({end,align,bullet});
      }
      for (let end = 0; end <= text.value.length && offset < data.byteLength;) {
        const at = offset, count = dword();
        if (!count) throw new RangeError();
        end += count;
        const mask = dword(), flags = mask & 0x3fff ? word() : undefined;
        if (mask & ~0xef3fff) understood = false;
        for (const bit of [0x10000,0x200000,0x400000,0x800000]) if (mask & bit) word();
        const size = mask & 0x20000 ? word() : 0;
        const color = mask & 0x40000 ? dword() : undefined;
        if (mask & 0x80000) word();
        check(runs.length<40000,dense);
        runs.push({end,flags,size,color,at});
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      simplified = true;
      understood = false;
    }
    return {paragraphs,runs,complete:understood && offset === data.byteLength};
  }

  const rgb = value => [0,8,16].map(shift=>((value>>>shift)&255).toString(16).padStart(2,'0')).join('');
  const solid = hex => '<a:solidFill><a:srgbClr val="'+hex+'"/></a:solidFill>';
  function renderPage({ref,outline}) {
    const boxes = [];
    if (mapping) mapping.push(boxes);
    const slide = children(record(doc,offsets.get(ref),1006));
    const colors = slide.find(item=>item.type===2032 && item.instance===1);
    const scheme = (index,fallback) => index<8 && colors?.byteLength>=32 ? rgb(u32(colors,index*4)) : fallback;
    const paint = value => value & 0x08000000 ? scheme(value&255,'000000') : rgb(value);
    const images = [], objects = [];
    let background = solid(scheme(0,'ffffff'));
    function blip(index,tag) {
      const name = image(index);
      if (!name) {simplified = true; return '';}
      images.push(['image','../'+name]);
      return `<${tag}><a:blip r:embed="rId${images.length+1}"/><a:stretch><a:fillRect/></a:stretch></${tag}>`;
    }
    function textBody(text,props) {
      // A malformed file may point thousands of shapes at the same outline.
      check((rendered+=text.value.length)<=2*1024*1024,dense);
      const {paragraphs,runs,complete} = styles(text);
      const parts = [];
      if (mapping) boxes.push({text,parts,paragraphs,runs,complete});
      const title = text.kind===0 || text.kind===6;
      let p = 0, r = 0, start = 0;
      const lines = text.value.split(/[\r\n\v]/,40001);
      check((fragments+=lines.length)<=40000,dense);
      const body = lines.map(line=>{
        while (paragraphs[p]?.end <= start) p++;
        const para = paragraphs[p];
        const align = ['l','ctr','r','just'][para?.align] || (title?'ctr':'l');
        const lineStart = start, end = start+line.length;
        let content = '';
        do {
          check(++fragments<=60000,dense);
          while (runs[r]?.end <= start) r++;
          const run = runs[r], stop = Math.min(end,run?.end ?? end);
          const value = line.slice(start-lineStart,stop-lineStart);
          if (mapping) parts.push(value);
          const flags = run?.flags ?? (title ? 1 : 0);
          const size = run?.size>0 && run.size<=400 ? run.size : title ? 32 : 18;
          const color = run?.color, index = color>>>24;
          const ink = color===undefined || index===255 ? scheme(1,'202020') :
            index<8 ? scheme(index,'202020') : rgb(color);
          content += `<a:r><a:rPr lang="zh-CN" sz="${size*100}" b="${flags&1}" i="${(flags>>>1)&1}" u="${flags&4?'sng':'none'}">${solid(ink)}</a:rPr><a:t>${esc(value)}</a:t></a:r>`;
          start = stop;
        } while (start<end);
        start++;
        return `<a:p><a:pPr algn="${align}">${para?.bullet?'<a:buChar char="•"/>':'<a:buNone/>'}</a:pPr>${content}</a:p>`;
      }).join('');
      const anchor = ['t','ctr','b'][(props.get(135)||0)%3];
      const insets = ['l','t','r','b'].map((side,i)=>{
        const n = props.get(129+i);
        return n<=10000000 ? ` ${side}Ins="${n}"` : '';
      }).join('');
      return `<p:txBody><a:bodyPr anchor="${anchor}"${insets}><a:normAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody>`;
    }

    function bounds(v) {
      if (!v || v.byteLength<8) return;
      if (v.byteLength>=16) return [0,4,8,12].map(i=>i32(v,i));
      // PPT's short anchor orders the first pair as top, left.
      return [2,0,4,6].map(i=>i16(v,i));
    }
    function group(container,transform,depth) {
      check(depth<20,'PPT 组合层级过多。');
      for (const item of children(container)) {
        if (item.type === 0xf003) {group(item,transform,depth+1); continue;}
        if (item.type !== 0xf004) continue;
        const parts = children(item), sp = get(parts,0xf00a);
        if (!sp || sp.byteLength<8) continue;
        check(++shapes<=15000,dense);
        const flags = u32(sp,4), props = new Map();
        const options = get(parts,0xf00b);
        if (options) {
          check(options.instance*6 <= options.byteLength);
          for (let i = 0; i < options.instance*6; i+=6) props.set(u16(options,i)&0x3fff,u32(options,i+2));
        }
        if ((flags & 8) || (props.get(959) & 2)) continue;
        const rect = bounds(get(parts,0xf010) || get(parts,0xf00f))?.map((v,i)=>transform[i%2](v));
        if (flags & 1) {
          const local = bounds(get(parts,0xf009));
          if (rect && local) transform = [0,1].map(i=>{
            const scale = (rect[i+2]-rect[i])/(local[i+2]-local[i] || 1);
            return v => rect[i]+(v-local[i])*scale;
          });
          continue;
        }
        const fill = props.has(385) && (!(props.get(447)&0x100000) || props.get(447)&16)
          ? solid(paint(props.get(385))) : '';
        const picture = props.get(260) || props.get(390);
        if (flags & 0x400) {
          background = (picture && blip(picture,'a:blipFill')) || fill || background;
          continue;
        }
        const block = [];
        for (const child of children(get(parts,0xf00d))) {
          if (child.type===3998 && child.byteLength>=4) {
            const entry = outline[u32(child,0)];
            if (entry) block.push({...entry});
          } else readText(child,block);
        }
        const text = block.find(t=>t.value);
        if (!rect && !text) continue;
        const stroke = (props.get(511) & 8) && props.has(448) ?
          `<a:ln w="${Math.min(props.get(459)||12700,2000000)}">${solid(paint(props.get(448)))}</a:ln>` : '';
        if (text || picture || fill || stroke) objects.push({rect,text,picture,props,fill,stroke,kind:sp.instance});
      }
    }
    const drawing = get(children(get(slide,1036)),0xf002);
    group(drawing,[v=>v,v=>v],0);
    if (!objects.some(o=>o.text)) {
      for (const text of outline) if (text.value) objects.push({text,props:new Map()});
    }
    // If anchors are missing, retain this page's own text as separate boxes.
    const unplaced = objects.filter(o=>!o.rect);
    if (unplaced.length) {
      simplified = true;
      const h = height*.9/unplaced.length;
      unplaced.forEach((o,i)=>o.rect=[width*.05,height*.05+h*i,width*.95,height*.05+h*(i+1)].map(n=>n/1587.5));
    }
    check(objects.length<2500,dense);
    const content = objects.map(({rect,text,picture,props,fill,stroke,kind},i)=>{
      const [x,y,right,bottom] = rect.map(emu), w = Math.max(1,right-x), h = Math.max(1,bottom-y);
      check([x,y,w,h].every(n=>Math.abs(n)<1e9));
      const rotate = Math.round((props.get(4)|0)*60000/65536);
      const loc = `<a:xfrm rot="${rotate}"><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
      const geom = `<a:prstGeom prst="${({2:'roundRect',3:'ellipse',5:'triangle'})[kind]||'rect'}"><a:avLst/></a:prstGeom>`;
      const id = `<p:cNvPr id="${i+2}" name="Object ${i+2}"/>`;
      if (picture && !text) {
        const image = blip(picture,'p:blipFill');
        if (image) return `<p:pic><p:nvPicPr>${id}<p:cNvPicPr/><p:nvPr/></p:nvPicPr>${image}<p:spPr>${loc}${geom}</p:spPr></p:pic>`;
      }
      const paint = (picture && text && blip(picture,'a:blipFill')) || fill || '<a:noFill/>';
      return `<p:sp><p:nvSpPr>${id}<p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${loc}${geom}${paint}${stroke||''}</p:spPr>${text ? textBody(text,props) : ''}</p:sp>`;
    }).join('');
    return {shapes:content,background,images};
  }
  const pages = slides.map(renderPage);
  check(pages.some(p=>p.shapes || p.images.length), 'PPT 中没有可读取的文字、图片或基本图形，请另存为 PPTX 后再打开。');
  const blob = packPptx(pages,width,height,['FFFFFF','202020','3763AF'],files,types);
  return {blob,simplified};
}

// MS-PPT 2.3 and 2.9. Only rewrite ordinary, single-paragraph slide text
// boxes in a complete (non-incremental) save. Reject any unmodelled range
// references, e.g. a hyperlink, rather than shifting them to the wrong text.
async function saveLegacyPpt(file,stream,mapping,exported) {
  try {
    const read = await unpack(exported), values = [];
    for (let i = 0; i < mapping.length; i++) {
      const slide = await read('ppt/slides/slide'+(i+1)+'.xml');
      values.push(tags(slide,'t').map(t=>t.textContent));
    }
    const changes = rewritePptStreams(stream,mapping,values);
    if (!changes.size) return file;
    const result = stream.repack(changes);
    // Check every visible run through the actual CFB/PPT reader before a
    // single byte reaches the original file. The source stays immutable.
    const reopened = [];
    convertLegacyPpt(await readCompoundFile(result),reopened);
    ensure(reopened.length === values.length);
    reopened.forEach((boxes,i)=>{
      const parts = boxes.flatMap(box=>box.parts);
      ensure(parts.length === values[i].length && parts.every((part,j)=>part === values[i][j]));
    });
    return result;
  } catch {
    return null;
  }
}

function rewritePptStreams(stream,mapping,values) {
  const edits = [];
  ensure(mapping.length === values.length);
  mapping.forEach((boxes,i)=>{
    let offset = 0;
    for (const box of boxes) {
      const parts = values[i].slice(offset,offset+box.parts.length);
      ensure(parts.length === box.parts.length);
      if (parts.some((s,j)=>s !== box.parts[j])) edits.push({box,parts});
      offset += parts.length;
    }
    ensure(offset === values[i].length);
  });
  if (!edits.length) return new Map();

  const current = Uint8Array.from(stream('Current User'));
  const bytes = Uint8Array.from(stream('PowerPoint Document'));
  const user = new DataView(current.buffer), doc = new DataView(bytes.buffer);
  const word = at => doc.getUint16(at,true), dword = at => doc.getUint32(at,true);
  const put = (at,v) => doc.setUint32(at,v,true);
  const type = at => word(at+2), length = at => dword(at+4);
  const edit = user.getUint32(16,true), directory = dword(edit+20);
  ensure(user.getUint16(2,true) === 4086 && user.getUint32(12,true) === 0xe391c05f);
  ensure(type(edit) === 4085 && length(edit) === 28 && !dword(edit+16) && edit+36 === bytes.length);
  ensure([6001,6002].includes(type(directory)) && directory+8+length(directory) === edit);

  const replacements = [], growth = new Map();
  let size = bytes.length;
  for (const {box,parts} of edits) {
    const {text,paragraphs,runs,complete} = box, atom = text.atom;
    const next = parts.join('');
    ensure(atom && box.parts.join('') === text.value && next.length <= 32767);
    ensure(parts.every(s=>s && !/[\x00-\x1f\ufeff\ufffd]/.test(s)));
    // Ascend through the textbox, shape, groups, drawing and slide. An
    // outline shared between multiple shapes is not an independent textbox.
    const parents = [];
    for (let v = atom.parent; v?.type; v = v.parent) parents.push(v);
    const slide = parents.at(-1), boxRecord = parents[0];
    ensure(boxRecord.type === 0xf00d && parents[1].type === 0xf004 &&
      parents.slice(2,-3).every(v=>v.type === 0xf003) && parents.at(-3).type === 0xf002 &&
      parents.at(-2).type === 1036 && slide.type === 1006);
    const at = v => v.byteOffset-slide.parent.byteOffset-8;
    const pos = at(atom), end = at(boxRecord)+8+boxRecord.byteLength;
    const seen = new Set();
    let spec;
    for (let p = at(boxRecord)+8; p < end; p += 8+length(p)) {
      const kind = type(p);
      ensure(!seen.has(kind) && p+8+length(p)<=end && !word(p));
      seen.add(kind);
      if (kind === 3999) ensure(p === at(boxRecord)+8 && length(p) === 4);
      else if (kind === 4000 || kind === 4008) ensure(p === pos);
      else if (kind === 4001) ensure(text.style && at(text.style) === p);
      else if (kind === 4010) spec = p;
      else ensure(kind === 4006); // TextRulerAtom, no character positions.
    }
    ensure(seen.has(3999) && seen.has(atom.type));
    // Paragraph/character runs cover the terminating paragraph mark as well
    // as the visible UTF-16 code units. Preserve all formatting exceptions.
    const oldCount = text.value.length+1, newCount = next.length+1;
    if (text.style) {
      ensure(complete && paragraphs.length === 1 && paragraphs[0].end === oldCount &&
        runs.length === parts.length && runs.at(-1).end === oldCount);
      const first = at(text.style)+8;
      put(first,newCount);
      runs.forEach(({at},i)=>put(first+at,parts[i].length+(i === parts.length-1 ? 1 : 0)));
    }
    if (spec !== undefined) {
      // Plain spelling/language ranges only. They must span the whole box or
      // coincide exactly with the character runs emitted by the importer.
      const limit = spec+8+length(spec);
      let count = 0, r = 0;
      for (let p = spec+8; p < limit;) {
        const flags = dword(p+4);
        ensure(!(flags & ~7) && dword(p));
        count += dword(p);
        if (!r && count === oldCount) put(p,newCount);
        else {
          ensure(count === runs[r]?.end);
          put(p,parts[r].length+(r === parts.length-1 ? 1 : 0));
        }
        r++;
        p += 8+2*((flags & 1)+((flags>>>1)&1)+((flags>>>2)&1));
        ensure(p <= limit);
      }
      ensure(count === oldCount);
    }

    const wide = atom.type === 4000 || /[^\x00-\xff]/.test(next);
    const data = new Uint8Array(next.length*(wide ? 2 : 1));
    for (let i = 0; i < next.length; i++) {
      const c = next.charCodeAt(i);
      if (wide) { data[2*i] = c; data[2*i+1] = c>>>8; }
      else data[i] = c;
    }
    const delta = data.length-atom.byteLength;
    size += delta;
    ensure(size <= 64*1024*1024);
    doc.setUint16(pos+2,wide ? 4000 : 4008,true);
    put(pos+4,data.length);
    replacements.push({start:pos+8,stop:pos+8+atom.byteLength,data});
    for (const parent of parents) growth.set(at(parent),(growth.get(at(parent)) || 0)+delta);
  }

  // The persist directory uses absolute byte offsets, not slide numbers.
  // Rebase entries in physical order, including unmodified masters and notes.
  const moved = new Map();
  let shift = 0;
  for (let p = 0; p < directory; p += 8+length(p)) {
    ensure(moved.size < 250000 && p+8+length(p) <= directory && ![4085,6001,6002].includes(type(p)));
    moved.set(p,p+shift);
    shift += growth.get(p) || 0;
  }
  ensure(size === bytes.length+shift);
  for (const [p,delta] of growth) put(p+4,length(p)+delta);
  const ids = new Set();
  for (let p = directory+8; p < edit;) {
    const count = dword(p)>>>20, first = dword(p)&0xfffff;
    p += 4;
    ensure(count && first && p+count*4 <= edit);
    for (let i = 0; i < count; i++,p+=4) {
      ensure(!ids.has(first+i) && moved.has(dword(p)));
      ids.add(first+i);
      put(p,moved.get(dword(p)));
    }
  }
  put(edit+20,directory+shift);
  user.setUint32(16,edit+shift,true);
  const result = new Uint8Array(size);
  let source = 0, target = 0;
  for (const {start,stop,data} of replacements.sort((a,b)=>a.start-b.start)) {
    ensure(start >= source && stop <= directory);
    result.set(bytes.subarray(source,start),target);
    target += start-source;
    result.set(data,target);
    target += data.length;
    source = stop;
  }
  result.set(bytes.subarray(source),target);
  ensure(target+bytes.length-source === size);
  return new Map([['PowerPoint Document',result],['Current User',current]]);
}
