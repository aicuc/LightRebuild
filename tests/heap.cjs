// Empty state, same browser tab, post-GC JavaScript heap. Not process RSS.
const {chromium}=require('playwright-core'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
(async()=>{
 const browser=await chromium.launch({channel:'chrome'});
 try{
   console.log(browser.version());
   const page=await browser.newPage({viewport:{width:1340,height:920}});
   for(const app of require('../src/catalog.json').filter(t=>t.group!=='Mac')){
     const file=path.resolve('docs/apps',app.id+'.html');
     await page.goto(pathToFileURL(file).href);
     await page.waitForTimeout(500);
     const session=await page.context().newCDPSession(page);
     await session.send('HeapProfiler.collectGarbage');
     const heap=await session.send('Runtime.getHeapUsage');
     console.log('| '+app.title+' | '+fs.statSync(file).size.toLocaleString('en-US')+' | '+heap.usedSize.toLocaleString('en-US')+' |');
     await session.detach();
   }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
