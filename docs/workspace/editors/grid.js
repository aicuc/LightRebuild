'use strict';

const MAX=2000, SIZE=24, letter=i=>String.fromCharCode(65+i);
let rows=[['项目','数量','单价','小计'],['笔记本','3','12','=B2*C2'],['钢笔','2','25','=B3*C3'],['合计','','','=SUM(D2:D3)']];
let count=SIZE,cols=8,page=0,x=0,y=0,historyLog=[];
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
function commit(r,c,block){
  const w=Math.max(...block.map(row=>row.length));
  if(r+block.length>MAX||c+w>26){say('区域越界，未更改');return}
  const before=rows.slice(r,r+block.length).map(row=>row?.slice());
  historyLog.push({r,before,len:rows.length,count,cols,page});
  if(historyLog.length>20)historyLog.shift();
  block.forEach((row,i)=>row.forEach((v,j)=>{(rows[r+i]??=[])[c+j]=v}));
  cols=Math.max(cols,c+w);count=Math.max(count,r+block.length);dirty=true;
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
  $('undo').disabled=!historyLog.length;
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
  for(let i=0;i<h.before.length;i++)rows[h.r+i]=h.before[i];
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
function newBook(sheets){
  if(!replaceOK())return false;
  workbook=sheets.map(({name,rows})=>({name,rows,count:Math.max(SIZE,rows.length),
    cols:Math.max(8,...Array.from(rows,r=>r?.length||0)),page:0,historyLog:[]}));
  sheetList.replaceChildren(...workbook.map(x=>new Option(x.name,x.name)));
  sheetList.hidden=workbook.length===1;dirty=false;switchSheet(0);say('');return true;
}
sheetList.onchange=()=>{const i=sheetList.selectedIndex;keepSheet();switchSheet(i)};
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
