// Measure a fresh browser renderer per page. macOS and Linux only.
const {chromium}=require('playwright-core');
const {execFileSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
(async()=>{
  for(const name of ['blank',...require('../src/catalog.json').filter(app=>app.group!=='Mac').map(app=>app.id)]){
    const browser=await chromium.launch({channel:'chrome',args:['--disable-extensions','--disable-features=SpareRendererForSitePerProcess']});
    try{
      const root=await browser.newBrowserCDPSession();
      const page=await browser.newPage({viewport:{width:1340,height:920}});
      if(name!=='blank')await page.goto(pathToFileURL(path.resolve('docs/apps',name+'.html')).href);
      const session=await page.context().newCDPSession(page);
      await page.waitForTimeout(1500);
      await session.send('HeapProfiler.collectGarbage');
      const heap=await session.send('Runtime.getHeapUsage');
      const {processInfo}=await root.send('SystemInfo.getProcessInfo');
      const renderers=processInfo.filter(p=>p.type==='renderer');
      const rss=renderers.map(p=>Number(execFileSync('ps',['-p',String(p.id),'-o','rss=']).toString().trim()));
      console.log(browser.version(),name,'JS bytes',heap.usedSize,'renderer RSS KiB',rss,'sum',rss.reduce((x,y)=>x+y,0));
    }finally{await browser.close()}
  }
})().catch(e=>{console.error(e);process.exitCode=1});
