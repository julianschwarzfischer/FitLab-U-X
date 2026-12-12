const {test,expect}=require('@playwright/test');

const title='Deine Energie. Dein Gleichgewicht.';
const loading='Food Studio wird geladen …';

async function seed(page){
 await page.goto('/');
 await page.waitForFunction(()=>xpIDBReady);
 return page.evaluate(async()=>{
  Object.assign(state.p,{weight:80,height:180,age:40,sex:'m',goals:[0]});
  state.log[dateKey()]=[{n:'Synthetische Portion',g:100,k:92,p:1,c:21,f:0.4,meal:meals[0],_fid:xpAId()}];
  if(!await save('replace'))throw Error(xpALastError);
  render();
  return xpIDBRead();
 });
}

function views(page){
 const studio=page.locator('fitlab-food-studio');
 const enter=page.locator('fitlab-personal-dashboard').getByRole('link',{name:'Deine Ernährung öffnen'});
 const back=page.locator('#studioChrome').getByRole('button',{name:'Story',exact:true});
 return {studio,enter,back};
}

async function expectReady(studio){
 await expect(studio.getByRole('heading',{name:title})).toBeVisible();
 await expect(studio.locator('[data-intake]')).toHaveText('92');
 await expect(studio.getByText(loading,{exact:true})).toBeHidden();
}

for(const viewport of [{width:320,height:568},{width:390,height:844}]){
 test.describe('28D-F Food Studio at '+viewport.width+' px',()=>{
  test.use({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});

  for(const extension of ['html','css']){
   test('keeps the loading surface dark while '+extension+' is pending',async({page},info)=>{
    const before=await seed(page);
    const {studio,enter,back}=views(page);
    let release,requested=0;
    const pending=new Promise(resolve=>{release=resolve;});
    await page.route('**/premium/food-studio.'+extension,async route=>{
     requested++;
     await pending;
     await route.continue();
    });
    try{
     await enter.tap();
     await expect.poll(()=>requested).toBe(1);
     const notice=studio.getByRole('status',{name:''}).filter({hasText:loading});
     await expect(notice).toBeInViewport({ratio:0.8});
     await expect(studio.getByRole('heading',{name:title})).toBeHidden();
     for(const element of ['html','body'])await expect(page.locator(element)).toHaveCSS('background-color','rgb(16, 22, 15)');
     await page.screenshot({path:info.outputPath('pending-'+extension+'.png')});
     await back.tap();
     await expect(enter).toBeVisible();
     await expect(studio).toHaveCount(0);
     await enter.tap();
     await expect(notice).toBeVisible();
     release();
     await expectReady(studio);
     await back.tap();
     await expect(enter).toBeVisible();
     await enter.tap();
     await expectReady(studio);
     expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(viewport.width);
     expect(await page.evaluate(()=>xpIDBRead())).toEqual(before);
    }finally{release();}
   });
  }

  test('recovers from a single HTTP 503 on re-entry',async({page})=>{
   const before=await seed(page);
   const {studio,enter,back}=views(page);
   let requests=0;
   await page.route('**/premium/food-studio.html',route=>++requests===1?route.fulfill({status:503,body:'Retry'}):route.continue());
   await enter.tap();
   await expect(studio.getByRole('status').filter({hasText:'Food Studio konnte nicht geladen werden.'})).toBeVisible();
   await expect(studio.getByRole('heading',{name:title})).toBeHidden();
   await back.tap();
   await expect(enter).toBeVisible();
   await enter.tap();
   await expectReady(studio);
   expect(requests).toBe(2);
   expect(await page.evaluate(()=>xpIDBRead())).toEqual(before);
  });

  test('opens offline after restart with an installed worker',async({page,context})=>{
   const before=await seed(page);
   const {studio,enter,back}=views(page);
   await expect.poll(()=>page.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration())?.active),{timeout:25000}).toBe(true);
   await context.setOffline(true);
   await page.reload();
   expect(await page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true);
   await enter.tap();
   await expectReady(studio);
   await back.tap();
   await expect(enter).toBeVisible();
   await enter.tap();
   await expectReady(studio);
   expect(await page.evaluate(()=>xpIDBRead())).toEqual(before);
  });
 });
}
