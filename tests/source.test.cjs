const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const apps=require('../src/catalog.json');
for(const app of apps){
 test(app.id,()=>{
   if(app.group==='Mac'){
     assert.equal([app.asset||app.sourceOnly,app.external].filter(Boolean).length,1);
     assert(fs.existsSync('mac/'+app.id+'/scripts/test.sh'));
     return;
   }
   const file=fs.readFileSync('docs/apps/'+app.id+'.html','utf8');
   assert(Buffer.byteLength(file)<=32768);
   assert(!/<(script|img|iframe|link)\b[^>]*(src|href)=/i.test(file));
   assert(file.includes("default-src 'none'"));
   new vm.Script(file.split('<script>')[1].split('</script>')[0]);
 });
}
test('file pickers stay mounted in document.body while open for WebKit/Safari',async()=>{
 const makeDom=()=>{
   const mounted=new Set();
   let clickedConnected=false,last=null;
   const document={
     body:{append(el){mounted.add(el)}},
     createElement(tag){
       assert.equal(tag,'input');
       const el={files:[],remove(){mounted.delete(el)},click(){clickedConnected=mounted.has(el)&&el.hidden===true}};
       return last=el;
     }
   };
   return {document,mounted,state:()=>({clickedConnected,last})};
 };
 const shell=fs.readFileSync('src/shell.html','utf8');
 const pickFn=shell.slice(shell.indexOf('function pick('),shell.indexOf('let dirty=false;'));
 const dom1=makeDom();
 let status='',received=null;
 const pick=vm.runInNewContext(pickFn+'\npick',{document:dom1.document,say:m=>{status=m}});
 pick('.csv,.tsv,.xlsx',async f=>{received=f});
 assert.equal(dom1.state().clickedConnected,true);
 assert.equal(dom1.mounted.size,1);
 dom1.state().last.files=[{name:'sample.csv'}];
 await dom1.state().last.onchange();
 assert.equal(received.name,'sample.csv');
 assert.equal(dom1.mounted.size,0);
 pick('.csv',async()=>{});
 assert.equal(dom1.mounted.size,1);
 const stale=dom1.state().last;
 pick('.csv',async()=>{throw Error('格式错误')});
 assert.equal(dom1.mounted.has(stale),false);
 assert.equal(dom1.mounted.size,1);
 dom1.state().last.oncancel();
 assert.equal(dom1.mounted.size,0);
 pick('.csv',async()=>{throw Error('格式错误')});
 dom1.state().last.files=[{name:'bad.csv'}];
 await dom1.state().last.onchange();
 assert.equal(status,'格式错误');

 const media=fs.readFileSync('src/workspace/media.js','utf8');
 const capFn=media.slice(media.indexOf('function pickCaption('),media.indexOf('function playlist('));
 const dom2=makeDom();
 let caption=null;
 const pickCaption=vm.runInNewContext(capFn+'\npickCaption',{document:dom2.document,setCaption:f=>{caption=f}});
 pickCaption('.srt,.vtt');
 assert.equal(dom2.state().clickedConnected,true);
 assert.equal(dom2.mounted.size,1);
 dom2.state().last.files=[{name:'sub.srt'}];
 dom2.state().last.onchange();
 assert.equal(caption.name,'sub.srt');
 assert.equal(dom2.mounted.size,0);
});
test('SRT shift preserves the file and rejects a bad cue before export',()=>{
 const script=fs.readFileSync('src/play.html','utf8').split('<!-- script -->')[1];
 const shift=vm.runInNewContext(script.slice(script.indexOf('function shiftSrt('),script.indexOf('let srt;'))+'\nshiftSrt');
 const srt='\uFEFF7\r\n00:00:01,200 --> 00:00:03,400\r\n你好，\r\n世界！\r\n\r\n9\r\n00:00:59,800 --> 00:01:02,000\r\n第二段。';
 const later='\uFEFF7\r\n00:00:01,700 --> 00:00:03,900\r\n你好，\r\n世界！\r\n\r\n9\r\n00:01:00,300 --> 00:01:02,500\r\n第二段。';
 assert.equal(shift(srt,500),later);
 assert.equal(shift(later,-500),srt);
 assert.equal(shift(srt,-1200).split('\r\n')[1],'00:00:00,000 --> 00:00:02,200');
 assert.equal(shift('1\n00:59:59,999  -->  01:00:01,000\n正文\n',1),'1\n01:00:00,000  -->  01:00:01,001\n正文\n');
 assert.throws(()=>shift(srt,-1201),/第 1 段/);
 for(const time of ['00:00:60,000','00:00:59.800','00:01:05,000','bad']){
   assert.throws(()=>shift(srt.replace('00:00:59,800',time),500),/第 2 段/);
 }
 assert.throws(()=>shift(srt.replace('\r\n\r\n','\r\n'),500),/第 2 段/);
 assert.throws(()=>shift(srt.slice(0,-4),500),/第 2 段/);
 assert.throws(()=>shift(' \n',0),/空/);
});
const source=fs.readFileSync('src/grid.html','utf8');
const context=vm.createContext({});
vm.runInContext(source.slice(source.indexOf('const MAX'),source.indexOf('function commit')),context);
test('CSV quoting, calculations, cycles and limits',()=>{
  const run=code=>vm.runInContext(code,context,{timeout:1000});
  assert.equal(run('evaluator()(3,3)'),86);
  assert.equal(run(`parse('"x,y",1',',')[0][0]`),'x,y');
  assert.throws(()=>run(`parse('"x,y',',')`));
  assert.throws(()=>run(`parse(','.repeat(26),',')`));
  assert.equal(run("rows=[['=B1','=A1']];evaluator()(0,0)"),'#ERROR!');
  assert.equal(run("rows=[['=1+3*(4-2)']];evaluator()(0,0)"),7);
  assert.equal(run("rows=[['=1/0']];evaluator()(0,0)"),'#ERROR!');
});
test('daily tools keep constraints and budgets',()=>{
 const run=(name,limits,rows)=>{
   const source=fs.readFileSync('src/'+name+'.js','utf8');
   return vm.runInNewContext(source+'\ncalculate(limits,rows)',{limits,rows},{timeout:1000});
 };
 assert.match(run('trip',[80,120,'仅室内'],[['甲',1,10,'室外','已开放'],['乙',2,20,'室内','已开放']])[0],/^乙/);
 assert.match(run('laptop',[1000,2],[['甲',1200,1100,1],['乙',800,100,1]])[0],/^乙 · 700.00/);
 assert.equal(run('study',[37],[['甲',80,3],['乙',25,1]]).at(-1),'已安排 35 分钟，剩余 2 分钟');
 assert.equal(run('study',[30],[['全对',100,1]]).at(-1),'已安排 0 分钟，剩余 30 分钟');
});
