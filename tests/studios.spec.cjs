const {test,expect}=require('@playwright/test');
test('Data Vault exports real records, validates a preview and writes only on confirmation',async({page})=>{
 await page.goto('/?bereich=vault');
 const vault=page.locator('fitlab-studio');
 await expect(vault.getByRole('heading',{name:/Data Vault/})).toBeVisible();
 const before=await page.evaluate(()=>xpIDBRead());
 const downloading=page.waitForEvent('download');
 await vault.getByRole('button',{name:'JSON exportieren'}).click();
 expect((await downloading).suggestedFilename()).toMatch(/backup\.json$/);
 const file=vault.locator('#file');
 await file.setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{}')});
 await expect(vault.locator('#restore')).toBeDisabled();
 const candidate={...before,waterGoal:2800};
 await file.setInputFiles({name:'valid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(candidate))});
 await expect(vault.locator('#filestatus')).toContainText('Geprüft: valid.json');
 expect(await page.evaluate(()=>xpIDBRead())).toEqual(before);
 await vault.locator('#confirm').check();
 await vault.locator('#restore').click();
 await expect(vault.locator('#restorestatus')).toContainText('Sicherung gespeichert');
 expect((await page.evaluate(()=>xpIDBRead())).waterGoal).toBe(2800);
});

test('Settings and Personal Identity bind original forms and preserve the White Label configuration',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('flx161:'+encodeURIComponent(location.origin+'/|')+':fitlab-experience-brand-v1',JSON.stringify({name:'Original retained'})));
 await page.goto('/?bereich=settings');
 const view=page.locator('fitlab-studio');
 await view.locator('[data-name]').fill('Kim');
 await view.locator('[data-name]').press('Tab');
 await expect(view.locator('#status')).toHaveText('Name gespeichert.');
 await view.getByRole('radio',{name:'Dunkel'}).check();
 await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 await view.locator('[data-route=identity]').click();
 await view.getByLabel('Gewicht (kg)',{exact:true}).fill('81');
 await view.getByLabel('Größe (cm)',{exact:true}).fill('179');
 await view.getByLabel('Alter (Jahre)').fill('40');
 await view.getByLabel('Geschlecht für die Kalorienberechnung').selectOption('m');
 await view.getByRole('radio',{name:'Weiblich',exact:true}).check();
 await view.getByRole('button',{name:'Profil prüfen & speichern'}).click();
 await expect(view.locator('#status')).toHaveText('Profil gespeichert.');
 expect(await page.evaluate(async()=>[(await xpIDBRead()).p.sex,xpPrefs.avatar,brand.name])).toEqual(['m','f','FITNESS LAB']);
 expect(await page.evaluate(()=>fitStore161.getItem('fitlab-experience-brand-v1'))).toContain('Original retained');
 await page.locator('#studioChrome .studio-back').click();
 await expect(view.getByRole('heading',{name:/Settings Studio/})).toBeVisible();
 await page.goto('/?ansicht=klassisch');
 await page.evaluate(()=>tab('profile'));
 await expect(page.locator('.xpEvoBrandGroup')).toBeHidden();
 await expect(page.locator('#brandPanel button')).toHaveCount(0);
});

test('Progress Studio displays real measurements and no synthetic values',async({page})=>{
 await page.goto('/?pilot=architecture&bereich=progress');
 const view=page.locator('fitlab-studio');
 await expect(view.getByRole('heading',{name:/Progress Studio/})).toBeVisible();
 await expect(view.locator('#content')).toContainText('Noch keine Messwerte');
 await page.evaluate(async()=>{
  const d=dateKey(),check=Object.fromEntries(coachFields.map(([key])=>[key,null]));
  coachData().days[d]={...check,weight:83,complete:false};await save();
 });
 await view.getByRole('button',{name:'Gesamt'}).click();
 await expect(view.locator('#content')).toContainText('83,0 kg');
 await view.getByRole('button',{name:'Ernährung',exact:true}).click();
 await expect(view.locator('#content')).toContainText('Keine vollständig erfassten Ernährungstage');
});

