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
  read.repack=changes=>{
    if(!changes.size)return file;
    for(const [name,xml] of changes)ensure(entries.has(name)&&typeof xml==='string'&&/^ppt\/slides\/[^/]+\.xml$/i.test(name));
    return zip(changes,'application/vnd.openxmlformats-officedocument.presentationml.presentation',entries);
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
    const name=utf8.encode(path),data=utf8.encode(original?parts.get(path):'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+part);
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
  const ns=`xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${officeNS}"`;
  const files={},types={};
  function part(path,type,xml){files['ppt/'+path]=xml;types['ppt/'+path]='presentationml.'+type}
  const [bg,fg,mark]=['bg','fg','mark'].map(k=>deck.style.getPropertyValue('--'+k).trim().slice(1));
  const tree=shapes=>`<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree>`;
  function shape(id,text,top,height,size,color){
    const ps=text.split('\n').map(line=>`<a:p><a:r><a:rPr lang="zh-CN" sz="${size}" b="${id===2?1:0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr><a:t>${esc(line)}</a:t></a:r></a:p>`).join('');
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="800000" y="${top}"/><a:ext cx="10500000" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/>${ps}</p:txBody></p:sp>`;
  }
  const ids=pages.map((_,i)=>`<p:sldId id="${256+i}" r:id="rId${i+2}"/>`).join('');
  part('presentation.xml','presentation.main',`<p:presentation ${ns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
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
  pages.forEach((slide,i)=>{
    const shapes=shape(2,slide.querySelector('h1').textContent,850000,1800000,4000,mark)+shape(3,slide.querySelector('div').textContent,2700000,3200000,2300,fg);
    part('slides/slide'+(i+1)+'.xml','slide',`<p:sld ${ns}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill></p:bgPr></p:bg>${tree(shapes)}</p:cSld></p:sld>`);
    files['ppt/slides/_rels/slide'+(i+1)+'.xml.rels']=relations([['slideLayout','../slideLayouts/slideLayout1.xml']]);
  });
  officeFile('演示.pptx','presentationml.presentation','ppt/presentation.xml',files,types);dirty=false;
};


document.querySelector('main > .format').textContent =
  '用提纲创建演示。每页首行是标题，单独一行 --- 分页。';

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
        span.oninput = () => {
          t.textContent = span.innerText.replace(/\r/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
          changed.add(page);
          dirty = true;
          fit([box]);
          updateThumb(page);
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
