const {test,expect}=require('@playwright/test');

const luminance=color=>{
 const channels=color.match(/\d+/g).slice(0,3).map(value=>Number(value)/255);
 return channels.reduce((sum,c,i)=>sum+[0.2126,0.7152,0.0722][i]*(c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4),0);
};
function contrast(foreground,background){
 const [dark,light]=[luminance(foreground),luminance(background)].sort((a,b)=>a-b);
 return (light+0.05)/(dark+0.05);
}

async function visibleFocus(button){
 await expect(button).toBeFocused();
 const result=await button.evaluate(el=>{
  const style=getComputedStyle(el),box=el.getBoundingClientRect();
  const dialog=el.closest('dialog').getBoundingClientRect();
  const outset=Math.max(0,parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset));
  return {visible:el.matches(':focus-visible')&&style.outlineStyle==='solid'&&parseFloat(style.outlineWidth)>=2,
   fits:box.top-outset>=dialog.top&&box.bottom+outset<=dialog.bottom&&
    box.left-outset>=dialog.left&&box.right+outset<=dialog.right,
   foreground:style.color,background:style.backgroundColor,outline:style.outlineColor};
 });
 expect(result.visible).toBe(true);
 expect(result.fits).toBe(true);
 expect(contrast(result.foreground,result.background)).toBeGreaterThanOrEqual(4.5);
 expect(contrast(result.outline,result.background)).toBeGreaterThanOrEqual(3);
}

for(const viewport of [{width:320,height:568},{width:390,height:844}]){
 test.describe('28E-F training feedback at '+viewport.width+' px',()=>{
  test.use({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});
  test('keeps dialog focus visible and allows touch on the dock after saving',async({page,context})=>{
   const cdp=await context.newCDPSession(page);
   const insets=(top,bottom)=>cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top,bottom}});
   await insets(47,34);
   await page.goto('/');
   await page.waitForFunction(()=>xpIDBReady);
   const before=await page.evaluate(async()=>{
    Object.assign(state.p,{weight:80,height:180,age:40,sex:'m',goals:[0],place:'home',equipment:[1],trainingGear:{home:[1]}});
    if(!await save('replace'))throw Error(xpALastError);
    render();
    return xpIDBRead();
   });
   await page.locator('fitlab-personal-dashboard').getByRole('link',{name:'Dein Training öffnen'}).tap();
   const landing=page.locator('#xpPremiumTraining'),gear=landing.getByRole('button',{name:'Ausstattung ändern'});
   const dock=page.locator('#studioChrome nav'),notice=page.locator('#xpNextSaveStatus');
   const dialog=page.getByRole('dialog',{name:'Ausstattung · Zuhause'});
   const cancel=dialog.getByRole('button',{name:'Abbrechen'});
   const saveButton=dialog.getByRole('button',{name:'Speichern',exact:true});
   const dumbbells=dialog.getByRole('checkbox',{name:'Kurzhanteln',exact:true});
   const barbell=dialog.getByRole('checkbox',{name:'Langhantel',exact:true});
   const record=()=>page.evaluate(()=>xpIDBRead());
   const clearance=()=>page.evaluate(()=>{
    const box=el=>el.getBoundingClientRect();
    const status=box(document.querySelector('#xpNextSaveStatus'));
    const dock=box(document.querySelector('#studioChrome nav'));
    const steps=document.querySelector('.workFocus:not([hidden]) .workSteps');
    return {dock:dock.top-status.bottom,steps:steps?box(steps).top-status.bottom:null};
   });

   await gear.tap();
   await expect(dumbbells).toBeChecked();
   // Follow the dialog's real keyboard order to reach the footer after scrolling.
   for(let i=0;i<24;i++){
    if(await saveButton.evaluate(el=>el===document.activeElement))break;
    await page.keyboard.press('Tab');
   }
   expect(await dialog.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
   await visibleFocus(saveButton);
   await page.keyboard.press('Shift+Tab');
   await visibleFocus(cancel);
   await barbell.tap();
   await expect(barbell).toBeChecked();
   await cancel.tap();
   await expect(dialog).toHaveCount(0);
   expect(await record()).toEqual(before);

   await gear.tap();
   await expect(barbell).not.toBeChecked();
   await barbell.tap();
   await saveButton.tap();
   await expect(dialog).toHaveCount(0);
   await expect(notice).toHaveText('Gespeichert');
   await expect(notice).toHaveCSS('pointer-events','none');
   await expect.poll(async()=>(await clearance()).dock).toBe(8);
   await insets(0,0);
   await expect.poll(()=>dock.evaluate(el=>el.offsetHeight)).toBe(53);
   await expect.poll(async()=>(await clearance()).dock).toBe(8);
   await insets(47,34);
   await expect.poll(()=>dock.evaluate(el=>el.offsetHeight)).toBe(87);
   await expect.poll(async()=>(await clearance()).dock).toBe(8);
   const expected=structuredClone(before);
   expected.p.trainingGear.home=[1,2];
   expect(await record()).toEqual(expected);

   // This point lay inside the old 17 px overlap above the Recovery button.
   const point=await dock.getByRole('button',{name:'Erholung',exact:true}).evaluate(el=>{
    const button=el.getBoundingClientRect(),dock=el.closest('nav').getBoundingClientRect();
    return {x:button.x+button.width/2,y:dock.top+8};
   });
   await page.touchscreen.tap(point.x,point.y);
   await expect(page.locator('fitlab-studio[data-route=recovery]')).toBeVisible();
   expect(await record()).toEqual(expected);
   await dock.getByRole('button',{name:'Training',exact:true}).tap();

   await landing.locator('[data-plan-start]').tap();
   const exercise=page.locator('.workFocus:visible');
   const row=exercise.locator('.setline').first();
   const pause=Number(await exercise.locator('input[id^=pause]').first().inputValue());
   await row.getByRole('spinbutton').first().fill('10');
   await row.getByRole('button').tap();
   await expect(notice).toHaveText('Gespeichert');
   await expect.poll(async()=>(await clearance()).steps).toBe(8);
   await page.evaluate(()=>scrollBy(0,500));
   await expect.poll(async()=>(await clearance()).steps).toBe(8);
   await insets(0,0);
   await expect.poll(()=>dock.evaluate(el=>el.offsetHeight)).toBe(53);
   await expect.poll(async()=>(await clearance()).steps).toBe(8);
   await expect(notice).toHaveCSS('pointer-events','none');
   const {trainingDraft,...saved}=await record();
   expect(trainingDraft.items.flatMap(item=>item.sets).filter(set=>set.done).map(set=>set.reps)).toEqual([10]);
   expect(saved).toEqual({...expected,p:{...expected.p,restSeconds:pause}});
  });
 });
}