test('Data Vault rejects an outdated checked import after another tab commits',async({page,context})=>{
 await page.goto('/?bereich=vault');
 const vault=page.locator('fitlab-studio');
 await expect(vault.locator('#file')).toBeVisible();
 const backup=await page.evaluate(()=>xpIDBRead());
 await vault.locator('#file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...backup,waterGoal:2800}))});
 await vault.locator('#confirm').check();
 const other=await context.newPage();
 try{
  await other.goto('/');
  await other.waitForFunction(()=>xpIDBReady);
  await other.evaluate(async()=>{state.waterGoal=3000;await save();});
  await expect.poll(()=>page.evaluate(()=>state.waterGoal)).toBe(3000);
  await vault.locator('#restore').click();
  await expect(vault.locator('#restorestatus')).toContainText('seit Beginn des Imports geändert');
  expect((await page.evaluate(()=>xpIDBRead())).waterGoal).toBe(3000);
 }finally{await other.close();}
});

test('Recovery reference stores a real check-in and reports the existing training protection',async({page})=>{
 await page.goto('/?pilot=architecture&bereich=recovery');
 const view=page.locator('fitlab-studio');
 await expect(view.locator('#rEnergy')).toHaveText('–');
 await view.locator('#sleep').fill('4.5');
 await view.locator('#energy').getByRole('button',{name:'1',exact:true}).click();
 await view.locator('#sore').getByRole('button',{name:'4',exact:true}).click();
 await view.getByRole('button',{name:'Check-in auswerten'}).click();
 await expect(view.locator('#notice')).toHaveText('Check-in gespeichert.');
 expect(await page.evaluate(async()=>{const data=await xpIDBRead();return [data.coach.days[dateKey()].sleep,data.coach.days[dateKey()].energy,data.coach.days[dateKey()].soreness,xpSafetyDecision().training.locked]})).toEqual([4.5,1,4,true]);
});

test('Settings Studio persists cockpit selection and order after reload',async({page})=>{
 await page.goto('/?bereich=settings');
 const studio=page.locator('fitlab-studio');
 await studio.locator('[data-cockpit]').click();
 await studio.getByLabel('Protein',{exact:true}).check();
 await studio.getByRole('button',{name:'Protein nach oben'}).click();
 const saved=await page.evaluate(()=>JSON.parse(fitStore161.getItem(xpKey)).tiles);
 expect(saved).toEqual(['nutrition','training','water','protein','coach']);
 await page.reload();
 await studio.locator('[data-cockpit]').click();
 await expect(studio.getByLabel('Protein',{exact:true})).toBeChecked();
 await expect(studio.locator('#cockpit-options label').nth(3)).toHaveText(' Protein');
});

test('Regular routes connect settings, goal planning, onboarding and the food diary',async({page})=>{
 await page.goto('/?bereich=settings');
 const studio=page.locator('fitlab-studio');
 await studio.getByRole('button',{name:'Persönliches Ziel prüfen'}).click();
 await expect(page.locator('fitlab-goal')).toBeVisible();
 await page.goto('/');
 await page.getByRole('button',{name:/Profil einrichten/}).first().click();
 await expect(studio.locator('form')).toBeVisible();
 await page.goto('/?bereich=progress');
 await expect(studio.getByRole('heading',{name:/Progress Studio/})).toBeVisible();
 await page.evaluate(()=>tab('nutrition'));
 await expect(page.locator('fitlab-food-studio')).toBeVisible();
});

test('Recovery Studio opens existing coach details and preserves the active training protection',async({page})=>{
 await page.goto('/?bereich=recovery');
 const studio=page.locator('fitlab-studio');
 await studio.locator('#sleep').fill('4.5');
 await studio.locator('#energy').getByRole('button',{name:'1',exact:true}).click();
 await studio.locator('#sore').getByRole('button',{name:'4',exact:true}).click();
 await studio.getByRole('button',{name:'Check-in auswerten'}).click();
 await expect(studio.locator('#notice')).toHaveText('Check-in gespeichert.');
 const snapshot=()=>page.evaluate(async()=>({record:await xpIDBRead(),advice:xp15Advice(),locked:xpSafetyDecision().training.locked}));
 const before=await snapshot();
 expect(before.locked).toBe(true);
 await studio.getByRole('button',{name:'Coach-Details öffnen'}).click();
 const coach=page.locator('#adaptivecoach');
 await expect(coach).toBeVisible();
 await expect(coach.getByRole('heading',{name:'Dein adaptiver Coach'})).toBeFocused();
 await expect(coach.locator('#coachstatus')).toContainText('Erholung priorisieren');
 expect(await snapshot()).toEqual(before);
});

for(const width of [320,390])test('Recovery Studio 23B.1 visual at '+width+'px',async({page},info)=>{
 await page.setViewportSize({width,height:width===320?568:844});
 await page.goto('/?bereich=recovery');
 const studio=page.locator('fitlab-studio');
 const dock=page.locator('#studioChrome nav');
 await expect(studio.getByRole('heading',{name:'Deine Erholung.'})).toBeVisible();
 await expect(dock.locator('[data-studio=recovery]')).toHaveAttribute('aria-current','page');
 await expect(studio.locator('#edit')).toBeInViewport({ratio:1});
 await expect(studio.locator('#sleepSummary')).toContainText('noch keine Schlafdauer');
 await expect(studio.locator('.scene')).toHaveCSS('position','fixed');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
 const shot=name=>page.screenshot({path:info.outputPath(name+'-'+width+'.jpg'),type:'jpeg',quality:85,animations:'disabled'});
 await shot('start');
 await studio.locator('#edit').click();
 await expect(studio.locator('#sleep')).toBeFocused();
 await studio.locator('#sleep').fill('7.5');
 await studio.locator('#energy button').nth(3).click();
 await studio.locator('#sore button').nth(1).click();
 await studio.locator('#save').click();
 await expect(studio.locator('#notice')).toHaveText('Check-in gespeichert.');
 await studio.getByText('Erholungshistorie',{exact:true}).click();
 await expect(studio.locator('#history')).toContainText('Schlaf 7,5 h · Energie 4/5 · Muskelkater 1/4');
 await studio.getByRole('heading',{name:'Muskelregeneration'}).evaluate(el=>el.parentElement.scrollIntoView());
 await expect(dock).toBeInViewport({ratio:1});
 await shot('verlauf');
});

test('Recovery check-in survives cancelled coach navigation and reload after saving',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto('/?bereich=recovery');
 const studio=page.locator('fitlab-studio');
 const openCoach=studio.getByRole('button',{name:'Coach-Details öffnen'});
 const sleep=studio.locator('#sleep');
 await sleep.fill('6.5');
 await openCoach.click();
 const confirm=page.getByRole('dialog',{name:'Ansicht verlassen?'});
 await expect(confirm).toBeVisible({timeout:2000});
 await confirm.getByRole('button',{name:'Abbrechen'}).click();
 await expect(sleep).toHaveValue('6.5');
 await studio.locator('#save').click();
 await expect(studio.locator('#notice')).toContainText('alle drei Werte');
 expect(await page.evaluate(async()=>(await xpIDBRead())?.coach?.days?.[dateKey()]??null)).toBeNull();
 await studio.locator('#energy button').nth(3).click();
 await studio.locator('#sore button').first().click();
 await studio.locator('#save').click();
 await expect(studio.locator('#notice')).toHaveText('Check-in gespeichert.');
 await page.reload();
 await expect(studio.locator('#sleepSummary')).toContainText('6,5 Stunden');
 await expect(studio.locator('#muscle')).toContainText('0 von 4');
 await expect(studio.locator('#energy [aria-pressed=true]')).toHaveText('4');
 await openCoach.click();
 await expect(page.locator('#adaptivecoach')).toBeVisible();
 await page.locator('#studioChrome .studio-back').click();
 await studio.getByText('Erholungshistorie',{exact:true}).click();
 await expect(studio.locator('#history p')).toHaveCount(1);
 await expect(studio.locator('#history')).toContainText('Schlaf 6,5 h · Energie 4/5 · Muskelkater 0/4');
 await sleep.fill('2');
 await openCoach.click();
 await confirm.getByRole('button',{name:'Ansicht wechseln'}).click();
 await expect(page.locator('#adaptivecoach')).toBeVisible();
 await page.locator('#studioChrome .studio-back').click();
 await expect(sleep).toHaveValue('6.5');
});

