const {test,expect}=require('@playwright/test');

async function tapCenter(page,control){
 await control.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
 const {x,y,hit}=await control.evaluate(el=>{
  const bounds=el.getBoundingClientRect();
  const x=bounds.left+bounds.width/2,y=bounds.top+bounds.height/2;
  return {x,y,hit:el.contains(el.getRootNode().elementFromPoint(x,y))};
 });
 expect(hit).toBe(true);
 await page.touchscreen.tap(x,y);
}

for(const viewport of [{width:320,height:568},{width:390,height:844}]){
 test.describe('28B-F free training at '+viewport.width+' px',()=>{
  test.use({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});
  test('explains a blocked catalog and restores valid choices as the profile and safety state change',async({page,context})=>{
   await page.goto('/');
   await page.waitForFunction(()=>xpIDBReady);
   const date=await page.evaluate(async()=>{
    Object.assign(state.p,{weight:80,height:180,age:40,sex:'m',goals:[0],place:'home',equipment:[1],trainingGear:{home:[1],gym:equipment.map((_,i)=>i).slice(1)}});
    const date=coachDate(-3);
    const target=calc(state.p);
    state.log[date]=[{_fid:'training-low-day',n:'Synthetische Mahlzeit',meal:'Frühstück',k:363.5,p:28,c:32.5,f:13.5,g:200}];
    state.dayTargets={[date]:{...target,recordedAt:date+'T08:00:00Z'}};
    coachData().days[date]={complete:true,weight:80,waist:null,fat:null,sleep:null,energy:null,soreness:null};
    if(!await save('replace'))throw Error(xpALastError);
    render();
    return date;
   });
   const previous=await page.evaluate(()=>xpIDBRead());
   await tapCenter(page,page.locator('fitlab-personal-dashboard').getByRole('link',{name:'Dein Training öffnen'}));
   const landing=page.locator('#xpPremiumTraining');
   const free=landing.getByRole('button',{name:'Freies Training'});
   const builder=page.locator('#xpMusclePanel');
   const proposal=builder.locator('#xp13Proposal');
   const add=proposal.locator('label select');
   const start=proposal.locator('[onclick="xp13Start()"]');
   await tapCenter(page,free);
   await expect(proposal.getByRole('status').filter({hasText:'ist als vollständig bestätigt'})).toBeVisible();
   await expect(proposal.locator('select')).toHaveCount(0);
   await expect(start).toBeDisabled();

   const review=await context.newPage();
   await review.goto('/?bereich=training');
   await review.getByRole('button',{name:'Ernährungstag prüfen',exact:true}).click();
   const dialog=review.locator('#fitlab-confirmation');
   await dialog.getByRole('combobox').selectOption('unknown');
   await dialog.getByRole('button',{name:'Entscheidung speichern'}).click();
   await expect(dialog).toContainText('Tagesbestätigung zurückgenommen');
   await expect(add.locator('option[value]:not([value=""])')).toHaveCount(13);
   const after=await page.evaluate(()=>xpIDBRead());
   expect(after.log).toEqual(previous.log);
   expect(after.dayTargets).toEqual(previous.dayTargets);
   expect(after.dayConfirmationReviews[date]).toEqual([{at:expect.any(String),from:true,to:false,reason:'unknown'}]);

   await tapCenter(page,builder.getByRole('button',{name:'Ohne Geräte',exact:true}));
   await expect(add.locator('option[value]:not([value=""])')).toHaveCount(8);
   await tapCenter(page,add);
   await expect.poll(()=>add.evaluate(el=>el.matches(':open')&&el===document.activeElement)).toBe(true);
   await page.keyboard.press('ArrowDown');
   await page.keyboard.press('Enter');
   await expect(proposal.getByText('1. Liegestütz an Wand oder Boden')).toBeVisible();
   await expect(start).toBeEnabled();

   await review.evaluate(async()=>{
    state.p.limits='Synthetische Einschränkung';
    if(!await save())throw Error(xpALastError);
   });
   await expect(proposal.getByRole('status').filter({hasText:'Eine persönliche Einschränkung ist angegeben'})).toBeVisible();
   await expect(proposal.locator('select')).toHaveCount(0);
   await expect(proposal.getByText('1. Liegestütz an Wand oder Boden')).toBeVisible();
   await expect(start).toBeDisabled();
   expect(await page.evaluate(async()=>!!(await xpIDBRead()).trainingDraft)).toBe(false);

   await review.evaluate(async()=>{
    state.p.limits='';
    if(!await save())throw Error(xpALastError);
   });
   await expect(add.locator('option[value]:not([value=""])')).toHaveCount(7);
   await expect(start).toBeEnabled();
   await tapCenter(page,builder.getByRole('button',{name:'60 Min.',exact:true}));
   for(const id of ['wt','wl','sq','lu','gl','db','pk'])await add.selectOption(id);
   await expect(proposal.getByRole('status').filter({hasText:'Alle passenden Übungen sind bereits ausgewählt.'})).toBeVisible();
   await expect(proposal.locator('select')).toHaveCount(0);
   await tapCenter(page,proposal.getByRole('button',{name:'Übung 8 entfernen'}));
   await expect(add.locator('option[value="pk"]')).toHaveCount(1);

   await tapCenter(page,page.locator('#studioChrome .studio-back'));
   await tapCenter(page,landing.getByRole('button',{name:'Studio',exact:true}));
   await tapCenter(page,free);
   await tapCenter(page,builder.getByRole('button',{name:'Mein Equipment',exact:true}));
   await expect(add.locator('option[value]:not([value=""])')).toHaveCount(19);
   expect(await page.evaluate(async()=>{const p=(await xpIDBRead()).p;return [p.place,p.equipment];})).toEqual(['home',[1]]);
  });
 });
}
