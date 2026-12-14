const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const apps=require('../src/catalog.json');
for(const app of apps){
 test(app.id,()=>{
   if(app.asset){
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