test.describe('Recovery 24B.2',()=>{
 test.use({timezoneId:'Europe/Berlin'});
 for(const transition of ['midnight','pageshow','visibilitychange']){
  test('keeps the original check-in date across '+transition,async({page})=>{
   await page.clock.install({time:new Date('2026-12-05T23:59:00+01:00')});
   await page.goto('/?bereich=recovery');
   const studio=page.locator('fitlab-studio');
   await expect(studio.locator('#sleep')).toBeVisible();
   const origin='2026-12-05',next=transition==='midnight'?'2026-12-06':'2026-12-08';
   const read=()=>page.evaluate(async()=>(await xpIDBRead()).coach.days);
   await page.evaluate(async({origin,next})=>{
    const base={weight:78,waist:null,fat:null,sleep:7,energy:3,soreness:1,complete:false};
    Object.assign(coachData().days,{[origin]:base,[next]:{...base,weight:79,sleep:4,energy:1,soreness:4}});
    await save();
   },{origin,next});
   await page.reload();
   await expect(studio.locator('#sleep')).toHaveValue('7');
   const before=await read();
   await studio.locator('#sleep').fill('8.5');
   await studio.locator('#energy button').last().click();
   await studio.locator('#sore button').first().click();
   if(transition==='midnight')await page.clock.fastForward('02:00');
   else{
    await page.clock.setSystemTime(new Date(next+'T07:00:00+01:00'));
    await page.evaluate(type=>(type==='pageshow'?window:document).dispatchEvent(new Event(type)),transition);
   }
   expect(await page.evaluate(()=>dateKey())).toBe(next);
   expect(await read()).toEqual(before);
   await expect(studio.locator('#checkin h2')).toContainText('05.12.2026');
   await expect(studio.locator('#rSleep')).toHaveText('4 h');
   await expect(studio.locator('#sleep')).toHaveValue('8.5');
   await studio.locator('#save').click();
   await expect(studio.locator('#notice')).toContainText('gespeichert');
   const after=await read();
   expect(after[next]).toEqual(before[next]);
   expect(after[origin]).toMatchObject({...before[origin],sleep:8.5,energy:5,soreness:0});
   await expect(studio.locator('#sleep')).toHaveValue('4');
   await page.reload();
   await expect(studio.locator('#sleep')).toHaveValue('4');
   expect(await read()).toEqual(after);
   await page.clock.setSystemTime(new Date('2026-12-10T08:00:00+01:00'));
   await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
   await expect(studio.locator('#sleep')).toHaveValue('');
   await expect(studio.locator('#rSleep')).toHaveText('–');
   expect(await read()).toEqual(after);
  });
 }
});
