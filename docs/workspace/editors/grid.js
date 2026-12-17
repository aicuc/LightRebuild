'use strict';

const MAX=2000, SIZE=24, letter=i=>String.fromCharCode(65+i);
let rows=[['项目','数量','单价','小计'],['笔记本','3','12','=B2*C2'],['钢笔','2','25','=B3*C3'],['合计','','','=SUM(D2:D3)']];
let count=SIZE,cols=8,page=0,x=0,y=0,historyLog=[],gridHistory;
const raw=(r,c)=>rows[r]?.[c]??'';
function parse(text,sep){
  const result=[];let row=[],field='',quoted=false;
  function push(){
    if(row.length>=26)throw Error('超过 26 列');
    row.push(field);field='';
  }
  text=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(ch==='"'&&quoted&&text[i+1]==='"'){field+='"';i++}
    else if(ch==='"'&&(quoted||!field))quoted=!quoted;
    else if(!quoted&&ch===sep)push();
    else if(!quoted&&ch==='\n'){push();result.push(row);row=[];if(result.length>MAX)throw Error('超过 2000 行')}
    else field+=ch;
  }
  if(quoted)throw Error('引号未闭合');
  if(field||row.length||!result.length){push();result.push(row)}
  if(result.length>MAX)throw Error('超过 2000 行');
  return result;
}
function evaluator(){
  const cache=new Map(),visiting=new Set();
  let budget=250000;
  function value(r,c){
    const key=r*26+c,s=raw(r,c);
    if(!s.startsWith('='))return s;
    if(cache.has(key))return cache.get(key);
    if(visiting.has(key)||visiting.size>80)return '#REF!';
    visiting.add(key);
    let answer;
    try{
      const f=s.slice(1).replace(/\s/g,'').toUpperCase();
      if(f.length>500)throw Error();
      let pos=0;
      function take(re){
        const match=f.slice(pos).match(re);
        if(match){pos+=match[0].length;return match[0]}
      }
      function need(re){const t=take(re);if(!t)throw Error();return t}
      function ref(){
        const t=need(/^[A-Z][1-9]\d*/);
        if(+t.slice(1)>MAX)throw Error();
        return [+t.slice(1)-1,t.charCodeAt(0)-65];
      }
      function atom(){
        if(take(/^-/))return -atom();
        if(take(/^\(/)){const v=sum();need(/^\)/);return v}
        const fn=take(/^(SUM|AVERAGE|MIN|MAX)(?=\()/);
        if(fn){
          need(/^\(/);const [a,b]=ref();need(/^:/);const [z,d]=ref();need(/^\)/);
          let total=0,n=0,min=Infinity,max=-Infinity;
          for(let i=a;i<=z;i++)for(let j=b;j<=d;j++){
            if(--budget<0)throw Error();
            const v=value(i,j);
            if(String(v).startsWith('#'))throw Error();
            if(String(v).trim()&&Number.isFinite(+v)){total+=+v;n++;min=Math.min(min,+v);max=Math.max(max,+v)}
          }
          return {SUM:total,AVERAGE:total/n,MIN:min,MAX:max}[fn];
        }
        if(/^[A-Z]/.test(f.slice(pos)))return +value(...ref());
        return +need(/^(?:\d+\.?\d*|\.\d+)/);
      }
      function product(){let v=atom(),op;while((op=take(/^[*/]/)))v=op==='*'?v*atom():v/atom();return v}
      function sum(){let v=product(),op;while((op=take(/^[+-]/)))v=op==='+'?v+product():v-product();return v}
      answer=sum();
      if(pos!==f.length||!Number.isFinite(answer))throw Error();
    }catch{answer='#ERROR!'}
    visiting.delete(key);cache.set(key,answer);return answer;
  }
  return value;
}
function gridRange(r=0,n=0){
  return {r,data:rows.slice(r,r+n).map(row=>row?.slice()),len:rows.length,count,cols,page};
}
function commit(r,c,block){
  const w=Math.max(...block.map(row=>row.length));
  if(r+block.length>MAX||c+w>26){say('区域越界，未更改');return}
  if(block.length===1&&w===1&&raw(r,c)===block[0][0])return;
  const before=gridRange(r,block.length);
  block.forEach((row,i)=>row.forEach((v,j)=>{(rows[r+i]??=[])[c+j]=v}));
  cols=Math.max(cols,c+w);count=Math.max(count,r+block.length);dirty=true;
  if(gridHistory)gridHistory.change(before,gridRange(r,block.length));
  else{historyLog.push(before);if(historyLog.length>20)historyLog.shift()}
}
function selectCell(r,c){y=r;x=c;$('ref').textContent=letter(c)+(r+1);$('fx').value=raw(r,c)}
function refresh(){
  const value=evaluator();
  for(const el of document.querySelectorAll('.cell')){
    const r=+el.dataset.r,c=+el.dataset.c;
    if(document.activeElement!==el)el.value=String(value(r,c)).replaceAll('\n',' ↵ ');
    el.classList.toggle('fx',raw(r,c).startsWith('='));
    el.title=raw(r,c);
  }
  if(gridHistory)gridHistory.refresh();
  else $('undo').disabled=!historyLog.length;
}
function draw(){
  const start=page*SIZE,end=Math.min(count,start+SIZE),table=$('table');
  table.replaceChildren();
  const head=table.createTHead().insertRow();
  for(let c=-1;c<cols;c++){const th=document.createElement('th');th.textContent=c<0?'':letter(c);head.append(th)}
  const body=table.createTBody();
  for(let r=start;r<end;r++){
    const tr=body.insertRow(),th=document.createElement('th');th.textContent=r+1;tr.append(th);
    for(let c=0;c<cols;c++){
      const el=document.createElement('input');el.className='cell';el.dataset.r=r;el.dataset.c=c;
      el.setAttribute('aria-label',letter(c)+(r+1));tr.insertCell().append(el);
      el.onfocus=()=>{selectCell(r,c);el.value=raw(r,c);el.select()};
      el.oninput=()=>$('fx').value=el.value;
      el.onchange=()=>{commit(r,c,[[el.value]]);selectCell(r,c)};
      el.onblur=refresh;
      el.onkeydown=e=>{if(e.key==='Enter'){el.blur();body.rows[r-start+1]?.cells[c+1].firstChild.focus()}};
      el.onpaste=e=>{
        const data=e.clipboardData.getData('text/plain');if(!/[\t\n]/.test(data))return;
        e.preventDefault();
        try{const block=parse(data,'\t');el.blur();commit(r,c,block);draw()}catch(err){say(err.message)}
      };
    }
  }
  $('page').textContent=(start+1)+'–'+end+' / '+count+' 行';
  $('prev').disabled=!page;$('next').disabled=end===count;
  $('row').disabled=count>=MAX;$('col').disabled=cols>=26;
  selectCell(start,0);refresh();
}
$('fx').onchange=()=>{commit(y,x,[[$('fx').value]]);refresh()};
$('fx').onkeydown=e=>{if(e.key==='Enter')e.target.blur()};
$('prev').onclick=()=>{page--;draw()};$('next').onclick=()=>{page++;draw()};
$('row').onclick=()=>{page=Math.floor(count++/SIZE);draw()};
$('col').onclick=()=>{cols++;draw();$('viewport').scrollLeft=99999};
$('undo').onclick=()=>{
  const h=historyLog.pop();if(!h)return;
  rows.length=h.len;
  for(let i=0;i<h.data.length;i++)rows[h.r+i]=h.data[i];
  count=h.count;cols=h.cols;page=h.page;dirty=true;draw();
};
function load(data){newBook([{name:'Sheet1',rows:data}])}
$('new').onclick=()=>load([]);
$('open').onclick=()=>pick('.csv,.tsv,.xlsx',async f=>{
  if(/\.xlsx$/i.test(f.name))return importXlsx(f);
  if(f.size>2**21)throw Error('请使用 2 MiB 以内的 UTF-8 文件');
  load(parse(await f.text(),/\.tsv$/i.test(f.name)?'\t':','));
});
function exportCSV(values){
  const get=values?evaluator():raw;
  const width=Math.max(1,...Array.from(rows,r=>r?.length||0));
  const text=Array.from(rows,(_,i)=>Array.from({length:width},(_,j)=>{
    let v=String(get(i,j));
    if(values&&/^[\s]*[=+@-]/.test(v)&&!Number.isFinite(+v))v="'"+v;
    return '"'+v.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
  saveText('\uFEFF'+text,values?'结果.csv':'表格.csv','text/csv');
  if(!values&&workbook.length===1)dirty=false;
}
$('save').onclick=()=>exportCSV(false);$('values').onclick=()=>exportCSV(true);draw();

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

let workbook=[],active=0;
const sheetList=$('sheets');
function keepSheet(){
  if(workbook[active])Object.assign(workbook[active],{rows,count,cols,page,historyLog});
}
function switchSheet(i){
  active=i;
  const sheet=workbook[i];rows=sheet.rows;count=sheet.count;cols=sheet.cols;
  page=sheet.page;historyLog=sheet.historyLog;sheetList.selectedIndex=i;draw();
}
function useWorkbook(book,selected){
  workbook=book;
  sheetList.replaceChildren(...workbook.map(x=>new Option(x.name,x.name)));
  sheetList.hidden=workbook.length===1;switchSheet(selected);
}
function newBook(sheets){
  if(!replaceOK())return false;
  useWorkbook(sheets.map(({name,rows})=>({name,rows,count:Math.max(SIZE,rows.length),
    cols:Math.max(8,...Array.from(rows,r=>r?.length||0)),page:0,historyLog:[]})),0);
  dirty=false;say('');return true;
}
sheetList.onchange=()=>{
  const i=sheetList.selectedIndex;
  // A change can arrive before the focused cell blurs. Commit it to the
  // current sheet before draw() removes its input and changes the active rows.
  if(document.activeElement?.matches('.cell,#fx'))document.activeElement.blur();
  keepSheet();switchSheet(i);
};
newBook([{name:'Sheet1',rows}]);
async function importXlsx(file){
  const read=await unpack(file),book=await read('xl/workbook.xml'),links=await targets(read,'xl','workbook.xml');
  const strings=tags(await read('xl/sharedStrings.xml',true),'si').map(si=>tags(si,'t').map(t=>t.textContent).join(''));
  const sheets=tags(book,'sheet'),result=[];
  ensure(sheets.length&&sheets.length<=32,'请使用不超过 32 张工作表的文件');
  let total=0,skipped=0;
  for(const sheet of sheets){
    const doc=await read(links.get(attr(sheet,'id'))),data=[];
    ensure(first(doc,'sheetData'),'暂不支持图表工作表');
    for(const c of tags(doc,'c')){
      const t=attr(c,'t'),v=first(c,'v')?.textContent??'',formula=first(c,'f');
      if(!v&&!formula&&t!=='inlineStr')continue;
      const ref=/^([A-Z])([1-9][0-9]*)$/.exec(attr(c,'r'));
      ensure(ref&&+ref[2]<=MAX,'工作表超出 2000 行或 26 列，已取消导入');
      ensure(++total<=100000,'工作簿最多 10 万个非空单元格');
      let val=v;
      if(formula){
        const expr=formula.textContent.replaceAll('$','');
        if(expr&&safeFormula(expr))val='='+expr;
        else{val=v||("'="+formula.textContent);skipped++}
      }else if(t==='b')val=v==='1'?'TRUE':'FALSE';
      else if(['inlineStr','s','str'].includes(t)){
        val=t==='s'?strings[+v]:t==='inlineStr'?tags(c,'t').map(n=>n.textContent).join(''):v;
        ensure(val!==undefined);
        if(val.startsWith('=')||val.startsWith("'")||numeric(val))val="'"+val;
      }
      (data[+ref[2]-1]??=[])[ref[1].charCodeAt(0)-65]=val;
    }
    result.push({name:attr(sheet,'name'),rows:data});
  }
  if(!newBook(result))return;
  if(skipped)say(skipped+' 个不支持的公式已改用缓存值或文本。');
}
const numeric=s=>/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)&&s.replace(/\D/g,'').length<=15;
function safeFormula(expr){
  return expr.length<=500&&!expr.includes('!')&&/^[0-9A-Z:(). +*/-]+$/i.test(expr)&&
    !/[A-Z]/i.test(expr.replace(/(?:AVERAGE|SUM|MIN|MAX)\s*\(/gi,'(').replace(/[A-Z][1-9]\d{0,3}/gi,''));
}
$('xlsx').onclick=()=>{
  keepSheet();
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',files={},types={};
  const names=workbook.map((s,i)=>`<sheet name="${esc(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('');
  files['xl/workbook.xml']=`<workbook xmlns="${ns}" xmlns:r="${officeNS}"><sheets>${names}</sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>`;
  types['xl/workbook.xml']='spreadsheetml.sheet.main';
  files['xl/_rels/workbook.xml.rels']=relations(workbook.map((_,i)=>['worksheet','worksheets/sheet'+(i+1)+'.xml']));
  workbook.forEach((sheet,i)=>{
    const fn='xl/worksheets/sheet'+(i+1)+'.xml';
    const content=sheet.rows.map((line,r)=>{
      if(!line)return '';
      const cells=line.map((text,c)=>{
        if(!text)return '';
        const ref=letter(c)+(r+1);
        if(text.startsWith('=')&&safeFormula(text.slice(1)))return `<c r="${ref}"><f>${esc(text.slice(1))}</f></c>`;
        if(numeric(text))return `<c r="${ref}"><v>${text}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(text.replace(/^'/,''))}</t></is></c>`;
      }).join('');
      return `<row r="${r+1}">${cells}</row>`;
    }).join('');
    files[fn]=`<worksheet xmlns="${ns}"><sheetData>${content}</sheetData></worksheet>`;types[fn]='spreadsheetml.worksheet';
  });
  officeFile('表格.xlsx','spreadsheetml.sheet','xl/workbook.xml',files,types);dirty=false;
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
