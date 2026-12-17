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
