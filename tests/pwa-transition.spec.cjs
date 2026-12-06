const {test,expect}=require('@playwright/test');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');

test('installed 3.9.1 survives a 503, updates atomically and rolls back offline',async({browser})=>{
 test.setTimeout(90000);
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'fitlab-pwa-'));
 const forward=path.join(tmp,'forward'),back=path.join(tmp,'rollback');
 const build=execFileSync('python3',['pwa/package.py',forward],{encoding:'utf8'}).trim();
 const rollback=execFileSync('python3',['pwa/package.py','--rollback',back],{encoding:'utf8'}).trim();
 const legacyWorker=execFileSync('git',['show','706bf3a:sw.js']);
 let directory=forward,original=true,broken=false,failures=0;
 const types={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.webp':'image/webp'};
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(!pathname.startsWith('/FitLab/')){res.writeHead(404).end();return}
  const name=pathname.slice('/FitLab/'.length)||'index.html';
  if(broken&&name==='releases/'+build+'/unified-premium.css'){failures++;res.writeHead(503).end();return}
  const file=path.join(directory,name);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404).end();return}
  res.writeHead(200,{'Content-Type':types[path.extname(name)]||'application/octet-stream','Cache-Control':'no-store'});
  res.end(name==='sw.js'&&original?legacyWorker:fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/FitLab/?bereich=training';
 const context=await browser.newContext();
 let page=await context.newPage();
 const update=()=>page.evaluate(async()=>{
  const reg=await navigator.serviceWorker.ready;
  // The app also checks for updates on reload. Its updatefound event may
  // have fired before this observer attaches.
  let worker;
  function observe(){worker=reg.installing||reg.waiting||worker;}
  reg.addEventListener('updatefound',observe);
  try{
   observe();
   if(!worker)await reg.update();
   observe();
   if(!worker)throw Error('Update returned without an installing or waiting worker');
   const terminal=()=>worker.state==='installed'||worker.state==='redundant';
   if(!terminal())await new Promise(resolve=>{
    const changed=()=>{
     if(terminal()){
      worker.removeEventListener('statechange',changed);
      resolve();
     }
    };
    worker.addEventListener('statechange',changed);
    changed();
   });
   return worker.state;
  }finally{reg.removeEventListener('updatefound',observe);}
 });
 const reopen=async()=>{
  await page.close();
  page=await context.newPage();
  await page.goto(url);
 };
 const state=()=>page.evaluate(async()=>await xpIDBRead());
 const check=async(id,version,data)=>{
  await expect(page.locator('#appVersion')).toContainText(version);
  if(id===build)await expect(page.locator('#appVersion')).toContainText(build.split('-')[1].slice(0,8));
  await expect.poll(state).toEqual(data);
  for(const name of ['unified-premium.css','personal-dashboard.js','nutrition/foods.json']){
   const response=await page.evaluate(async name=>{
    const r=await fetch(name+(name==='personal-dashboard.js'?'':'?v=391'));
    if(!r.ok)throw Error('Asset HTTP '+r.status);
    const digest=await crypto.subtle.digest('SHA-256',await r.arrayBuffer());
    return {url:r.url,hash:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')};
   },name);
   const assetPath=id?'releases/'+id+'/'+name:name;
   expect(new URL(response.url).pathname).toBe('/FitLab/'+assetPath);
   expect(response.hash).toBe(crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,assetPath))).digest('hex'));
  }
 };
 try{
  await page.goto(url);
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await page.evaluate(async()=>{state.water['2026-12-03']=750;await save()});
  const data=await state();
  expect(data.water['2026-12-03']).toBe(750);
  await test.step('failed update leaves original worker, assets and offline launch intact',async()=>{
   original=false;broken=true;
   expect(await update()).toBe('redundant');
   expect(failures).toBeGreaterThan(0);
   await page.reload();await check(null,'3.9.1',data);
   await context.setOffline(true);await page.reload();await check(null,'3.9.1',data);
   await context.setOffline(false);
  });
  await test.step('complete install waits for existing client, then starts 4.0 offline',async()=>{
   broken=false;expect(await update()).toBe('installed');
   await check(null,'3.9.1',data);
   expect(await update()).toBe('installed'); // Already waiting, with the old client still open.
   await context.setOffline(true);await reopen();await check(build,'4.0',data);
   await context.setOffline(false);await page.reload();await check(build,'4.0',data);
  });
  await test.step('rollback preserves changes made in 4.0 and restores 3.9.1 offline',async()=>{
   await page.evaluate(async()=>{state.water['2026-12-03']=1250;await save()});
   const newer=await state();
   expect(newer.water['2026-12-03']).toBe(1250);
   directory=back;expect(await update()).toBe('installed');
   await context.setOffline(true);await reopen();await check(rollback,'3.9.1',newer);
   await context.setOffline(false);await page.reload();await check(rollback,'3.9.1',newer);
   expect(await page.evaluate(()=>caches.keys())).not.toContain('fitnesslab-release:'+new URL('./',url).href+':'+build);
  });
 }finally{
  await context.close();
  await new Promise(resolve=>server.close(resolve));
  fs.rmSync(tmp,{recursive:true,force:true});
 }
});
