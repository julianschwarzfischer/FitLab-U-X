const {test,expect}=require('@playwright/test');

for(const viewport of [{width:320,height:568},{width:390,height:844}]){
 test.describe('28A-F Personal Identity '+viewport.width+'×'+viewport.height,()=>{
  test.use({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});

  test('save stays touchable above the dock, safe area and keyboard',async({page})=>{
   await page.goto('/');
   const start=page.getByRole('button',{name:'Meine Reise starten',exact:true});
   const profile=page.locator('fitlab-studio[data-route=identity]');
   const submit=profile.getByRole('button',{name:'Profil prüfen & speichern',exact:true});
   const chrome=page.locator('#studioChrome');
   const dock=chrome.locator('nav');
   const record=()=>page.evaluate(()=>xpIDBRead());
   const point=()=>submit.evaluate(button=>{
    const rect=button.getBoundingClientRect();
    const x=rect.left+rect.width/2,y=rect.bottom-4;
    const nav=document.querySelector('#studioChrome nav');
    const visual=window.visualViewport;
    const bottom=visual.offsetTop+visual.height;
    return {x,y,top:rect.top,bottom:rect.bottom,visualTop:visual.offsetTop,visualBottom:bottom,
     dockTop:getComputedStyle(nav).visibility==='hidden'?bottom:nav.getBoundingClientRect().top,
     hitsSave:button.getRootNode().elementFromPoint(x,y)===button,scroll:window.scrollY};
   });
   const clear=async()=>{
    await expect.poll(async()=>{
     const hit=await point();
     return hit.hitsSave&&hit.top>=hit.visualTop&&hit.bottom<=Math.min(hit.dockTop,hit.visualBottom);
    }).toBe(true);
    return point();
   };
   await start.tap();
   await expect(dock).toBeVisible();
   const initial=await clear();
   expect(initial.scroll).toBe(0);
   const empty=await record();
   await submit.evaluate(button=>button.addEventListener('click',()=>{button.dataset.touch='true';},{once:true}));
   await page.touchscreen.tap(initial.x,initial.y);
   await expect(submit).toHaveAttribute('data-touch','true');
   await expect(profile.locator('#status')).toContainText('Profil gespeichert');
   expect(await record()).toEqual(empty);

   await page.addStyleTag({content:'#studioChrome nav {padding-bottom:38px}'});
   await expect.poll(()=>dock.evaluate(nav=>nav.offsetHeight)).toBeGreaterThanOrEqual(87);
   await clear();
   const weight=profile.getByLabel('Gewicht (kg)',{exact:true});
   await weight.fill('301');
   const beforeInvalid=await record();
   await page.evaluate(()=>{
    const view=window.visualViewport;
    Object.defineProperty(view,'height',{configurable:true,value:innerHeight-230});
    Object.defineProperty(view,'offsetTop',{configurable:true,value:20});
    view.dispatchEvent(new Event('resize'));
    view.dispatchEvent(new Event('scroll'));
   });
   await expect(dock).toBeHidden();
   const invalid=await clear();
   await weight.evaluate(input=>input.addEventListener('invalid',()=>{input.dataset.rejected='true';},{once:true}));
   await page.touchscreen.tap(invalid.x,invalid.y);
   await expect(weight).toHaveAttribute('data-rejected','true');
   expect(await record()).toEqual(beforeInvalid);
   await expect(weight).toHaveValue('301');

   await weight.fill('84');
   await profile.getByLabel('Größe (cm)',{exact:true}).fill('178');
   await profile.getByLabel('Alter (Jahre)',{exact:true}).fill('39');
   await profile.locator('#body select').selectOption('f');
   await profile.getByLabel('Muskelaufbau',{exact:true}).check();
   await weight.focus();
   await page.evaluate(()=>window.visualViewport.dispatchEvent(new Event('resize')));
   await expect(dock).toBeHidden();
   const keyboard=await clear();
   await page.touchscreen.tap(keyboard.x,keyboard.y);
   await expect(profile.getByRole('heading',{name:'Dein Weg beginnt jetzt.'})).toBeFocused();
   const saved=await record();
   expect(saved.p).toMatchObject({weight:84,height:178,age:39,sex:'f',goals:[2]});
   expect({...saved,p:empty.p}).toEqual(empty);

   await page.evaluate(()=>{
    const view=window.visualViewport;
    Reflect.deleteProperty(view,'height');
    Reflect.deleteProperty(view,'offsetTop');
    view.dispatchEvent(new Event('resize'));
    view.dispatchEvent(new Event('scroll'));
    window.scrollBy(0,340);
   });
   await expect(dock).toBeVisible();
   await profile.getByRole('button',{name:'Zum Cockpit',exact:true}).tap();
   await expect(page.locator('fitlab-personal-dashboard').getByRole('heading',{name:'Alles im Cockpit.'})).toBeFocused();
   await page.goto('/?bereich=identity');
   const editable=page.locator('fitlab-studio[data-route=identity]');
   await expect(editable.getByRole('heading',{name:/Personal\s*Identity/i})).toBeVisible();
   await page.evaluate(()=>window.scrollBy(0,340));
   const scrolled=await clear();
   expect(scrolled.scroll).toBeGreaterThan(0);
   await page.touchscreen.tap(scrolled.x,scrolled.y);
   await expect(editable.locator('#status')).toHaveText('Profil gespeichert.');
   expect(await record()).toEqual(saved);
   await chrome.getByRole('button',{name:'Zurück',exact:true}).tap();
   await expect(page.locator('fitlab-studio[data-route=settings]')).toBeVisible();
   expect(await record()).toEqual(saved);
  });
 });
}
