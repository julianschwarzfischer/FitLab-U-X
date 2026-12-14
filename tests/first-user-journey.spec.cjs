const {test,expect}=require('@playwright/test');

const identity=page=>page.locator('fitlab-studio[data-route=identity]');
const profileRecord=page=>page.evaluate(()=>xpIDBRead());
const saveButton=view=>view.getByRole('button',{name:'Profil prüfen & speichern',exact:true});
const milestone=view=>view.getByRole('heading',{name:'Dein Weg beginnt jetzt.'});
const locations=view=>view.getByRole('group',{name:'Trainingsumgebung'});
const format=value=>value.toLocaleString('de-DE',{maximumFractionDigits:2});

for(const viewport of [{width:320,height:568},{width:390,height:844}]){
 test.describe('29D First User Journey at '+viewport.width+' px',()=>{
  test.use({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1});

  test('resumes multiple locations offline and shows the milestone only after a committed first profile',async({page,context})=>{
   const cdp=await context.newCDPSession(page);
   await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:47,bottom:34}});
   await page.goto('/');
   await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
   await page.reload();
   await page.waitForFunction(()=>navigator.serviceWorker.controller&&xpIDBReady);
   const empty=await profileRecord(page);
   const view=identity(page);
   await page.getByRole('button',{name:'Meine Reise starten',exact:true}).tap();
   await expect(locations(view).locator('input:checked')).toHaveCount(0);
   await expect(view.locator('#calorie-target')).toContainText('kein berechnetes Kalorienziel');
   await expect(view.locator('#delta')).toHaveText('Standard · keine manuelle Anpassung');
   await expect(milestone(view)).toHaveCount(0);
   await locations(view).getByText('Zuhause',{exact:true}).tap();
   await locations(view).getByText('Draußen',{exact:true}).tap();
   await view.getByLabel('Gewicht (kg)',{exact:true}).fill('84');
   await expect.poll(()=>page.evaluate(()=>xpReadSetupDraft()?.values.trainingEnvironments)).toEqual(['home','outside']);
   expect(await profileRecord(page)).toEqual(empty);

   await context.setOffline(true);
   await page.reload();
   await page.getByRole('button',{name:'Einrichtung fortsetzen',exact:true}).tap();
   await expect(locations(view).getByRole('checkbox',{name:'Zuhause',exact:true})).toBeChecked();
   await expect(locations(view).getByRole('checkbox',{name:'Draußen',exact:true})).toBeChecked();
   await expect(locations(view).getByRole('checkbox',{name:'Studio',exact:true})).not.toBeChecked();
   await expect(view.getByLabel('Gewicht (kg)',{exact:true})).toHaveValue('84');
   await view.getByLabel('Größe (cm)',{exact:true}).fill('178');
   await view.getByLabel('Alter (Jahre)',{exact:true}).fill('39');
   await view.locator('#body select').selectOption('f');
   await view.getByText('Muskelaufbau',{exact:true}).tap();
   await page.evaluate(()=>{
    window.saved29D=save;
    save=async()=>false;
   });
   await saveButton(view).tap();
   await expect(view.locator('#status')).toHaveText('Änderung konnte nicht gespeichert werden.');
   await expect(milestone(view)).toHaveCount(0);
   expect(await profileRecord(page)).toEqual(empty);

   await page.evaluate(()=>{save=window.saved29D;});
   await saveButton(view).tap();
   await expect(milestone(view)).toBeFocused();
   const saved=await profileRecord(page);
   expect(saved.p).toMatchObject({weight:84,height:178,age:39,sex:'f',goals:[2],place:empty.p.place,
    kind:empty.p.kind,equipment:empty.p.equipment,trainingEnvironments:['home','outside']});
   expect({...saved,p:empty.p}).toEqual(empty);
   expect(await page.evaluate(()=>xpReadSetupDraft())).toBeNull();
   const next=view.getByRole('button',{name:'Zum Cockpit',exact:true});
   const box=await next.boundingBox();
   expect(box.width).toBeLessThanOrEqual(viewport.width);
   expect(box.height).toBeGreaterThanOrEqual(44);
   expect(box.y+box.height).toBeLessThanOrEqual(await page.locator('#studioChrome nav').evaluate(nav=>nav.getBoundingClientRect().top));
   await next.tap();
   await expect(page.locator('fitlab-personal-dashboard').getByRole('heading',{name:'Alles im Cockpit.'})).toBeFocused();

   const restarted=await context.newPage();
   await page.close();
   await restarted.goto('/');
   await expect(restarted.locator('fitlab-personal-dashboard')).toBeVisible();
   await expect(milestone(identity(restarted))).toHaveCount(0);
   await expect(restarted.getByRole('button',{name:'Einrichtung fortsetzen',exact:true})).toHaveCount(0);
   expect(await profileRecord(restarted)).toEqual(saved);
  });

  test('keeps the existing training configuration and labels saved calories, manual offsets and safety holds',async({page})=>{
   await page.goto('/');
   await page.waitForFunction(()=>xpIDBReady);
   const before=await page.evaluate(async()=>{
    Object.assign(state.p,{weight:84,height:178,age:39,sex:'f',goals:[6],place:'gym',kind:'strength',
     equipment:[1],trainingGear:{gym:[2],home:[1]},adjust:-425});
    state.water[dateKey()]=250;
    if(!await save('replace'))throw Error('Testprofil konnte nicht gespeichert werden');
    return {record:await xpIDBRead(),plan:makePlan(state.p),target:calc(state.p).k};
   });
   await page.goto('/?bereich=identity');
   const view=identity(page);
   const label='Berechnetes Tagesziel für dein gespeichertes Profil · ';
   await expect(locations(view).getByRole('checkbox',{name:'Studio',exact:true})).toBeChecked();
   await expect(view.getByLabel('Trainingsschwerpunkt')).toHaveValue('strength');
   await expect(view.locator('#delta')).toHaveText('Manuell · -425 kcal pro Tag');
   await expect(view.locator('#calorie-target')).toHaveText(label+format(before.target)+' kcal pro Tag');
   await expect(view.getByRole('button',{name:'Empfehlung wiederherstellen'})).toHaveCount(0);
   await saveButton(view).tap();
   await expect(view.locator('#status')).toHaveText('Profil gespeichert.');
   expect(await profileRecord(page)).toEqual(before.record);

   await locations(view).getByText('Zuhause',{exact:true}).tap();
   await locations(view).getByText('Draußen',{exact:true}).tap();
   await saveButton(view).tap();
   await expect.poll(async()=>(await profileRecord(page)).p.trainingEnvironments).toEqual(['home','gym','outside']);
   const saved=await profileRecord(page);
   expect(saved).toEqual({...before.record,p:{...before.record.p,trainingEnvironments:['home','gym','outside']}});
   expect(await page.evaluate(()=>makePlan(state.p))).toEqual(before.plan);
   await expect(milestone(view)).toHaveCount(0);

   await view.getByRole('button',{name:'Auf Standard zurücksetzen'}).tap();
   await expect(view.locator('#delta')).toHaveText('Standard · keine manuelle Anpassung');
   await expect(view.locator('#calorie-target')).toHaveText(label+format(before.target)+' kcal pro Tag');
   await saveButton(view).tap();
   await expect.poll(async()=>(await profileRecord(page)).p.adjust).toBe(0);
   const recalculated=await page.evaluate(()=>calc(state.p).k);
   await expect(view.locator('#calorie-target')).toHaveText(label+format(recalculated)+' kcal pro Tag');
   await view.getByText('Schwangerschaft, Stillzeit oder Erkrankung / Essstörung mit individuellem Ernährungsbedarf',{exact:true}).tap();
   await saveButton(view).tap();
   await expect(view.locator('#calorie-target')).toContainText('kein berechnetes Kalorienziel');
   expect(await page.evaluate(()=>xpSafetyDecision().training.locked)).toBe(true);
   await expect(milestone(view)).toHaveCount(0);
  });
 });
}
