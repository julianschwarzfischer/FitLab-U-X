const {test,expect}=require('@playwright/test');

const read=page=>page.evaluate(()=>xpIDBRead());
const openGym=panel=>panel.getByRole('button',{name:'Studio',exact:true}).tap();

for(const viewport of [{width:320,height:568},{width:390,height:844}]){
 test.describe('30A equipment and training context '+viewport.width+' px',()=>{
  test.use({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});
  test('confirms equipment per place and protects an offline workout snapshot',async({page,context})=>{
   await page.goto('/');
   await page.waitForFunction(()=>xpIDBReady);
   const before=await page.evaluate(async()=>{
    Object.assign(state.p,{weight:80,height:180,age:40,sex:'m',goals:[6],place:'home',
     equipment:[1],trainingEnvironments:['home','gym','outside'],trainingGear:{outside:[6]}});
    state.water[dateKey()]=250;
    if(!await save('replace'))throw Error(xpALastError);
    return xpIDBRead();
   });
   await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
   await page.goto('/?bereich=training');
   await page.waitForFunction(()=>navigator.serviceWorker.controller&&xpIDBReady);
   const landing=page.locator('#xpPremiumTraining');
   const edit=landing.getByRole('button',{name:'Ausstattung ändern',exact:true});
   const dialog=page.locator('dialog.training-gear-sheet');
   const checkbox=name=>dialog.getByRole('checkbox',{name,exact:true});
   const clickCard=async name=>dialog.getByText(name,{exact:true}).tap();

   await edit.tap();
   await expect(checkbox('Kurzhanteln')).not.toBeChecked();
   await dialog.getByRole('button',{name:'Bisherige Profilauswahl übernehmen'}).tap();
   await expect(checkbox('Kurzhanteln')).toBeChecked();
   await dialog.getByRole('button',{name:'Abbrechen'}).tap();
   expect(await read(page)).toEqual(before);

   await openGym(landing);
   await edit.tap();
   await expect(dialog.locator('input:checked')).toHaveCount(0);
   await dialog.getByRole('button',{name:'Standard-Fitnessstudio vorschlagen'}).tap();
   await expect(dialog.locator('input:checked')).toHaveCount(11);
   expect(await read(page)).toEqual(before);
   await clickCard('Laufband');
   await clickCard('Kettlebells');
   await expect(checkbox('Laufband')).not.toBeChecked();
   await expect(checkbox('Kettlebells')).toBeChecked();
   await dialog.getByRole('button',{name:'Speichern',exact:true}).tap();
   await expect(dialog).toHaveCount(0);
   const saved=await read(page);
   expect(saved).toEqual({...before,p:{...before.p,trainingGear:{outside:[6],gym:[1,2,3,5,4,8,9,10,13,14,15]}}});

   await context.setOffline(true);
   await page.reload();
   await expect(landing.getByRole('button',{name:'Studio',exact:true})).toHaveAttribute('aria-pressed','true');
   await landing.getByRole('button',{name:'Freies Training',exact:true}).tap();
   const proposal=page.locator('#xp13Proposal'),add=proposal.locator('label select');
   await expect(add.locator('option[value="bb"]')).toHaveCount(1);
   await landing.getByRole('button',{name:'Draußen',exact:true}).tap();
   await expect(add.locator('option[value="br"]')).toHaveCount(1);
   await expect(add.locator('option[value="bb"]')).toHaveCount(0);
   await landing.getByRole('button',{name:'Nur für diese Einheit anpassen',exact:true}).tap();
   await clickCard('Widerstandsbänder');
   await clickCard('Kurzhanteln');
   await dialog.getByRole('button',{name:'Für diese Einheit übernehmen'}).tap();
   await expect(add.locator('option[value="br"]')).toHaveCount(0);
   await expect(add.locator('option[value="bp"]')).toHaveCount(1);
   expect(await read(page)).toEqual(saved);

   await add.selectOption('bp');
   await expect(proposal.getByRole('combobox',{name:'Übung 1 austauschen'})).toBeEnabled();
   await proposal.getByRole('button',{name:'Training starten',exact:true}).tap();
   await expect.poll(async()=>(await read(page)).trainingDraft?.setting).toEqual({place:'outside',equipment:[1]});
   const recorded=await read(page);
   expect(recorded.p).toEqual(saved.p);
   expect(recorded.trainingDraft.items.map(item=>item.id)).toEqual(['bp']);

   await page.reload();
   await expect(landing.getByRole('button',{name:'Training fortsetzen'})).toBeVisible();
   await expect(landing.getByRole('button',{name:'Studio',exact:true})).toBeDisabled();
   await expect(landing.getByRole('button',{name:'Draußen',exact:true})).toHaveAttribute('aria-pressed','true');
   await expect(landing.getByRole('button',{name:'Nur für diese Einheit anpassen'})).toHaveCount(0);
   expect(await read(page)).toEqual(recorded);
  });
 });
}

test('30A rejects a stale equipment edit when another tab starts an active workout',async({page,context})=>{
 await page.goto('/');
 await page.waitForFunction(()=>xpIDBReady);
 await page.evaluate(async()=>{
  Object.assign(state.p,{weight:80,height:180,age:40,sex:'m',goals:[6],place:'home',trainingGear:{home:[1]}});
  if(!await save('replace'))throw Error(xpALastError);
 });
 await page.goto('/?bereich=training');
 const landing=page.locator('#xpPremiumTraining');
 await landing.getByRole('button',{name:'Ausstattung ändern',exact:true}).click();
 await page.locator('.training-gear-sheet').getByText('Langhantel',{exact:true}).click();
 // Leave the equipment dialog stale so the canonical transaction, not the UI, must protect the draft.
 await page.evaluate(()=>{xpIDBSynchronize=async()=>{};});
 const other=await context.newPage();
 await other.goto('/?bereich=training');
 await other.locator('#xpPremiumTraining [data-plan-start]').click();
 await expect.poll(async()=>(await read(other)).trainingDraft?.setting).toEqual({place:'home',equipment:[1]});
 const expected=await read(other);

 const dialog=page.locator('.training-gear-sheet');
 await dialog.getByRole('button',{name:'Speichern',exact:true}).click();
 await expect(dialog.getByRole('status')).toContainText('Speichern nicht möglich');
 expect(await read(page)).toEqual(expected);
 expect(await page.evaluate(()=>xpABlocked)).toBe(false);
});
