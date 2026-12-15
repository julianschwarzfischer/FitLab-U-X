const { test, expect } = require('@playwright/test');
const {syntheticReviewedRecipes,confirmNutrition}=require('./nutrition-fixture.cjs');

// All tests use a fresh browser context and entirely synthetic fitness records.
// Give returning-user scenarios an isolated, valid synthetic profile. Keep the
// genuinely empty browser scenario independent so a boot regression stays visible.
async function ready(page,sex='m',classic=true) {
  if(classic)await page.addInitScript(()=>{
    if(location.pathname!=='/')return;
    const url=new URL(location.href);
    url.searchParams.set('ansicht','klassisch');
    window.history.replaceState(null,'',url);
  });
  await page.route('**/__test_setup__', route => route.fulfill({contentType:'text/html', body:'<!doctype html>'}));
  await page.goto('/__test_setup__');
  await page.evaluate(sex => {
    const key='flx161:'+encodeURIComponent(location.origin+'/|')+':fitnesslab-experience-v1';
    if (localStorage.getItem(key) !== null) return;
    const p={goals:[0],priority:'auto',weight:80,height:180,age:40,sex,bodyfat:'',waist:'',
      activity:'1.25',sleep:'7.5',experience:'beginner',place:'home',kind:'mix',days:4,minutes:60,
      intensity:'5',equipment:[],extra:'',limits:'',restricted:false,adjust:0};
    localStorage.setItem(key,JSON.stringify({p,log:{},favorites:[],water:{},recipes:[],waterGoal:2500}));
  },sex);
  await page.goto('/');
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0, {timeout: 20000});
  await expect(page.locator('#appVersion')).not.toBeEmpty();
}
async function canonical(page) {
  return page.evaluate(async () => await xpIDBRead());
}
async function addMeal(page, label, grams) {
  await page.evaluate(()=>tab('nutrition'));
  await page.getByRole('button',{name:/Selbst eintragen/}).click();
  await page.locator('#foodname').fill(label);
  await page.locator('#fk').fill('172');
  await page.locator('#fp').fill('10');
  await page.locator('#fc').fill('24');
  await page.locator('#ff').fill('4');
  await page.locator('#grams').fill(String(grams));
  // Do not accept a stale success banner left by the preceding action.
  // One confirmed operation must appear exactly once in authoritative IndexedDB.
  await page.locator('#add').click();
  await expectMealSaved(page,label,grams);
}
async function expectMealSaved(page,label,grams) {
  await expect.poll(async()=>page.evaluate(async({label,grams})=>{
    const record=await xpIDBRead();
    const rows=Object.values(record?.log||{}).flat().filter(x=>x.n===label);
    return rows.length===1&&Number(rows[0].g)===grams&&!!rows[0]._fid;
  },{label,grams}),{timeout:20000,message:`Committed meal ${label} must be durable`}).toBe(true);
  await expect(page.locator('#xpNextSaveStatus')).toContainText('Gespeichert', {timeout:20000});
}
async function seedLegacy(page, record) {
  // Deliberately reset ONLY an isolated synthetic test database, never user data.
  await page.evaluate(async (record) => {
    const dbName=xpIDBName;
    const key=xp161Namespace+xpAKey;
    xpIDBDatabase?.close();
    await new Promise((resolve,reject)=>{
      const req=indexedDB.deleteDatabase(dbName);
      req.onsuccess=resolve;
      req.onerror=()=>reject(req.error);
      req.onblocked=()=>reject(Error('Isolated test database blocked'));
    });
    localStorage.setItem(key, typeof record==='string'?record:JSON.stringify(record));
  }, record);
}

test('new installation opens with empty storage', async ({page})=>{
  await page.goto('/');
  const overlay=page.locator('#xpIDBBootOverlay');
  await expect(overlay).toHaveCount(0);
  const first=await canonical(page);
  expect(first.p).toMatchObject({age:'',height:'',weight:'',goals:[]});
  await expect(page.getByRole('heading',{name:'Willkommen'})).toBeVisible();
  await page.reload();
  await expect(overlay).toHaveCount(0);
  expect(await canonical(page)).toEqual(first);
});

test('atomic parallel meal writes remain durable', async ({browser}) => {
  const context=await browser.newContext();
  const a=await context.newPage();
  await ready(a);
  const b=await context.newPage();
  await ready(b);
  const confirmed=[];
  for(let i=0;i<12;i++) {
    const labelA=`E2E-${i}-A`, labelB=`E2E-${i}-B`;
    await Promise.all([addMeal(a,labelA,101+i),addMeal(b,labelB,201+i)]);
    await Promise.all([a.reload(),b.reload()]);
    await Promise.all([expect(a.locator('#xpIDBBootOverlay')).toHaveCount(0),expect(b.locator('#xpIDBBootOverlay')).toHaveCount(0)]);
    const data=await canonical(a);
    const remote=await canonical(b);
    expect(remote,`Both tabs must read the same committed record after round ${i}`).toEqual(data);
    const entries=Object.values(data.log).flat();
    confirmed.push([labelA,101+i],[labelB,201+i]);
    for(const [name,g] of confirmed) {
      const matches=entries.filter(x=>x.n===name);
      expect(matches,`${name} missing or duplicated after confirmed save`).toHaveLength(1);
      expect(Number(matches[0].g)).toBe(g);
      expect(matches[0]._fid).toBeTruthy();
    }
  }
  await context.close();
});

test('previously committed IndexedDB opens despite invalid legacy object', async ({page})=>{
  await ready(page);
  await addMeal(page,'IDB-CONFIRMED',135);
  const initial=await canonical(page);
  await page.evaluate(()=>localStorage.setItem(xp161Namespace+xpAKey,'{}'));
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
  const restored=await canonical(page);
  expect(restored).toEqual(initial);
});

test('confirmed database still boots when legacy object is empty and avatar preference is unset', async ({page})=>{
  await ready(page);
  await addMeal(page,'BOOT-KEEP',113);
  const before=await canonical(page);
  await page.evaluate(()=>{
    localStorage.setItem(xp161Namespace+xpAKey,'{}');
    fitStore161.removeItem(xpKey);
  });
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
  expect(await canonical(page)).toEqual(before);
});

test('first start migrates a complete legacy export including active training', async ({page})=>{
  await ready(page);
  await addMeal(page,'LEGACY-MEAL',125);
  const fixture=await page.evaluate(async()=>{
    const data=await xpIDBRead();
    const day=dateKey();
    data.water[day]=250;
    data.trainingDraft={key:'legacy-test',date:day,day:0,type:'mobility',started:Date.now(),items:[{id:exs[0][0],sets:[{reps:17,weight:0,done:true}]}]};
    return data;
  });
  await seedLegacy(page,fixture);
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
  const migrated=await canonical(page);
  expect(migrated.log).toEqual(fixture.log);
  expect(migrated.water).toEqual(fixture.water);
  expect(migrated.trainingDraft).toEqual(fixture.trainingDraft);
  expect(migrated.p).toEqual(fixture.p);
});

// Real code-to-code migration: QA 5 writes using its own actual localStorage
// persistence; the same origin/path then reloads the new IndexedDB implementation.
// Blocking service workers isolates application migration from worker update caching.
test('real QA5 application automatically migrates into current IndexedDB', async ({browser})=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const oldHtml=fs.readFileSync(path.join(__dirname,'fixtures','qa5.html'),'utf8');
  const sha=require('node:crypto').createHash('sha256').update(oldHtml).digest('hex');
  expect(sha,'QA5 source fixture must be immutable').toBe('18f1bec5802b82b44b531cd182d70c993006b26640639202d357ae6067e79c70');
  const context=await browser.newContext({serviceWorkers:'block'});
  const page=await context.newPage();
  const root=new URL('/',test.info().project.use.baseURL).href;
  const oldRoute=async route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:oldHtml});
  await page.route(root,oldRoute);
  await page.goto(root);
  await expect(page.locator('#appVersion')).toContainText('QA 5');
  const saved=await page.evaluate(async()=>{
    state.p.age=41;state.p.weight=80;state.p.height=180;state.p.days=5;state.p.minutes=60;state.p.sex='m';
    const day=dateKey();
    state.log[day]=[{_fid:'fl2-qa5-real-migration-001',n:'QA5 Original Mahlzeit',g:125,k:172,p:10,c:24,f:4,meal:'Frühstück',source:'Eigene Angabe',fiber:null}];
    state.water[day]=250;
    // An actual QA5 app writes all of these modules through its legacy save().
    // Exercise and draft objects conform to the original QA5 schema.
    const example={id:exs[0][0],sets:[{reps:17,weight:0,done:true}]};
    state.trainingDraft={key:'qa5-migration-open',date:day,day:0,type:'mobility',started:Date.now(),items:[example]};
    state.trainingHistory=[{date:day,type:'mobility',minutes:19,items:[example]}];
    state.coach={days:{[day]:{weight:80,waist:null,fat:null,sleep:8,energy:4,soreness:0,complete:true}}};
    if(!validBackup(state))throw Error('QA5 synthetic fixture must pass the ORIGINAL app backup validator');
    const ok=await save();
    if(!ok)throw Error('QA5 localStorage commit failed');
    const original=JSON.parse(fitStore161.getItem(xpAKey));
    if(!original.log[day]?.some(x=>x.n==='QA5 Original Mahlzeit'))throw Error('QA5 source data missing');
    return original;
  });
  // Verify the old file actually wrote the source rather than using the new implementation.
  const legacy=await page.evaluate(()=>JSON.parse(fitStore161.getItem(xpAKey)));
  expect(legacy).toEqual(saved);
  await page.unroute(root,oldRoute);
  await page.reload();
  await expect(page.locator('#appVersion')).toHaveText('EXP 1.6.2 EVOLUTION 4.0 · PWA 10');
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
  const migrated=await canonical(page);
  expect(migrated.p.age).toBe(41);
  expect(migrated.p.days).toBe(5);
  expect(migrated.log).toEqual(saved.log);
  expect(migrated.water).toEqual(saved.water);
  expect(migrated.trainingDraft).toEqual(saved.trainingDraft);
  expect(migrated.trainingHistory).toEqual(saved.trainingHistory);
  expect(migrated.coach).toEqual(saved.coach);
  const after=await page.evaluate(()=>JSON.parse(fitStore161.getItem(xpAKey)));
  expect(after).toEqual(saved); // Migration must not alter the old backup in localStorage.
  await context.close();
});

test('malformed legacy does not silently create or replace a database', async ({page})=>{
  await ready(page);
  await seedLegacy(page,'{not-json');
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveAttribute('role','alert',{timeout:20000});
  await expect(page.locator('#xpIDBBootOverlay')).toContainText('keine Daten', {ignoreCase:true});
  expect(await canonical(page)).toBeNull();
  expect(await page.evaluate(()=>fitStore161.getItem(xpAKey))).toBe('{not-json');
});

for(const width of [320,375,390,430]){
  test(`mobile layout ${width}px does not horizontally overflow`,async({browser})=>{
    const context=await browser.newContext({viewport:{width,height:800},isMobile:true,deviceScaleFactor:2,hasTouch:true});
    const page=await context.newPage();await ready(page);
    for(const [name, label] of [
      ['today','Heute'],['nutrition','Ernährung'],['training','Training'],
      ['progress','Fortschritt'],['profile','Profil']
    ]){
      await page.getByRole('navigation').getByRole('button',{name:label,exact:true}).click();
      const metrics=await page.evaluate(()=>{
        const {scrollWidth,clientWidth}=document.documentElement;
        const overflowing=[...document.querySelectorAll('body *')].flatMap(element=>{
          const {left,right,width}=element.getBoundingClientRect();
          if(!width||(left>=-1&&right<=clientWidth+1&&element.scrollWidth<=element.clientWidth+1))return [];
          return [{
            element:element.tagName,
            id:element.id,
            className:element.getAttribute('class'),
            left:Math.round(left),right:Math.round(right),
            scrollWidth:element.scrollWidth,clientWidth:element.clientWidth,
            text:element.textContent.trim().slice(0,70)
          }];
        }).slice(0,25);
        return {scrollWidth,clientWidth,overflowing};
      });
      expect(metrics.scrollWidth,`${name} overflow at ${width}px: ${JSON.stringify(metrics)}`).toBeLessThanOrEqual(metrics.clientWidth);
    }
    await context.close();
  });
}

// UX contract: primary nutrition summary and progressive-disclosure training
// must preserve underlying entries and week navigation.
test('mobile nutrition has a single quick area and a live daily summary',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await context.newPage();await ready(page);
  await addMeal(page,'UX-Beispiel',125);
  const panel=page.locator('#xpEvoDaily');
  await expect(panel).toContainText('UX-Beispiel');
  await expect(page.locator('#nutrition #xpCQuick')).toHaveCount(1);
  await expect(page.locator('#nutrition #xpNutrition')).toBeHidden();
  await page.evaluate(()=>{state.water[dateKey()]=250;render()});
  await expect(panel).toContainText('0,25 l');
  const dimensions=await page.evaluate(()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth}));
  expect(dimensions.sw).toBeLessThanOrEqual(dimensions.cw+1);
  await context.close();
});

test('active training keeps week selector accessible behind disclosure',async({page})=>{
  await ready(page);
  await page.evaluate(()=>{tab('training');startTraining()});
  await expect.poll(async()=> (await canonical(page))?.trainingDraft?.items?.length).toBeGreaterThan(0);
  const week=page.locator('#trainingout .xpEvoWeekDetails');
  await expect(week).toHaveCount(1);
  await expect(week.locator('.week')).toHaveCount(1);
  await expect(week).not.toHaveAttribute('open');
  await week.locator(':scope > summary').click();
  await expect(week).toHaveAttribute('open');
});

// Real app export/import contract: never mistake a completed download or an
// import notification for preservation of the persisted record.
test('unchanged own backup round-trips after normal profile edit',async({page})=>{
  await ready(page);
  await addMeal(page,'ROUNDTRIP-OWN',145);
  await page.evaluate(()=>tab('profile'));
  await page.locator('details:has(#age) > summary').click();
  await page.locator('#age').fill('41');
  await expect.poll(async()=> (await canonical(page))?.p?.age,{timeout:15000}).toBe(41);
  const durable=await canonical(page);
  await page.locator('details:has(#export) > summary').click();
  const pendingDownload=page.waitForEvent('download');
  await page.locator('#export').click();
  const download=await pendingDownload;
  const content=require('node:fs').readFileSync(await download.path(),'utf8');
  const fromApp=JSON.parse(content);
  expect(fromApp.p.age).toBe(41);
  expect(fromApp.log).toEqual(durable.log);
  await page.locator('#import').setInputFiles({name:'own-backup.json',mimeType:'application/json',buffer:Buffer.from(content)});
  await page.getByRole('dialog',{name:'Sicherung wiederherstellen'}).getByRole('button',{name:'Sicherung übernehmen'}).click();
  await expect(page.locator('#importstatus')).toContainText('Sicherung erfolgreich',{timeout:20000});
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
  expect(await canonical(page)).toEqual(durable);
});

test('invalid nested backup cannot replace the confirmed IndexedDB record',async({page})=>{
  await ready(page);
  await addMeal(page,'BACKUP-MUST-SURVIVE',146);
  const before=await canonical(page);
  const damaged=structuredClone(before);
  damaged.coach={...(damaged.coach||{}),days:null};

  await page.locator('#import').setInputFiles({name:'damaged-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(damaged))});
  const rejected=page.getByRole('dialog',{name:'Sicherung nicht übernommen'});
  await expect(rejected).toContainText('Der bisherige gespeicherte Stand bleibt erhalten');
  await rejected.getByRole('button',{name:'Schließen'}).click();
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
  expect(await canonical(page)).toEqual(before);
});

const mobileNav = (page, name) => page.getByRole('navigation').getByRole('button', { name, exact: true });

async function enterCheckIn(page) {
  await mobileNav(page, 'Heute').click();
  const focus = page.locator('#xpHome .xp12Focus');
  await expect(focus.getByRole('button')).toHaveCount(1);
  await expect(focus.getByRole('button')).toHaveText('Check-in starten ›');
  await focus.getByRole('button').click();
  await page.locator('#xpSleep').fill('8');
  await page.locator('[data-xp-choice="energy"][data-v="4"]').click();
  await page.locator('[data-xp-choice="soreness"][data-v="0"]').click();
  await page.getByRole('button', { name: 'Check-in speichern', exact: true }).click();
  await expect.poll(async () => (await canonical(page)).coach.days[await page.evaluate(() => dateKey())]?.sleep).toBe(8);
}

async function startPlannedWorkout(page) {
  await mobileNav(page, 'Training').click();
  await page.locator('#trainingout button[data-plan-start]').first().click();
  await expect(page.locator('#trainingout .xpEvoWorkoutHead')).toBeVisible();
  await expect.poll(async () => (await canonical(page))?.trainingDraft?.items?.length).toBeGreaterThan(0);
}

test('daily focus has one check-in action and nutrition reaches saved food, search and tools', async ({page}) => {
  await ready(page);
  await expect(page.locator('#xpHome .xp12Quick')).toHaveCount(0);
  const coach = page.locator('#xpHome .xpEvoCoach');
  await expect(coach).not.toHaveAttribute('open');
  await coach.locator('summary').click();
  await expect(coach).toContainText('Schlaf, Tagesform und Muskelkater');
  await enterCheckIn(page);

  await mobileNav(page, 'Ernährung').click();
  const quick = page.locator('#xpCQuick');
  await quick.getByRole('button', {name:'Lebensmittel suchen'}).click();
  await expect(page.locator('#query')).toBeFocused();
  await expect(quick.getByRole('button', {name:'Barcode',exact:true})).toBeVisible();
  await quick.getByRole('button', {name:'Favoriten',exact:true}).click();
  await expect(page.locator('#nutfavorites')).toHaveAttribute('open');
  await quick.getByRole('button', {name:'Rezepte',exact:true}).click();
  await expect(page.locator('#nutrecipes')).toHaveAttribute('open');
  await addMeal(page, 'Synthetisches Frühstück', 125);

  await page.locator('#xpEvoDaily').getByRole('button', {name:'Zum Tagebuch'}).click();
  await expect(page.locator('#entries')).toBeFocused();
  await expect(page.locator('#entries')).toContainText('Synthetisches Frühstück');
  expect(await page.evaluate(() => totals(dateKey()).k)).toBe(215);
  await page.getByRole('button', {name:'Vortag',exact:true}).click();
  await expect(page.locator('#xpEvoDaily')).toContainText('ausgewählter Tag');
  await expect(page.locator('#entries')).not.toContainText('Synthetisches Frühstück');
  await page.getByRole('button', {name:'Folgetag',exact:true}).click();
  await expect(page.locator('#entries')).toContainText('Synthetisches Frühstück');
});

test('training prioritizes one set, retains timer and technique, and persists a completed workout', async ({page}) => {
  await ready(page);
  await enterCheckIn(page);
  await startPlannedWorkout(page);
  const card = page.locator('#trainingout .workFocus:visible');
  let current = card.locator(':scope > .setline.next63');
  await expect(current).toHaveCount(1);
  await expect(current.getByRole('button')).toHaveText('Satz 1 abschließen');
  const technique = card.locator('summary').filter({hasText:'Technik & Übungsanimation'});
  await technique.click();
  await expect(card.locator('.guide')).toBeVisible();
  await expect(card.getByRole('button',{name:'Animation starten'})).toBeVisible();
  await technique.click();

  await current.locator('input').first().fill('12');
  const weight = current.locator('input').nth(1);
  if(await weight.count())await weight.fill('10');
  await current.getByRole('button').click();
  await expect.poll(async () => (await canonical(page))?.trainingDraft?.items[0].sets[0]?.done).toBe(true);
  await expect(page.locator('#pauseDisplay')).toBeVisible();
  await page.locator('#pauseDisplay').getByRole('button',{name:'Weiter'}).click();
  await expect(page.locator('#pauseDisplay')).toBeHidden();
  await expect(card.locator(':scope > .setline.next63').getByRole('button')).toHaveText('Satz 2 abschließen');

  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await mobileNav(page, 'Training').click();
  await expect(card.locator(':scope > .setline.next63').getByRole('button')).toHaveText('Satz 2 abschließen');
  await expect(card.getByRole('button',{name:'✓ Abgeschlossen · ändern'})).toBeVisible();
  await page.locator('#trainingout .xpEvoFinish > summary').click();
  const duration=page.getByLabel('Tatsächliche Trainingsdauer (Minuten)');
  await expect(duration).toHaveAttribute('inputmode','decimal');
  const finish=page.locator('#trainingout .traincontrols').getByRole('button',{name:'Training speichern'});
  await duration.fill('0');
  await finish.click();
  expect((await canonical(page)).trainingDraft).toBeTruthy();
  await duration.fill('19');
  await finish.click();
  const confirmation=page.getByRole('dialog',{name:'Teilabschluss speichern'});
  await expect(confirmation).toContainText('1 von 8 Sätzen');
  await confirmation.getByRole('button',{name:'Teilabschluss speichern'}).click();
  await expect(page.getByRole('dialog',{name:'Teilweise absolviert'})).toContainText('1/8 Sätze');
  await expect.poll(async () => (await canonical(page))?.trainingHistory?.[0]?.items[0]?.sets[0]?.reps).toBe(12);
  expect((await canonical(page)).trainingHistory[0].minutes).toBe(19);
  expect((await canonical(page)).trainingDraft).toBeFalsy();
});

test('avatar appearance stays separate from profile calculations and brand controls', async ({page}) => {
  await ready(page);
  await mobileNav(page, 'Profil').click();
  const profile = page.locator('#profile');
  const before = await page.evaluate(async () => ({canonical:await xpIDBRead(),targets:calc(state.p)}));
  const button = profile.getByRole('button',{name:'Weibliche Figur'});
  const selectedImage = profile.locator('#xpProfile .xpBody image');
  const original = await selectedImage.getAttribute('href');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed','true');
  await expect(button).toBeFocused();
  expect(await selectedImage.getAttribute('href')).not.toEqual(original);
  expect(await page.evaluate(async () => ({canonical:await xpIDBRead(),targets:calc(state.p)}))).toEqual(before);
  await profile.locator('summary').filter({hasText:'Körperdaten'}).click();
  await expect(profile.getByLabel('Geschlecht für die Kalorienberechnung')).toHaveValue('m');
  await expect(profile.locator('.xpEvoBrandGroup')).toBeHidden();
  await expect(profile.locator('#brandPanel')).toBeHidden();
  await expect(profile.locator('#brandPanel button')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await mobileNav(page, 'Profil').click();
  await expect(button).toHaveAttribute('aria-pressed','true');
});

for(const width of [320,375,390,430]){
  test(`evolution mobile walkthrough and screenshots at ${width}px`,async({browser},testInfo)=>{
    const context=await browser.newContext({viewport:{width,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,reducedMotion:'reduce'});
    const page=await context.newPage();
    await ready(page);
    const screenshot=async(name)=>{
      await page.evaluate(()=>window.scrollTo(0,0));
      const viewport=await page.evaluate(()=>({width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth}));
      expect(viewport.scrollWidth,`${name} at ${width}px`).toBe(viewport.width);
      const path=testInfo.outputPath(`${width}-${name}.png`);
      await page.screenshot({path,animations:'disabled'});
      await testInfo.attach(`${width} px · ${name}`,{path,contentType:'image/png'});
    };

    await screenshot('heute');
    await enterCheckIn(page);
    await addMeal(page,'Synthetische Haferflocken',125);
    await page.locator('#nutform').evaluate(el=>{el.open=false});
    await screenshot('ernaehrung');
    await mobileNav(page,'Profil').click();
    await screenshot('profil');
    await mobileNav(page,'Fortschritt').click();
    await screenshot('fortschritt');
    await startPlannedWorkout(page);
    await screenshot('training');
    if(width===390){
      const technique=page.locator('#trainingout .workFocus:visible summary').filter({hasText:'Technik & Übungsanimation'});
      await technique.click();
      const visual=page.locator('#trainingout .workFocus:visible .visual64').first();
      await expect(visual).toBeVisible();
      const path=testInfo.outputPath('390-uebungstechnik.png');
      await visual.screenshot({path,animations:'disabled'});
      await testInfo.attach('390 px · Übungstechnik',{path,contentType:'image/png'});
    }
    await context.close();
  });
}

test('muscle map supports keyboard selection and the recovery gate protects an open session',async({page})=>{
  await ready(page);
  await enterCheckIn(page);
  await mobileNav(page,'Training').click();
  await page.getByRole('button',{name:'Individuelles Training · Avatar',exact:true}).click();
  const muscles=page.locator('#xpMusclePanel');
  const hotspot=muscles.locator('[data-xp-hotspot]').first();
  await hotspot.focus();
  const key=await hotspot.getAttribute('data-xp-hotspot');
  await hotspot.press('Enter');
  await expect(muscles.locator(`[data-xp-list="${key}"]`)).toHaveAttribute('aria-pressed','true');
  await muscles.getByRole('button',{name:'Rückseite'}).click();
  await expect(muscles.getByRole('button',{name:'Rückseite'})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Muskelwahl schließen'}).click();
  await startPlannedWorkout(page);
  const draft=(await canonical(page)).trainingDraft;
  await mobileNav(page,'Heute').click();
  await page.locator('#xpHome .xpEvoCheck').click();
  await page.locator('#xpSleep').fill('4');
  await page.locator('[data-xp-choice="energy"][data-v="1"]').click();
  await page.locator('[data-xp-choice="soreness"][data-v="4"]').click();
  await page.getByRole('button',{name:'Check-in speichern',exact:true}).click();
  await expect(page.locator('#xpHome .xpEvoFocus')).toContainText('Erholung hat Vorrang');
  await mobileNav(page,'Training').click();
  await expect(page.locator('#trainingout .xpBReviewNotice')).toBeVisible();
  await expect(page.locator('#trainingout .workFocus:visible .setline input').first()).toBeDisabled();
  expect((await canonical(page)).trainingDraft).toEqual(draft);
});

const k1Saturday = new Date('2026-11-21T12:00:00Z');

async function openK1Plan(page, date=k1Saturday) {
  await page.clock.setFixedTime(date);
  await ready(page);
  await enterCheckIn(page);
  await mobileNav(page,'Training').click();
}

async function checkK1Draft(page,day,type) {
  await expect.poll(async()=>{
    const {trainingDraft:draft}=await canonical(page);
    return draft&&[draft.day,draft.type];
  }).toEqual([day,type]);
}

test('K1 Saturday starts Saturday from both default entry points and explicit Monday starts Monday', async ({browser},testInfo) => {
  const contexts=[];
  try {
    for(const entry of ['today','default','monday','today-after-monday']){
      const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'de-DE'});
      contexts.push(context);
      const page=await context.newPage();
      await openK1Plan(page);
      const quick=page.locator('#xpTrainingChoice [data-today-start]');
      const weekly=page.locator('#trainingout [data-plan-start]');
      await expect(quick).toHaveText('Heute: Samstag · Unterkörper starten');
      await expect(weekly).toHaveText('Samstag · Unterkörper starten');
      if(entry==='monday'||entry==='today-after-monday'){
        await page.getByRole('button',{name:'Montag: Oberkörper, Nicht absolviert',exact:true}).click();
        await expect(weekly).toHaveText('Montag · Oberkörper starten');
        await expect(quick).toHaveText('Heute: Samstag · Unterkörper starten');
        if(entry==='monday'){
          const path=testInfo.outputPath('k1-samstag-und-montag.png');
          await page.screenshot({path,animations:'disabled'});
          await testInfo.attach('Samstag und bewusst ausgewählter Montag',{path,contentType:'image/png'});
        }
      }
      await (entry.startsWith('today')?quick:weekly).click();
      await checkK1Draft(page,entry==='monday'?0:5,entry==='monday'?'upper':'lower');
      await expect(page.locator('#trainingout .workHero')).toHaveAttribute('aria-label',entry==='monday'?'Oberkörper':'Unterkörper');
    }
  } finally {
    await Promise.all(contexts.map(context=>context.close()));
  }
});

test('K1 on Sunday the next Monday remains distinct from training today',async({page})=>{
  await openK1Plan(page,new Date('2026-11-22T12:00:00Z'));
  const choice=page.locator('#xpTrainingChoice');
  await expect(choice.getByRole('heading')).toHaveText('Nächste geplante Einheit');
  await expect(choice.getByRole('button',{name:'Vorzeitig: Montag · Oberkörper starten'})).toBeVisible();
  await choice.getByRole('button',{name:'Vorzeitig: Montag · Oberkörper starten'}).click();
  await checkK1Draft(page,0,'upper');
  let data=await canonical(page);
  expect(data.trainingDraft.date).toBe('2026-11-22');
});

async function recordK1Set(page) {
  const card=page.locator('#trainingout .workFocus:visible');
  const row=card.locator(':scope > .setline.next63');
  await row.locator('input').first().fill('10');
  if(await row.locator('input').count()>1)await row.locator('input').nth(1).fill('12.5');
  await row.getByRole('button',{name:/Satz \d abschließen/}).click();
  const timer=page.locator('#pauseDisplay');
  if(await timer.isVisible())await timer.getByRole('button',{name:'Weiter'}).click();
}

for(const sets of [2,8]){
  test(`K1 ${sets}/8 is consistent in saved result, week and cockpit after reload`,async({page},testInfo)=>{
    await page.setViewportSize({width:390,height:844});
    await openK1Plan(page);
    await page.locator('#trainingout [data-plan-start]').click();
    await checkK1Draft(page,5,'lower');
    const header=page.locator('#trainingout .xpEvoWorkoutHead');
    await expect(header).toContainText('0/8 Sätze');
    for(let i=0;i<sets;i++){
      const active=page.locator('#trainingout .workFocus:visible');
      if(await active.locator(':scope > .setline.next63').count()===0)
        await active.locator('.workSteps').getByRole('button',{name:/ →$/}).click();
      await recordK1Set(page);
      await expect(header).toContainText(`${i+1}/8 Sätze`);
    }

    await page.reload();
    await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
    await mobileNav(page,'Training').click();
    await expect(header).toContainText(`${sets}/8 Sätze`);
    await page.locator('#trainingout .xpEvoFinish > summary').click();
    await page.getByLabel('Tatsächliche Trainingsdauer (Minuten)').fill('19.5');
    const dialogs=[];
    const accept=async dialog=>{dialogs.push(dialog.message());await dialog.accept();};
    page.on('dialog',accept);
    await page.getByRole('button',{name:'Training speichern',exact:true}).click();
    if(sets===2){
      const confirmation=page.getByRole('dialog',{name:'Teilabschluss speichern'});
      await expect(confirmation).toContainText('2 von 8 Sätzen');
      expect((await canonical(page)).trainingHistory||[]).toHaveLength(0);
      await confirmation.getByRole('button',{name:'Teilabschluss speichern'}).click();
    }
    const summary=page.getByRole('dialog',{name:sets===2?'Teilweise absolviert':'Vollständig abgeschlossen'});
    await expect(summary).toContainText(`${sets}/8 Sätze`);
    await expect.poll(async()=>(await canonical(page)).trainingHistory?.length).toBe(1);
    const summaryPath=testInfo.outputPath(`evo21-summary-${sets}-of-8.png`);
    await page.screenshot({path:summaryPath,animations:'disabled'});
    await testInfo.attach(`Gespeicherte Zusammenfassung ${sets}/8`,{path:summaryPath,contentType:'image/png'});
    await summary.getByRole('button',{name:'Ergebnis ansehen'}).click();
    await expect(page.locator('#xpTrainingHistory [data-training-index="0"]')).toBeFocused();
    page.off('dialog',accept);
    expect(dialogs).toEqual([]);

    await page.reload();
    await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
    await mobileNav(page,'Training').click();
    expect((await canonical(page)).trainingDraft).toBeFalsy();
    const saved=(await canonical(page)).trainingHistory[0];
    expect(saved.items.flatMap(item=>item.sets).filter(set=>set.done)).toHaveLength(sets);
    expect(saved.items.filter(item=>item.sets.every(set=>!set.done))).toHaveLength(sets===2?3:0);
    expect(saved.minutes).toBe(19.5);
    const label=sets===2?'Teilweise absolviert':'Vollständig abgeschlossen';
    const choice=page.locator('#xpTrainingChoice');
    await expect(choice.getByRole('heading')).toHaveText(label);
    await expect(choice).toContainText(`${sets}/8 Sätze`);
    await expect(page.getByRole('button',{name:`Samstag: Unterkörper, ${label}`,exact:true})).toBeVisible();
    await mobileNav(page,'Heute').click();
    const tile=page.locator('#xpHome .xpTile').filter({hasText:'Training'});
    await expect(tile).toContainText(label);
    await expect(tile).toContainText(`${sets}/8 Sätze`);
    await tile.click();
    const result=page.locator('#xpTrainingHistory [data-training-index="0"]');
    await expect(result).toBeFocused();
    await expect(result).toContainText(`${label} · ${sets}/8 Sätze`);
    const path=testInfo.outputPath(`k1-${sets}-von-8.png`);
    await page.screenshot({path,animations:'disabled'});
    await testInfo.attach(`Historie ${sets}/8`,{path,contentType:'image/png'});
  });
}

for(const width of [320,375,390,430]){
  test(`K1 food search first hit is tappable without scrolling at ${width}px`,async({browser},testInfo)=>{
    const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,locale:'de-DE'});
    try {
      const page=await context.newPage();
      await ready(page);
      await mobileNav(page,'Ernährung').click();
      const nutrition=page.locator('#nutrition');
      const quick=nutrition.locator('#xpCQuick');
      await expect(nutrition.locator(':scope > .nutquick:visible')).toHaveCount(0);
      await expect(nutrition.getByRole('button',{name:'Lebensmittel suchen',exact:true})).toHaveCount(1);
      await expect(nutrition.getByRole('button',{name:'Selbst eintragen',exact:true})).toHaveCount(1);
      await quick.getByRole('button',{name:'Lebensmittel suchen'}).tap();
      const query=page.getByRole('searchbox',{name:'Name des Lebensmittels'});
      await expect(query).toBeFocused();
      const afterTap=await page.evaluate(()=>scrollY);
      await query.pressSequentially('Haferflocken');
      const result=page.locator('#results').getByRole('button',{name:/Haferflocken/}).first();
      await expect(result).toBeVisible();
      const bounds=await result.evaluate(button=>{
        const rect=button.getBoundingClientRect();
        return {top:rect.top,bottom:rect.bottom,nav:document.querySelector('nav').getBoundingClientRect().top,scroll:scrollY};
      });
      expect(bounds.top).toBeGreaterThanOrEqual(0);
      expect(bounds.bottom).toBeLessThan(bounds.nav);
      expect(Math.abs(bounds.scroll-afterTap)).toBeLessThanOrEqual(1);
      const path=testInfo.outputPath(`k1-suche-${width}.png`);
      await page.screenshot({path,animations:'disabled'});
      await testInfo.attach(`Erster Treffer bei ${width}px`,{path,contentType:'image/png'});
      await result.tap();
      await expect(page.locator('#foodname')).toHaveValue('Haferflocken, trocken');
      await page.locator('#grams').fill('60');
      await page.locator('#add').tap();
      await expect.poll(async()=>(await canonical(page)).log[await page.evaluate(()=>dateKey())]?.[0]?.g).toBe(60);
      expect(await page.evaluate(()=>Math.round(totals(dateKey()).k))).toBe(222);
    } finally {
      await context.close();
    }
  });
}

test('Evolution 2.1 discard requires accessible confirmation and leaves no history entry',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});
  await openK1Plan(page);
  await page.locator('#trainingout [data-plan-start]').click();
  await checkK1Draft(page,5,'lower');
  await recordK1Set(page);
  await expect.poll(async()=>(await canonical(page)).trainingDraft?.items[0].sets[0].done).toBe(true);
  const draft=(await canonical(page)).trainingDraft;
  await page.getByRole('button',{name:'Zum Abschluss',exact:true}).first().click();
  const discard=page.locator('.traincontrols').getByRole('button',{name:'Abbrechen',exact:true});
  await discard.click();
  const prompt=page.getByRole('dialog',{name:'Training verwerfen'});
  await expect(prompt).toContainText('1 erfasste');
  await expect(prompt.getByRole('button',{name:'Zur Einheit zurück'})).toBeFocused();
  const path=testInfo.outputPath('evo21-verwerfen.png');
  await page.screenshot({path,animations:'disabled'});
  await testInfo.attach('Abbruch mit Schutzabfrage',{path,contentType:'image/png'});
  await page.keyboard.press('Escape');
  await expect(prompt).toBeHidden();
  await expect(discard).toBeFocused();
  expect((await canonical(page)).trainingDraft).toEqual(draft);

  await discard.click();
  await prompt.getByRole('button',{name:'Einheit verwerfen'}).click();
  await expect(page.getByRole('dialog',{name:'Training verworfen'})).toContainText('kein Historieneintrag');
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  const saved=await canonical(page);
  expect(saved.trainingDraft).toBeFalsy();
  expect(saved.trainingHistory||[]).toHaveLength(0);
});

for(const width of [320,375,390,430]){
  test(`Evolution 2.1 diary at ${width}px with reduced height, direct edit and water`,async({browser},testInfo)=>{
    const context=await browser.newContext({viewport:{width,height:510},isMobile:true,hasTouch:true,locale:'de-DE',reducedMotion:'reduce'});
    try {
      const page=await context.newPage();
      await ready(page);
      await mobileNav(page,'Ernährung').click();
      await page.getByRole('button',{name:'Lebensmittel suchen',exact:true}).tap();
      const query=page.getByRole('searchbox');
      await query.pressSequentially('Haferflocken');
      const result=page.locator('#results').getByRole('button',{name:/Haferflocken/}).first();
      expect(await result.evaluate(el=>el.getBoundingClientRect().bottom<document.querySelector('nav').getBoundingClientRect().top)).toBe(true);
      await result.tap();
      await expect(page.locator('#grams')).toBeFocused();
      await expect(page.locator('#xp21Nutrients')).not.toHaveAttribute('open');
      await expect(page.locator('#xp21FoodTitle')).toHaveText('Haferflocken, trocken');
      expect(await page.locator('#add').evaluate(el=>el.getBoundingClientRect().bottom<document.querySelector('nav').getBoundingClientRect().top)).toBe(true);
      const path=testInfo.outputPath(`evo21-menge-${width}.png`);
      await page.screenshot({path,animations:'disabled'});
      await testInfo.attach(`Portion · ${width}px bei 510px Höhe`,{path,contentType:'image/png'});
      await page.locator('#grams').fill('75');
      await page.locator('#add').tap();
      const day=await page.evaluate(()=>dateKey());
      await expect(page.locator('#xp21DiaryStatus')).toContainText('75 g · Gespeichert');
      const panel=page.locator('#xpEvoDaily');
      await panel.getByRole('button',{name:'Letzten Eintrag ändern'}).tap();
      await expect(page.locator('#grams')).toHaveValue('75');
      await page.locator('#grams').fill('60');
      await page.getByRole('button',{name:'Änderung speichern'}).tap();
      await expect(page.locator('#xp21DiaryStatus')).toContainText('60 g · Korrektur gespeichert');
      await panel.getByRole('button',{name:'+250 ml',exact:true}).tap();
      await expect(panel).toContainText('0,25 l');
      await expect.poll(async()=>(await canonical(page)).water[day]).toBe(250);
      await page.reload();
      await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
      const data=await canonical(page);
      expect(data.log[day].map(entry=>[entry.n,entry.g])).toEqual([['Haferflocken, trocken',60]]);
      expect(data.water[day]).toBe(250);
      expect(await page.evaluate(()=>Math.round(totals(dateKey()).k))).toBe(222);
      if(width===390){
        await mobileNav(page,'Ernährung').click();
        await panel.scrollIntoViewIfNeeded();
        const daily=testInfo.outputPath('evo21-tagesbilanz.png');
        await page.screenshot({path:daily,animations:'disabled'});
        await testInfo.attach('Korrigierter Eintrag und Wasser',{path:daily,contentType:'image/png'});
      }
    }finally{await context.close();}
  });
}

test('Evolution 2.1 personal display is immediate, retained and separate from the brand and fitness data',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});
  await ready(page);
  const before=await canonical(page);
  const brandBefore=await page.evaluate(()=>JSON.stringify(brand));
  await mobileNav(page,'Profil').click();
  const display=page.getByLabel('Darstellung',{exact:true});
  await expect(display).toHaveValue('');
  await display.selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  expect(await canonical(page)).toEqual(before);
  expect(await page.evaluate(()=>JSON.stringify(brand))).toBe(brandBefore);
  const path=testInfo.outputPath('evo21-profil-dunkel.png');
  await page.screenshot({path,animations:'disabled'});
  await testInfo.attach('Darstellung im Profil',{path,contentType:'image/png'});
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await mobileNav(page,'Profil').click();
  await display.selectOption('');
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
});

test('Evolution 2.1 a scheduled draft remains resumable across midnight without changing its recording date',async({page})=>{
  await openK1Plan(page);
  await page.locator('#xpTrainingChoice [data-today-start]').click();
  await checkK1Draft(page,5,'lower');
  await recordK1Set(page);
  await expect.poll(async()=>(await canonical(page)).trainingDraft?.items[0].sets[0].done).toBe(true);
  await page.clock.setFixedTime(new Date('2026-11-22T12:00:00Z'));
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await mobileNav(page,'Training').click();
  await expect(mobileNav(page,'Training')).toHaveAttribute('aria-current','page');
  await expect(page.locator('#trainingout .xpEvoWorkoutHead')).toContainText('1/8 Sätze');
  await expect(page.locator('#trainingout .workFocus:visible .setline.next63')).toContainText('Satz 2');
  expect((await canonical(page)).trainingDraft.date).toBe('2026-11-21');
  await mobileNav(page,'Fortschritt').click();
  await expect(mobileNav(page,'Fortschritt')).toHaveAttribute('aria-current','page');
  await expect(mobileNav(page,'Training')).not.toHaveAttribute('aria-current','page');
});

test('Evolution 2.1 does not show a success result when durable workout save fails',async({page})=>{
  await openK1Plan(page);
  await page.locator('#xpTrainingChoice [data-today-start]').click();
  await recordK1Set(page);
  await expect.poll(async()=>(await canonical(page)).trainingDraft?.items[0].sets[0].done).toBe(true);
  await page.evaluate(()=>{xpACommit=async()=>{throw Error('Synthetischer Speicherfehler');};});
  await page.getByRole('button',{name:'Zum Abschluss',exact:true}).first().click();
  await page.getByRole('button',{name:'Training speichern',exact:true}).click();
  await page.getByRole('dialog',{name:'Teilabschluss speichern'}).getByRole('button',{name:'Teilabschluss speichern'}).click();
  await expect(page.getByRole('dialog',{name:'Training konnte nicht gespeichert werden'})).toContainText('Entwurf bleibt');
  expect((await canonical(page)).trainingHistory||[]).toHaveLength(0);
  expect((await canonical(page)).trainingDraft.items[0].sets[0].done).toBe(true);
});

test('Evolution 2.1 integrated day from check-in and breakfast to workout history and progress',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'de-DE'});
  try{
    const page=await context.newPage();
    await openK1Plan(page);
    await mobileNav(page,'Ernährung').tap();
    await page.getByRole('button',{name:'Lebensmittel suchen',exact:true}).tap();
    await page.getByRole('searchbox').pressSequentially('Haferflocken');
    await page.locator('#results').getByRole('button',{name:/Haferflocken/}).first().tap();
    await page.getByLabel('Menge (g)').fill('60');
    await page.locator('#add').tap();
    await expect(page.locator('#xp21DiaryStatus')).toContainText('60 g · Gespeichert');
    await page.locator('#xpEvoDaily').getByRole('button',{name:'+250 ml',exact:true}).tap();
    await expect.poll(async()=>(await canonical(page)).water['2026-11-21']).toBe(250);

    await mobileNav(page,'Training').tap();
    await page.locator('#xpTrainingChoice [data-today-start]').tap();
    await checkK1Draft(page,5,'lower');
    await recordK1Set(page);
    await recordK1Set(page);
    await page.getByRole('button',{name:'Zum Abschluss',exact:true}).first().tap();
    await page.getByLabel('Tatsächliche Trainingsdauer (Minuten)').fill('19.5');
    await page.getByRole('button',{name:'Training speichern',exact:true}).tap();
    await page.getByRole('dialog',{name:'Teilabschluss speichern'}).getByRole('button',{name:'Teilabschluss speichern'}).tap();
    const outcome=page.getByRole('dialog',{name:'Teilweise absolviert'});
    await expect(outcome).toContainText('2/8 Sätze · 19,5 Min.');
    await outcome.getByRole('button',{name:'Zum Training',exact:true}).tap();
    await expect(page.locator('#xp21HistoryLink')).toBeFocused();
    await page.locator('#xp21HistoryLink').tap();
    await expect(page.locator('[data-training-history-title]')).toBeFocused();
    await mobileNav(page,'Fortschritt').tap();
    await expect(mobileNav(page,'Fortschritt')).toHaveAttribute('aria-current','page');
    await expect(page.getByRole('heading',{name:'Deine Fortschritte',exact:true})).toBeVisible();
    await page.reload();
    await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
    const data=await canonical(page),day='2026-11-21';
    expect(data.coach.days[day].sleep).toBe(8);
    expect(data.log[day].map(entry=>entry.g)).toEqual([60]);
    expect(data.water[day]).toBe(250);
    expect(data.trainingHistory).toHaveLength(1);
    expect(data.trainingHistory[0].minutes).toBe(19.5);
    expect(data.trainingHistory[0].items.flatMap(item=>item.sets).filter(set=>set.done)).toHaveLength(2);
  } finally {await context.close();}
});

async function captureEvolution22(page,testInfo,name){
  const path=testInfo.outputPath(name+'.png');
  await page.screenshot({path,animations:'disabled'});
  await testInfo.attach(name,{path,contentType:'image/png'});
}

test('Evolution 2.2 freezes historic goals through profile changes, midnight, backup and reload',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});
  await page.clock.setFixedTime(k1Saturday);
  await ready(page);
  const date='2026-11-21',next='2026-11-22';
  const initial=await page.evaluate(()=>calc(state.p));
  await addMeal(page,'Historical breakfast',100);
  const original=(await canonical(page)).dayTargets[date];
  expect(original).toMatchObject(initial);
  await mobileNav(page,'Profil').click();
  await page.locator('details:has(#weight) > summary').click();
  await page.locator('#weight').fill('95');
  await expect.poll(async()=> (await canonical(page)).p.weight).toBe(95);
  const changed=await page.evaluate(()=>calc(state.p));
  expect(changed.k).not.toBe(initial.k);
  await addMeal(page,'Same day after profile change',100);
  expect((await canonical(page)).dayTargets[date]).toEqual(original);
  await page.clock.setFixedTime(new Date(next+'T12:00:00Z'));
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await addMeal(page,'Tomorrow uses changed target',100);
  expect((await canonical(page)).dayTargets[next]).toMatchObject(changed);
  await page.locator('#date').fill(date);
  await expect(page.locator('.xp22Day')).toContainText('bei der ersten Buchung gespeichert');
  await expect(page.locator('.xp22Day')).toContainText(await page.evaluate(k=>fmt(k,0),original.k));
  await page.locator('#date').blur();
  await page.locator('.xp22Day').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await captureEvolution22(page,testInfo,'evo22-historische-tagesbilanz');
  await mobileNav(page,'Profil').click();
  await page.locator('details:has(#export) > summary').click();
  const pending=page.waitForEvent('download');
  await page.locator('#export').click();
  const json=require('node:fs').readFileSync(await (await pending).path());
  expect(JSON.parse(json).dayTargets[date]).toEqual(original);
  await page.locator('#import').setInputFiles({name:'evolution22.json',mimeType:'application/json',buffer:json});
  await page.getByRole('dialog',{name:'Sicherung wiederherstellen'}).getByRole('button',{name:'Sicherung übernehmen'}).click();
  await expect(page.locator('#importstatus')).toContainText('Sicherung erfolgreich');
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  expect((await canonical(page)).dayTargets).toEqual(JSON.parse(json).dayTargets);
});

test('Evolution 2.2 distinguishes missing, zero, partial and confirmed and reopens changed days',async({page})=>{
  await page.clock.setFixedTime(k1Saturday);
  await ready(page);
  await mobileNav(page,'Ernährung').click();
  const day='2026-11-21',quality=page.locator('.xp22Day');
  await expect(quality).toContainText('Nicht erfasst');
  await expect(quality).toContainText('Zufuhr ist unbekannt');
  await expect(quality.getByRole('button')).toHaveCount(0);
  await page.getByRole('button',{name:/Selbst eintragen/}).click();
  await page.locator('#foodname').fill('Synthetischer Nullwert');
  for(const id of ['fk','fp','fc','ff'])await page.locator('#'+id).fill('0');
  await page.locator('#add').click();
  await expect(page.locator('#xp21DiaryStatus')).toContainText('Gespeichert');
  await expect(quality).toContainText('Teilweise erfasst');
  await expect(quality).toContainText('0 kcal erfasst');
  await expect(quality.getByRole('button')).toHaveCount(0);
  // An explicit confirmation from an older version survives until the first edit.
  await page.evaluate(async day=>{
    coachData().days[day]={...Object.fromEntries(coachFields.map(([key])=>[key,null])),complete:true};
    await save();render();
  },day);
  await expect(quality).toContainText('Vollständig bestätigt');
  await addMeal(page,'Spätere gültige Ergänzung',100);
  await expect(quality).toContainText('Teilweise erfasst');
  expect((await canonical(page)).coach.days[day].complete).toBe(false);
  await page.locator('[data-nutdelete]').last().click();
  await page.getByRole('dialog',{name:'Tagebucheintrag löschen'}).getByRole('button',{name:'Löschen',exact:true}).click();
  await expect(quality).toContainText('Teilweise erfasst');
  expect((await canonical(page)).coach.days[day].complete).toBe(false);
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await mobileNav(page,'Ernährung').click();
  await expect(quality).toContainText('Teilweise erfasst');
});

async function seedEvolutionWeeks(page){
  return page.evaluate(async()=>{
    coachData();
    state.trainingHistory ||= [];
    const reference=calc(state.p);
    const different=calc({...state.p,goals:[4],priority:'maintain',kind:'cardio',days:5,minutes:55});
    for(let offset=-14;offset<0;offset++){
      const date=coachDate(offset),previous=offset<=-8,goal=previous?different:reference;
      const recorded=offset>=-12&&offset!==-8;
      state.coach.days[date]={weight:previous?80.5:80,sleep:previous?7:8,energy:4,soreness:0,waist:null,fat:null,
        complete:recorded&&offset!==-2};
      if(!recorded)continue;
      state.water[date]=previous?1500:2000;
      if(offset!==-3) (state.dayTargets||={})[date]={...goal,recordedAt:date+'T12:00:00Z'};
      const k=offset===-4?0:400;
      state.log[date]=[{n:'Synthetischer Tagesmix '+date,_fid:'evo22-week-'+date,k,p:previous?16:24,
        c:35,f:8,g:400,fiber:8,meal:'Frühstück'}];
    }
    const id=exs.find(ex=>ex[1]==='Kniebeuge')?.[0]||exs.find(ex=>!timed(ex)&&ex[0]!=='br')[0];
    for(const [offset,weight,partial] of [[-10,40,false],[-6,45,false],[-1,42,true]]){
      state.trainingHistory.push({date:coachDate(offset),type:'lower',minutes:30,items:[{id,sets:[
        {done:true,reps:8,weight},{done:!partial,reps:8,weight}
      ]}]});
    }
    state.coach.days[dateKey()]={weight:null,waist:null,fat:null,sleep:8,energy:4,soreness:0,complete:false};
    if(!await save('replace'))throw Error('Could not persist synthetic weekly fixture');
    render();
    return {reference,different};
  });
}

for(const width of [320,375,390,430]){
  test(`Evolution 2.2 weekly comparison, missing data and layout at ${width}px`,async({browser},testInfo)=>{
    const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,locale:'de-DE'});
    try{
      const page=await context.newPage();
      page.setDefaultTimeout(10000);
      await page.clock.setFixedTime(new Date('2026-11-22T12:00:00Z'));
      await ready(page);
      const fixture=await seedEvolutionWeeks(page);
      expect(fixture.reference.protein).not.toBe(fixture.different.protein);
      await mobileNav(page,'Fortschritt').tap();
      const week=page.locator('#xp15Progress [data-evo22-week]');
      await expect(week).toContainText('7/7 Tage mit Mahlzeiten · 5/7 vollständig bestätigt und plausibel · 4/7 mit belegtem Ziel');
      await expect(week).toContainText('1 vollständig, 1 teilweise');
      await expect(week).toContainText('+5,0 kg zur Vorwoche');
      const format=await page.evaluate(({reference,different})=>{
        const p=96/reference.protein*100,prev=64/different.protein*100;
        return {k:fmt(1600/reference.k*100,0),p:fmt(p,0),delta:fmt(p-prev,0)};
      },fixture);
      await expect(week.getByRole('listitem').filter({hasText:'Protein'})).toContainText(`${format.p} % vom jeweiligen Tagesziel · +${format.delta} Pp.`);
      await expect(week.getByRole('listitem').filter({hasText:'Kalorien'})).toContainText(`${format.k} %`);
      const viewport=await page.evaluate(()=>({actual:document.documentElement.scrollWidth,expected:document.documentElement.clientWidth}));
      expect(viewport).toEqual({actual:width,expected:width});
      if(width===390)await captureEvolution22(page,testInfo,'evo22-wochenrueckblick');
      await week.getByText('Gewicht, Wasser & Erholung').tap();
      await expect(week).toContainText('2.000,0 ml');
      await expect(week).toContainText('-0,5 kg zur Vorwoche');
      await expect(week).toContainText('+1,0 h zur Vorwoche');
      await page.locator('#xp15Progress').getByText('Details & Diagramme',{exact:true}).tap();
      const range=page.getByLabel('Zeitraum der Übersicht');
      await range.selectOption('14');
      await expect(range).toBeVisible();
      await expect(range).toHaveValue('14');
      const advice=await page.evaluate(()=>({advice:xp15Advice(),analysis:coachAnalysis()}));
      expect(advice.advice.title).toBe('Ernährungsdaten prüfen');
      expect(advice.analysis.step).toBe(0);
      await mobileNav(page,'Ernährung').tap();
      await page.locator('#date').fill('2026-11-19');
      await expect(page.locator('.xp22Day')).toContainText('Historisches Ziel nicht belegt');
      await expect(page.locator('.xp22Day')).toContainText('96,0 g Protein');
      await page.locator('#date').fill('2026-11-18');
      await expect(page.locator('.xp22Day')).toContainText('Von Auswertungen ausgeschlossen');
      await page.evaluate(async()=>{
        const rejected=coachDate(-4);
        state.log[rejected]=[];
        state.coach.days[rejected].complete=false;
        if(!await save('replace'))throw Error('Could not remove synthetic contradictory entry');
        render();
      });
      expect((await page.evaluate(()=>xp15Advice())).title).toBe('Deine Woche entwickelt sich');
      await mobileNav(page,'Heute').tap();
      await expect(page.locator('#xpHome .xp12Focus')).toContainText('Deine Woche entwickelt sich');
      if(width===390)await captureEvolution22(page,testInfo,'evo22-coach-tagesfokus');
      await page.evaluate(async()=>{
        state.coach.days[dateKey()].sleep=4;
        if(!await save())throw Error('Unable to persist synthetic poor recovery');
        render();
      });
      expect((await page.evaluate(()=>xp15Advice())).title).toBe('Erholung hat Vorrang');
    }finally{await context.close();}
  });
}

test('Evolution 2.2 restores an unbooked portion without creating or duplicating a meal',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:680});
  await ready(page);
  await mobileNav(page,'Ernährung').click();
  await page.getByRole('button',{name:'Lebensmittel suchen',exact:true}).click();
  await page.getByRole('searchbox').fill('Haferflocken');
  await page.locator('#results').getByRole('button',{name:/Haferflocken/}).first().click();
  await page.locator('#grams').fill('73');
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await mobileNav(page,'Ernährung').click();
  await expect(page.locator('#grams')).toHaveValue('73');
  await expect(page.locator('#fooderror')).toHaveText(/Ungespeicherte Portion wiederhergestellt/);
  expect(Object.values((await canonical(page)).log).flat()).toHaveLength(0);
  await page.locator('#fooderror').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await captureEvolution22(page,testInfo,'evo22-portion-wiederhergestellt');
  await page.locator('#add').click();
  await expect(page.locator('#xp21DiaryStatus')).toContainText('73 g · Gespeichert');
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  expect(Object.values((await canonical(page)).log).flat().map(row=>row.g)).toEqual([73]);
  expect(await page.evaluate(()=>xp22ReadPortion())).toBeNull();
});

test('Evolution 2.2 pause uses an absolute deadline through reload, background jump and expiration',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});
  await openK1Plan(page);
  await page.locator('#xpTrainingChoice [data-today-start]').click();
  const row=page.locator('#trainingout .workFocus:visible > .setline.next63');
  await row.locator('input').first().fill('10');
  await row.locator('input').nth(1).fill('12.5');
  await row.getByRole('button',{name:/Satz \d abschließen/}).click();
  await expect(page.locator('#pauseDisplay')).toBeVisible();
  await expect.poll(async()=>(await canonical(page)).trainingDraft.items[0].sets[0].done).toBe(true);
  const timer=await page.evaluate(()=>JSON.parse(fitStore161.getItem('fitnesslab-pause')));
  expect(timer.end).toBeGreaterThan(k1Saturday.getTime()+15000);
  await page.clock.setFixedTime(new Date(timer.end-17000));
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await mobileNav(page,'Training').click();
  await expect(page.locator('#pauseDisplay')).toContainText('0:17');
  await captureEvolution22(page,testInfo,'evo22-pausentimer');
  await page.clock.setFixedTime(new Date(timer.end+1000));
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#pauseDisplay')).toBeHidden();
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await mobileNav(page,'Training').click();
  await expect(page.locator('#pauseDisplay')).toBeHidden();
  expect((await canonical(page)).trainingDraft.items[0].sets[0].done).toBe(true);
});

test('Evolution 2.2 normal text and selected controls contrast across all main screens and themes',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});
  await ready(page);
  await addMeal(page,'Kontrast-Testmahlzeit',100);
  const modes=[['light','light','#ffffff'],['dark','dark','#000000'],['dark','dark','#176f58'],['auto','dark','#ff7700'],['auto','light','#ffff00']];
  const screens=[
    ['Heute','#xpHome .xp12Focus h2,#xpHome .xpMainAction,nav [aria-current="page"]'],
    ['Ernährung','#xpCQuick button,.xp22Day strong,.xp22Day p,.xp22Day small,.xp22Day button,#xpEvoDaily button,.nutquick button'],
    ['Training','#xpTrainingChoice h3,#xpTrainingChoice button'],
    ['Fortschritt','#xp15Progress .xp22Week h3,#xp15Progress .xp22Period,#xp15Progress .xp22Focus strong,#xp15Progress .xp22Week summary'],
    ['Profil','#xpDisplayTheme,label[for="xpDisplayTheme"]']
  ];
  for(const [setting,scheme,primary] of modes){
    await page.emulateMedia({colorScheme:scheme});
    await mobileNav(page,'Profil').click();
    await page.evaluate(color=>{brand=normalizeBrand({...brand,primary:color});applyBrand();},primary);
    await page.locator('#xpDisplayTheme').selectOption(setting);
    await expect(page.locator('html')).toHaveAttribute('data-theme',scheme);
    for(const [screen,selector] of screens){
      await mobileNav(page,screen).click();
      const values=await page.locator(selector).evaluateAll(elements=>{
        const channels=(color)=>color.match(/[\d.]+/g)?.map(Number);
        const overlay=(top,below)=>below.map((base,i)=>base*(1-(top[3]??1))+top[i]*(top[3]??1));
        const lum=(rgb)=>[0.2126,0.7152,0.0722].reduce((total,factor,i)=>{
          const s=rgb[i]/255;
          return total+factor*(s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4);
        },0);
        return elements.flatMap(el=>{
          if(!el.getClientRects().length||!el.textContent.trim()&&el.tagName!=='SELECT')return [];
          const chain=[];
          for(let node=el;node;node=node.parentElement)chain.unshift(node);
          const omitted=chain.some(node=>getComputedStyle(node).backgroundImage!=='none');
          if(omitted)return [];
          const bg=chain.reduce((below,node)=>overlay(channels(getComputedStyle(node).backgroundColor),below),[255,255,255]);
          const text=overlay(channels(getComputedStyle(el).color),bg);
          const ratios=[lum(bg),lum(text)].sort((a,b)=>b-a);
          return [{control:el.textContent.trim().slice(0,70),ratio:(ratios[0]+0.05)/(ratios[1]+0.05)}];
        });
      });
      expect(values.length,`${screen} provides measurable controls in ${scheme}`).toBeGreaterThan(0);
      for(const value of values)expect(value.ratio,`${screen}, ${scheme} ${primary}, ${value.control}`).toBeGreaterThanOrEqual(4.5);
      if(screen==='Ernährung'&&setting==='dark'&&primary==='#176f58'){
        for(const height of await page.locator('.nutquick button:visible').evaluateAll(list=>list.map(el=>el.getBoundingClientRect().height)))
          expect(height).toBeGreaterThanOrEqual(44);
        await page.locator('.xp22Day').scrollIntoViewIfNeeded();
        await captureEvolution22(page,testInfo,'evo22-kontrast-dunkel');
      }
    }
  }
});

for(const [previousVersion,old] of [['3.7 PERSONAL DASHBOARD','7fbd1dee4e6ebb7d57ad7eda80023359b578577a'],['3.6 DESIGN FIRST','c43b25a30ab85a672073d4b89b14880b083c335e'],['3.5 HERO VISUAL STABILITY','658428695ccfc7d21114fe8506006bc593fcd58e'],['3.4 NATURAL FLOW','009a9454edd1e1bf578e0bd21f5ee5d8effb4ed6'],['3.3 STORY ACCESS','0e30e98b34092b5d7018ce78f98393288456fcc6'],['2.1','b4604bb056feee3c074e123186baba88bc2cfe25'],['2.2','20a78aaba9fcf9713292fa4b45d43e5fc534da30']])
test(`Atlas V2 real service worker update from ${previousVersion} keeps data and an offline write survives reload`,async({browser,playwright},info)=>{
  const {createServer}=require('node:http');
  const {execFileSync}=require('node:child_process');
  const fs=require('node:fs');
  const versions=Object.fromEntries(['/','/index.html','/sw.js'].map(path=>{
    const file=path==='/'?'index.html':path.slice(1);
    return [path,[execFileSync('git',['show',old+':'+file],{maxBuffer:4*1024*1024}),fs.readFileSync(file)]];
  }));
  const assets={'/media/scenes/nutrition.webp':'image/webp','/media/scenes/recovery.webp':'image/webp','/premium-ux.css':'text/css','/first-impression.css':'text/css','/cinematic.css':'text/css','/cinematic.js':'text/javascript','/exercise-atlas.js':'text/javascript','/brand.js':'text/javascript','/manifest.json':'application/json','/icon-180.png':'image/png','/icon-192.png':'image/png','/icon-512.png':'image/png'};
  for(const id of ['sq','bp','row','oh','lu'])assets['/media/poses/'+id+'.webp']='image/webp';
  for(const name of ['path','strength'])assets['/media/scenes/'+name+'.webp']='image/webp';
  for(const name of ['head-to-toe','food','training','recovery','cockpit','head-to-toe-male','training-male','head-to-toe-neutral','training-neutral'])assets['/media/hero/'+name+'.webp']='image/webp';
  assets['/pwa/development-manifest.js']='text/javascript';
  assets['/design-story.js']=assets['/personal-dashboard.js']=assets['/unified-premium.js']='text/javascript';
  assets['/unified-premium.css']='text/css';
  assets['/premium/diary-port.js']=assets['/premium/food-studio.js']='text/javascript';
  assets['/premium/food-studio.css']='text/css';
  assets['/premium/food-studio.html']='text/html';
  assets['/premium/studios.js']='text/javascript';
  for(const route of ['settings','identity','vault','progress','recovery'])assets['/premium/'+route+'.html']='text/html';
  for(const file of fs.readdirSync('premium/assets'))assets['/premium/assets/'+file]='image/webp';
  for(const name of fs.readdirSync('media/premium'))assets['/media/premium/'+name]='image/webp';
  for(const name of ['safety.js','goal.js','goal-view.js','goal.css','allergen-matrix.json','engine.js','experience.js','reference.css','foods.json','recipes.json']){
    assets['/nutrition/'+name]=name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'application/json';
  }
  for(const name of fs.readdirSync('nutrition/recipes'))assets['/nutrition/recipes/'+name]='image/webp';
  for(const name of fs.readdirSync('media/design-first'))assets['/media/design-first/'+name]='image/webp';
  const heroUpdate=previousVersion.startsWith('3.5');
  if(heroUpdate){
    assets['/premium/navigation.js']='text/javascript';
    for(const route of ['/first-impression.css','/premium-ux.css','/cinematic.css','/cinematic.js']){
      versions[route]=[execFileSync('git',['show',old+':'+route.slice(1)]),fs.readFileSync(route.slice(1))];
    }
  }
  const studioUpdate=/^3\.[67]/.test(previousVersion);
  if(studioUpdate){
    assets['/premium/navigation.js']='text/javascript';
    const tracked=new Set(execFileSync('git',['ls-tree','-r','--name-only',old],{encoding:'utf8'}).trim().split('\n'));
    for(const route of Object.keys(assets)){
      const file=route.slice(1);
      versions[route]=[tracked.has(file)?execFileSync('git',['show',old+':'+file]):null,fs.readFileSync(file)];
    }
  }
  const verifyRelease=heroUpdate||studioUpdate;
  const release=JSON.parse(fs.readFileSync('pwa/development-manifest.js','utf8').trim().slice('const RELEASE='.length,-1));
  let version=0,networkAvailable=true;
  const server=createServer((req,res)=>{
    const route=new URL(req.url,'http://localhost').pathname;
    const hasVersion=Object.hasOwn(versions,route);
    if(!networkAvailable){req.socket.destroy();return;}
    if((hasVersion&&!versions[route][version])||(!hasVersion&&!Object.hasOwn(assets,route))){res.writeHead(404).end();return;}
    res.writeHead(200,{'Cache-Control':'no-store','Content-Type':assets[route]||(route.endsWith('.js')?'text/javascript':'text/html; charset=utf-8')});
    res.end(hasVersion?versions[route][version]:fs.readFileSync(route.slice(1)));
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const options={baseURL:`http://127.0.0.1:${server.address().port}`,serviceWorkers:'allow'};
  const profile=info.outputPath('hero-profile');
  const launchHero=offline=>playwright.chromium.launchPersistentContext(profile,{
    ...info.project.use.launchOptions,...options,offline,hasTouch:true
  });
  let context;
  try{
    context=heroUpdate?await launchHero(false):await browser.newContext(options);
    let page=await context.newPage();
    await ready(page,'m',!studioUpdate);
    await expect(page.locator('#appVersion')).toContainText('EVOLUTION '+previousVersion);
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
    if(previousVersion==='2.2'){
      await page.clock.setFixedTime(new Date('2026-11-23T12:00:00Z'));
      const original=await page.evaluate(()=>{
        const copy=structuredClone(state);
        try{
          const small=calc({...state.p,weight:48,height:160,age:55,sex:'f',days:0,kind:'mobility',goals:[0]});
          Object.assign(state.p,{age:38,goals:[2],priority:'gain',kind:'strength'});
          const target=calc(state.p);coachData();
          for(let i=1;i<=5;i++){
            const d=coachDate(-i);
            state.log[d]=[{n:'Synthetischer Rückvergleich',g:100,k:325,p:10,c:60,f:5,meal:'Mittagessen'}];
            state.coach.days[d]={complete:true};(state.dayTargets||={})[d]=target;
          }
          state.coach.days[dateKey()]={sleep:8,energy:4,soreness:0};
          return {k:small.k,action:xp15Advice().action,canStart:xpBTrainingState().canStart};
        }finally{state=copy;}
      });
      expect(original).toEqual({k:1100,action:'xpTrainingGo()',canStart:true});
    }
    await addMeal(page,'Pre-update synthetic 2.1',115);
    const prior=await canonical(page),previousController=await page.evaluate(()=>navigator.serviceWorker.controller.scriptURL);
    expect(previousController).toMatch(/\/sw\.js$/);
    version=1;
    await page.evaluate(async()=>{await (await navigator.serviceWorker.ready).update()});
    if(verifyRelease){
      await expect.poll(()=>page.evaluate(async()=>(await navigator.serviceWorker.ready).waiting?.state)).toBe('installed');
    }else await page.waitForFunction(async()=>!!(await navigator.serviceWorker.ready).waiting);
    const launch=page.url();
    await page.close();
    if(verifyRelease){
      // A new client can keep the previous worker alive. Observe activation from the worker itself.
      await expect.poll(async()=>{
        for(const worker of context.serviceWorkers()){
          const active=await worker.evaluate(async id=>{
            if(typeof RELEASE==='undefined'||RELEASE.id!==id||self.registration.waiting||self.registration.active?.state!=='activated')return false;
            const keys=await caches.keys();
            return !keys.some(key=>key.startsWith('fitnesslab-experience-'));
          },release.id).catch(()=>false);
          if(active)return true;
        }
        return false;
      }).toBe(true);
    }
    page=await context.newPage();
    await page.goto(launch);
    if(!verifyRelease)await page.waitForFunction(async previous=>{
      const keys=await caches.keys();
      return keys.some(key=>key.includes(':4.0-'))&&!keys.some(key=>key.endsWith('evolution-'+previous.toLowerCase().replace(/[. ]/g,'-')));
    },previousVersion);
    await expect(page.locator('#appVersion')).toHaveText('EXP 1.6.2 EVOLUTION 4.0 · PWA 10');
    await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
    expect(await canonical(page)).toEqual(prior);
    async function checkRelease(){
      await expect.poll(()=>page.evaluate(async({id,paths})=>{
        const registration=await navigator.serviceWorker.ready;
        if(!navigator.serviceWorker.controller||registration.active!==navigator.serviceWorker.controller)return false;
        const name='fitnesslab-release:'+registration.scope+':'+id;
        const keys=await caches.keys();
        if(registration.active.state!=='activated'||!keys.includes(name)||keys.some(key=>key.startsWith('fitnesslab-experience-')))return false;
        const cache=await caches.open(name);
        const entries=new Set((await cache.keys()).map(request=>request.url));
        return entries.size===paths.length&&paths.every(path=>entries.has(new URL(path+'?fitlab-build='+id,registration.scope).href));
      },{id:release.id,paths:Object.keys(release.files)})).toBe(true);
    }
    if(verifyRelease){
      await checkRelease();
      networkAvailable=false;
    }
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#appVersion')).toHaveText('EXP 1.6.2 EVOLUTION 4.0 · PWA 10');
    await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
    if(heroUpdate){
      expect(await canonical(page)).toEqual(prior);
      await page.getByRole('button',{name:/Erlebnis entdecken/}).click();
      const story=page.locator('fitlab-design-story');
      await expect(story.locator('main section')).toHaveCount(5);
      await story.locator('img.male-photo').first().evaluate(img=>img.decode());
      await story.getByRole('button',{name:/Zurück zur Startseite/}).click();
    }
    if(studioUpdate){
      const dashboard=page.locator('fitlab-personal-dashboard');
      await expect(dashboard.locator('main section')).toHaveCount(5);
      await dashboard.locator('img.male-photo').first().evaluate(img=>img.decode());
    }
    const bookOffline=studioUpdate?addStudioMeal:addMeal;
    await bookOffline(page,'Post-update offline 2.2',116);
    const written=heroUpdate?await canonical(page):null;
    await page.reload();
    await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
    if(heroUpdate){
      expect(await canonical(page)).toEqual(written);
      await context.close();
      context=await launchHero(true);
      page=await context.newPage();
      const response=await page.goto(launch);
      expect(response.fromServiceWorker()).toBe(true);
      expect(await page.evaluate(()=>navigator.onLine)).toBe(false);
      await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
      await checkRelease();
      expect(await canonical(page)).toEqual(written);
    }
    expect(Object.values((await canonical(page)).log).flat().map(x=>[x.n,x.g])).toEqual([
      ['Pre-update synthetic 2.1',115],['Post-update offline 2.2',116]
    ]);
  }finally{
    await context?.close();
    if(heroUpdate)fs.rmSync(profile,{recursive:true,force:true});
    await new Promise(resolve=>server.close(resolve));
  }
});

test('Evolution 2.3 profile boundaries, manual changes and unmodified reference macros',async({page})=>{
  await ready(page);
  const result=await page.evaluate(()=>{
    const p={...state.p,weight:48,height:160,age:55,sex:'f',days:0,kind:'mobility',goals:[0],priority:'auto'};
    const normal={...state.p,weight:80,height:180,age:38,sex:'m',kind:'strength',goals:[2],priority:'gain'};
    return {unsafe:[p,{...p,weight:47},{...p,weight:50},{...p,goals:[6],priority:'maintain',adjust:-200},
      {...normal,age:17},{...normal,age:19},{...normal,restricted:true},{...normal,height:''}].map(x=>calc(x)),
      maintain:calc({...p,goals:[6],priority:'maintain'}),normal:calc(normal)};
  });
  expect(result.unsafe).toEqual(Array(8).fill(null));
  expect(result.maintain.k).toBeGreaterThan(1200);
  expect(result.normal).toMatchObject({k:2550,protein:144,carbs:309,fat:82});
  await page.evaluate(()=>{Object.assign(state.p,{weight:48,height:160,age:55,sex:'f',days:0,kind:'mobility'});render();tab('today');});
  await expect(page.locator('#xpHome .xp12Focus')).toContainText('Profil und Ziel prüfen');
  await page.locator('#xpHome .xpMainAction').click();
  await expect(page.locator('#profile')).toBeVisible();
});

test('Evolution 2.3 five confirmed low days preempt every start and link to the actual diary',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});await ready(page);
  await page.clock.setFixedTime(new Date('2026-11-23T12:00:00Z'));
  const d=await page.evaluate(async()=>{
    coachData();const goal=calc(state.p);
    for(let i=1;i<=5;i++){
      const date=coachDate(-i);
      state.log[date]=[{_fid:'low-'+i,n:'Synthetischer Tagesmix',g:100,k:325,p:10,c:60,f:5,meal:'Mittagessen'}];
      (state.dayTargets||={})[date]={...goal,recordedAt:date+'T08:00:00Z'};state.coach.days[date]={weight:null,waist:null,fat:null,sleep:null,energy:null,soreness:null,complete:false};
    }
    if(safetyAdvice()?.hold)throw Error('Partial entries must not establish low intake');
    for(let i=1;i<=5;i++)state.coach.days[coachDate(-i)].complete=true;
    state.coach.days[dateKey()]={weight:null,waist:null,fat:null,sleep:8,energy:5,soreness:0,complete:false};
    if(!await save('replace'))throw Error('Failed to save fixture');
    render();return coachDate(-1);
  });
  await page.reload();await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await expect(page.locator('#xpHome .xp12Focus')).toContainText('Ernährung vor dem Training prüfen');
  await captureEvolution22(page,testInfo,'evo23-ernaehrung-pruefen');
  await page.locator('#xpHome .xpMainAction').click();await expect(page.locator('#date')).toHaveValue(d);
  await expect(page.locator('.xp22Day')).toContainText('325 kcal');
  await mobileNav(page,'Heute').click();
  await page.locator('#xpHome .xpTile').filter({hasText:'Coach'}).click();
  await expect(page.locator('#date')).toBeVisible();await expect(page.locator('#date')).toHaveValue(d);
  page.on('dialog',dialog=>dialog.accept());
  const gates=await page.evaluate(()=>{startTraining();beginAt(0,0);xpStartToday();xp13Start();
    return {draft:!!state.trainingDraft,open:xpBTrainingState().canStart,goal:calc(state.p),days:nutritionReview(state).count};});
  expect(gates).toEqual({draft:false,open:false,goal:null,days:5});
  await mobileNav(page,'Fortschritt').click();await expect(page.locator('#xp15Progress .xp22Focus')).toContainText('Portionen');
});

test('Evolution 2.3 median and dated correction preserve the original measurement until saved',async({page},testInfo)=>{
  await page.setViewportSize({width:375,height:812});await ready(page);
  const d=await page.evaluate(async()=>{coachData();
    for(let i=1;i<=14;i++)state.coach.days[coachDate(-i)]={weight:i===3?95:80,waist:null,fat:null,sleep:null,energy:null,soreness:null,complete:false};
    if(!await save('replace'))throw Error('Failed to save weights');render();return coachDate(-3);
  });
  await mobileNav(page,'Fortschritt').click();
  await expect(page.locator('#xp15Progress .xp22Focus')).toContainText('95,0 kg');
  await captureEvolution22(page,testInfo,'evo23-gewicht-pruefen');
  expect((await canonical(page)).coach.days[d].weight).toBe(95);
  await page.locator('#xp15Progress .xp22Focus button').click();await expect(page.locator('#coachdate')).toHaveValue(d);
  await expect(page.locator('#coach-weight')).toBeFocused();await page.locator('#coach-weight').fill('80');
  await page.evaluate(()=>coachSave());
  await expect.poll(async()=>(await canonical(page)).coach.days[d].weight).toBe(80);
  expect(await page.evaluate(()=>({issue:trendAdvice(),trend:coachAnalysis().trend}))).toEqual({issue:null,trend:0});
});

test('Evolution 2.3 historical inconsistency opens the exact entry and missing data do not imply zero',async({page})=>{
  await ready(page);await page.clock.setFixedTime(new Date('2026-11-22T12:00:00Z'));await seedEvolutionWeeks(page);
  await mobileNav(page,'Heute').click();await page.locator('#xpHome .xpMainAction').click();
  await expect(page.locator('#date')).toHaveValue('2026-11-18');
  await expect(page.locator('.xp22Day')).toContainText('Von Auswertungen ausgeschlossen');
  await expect(page.locator('[data-nutedit]').first()).toBeFocused();
  expect(await page.evaluate(()=>{const d=xp22Day(coachDate(-20));return [d.confirmed,d.label,nutritionReview(state).low]})).toEqual([false,'Nicht erfasst',null]);
});

test('Evolution 2.3 six long training days prioritize recovery without changing goals',async({page})=>{
  await ready(page);
  const signals=await page.evaluate(()=>{
    const p={...state.p};const baseline=calc(p);
    const session={type:'full',minutes:100,items:[{id:'sq',sets:[{done:true,reps:8,weight:10}]}]};
    state.trainingHistory=Array.from({length:5},(_,i)=>({...session,date:coachDate(-i)}));
    const short=loadReview(state);state.trainingHistory.push({...session,date:coachDate(-5)});
    return {short,locked:xpBTrainingState().locked,title:xp15Advice().title,target:calc(p).k,baseline:baseline.k};
  });
  expect(signals.short).toBe(false);expect(signals.locked).toBe(true);expect(signals.title).toBe('Belastung prüfen');expect(signals.target).toBe(signals.baseline);
});

test('Evolution 2.3 comparable macro estimates for strength, recomp, maintenance and cardio',async({page})=>{
  await ready(page);
  const x=await page.evaluate(()=>{
    const baseline={...state.p,weight:80,height:180,age:38,sex:'m',kind:'strength'};
    return [[0],[0,2],[6],[4]].map((goals,i)=>{
      const r=calc({...baseline,goals,kind:i===3?'cardio':'strength'});
      return [r.k,r.protein,r.carbs,r.fat];
    });
  });
  expect(x.slice(0,3)).toEqual([[2100,162,212,67],[2100,170,204,67],[2350,128,291,75]]);
  expect(x[3][0]).toBe(2350);expect(x[3][3]).toBeLessThan(x[2][3]);
});

test('Evolution 2.3 relative intake boundary, missing targets and short weight series',async({page})=>{
  await ready(page);
  const results=await page.evaluate(()=>{
    coachData();const ref=calc(state.p);
    const snapshot=()=>({low:!!nutritionReview(state).low,trend:coachAnalysis().trend,weight:trendAdvice()});
    const results=[];
    for(let i=1;i<=3;i++){
      const date=coachDate(-i);
      state.coach.days[date]={weight:i===1?95:80,complete:true};
      state.log[date]=[{n:'Synthetische Portion',g:300,k:300,p:15,c:42,f:8,meal:'Mittagessen'}];
      (state.dayTargets||={})[date]={...ref,k:2000};results.push(snapshot());
    }
    delete state.dayTargets[coachDate(-1)];results.push(snapshot());
    return results;
  });
  expect(results.map(x=>x.low)).toEqual([false,false,true,false]);
  expect(results.every(x=>x.trend===null&&x.weight===null)).toBe(true);
});

test('Evolution 2.3 existing deficit snapshot is retained for history but cannot bypass a changed profile',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});await ready(page);
  await addMeal(page,'Synthetischer Frühstückseintrag',100);
  const key=await page.evaluate(()=>dateKey()),snapshot=(await canonical(page)).dayTargets[key];
  expect(snapshot.delta).toBeLessThan(0);
  await mobileNav(page,'Profil').click();
  for(const [id,value] of [['weight','48'],['height','160'],['age','55']]){
    await page.locator('#'+id).evaluate(el=>{for(let p=el;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true});
    await page.locator('#'+id).fill(value);
  }
  await expect.poll(async()=>(await canonical(page)).p.weight).toBe(48);
  await page.reload();await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await expect(page.locator('#xpHome .xp12Focus')).toContainText('Profil und Ziel prüfen');
  await page.locator('#xpHome .xpEvoCoach summary').click();
  await captureEvolution22(page,testInfo,'evo23-profilschutz');
  expect((await canonical(page)).dayTargets[key]).toEqual(snapshot);
  expect(await page.evaluate(()=>xp22Target(dateKey()))).toBeNull();
  expect(await page.evaluate(()=>{const s=structuredClone(state);s.p.goals=[6];s.p.priority='maintain';
    return {current:calc(s.p,s)?.k,saved:xp22Target(dateKey(),s)};})).toMatchObject({saved:null});
});

test('Evolution 2.3 food protection preserves a logged set in an open workout after reload',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});await openK1Plan(page);
  await page.locator('#trainingout [data-plan-start]').click();await checkK1Draft(page,5,'lower');await recordK1Set(page);
  const draft=(await canonical(page)).trainingDraft;
  await page.evaluate(async()=>{
    const date=coachDate(-1);coachData();
    state.log[date]=[{n:'Synthetischer Tag',_fid:'review-draft-food',g:100,k:325,p:10,c:60,f:5,meal:'Abendessen'}];
    state.coach.days[date]={weight:null,waist:null,fat:null,sleep:null,energy:null,soreness:null,complete:true};
    if(!await save('replace'))throw Error('Failed to persist review fixture');
  });
  await page.reload();await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
  await mobileNav(page,'Training').click();await expect(page.locator('#trainingout .xpBReviewNotice')).toBeVisible();
  await expect(page.locator('#trainingout .workFocus:visible .setline input').first()).toBeDisabled();
  expect((await canonical(page)).trainingDraft).toEqual(draft);
  await captureEvolution22(page,testInfo,'evo23-trainingspruefung');
  await page.locator('#trainingout .xpEvoFinish > summary').click();await page.getByLabel('Tatsächliche Trainingsdauer (Minuten)').fill('12');
  await page.getByRole('button',{name:'Training speichern',exact:true}).click();
  await page.getByRole('dialog',{name:'Teilabschluss speichern'}).getByRole('button',{name:'Teilabschluss speichern'}).click();
  await expect.poll(async()=>(await canonical(page)).trainingHistory?.at(-1)?.items).toEqual(draft.items);
});

test('Evolution 2.3 persistent protein gaps lead to a dated meal review without celebrating low energy',async({page})=>{
  await ready(page);await page.clock.setFixedTime(new Date('2026-11-22T12:00:00Z'));await seedEvolutionWeeks(page);
  const day=await page.evaluate(()=>{
    const clean=coachDate(-4);delete state.log[clean];state.coach.days[clean].complete=false;
    for(const d of xp22Week(0).days.filter(x=>x.rows)){
      state.log[d.date][0]={...state.log[d.date][0],k:300,p:10,c:46,f:8};
    }
    render();return coachDate(-1);
  });
  await mobileNav(page,'Heute').click();const focus=page.locator('#xpHome .xp12Focus');
  await expect(focus).toContainText('Proteinversorgung prüfen');
  await focus.locator('.xpMainAction').click();await expect(page.locator('#date')).toHaveValue(day);
  await mobileNav(page,'Fortschritt').click();await expect(page.locator('#xp15Progress .xp22Focus')).toContainText('Proteinziels');
});

test('Evolution 2.3 performance action focuses the same comparable lift named by the coach',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});
  await ready(page);await page.clock.setFixedTime(new Date('2026-11-22T12:00:00Z'));
  await seedEvolutionWeeks(page);
  await page.evaluate(()=>{
    state.log={};state.dayTargets={};
    for(const d of Object.values(state.coach.days))d.complete=false;
    render();tab('today');
  });
  await expect(page.locator('#xpHome .xpEvoFocus')).toContainText('Vergleichbaren Satz ansehen');
  await page.locator('#xpHome .xpMainAction').click();
  const detail=page.locator('#xp15Progress [data-performance]');
  await expect(detail.locator('summary')).toBeFocused();
  await expect(detail).toContainText('Kniebeuge: 45,0 kg bei 8 Wdh. · +5,0 kg');
  await captureEvolution22(page,testInfo,'evo23-leistungsvergleich');
});


test('Evolution 3 exercise atlas searches equipment and opens a technique preview without changing stored fitness data',async({page})=>{
  await ready(page);
  const before=await canonical(page);
  await page.evaluate(()=>tab('training'));
  const atlas=page.locator('#xp3Atlas');
  await expect(atlas).toBeVisible();
  await atlas.locator('summary').click();
  const count=await page.evaluate(()=>window.fitlabAtlas3.getCount());
  expect(count).toBeGreaterThan(15);
  await atlas.locator('#xp3AtlasSearch').fill('Kniebeuge');
  await expect(atlas.locator('#xp3AtlasList button')).toHaveCount(1);
  await atlas.locator('#xp3AtlasList button').first().click();
  await expect(atlas.locator('#xp3AtlasDetail h3')).toContainText('Kniebeuge');
  await expect(atlas.locator('.visual64 svg')).toHaveCount(1);
  await expect(atlas.locator('.xp3AtlasHistory')).toContainText('Noch keine abgeschlossenen Sätze');
  await atlas.locator('#xp3AtlasSearch').fill('');
  await atlas.locator('#xp3AtlasEquipment').selectOption('owned');
  await expect(atlas.locator('#xp3AtlasCount')).toContainText('mit deinem Equipment');
  const owned=await atlas.locator('#xp3AtlasList button').count();
  expect(owned).toBeGreaterThan(0);
  expect(owned).toBeLessThanOrEqual(count);
  await expect.poll(async()=>JSON.stringify(await canonical(page))).toBe(JSON.stringify(before));
});

test('Evolution 3 exercise atlas supports no-animation exercises and 320px reduced-motion view',async({page})=>{
  await page.setViewportSize({width:320,height:640});
  await page.emulateMedia({reducedMotion:'reduce'});
  await ready(page);
  await page.evaluate(()=>tab('training'));
  const atlas=page.locator('#xp3Atlas');
  await atlas.locator('summary').click();
  await page.evaluate(()=>{ delete motion64.sq; });
  await atlas.locator('#xp3AtlasList button[data-ex="sq"]').click();
  await expect(atlas.locator('#xp3AtlasDetail')).toContainText('keine geprüfte Bewegungssequenz');
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('Five atlas motion plates support playback and static poses without training writes',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await ready(page);
  const before=await canonical(page);
  await page.evaluate(()=>tab('training'));
  const atlas=page.locator('#xp3Atlas');
  await atlas.locator('summary').click();
  for(const id of ['sq','bp','row','oh','lu']){
    await atlas.locator('[data-ex="'+id+'"]').click();
    const plate=atlas.locator('.visual64');
    const image=plate.locator('[data-pose-image]');
    await expect(image).toHaveAttribute('href','media/poses/'+id+'.webp');
    await expect(image).toHaveAttribute('x','0');
    await plate.locator('.play64').click();
    await expect(plate.locator('.play64')).toHaveText('Animation pausieren');
    await expect(image).toHaveAttribute('x','-480');
    await plate.locator('.play64').click();
    await expect(plate.locator('.play64')).toHaveText('Animation starten');
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:320,height:680});
  const box=atlas.locator('.visual64');
  await expect(box.locator('.play64')).toBeHidden();
  const caption=await box.locator('.stage64').innerText();
  await box.locator('.step64').click();
  await expect(box.locator('.stage64')).not.toHaveText(caption);
  await atlas.getByRole('button',{name:'Muskelkarte ansehen'}).click();
  await expect(atlas.locator('.xpBody .selected')).not.toHaveCount(0);
  await atlas.getByRole('button',{name:'Rückansicht zeigen'}).click();
  await expect(atlas.locator('.xpBody')).toHaveAttribute('aria-label',/Rückansicht/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(await canonical(page)).toEqual(before);
});


test('Evolution 3 premium UX stylesheet loads across five sections at small viewport',async({page})=>{
  await page.setViewportSize({width:320,height:700});
  await ready(page);
  const css=await page.evaluate(()=>[...document.styleSheets].some(x=>x.href?.includes('premium-ux.css')));
  expect(css).toBe(true);
  const steps=[()=>page.evaluate(()=>tab('today')),()=>page.evaluate(()=>tab('nutrition')),()=>page.evaluate(()=>tab('training')),()=>page.evaluate(()=>{xpOpen('progress');tab('today');xpOpen('progress')}),()=>page.evaluate(()=>tab('profile'))];
  for(const visit of steps){
    await visit();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  const nav=page.locator('.nav button').first();
  await expect(nav).toHaveCSS('min-height','54px');
});

test('Evolution 3 premium UX respects reduced motion without altering fitness data',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await ready(page);
  const before=await canonical(page);
  const reduced=await page.evaluate(()=>getComputedStyle(document.querySelector('button')).transitionDuration);
  expect(parseFloat(reduced)).toBeLessThan(0.01);
  await page.evaluate(()=>tab('nutrition'));
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(await canonical(page)).toEqual(before);
});

test('iPhone onboarding: numeric keystrokes do not permanently block saving', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
  await page.getByRole('button',{name:"Meine Reise starten"}).click();
  const identity=page.locator('fitlab-studio[data-route=identity]');
  const submit=identity.getByRole('button',{name:'Profil prüfen & speichern'});
  for(const [id,label,partial,complete] of [['height','Größe (cm)','1','178'],['age','Alter (Jahre)','3','39'],['weight','Gewicht (kg)','9','90']]){
    const field=identity.getByLabel(label,{exact:true});
    const before=await canonical(page);
    await field.fill(partial);
    expect(await field.evaluate(el=>el.validity.rangeUnderflow)).toBe(true);
    await submit.click();
    expect(await canonical(page)).toEqual(before);
    expect(await page.evaluate(()=>xpABlocked)).toBe(false);
    await field.press('End');
    await field.pressSequentially(complete.slice(partial.length));
    expect(await field.evaluate(el=>el.validity.valid)).toBe(true);
    await submit.click();
    await expect.poll(async()=>Number((await canonical(page)).p[id])).toBe(Number(complete));
  }
  await expect(page.locator('#xpAStorageAlert')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
  const saved=await canonical(page);
  expect(saved.p.height).toBe(178);
  expect(saved.p.age).toBe(39);
  expect(saved.p.weight).toBe(90);
  expect(await page.evaluate(()=>xpABlocked)).toBe(false);
});


test('Evolution 3 mobile wizard points to incomplete body fields instead of silently continuing',async({page})=>{
 await page.setViewportSize({width:390,height:650});
 await ready(page);
 await page.evaluate(()=>{tab('profile');xp12Step=1;xp12WizardUI()});
 await expect(page.locator('#bodyfields')).toBeVisible();
 await page.locator('#weight').fill('90');
 await page.locator('#height').fill('1');
 await page.evaluate(()=>xp12Advance());
 await expect(page.locator('#xp12Message')).toBeVisible();
 await expect(page.locator('#height')).toBeFocused();
 expect(await page.evaluate(()=>xp12Step)).toBe(1);
 expect(await page.evaluate(()=>xpABlocked)).toBe(false);
 await page.locator('#height').fill('178');
 await page.locator('#age').fill('39');
 await page.locator('#sex').selectOption('m');
 await page.evaluate(()=>xp12Advance());
 expect(await page.evaluate(()=>xp12Step)).toBe(2);
 await expect(page.locator('#xpAStorageAlert')).toHaveCount(0);
});

test('Evolution 3 mobile numeric keyboard follows body field order',async({page})=>{
 await ready(page);
 await page.evaluate(()=>{tab('profile');xp12Step=1;xp12WizardUI()});
 await page.locator('#weight').fill('90');
 await page.locator('#weight').press('Enter');
 await expect(page.locator('#height')).toBeFocused();
 await page.locator('#height').fill('178');
 await page.locator('#height').press('Enter');
 await expect(page.locator('#age')).toBeFocused();
 await expect(page.locator('#xpAStorageAlert')).toHaveCount(0);
});

test('Evolution 3 flow makes barcode, favorites and recipes directly accessible',async({page})=>{
 await ready(page);await page.evaluate(()=>tab('nutrition'));
 const quick=page.locator('#xpCQuick');
 await expect(quick.getByRole('button',{name:'Barcode',exact:true})).toBeVisible();
 await expect(quick.getByRole('button',{name:'Favoriten',exact:true})).toBeVisible();
 await expect(quick.getByRole('button',{name:'Rezepte',exact:true})).toBeVisible();
 await quick.getByRole('button',{name:'Favoriten',exact:true}).click();
 await expect(page.locator('#nutfavorites')).toHaveAttribute('open','');
});

test('Evolution 3 quick portion shortcuts change preview but never write diary',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await ready(page);await page.evaluate(()=>tab('nutrition'));
 await page.getByRole('button',{name:/Selbst eintragen/}).click();
 await page.locator('#foodname').fill('Künstliches Testgericht');
 await page.locator('#fk').fill('200');
 await page.locator('#fp').fill('10');
 await page.locator('#fc').fill('30');
 await page.locator('#ff').fill('4');
 const before=await canonical(page);
 await page.locator('.xpEvoPortionPresets').getByRole('button',{name:'150 g'}).click();
 await expect(page.locator('#grams')).toHaveValue('150');
 await expect(page.locator('#xp21PortionKcal')).toContainText('300');
 const after=await canonical(page);
 expect(after.log).toEqual(before.log);
 expect(await page.evaluate(()=>xpABlocked)).toBe(false);
});

test('Evolution 3 active exercise opens technique without altering training draft',async({page})=>{
 await ready(page);await startPlannedWorkout(page);
 const card=page.locator('#trainingout .workFocus:visible').first();
 const action=card.getByRole('button',{name:'Bewegung & Technik ansehen'});
 await expect(action).toBeVisible();
 const guide=card.locator('details').filter({has:page.locator('.guide')}).first();
 const before=(await canonical(page)).trainingDraft;
 await action.click();
 await expect(guide).toHaveAttribute('open','');
 await expect(action).toHaveAttribute('aria-expanded','true');
 expect((await canonical(page)).trainingDraft).toEqual(before);
});

test('Evolution 3.1 cinematic stage reveals cockpit without changing saved fitness data',async({page})=>{
 await page.setViewportSize({width:390,height:844});await ready(page);
 await expect(page.locator('#xpHome .xpHero')).toHaveClass(/xpCine/);
 await expect(page.locator('#xpHome .xpHero')).toHaveAttribute('data-cine-visible','yes');
 await expect(page.locator('#xpHome .xpTiles .xpTile').first()).toHaveClass(/xpCine/);
 const saved=await canonical(page);
 await page.locator('#xpHome .xpEvoCoach').scrollIntoViewIfNeeded();
 await expect(page.locator('#xpHome .xpEvoCoach')).toHaveAttribute('data-cine-visible','yes');
 expect(await canonical(page)).toEqual(saved);
 await expect(page.locator('#xpAStorageAlert')).toHaveCount(0);
});

test('Evolution 3.1 respects reduced motion and keeps cockpit controls functional',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await ready(page);
 const hero=page.locator('#xpHome .xpHero');
 await expect(hero).toHaveAttribute('data-cine-visible','yes');
 expect(await hero.evaluate(el=>getComputedStyle(el).transitionDuration)).toBe('0s');
 const before=await canonical(page);
 await page.locator('#xpHome .xp12Focus').getByRole('button').first().click();
 await expect(page.locator('#xpCheck')).toBeVisible();
 expect(await canonical(page)).toEqual(before);
});

test('Evolution 3.1 motion stylesheets are delivered and offline-cached',async({page})=>{
 await ready(page);
 expect(await page.locator('link[href="cinematic.css"]').count()).toBe(1);
 expect(await page.locator('script[src="cinematic.js"]').count()).toBe(1);
 const assets=await page.evaluate(async()=>Promise.all(['cinematic.css','cinematic.js'].map(async url=>{
  const response=await fetch(url);return {url,status:response.status};
 })));
 expect(assets).toEqual([{url:'cinematic.css',status:200},{url:'cinematic.js',status:200}]);
});
test('Evolution 3.1 avatar chapter reuses real body artwork and opens real progress',async({page})=>{
 await page.setViewportSize({width:375,height:812});
 await ready(page);
 const chapter=page.locator('#xpHome .xpCineAvatarChapter');
 await expect(chapter).toHaveCount(1);
 await expect(chapter.locator('.xpBody')).toHaveCount(1);
 await expect(chapter).toContainText('Trainingstage / Woche im Profil');
 const original=await canonical(page);
 await chapter.getByRole('button',{name:'Entwicklung ansehen'}).click();
 await expect(page.locator('#xpDeep')).toBeVisible();
 expect(await canonical(page)).toEqual(original);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
test('Evolution 3.1 onboarding does not show progress avatar without valid profile',async({page})=>{
 await page.goto('/');
 await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
 await expect(page.locator('#xpHome .xpCineAvatarChapter')).toHaveCount(0);
});

test('Evolution 3.2 fresh install previews cockpit before personal data is entered',async({page})=>{
 await page.setViewportSize({width:375,height:812});
 await page.goto('/');await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
 const first=page.locator('#xpHome .xpFirstWelcome');
 await expect(first).toHaveCount(1);
 await expect(first.getByRole('heading',{name:/Willkommen/})).toBeVisible();
 await expect(first.locator('[data-scene="body"] img.heroPhoto')).toHaveCount(1);
 await expect(first.locator('.heroAgenda dt')).toHaveText(['Tagesform','Training','Ernährung','Fortschritt']);
 await expect(first).toContainText('Noch keine persönlichen Messwerte');
 const empty=await canonical(page);
 expect(empty.p).toMatchObject({weight:'',height:'',age:'',goals:[]});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await first.getByRole('button',{name:"Meine Reise starten"}).click();
 const identity=page.locator('fitlab-studio[data-route=identity]');
 await expect(identity.getByRole('heading',{name:/Personal\s*Identity/i})).toBeVisible();
 await expect(identity.locator('.scene')).toHaveCSS('background-image',/url\(.+\.webp/);
 expect(await canonical(page)).toEqual(empty);
});

test('Evolution 3.2 profile uses same cinematic language without changing wizard safeguards',async({page})=>{
 await ready(page);
 await page.evaluate(()=>{tab('profile');xp12Step=1;xp12WizardUI()});
 await expect(page.locator('#xp12Intro .xpFirstSetupHero')).toContainText('Deine Körperdaten');
 await expect(page.locator('#bodyfields')).toBeVisible();
 await page.locator('#weight').fill('90');
 await page.locator('#height').fill('280');
 await page.evaluate(()=>xp12Advance());
 await expect(page.locator('#xp12Message')).toBeVisible();
 await page.locator('#height').fill('180');
 await expect(page.locator('#xp12Message')).toBeHidden();
 await page.locator('#age').fill('39');
 await page.locator('#sex').selectOption('m');
 await page.evaluate(()=>xp12Advance());
 expect(await page.evaluate(()=>xp12Step)).toBe(2);
 expect(await page.evaluate(()=>xpABlocked)).toBe(false);
});

test('Evolution 3.2 entrance visuals respect reduced motion and stay offline cached',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto('/');await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0,{timeout:20000});
 await expect(page.locator('#xpHome .xpFirstWelcome')).toBeVisible();
 for(const image of await page.locator('#xpHome .heroStory .heroPhoto').all())await expect(image).toHaveCSS('animation-name','none');
 expect(await page.locator('link[href="first-impression.css"]').count()).toBe(1);
 const css=await page.evaluate(async()=>{let r=await fetch('first-impression.css');return r.status});
 expect(css).toBe(200);
});

test('Full-bleed chapters remain static, edge to edge and uncropped at mobile widths',async({page})=>{
 await page.goto('/');
 await expect(page.locator('.cineRun')).toHaveCount(5);
 const training=page.locator('[data-scene="train"]');
 for(const width of [320,375,390,430]){
  await page.setViewportSize({width,height:820});
  for(const scene of await page.locator('.heroStory .cineRun').all()){
   await scene.scrollIntoViewIfNeeded();
   const image=scene.locator('img');
   await image.evaluate(el=>el.decode());
   await expect(image).toHaveCSS('object-fit','contain');
   await expect(image).toHaveCSS('animation-name','none');
   await expect(scene.locator('.cineCopy')).toHaveCSS('transition-duration','0s');
   const layout=await image.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return {left:r.left,right:r.right,ratio:r.width/r.height,native:el.naturalWidth/el.naturalHeight};
   });
   expect(layout.left).toBeCloseTo(0,0);
   expect(layout.right).toBeCloseTo(width,0);
   expect(layout.ratio).toBeCloseTo(layout.native,2);
  }
  await training.scrollIntoViewIfNeeded();
  const displacement=await training.locator('.cineScreen').evaluate(el=>{
   const top=el.getBoundingClientRect().top;scrollBy({top:120,behavior:'instant'});return top-el.getBoundingClientRect().top;
  });
  expect(displacement).toBeCloseTo(120,0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 }
 await page.locator('[data-scene="cockpit"] button').click();
 const identity=page.locator('fitlab-studio[data-route=identity]');
 await expect(identity.getByRole('heading',{name:/Personal\s*Identity/i})).toBeVisible();
 await expect(identity.getByRole('heading',{name:'Deine Darstellung'})).toBeVisible();
});

test('Evolution 3.3 returning PWA user can see the full cinematic story and return without touching data',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await ready(page);
 await expect(page.locator('#xpHome .xpStoryDiscovery')).toBeVisible();
 const before=await canonical(page);
 await page.locator('#xpHome .xpStoryDiscovery button').click();
 await expect(page.locator('fitlab-design-story main section')).toHaveCount(5);
 await expect(page.locator('fitlab-design-story button.back')).toBeVisible();
 expect(await canonical(page)).toEqual(before);
 await page.locator('fitlab-design-story button.back').click();
 await expect(page.locator('#xpHome .xpTiles')).toBeVisible();
 await expect(page.locator('fitlab-design-story main section')).toHaveCount(0);
 expect(await canonical(page)).toEqual(before);
 expect(await page.evaluate(()=>xpABlocked)).toBe(false);
});

test('Full-bleed story keeps all five hero images local, bounded and readable offline with reduced motion',async({page,context})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto('/');
 await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
 await page.reload();
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 await context.setOffline(true);
 await page.reload();
 const scenes=page.locator('.heroStory .cineRun');
 await expect(scenes.locator('img')).toHaveCount(5);
 expect(await scenes.evaluateAll(els=>els.map(el=>el.dataset.scene))).toEqual(['body','food','train','rest','cockpit']);
 let bytes=0;
 for(const img of await scenes.locator('img').all()){
  await img.scrollIntoViewIfNeeded();
  bytes+=await img.evaluate(async el=>{
   await el.decode();return (await (await fetch(el.currentSrc)).blob()).size;
  });
  await expect(img).toHaveCSS('animation-name','none');
 }
 expect(bytes).toBeLessThan(300*1024);
});


for(const [label,sex,selected] of [['female','f','female'],['male','m','male'],['missing','',''],['ambiguous','x','']]){
 test(`Design First uses the ${label} profile and changes only the visual preference`,async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await ready(page,sex==='x'?'':sex);
  const before=await canonical(page);
  if(sex==='x')await page.evaluate(()=>{state.p.sex='x';premiumDashboard()});
  await page.getByRole('button',{name:/Erlebnis entdecken/}).click();
  const story=page.locator('fitlab-design-story');
  await expect(story.locator('main section')).toHaveCount(5);
  const chosen=story.locator('input:checked');
  if(selected)await expect(chosen).toHaveAttribute('id',selected);
  else{
   await expect(chosen).toHaveCount(0);
   await expect(story.getByText('Wähle eine Bilddarstellung.')).toBeVisible();
   await expect(story.locator('.identity img:visible')).toHaveCount(0);
  }
  const shared=story.locator('section.nutrition img, section.recovery img');
  const initial=await shared.evaluateAll(async images=>{await Promise.all(images.map(img=>img.decode()));return images.map(img=>img.currentSrc);});
  for(const variant of ['female','male']){
   await story.locator(`label[for=${variant}]`).click();
   await expect(chosen).toHaveAttribute('id',variant);
   for(const chapter of ['identity','training']){
    const image=story.locator(`section.${chapter} img:visible`);
    await expect(image).toHaveAttribute('src',`media/design-first/${chapter}-${variant}.webp`);
    await image.evaluate(img=>img.decode());
   }
   expect(await shared.evaluateAll(images=>images.map(img=>img.currentSrc))).toEqual(initial);
  }
  expect(await canonical(page)).toEqual(before);
  await story.getByRole('button',{name:/Zurück zur Startseite/}).click();
  await expect(story).toHaveCount(0);
  await page.getByRole('button',{name:/Erlebnis entdecken/}).click();
  await expect(chosen).toHaveAttribute('id','male');
 });
}

test('Design First remains isolated, static and uncropped across the four mobile widths',async({page})=>{
 await ready(page);
 await page.addStyleTag({content:'section, header, main, .copy, .photo, button {border-radius:99px!important; padding:89px!important;background:magenta!important}'});
 await page.evaluate(()=>xpStoryToggle());
 const story=page.locator('fitlab-design-story');
 await expect(page.locator('body > nav')).toBeHidden();
 await expect(story.locator('header')).toHaveCSS('background-color','rgb(20, 27, 19)');
 for(const width of [320,375,390,430]){
  await page.setViewportSize({width,height:844});
  for(const variant of ['female','male']){
   await story.locator(`label[for=${variant}]`).click();
   for(const image of await story.locator('main img:visible').all()){
    const info=await image.evaluate(async img=>{
     await img.decode();
     const box=img.getBoundingClientRect(),css=getComputedStyle(img);
     return {width:box.width,left:box.left,ratio:box.width/box.height,native:img.naturalWidth/img.naturalHeight,fit:css.objectFit,animation:css.animationName};
    });
    expect(info).toMatchObject({width,left:0,fit:'contain',animation:'none'});
    expect(info.ratio).toBeCloseTo(info.native,2);
   }
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
 }
 const section=story.locator('section.training');
 await section.scrollIntoViewIfNeeded();
 const distance=await section.evaluate(el=>{
  const top=el.getBoundingClientRect().top;
  scrollBy({top:120,behavior:'instant'});
  return top-el.getBoundingClientRect().top;
 });
 expect(distance).toBeCloseTo(120,0);
 await page.keyboard.press('Escape');
 await expect(story).toHaveCount(0);
 await expect(page.locator('body > nav')).toBeVisible();
});

test('Design First cockpit renders real recorded values and leaves missing data explicit',async({page})=>{
 await ready(page);
 await page.getByRole('button',{name:/Erlebnis entdecken/}).click();
 const story=page.locator('fitlab-design-story');
 await expect(story.locator('.tile strong')).toHaveText(['–','–','–','–']);
 await story.getByRole('button',{name:/Zurück zur Startseite/}).click();
 await addMeal(page,'Story QA Abendessen',123);
 await page.evaluate(()=>{tab('today');xpStoryToggle()});
 await expect(story.locator('.tile').nth(2)).toContainText('212 kcal');
 await expect(story.locator('.tile').nth(3)).toContainText('Kein Gewichtsverlauf');
});

test('Personal Dashboard opens at boot, retains original home access and restores scroll',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await ready(page,'m',false);
 const dash=page.locator('fitlab-personal-dashboard');
 await expect(dash.locator('main section')).toHaveCount(5);
 await expect(page.locator('body > nav')).toBeHidden();
 await expect(dash.locator('#male')).toBeChecked();
 const before=await canonical(page);
 await dash.locator('label[for=female]').click();
 await expect(dash.locator('.identity .female-photo')).toBeVisible();
 await page.reload();
 await expect(dash.locator('#female')).toBeChecked();
 await dash.locator('.quick a[href="#ernaehrung"]').click();
 let checkpoint=await page.evaluate(()=>scrollY);
 expect(checkpoint).toBeGreaterThan(0);
 await dash.locator('section.nutrition .photo').click();
 await expect(page.locator('fitlab-food-studio').getByRole('heading',{name:'Deine Energie. Dein Gleichgewicht.'})).toBeVisible();
 await page.getByRole('button',{name:'Story',exact:true}).click();
 await expect(dash).toBeVisible();
 expect(await page.evaluate(()=>scrollY)).toBeCloseTo(checkpoint,0);
 await dash.locator('.brand').click();
 await expect(page.locator('#xpHome .xpTiles')).toBeVisible();
 await page.locator('.nav [data-tab=today]').click();
 await expect(dash).toBeVisible();
 expect(await canonical(page)).toEqual(before);
});

test('Personal Dashboard routes every hero, action and cockpit tile to existing views',async({page})=>{
 await ready(page,'f',false);
 const dash=page.locator('fitlab-personal-dashboard');
 // Include the configurable recovery and progress tiles alongside the default cockpit.
 await page.evaluate(()=>{xpPrefs.tiles=[...new Set([...xpPrefs.tiles,'recovery','weight'])];premiumDashboard();});
 const diary='fitlab-food-studio',training='#xpPremiumTraining',recovery='fitlab-studio[data-route=recovery]',progress='fitlab-studio[data-route=progress]';
 for(const [selector,target] of [
  ['.nutrition .photo',diary],['.nutrition .action',diary],
  ['.training .photo',training],['.training .action',training],
  ['.recovery .photo',recovery],['.recovery .action',recovery],
  ['.cockpit .action',progress],['[data-metric=recovery]',recovery],
  ['[data-metric=training]',training],['[data-metric=nutrition]',diary],['[data-metric=weight]',progress],
  ['[data-metric=water]',diary],['[data-metric=coach]','#adaptivecoach']
 ]){
  await dash.locator(selector).click();
  await expect(page.locator(target)).toBeVisible();
  await expect(dash).toHaveCount(0);
  await page.getByRole('button',{name:'Story',exact:true}).click();
 }
});

test('Personal Dashboard reads diary, plan, check-in and safety without changing app calculation',async({page})=>{
 await ready(page,'m',false);
 const dash=page.locator('fitlab-personal-dashboard');
 await expect(dash.locator('[data-value=calories]')).toHaveText('–');
 const target=await page.evaluate(()=>xp22Target(dateKey()));
 await expect(dash.locator('[data-value=calorieGoal]')).toContainText(target.k.toLocaleString('de-DE'));
 await addStudioMeal(page,'Dashboard QA',123);
 await page.getByRole('button',{name:'Story',exact:true}).click();
 await expect(dash.locator('[data-value=calories]')).toHaveText('212');
 await expect(dash.locator('[data-value=protein]')).toHaveText('12 g');
 const captured=await canonical(page);
 for(const [time,planned] of [['2026-11-23T12:00:00',true],['2026-11-29T12:00:00',false]]){
  await page.clock.setFixedTime(new Date(time));
  await page.evaluate(()=>premiumDashboard());
  expect(await page.evaluate(()=>!!planToday131())).toBe(planned);
  await expect(dash.locator('[data-value=planStatus]')).toHaveText(planned?'Heute geplant':'Trainingsplan');
 }
 await dash.locator('.recovery .action').click();
 const recovery=page.locator('fitlab-studio[data-route=recovery]');
 await recovery.locator('#edit').click();
 await recovery.locator('#sleep').fill('4');
 await recovery.locator('#energy').getByRole('button',{name:'1',exact:true}).click();
 await recovery.locator('#sore').getByRole('button',{name:'4',exact:true}).click();
 await recovery.locator('#save').click();
 await expect(recovery.locator('#notice')).toHaveText('Check-in gespeichert.');
 await page.getByRole('button',{name:'Story',exact:true}).click();
 await expect(dash.locator('[data-value=form]')).toHaveText('1 / 5');
 await expect(dash.locator('[data-value=planTitle]')).toHaveText('Pausiert');
 await expect(dash.locator('[data-value=coachTitle]')).toHaveText('Erholung hat Vorrang');
 await expect.poll(async()=>Object.values((await canonical(page)).coach.days).some(day=>day.energy===1&&day.sleep===4&&day.soreness===4)).toBe(true);
 expect((await canonical(page)).log).toEqual(captured.log);
});

test('Personal Dashboard leaves first-time onboarding available',async({page})=>{
 await page.goto('/');
 await expect(page.locator('#xpIDBBootOverlay')).toHaveCount(0);
 await expect(page.locator('fitlab-personal-dashboard')).toHaveCount(0);
 await page.getByRole('button',{name:"Meine Reise starten"}).click();
 const identity=page.locator('fitlab-studio[data-route=identity]');
 await expect(identity.getByRole('heading',{name:/Personal\s*Identity/i})).toBeVisible();
 await expect(identity.getByRole('heading',{name:'Deine Darstellung'})).toBeVisible();
});

test('Personal Dashboard preserves its approved styling against outer rules',async({page})=>{
 await ready(page,'f',false);
 await page.addStyleTag({content:'section, header, .copy, .photo, a {background:magenta!important;padding:90px!important;border-radius:90px!important}'});
 const dash=page.locator('fitlab-personal-dashboard');
 await expect(dash.locator('header')).toHaveCSS('background-color','rgb(20, 27, 19)');
 const order=await dash.locator('section.training').evaluate(el=>[...el.children].map(child=>child.className));
 expect(order).toEqual(['copy','photo chapter-link','chapter-info']);
 for(const width of [320,375,390,430]){
  await page.setViewportSize({width,height:844});
  const image=dash.locator('section.training img:visible');
  const box=await image.boundingBox();
  expect(box.x).toBe(0);
  expect(box.width).toBe(width);
  await expect(image).toHaveCSS('object-fit','contain');
  await expect(image).toHaveCSS('animation-name','none');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
 }
});

test('Recipe world starts from Dashboard, synchronizes portions and files a deliberate offline booking',async({page,context})=>{
 await syntheticReviewedRecipes(page);
 await ready(page,'m',false);
 await confirmNutrition(page);
 await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
 await page.reload();
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 await context.setOffline(true);
 const dashboard=page.locator('fitlab-personal-dashboard');
 await dashboard.locator('section.nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 const nutrition=page.locator('fitlab-nutrition');
 await expect(nutrition.getByRole('heading',{name:'Deine Rezeptwelt.'})).toBeVisible();
 await expect(nutrition.getByRole('button',{name:'Für mich'})).toHaveAttribute('aria-pressed','true');
 await nutrition.locator('#meal').selectOption('mittag');
 const image=nutrition.locator('.slide img').first();
 await expect(image).toBeVisible();
 const original=await nutrition.locator('#slide-copy h2').textContent();
 await nutrition.locator('.dots button').nth(1).click();
 await expect(nutrition.locator('#slide-copy h2')).not.toHaveText(original);
 expect(await nutrition.locator('#slide-copy h2').textContent()).toBe(await nutrition.locator('.recipe h2').textContent());
 const first=nutrition.locator('.recipe .ingredients li strong').first();
 const button=value=>nutrition.locator('.recipe [data-action=portion][data-value="'+value+'"]');
 await button(1).click();const baseline=parseFloat((await first.textContent()).replace(',','.'));
 for(const value of [.5,1,1.5,2,2.5,3]){
  await button(value).click();
  expect(parseFloat((await first.textContent()).replace(',','.'))).toBeCloseTo(baseline*value,2);
 }
 await nutrition.getByRole('button',{name:'Alle Rezepte'}).click();
 await expect(nutrition.locator('#catalog-list > details')).toHaveCount(30);
 await nutrition.getByRole('searchbox').fill('Lachs');
 await expect(nutrition.locator('#catalog-list > details')).toHaveCount(1);
 await nutrition.locator('#catalog-list summary').click();
 const before=await canonical(page);
 await nutrition.getByRole('button',{name:'Ins Tagebuch übernehmen'}).click();
 await nutrition.getByRole('dialog').getByRole('button',{name:'Bestätigen'}).click();
 await expect(nutrition.getByText('Zutaten im Tagebuch gespeichert.')).toBeVisible();
 const after=await canonical(page);
 expect(after.p).toEqual(before.p);
 expect(Object.values(after.log).flat().length).toBeGreaterThan(1);
 await nutrition.getByRole('link',{name:/Tagebuch/}).click();
 await expect(page.locator('fitlab-food-studio').getByRole('heading',{name:'Deine Energie. Dein Gleichgewicht.'})).toBeVisible();
 await page.getByRole('button',{name:'Story',exact:true}).click();
 await expect(dashboard.locator('[data-value=calories]')).toBeVisible();
 await expect(dashboard.locator('[data-value=calories]')).not.toHaveText('–');
});

test('Recipe world persists allergies and leaves the full warning-marked catalogue available',async({page})=>{
 await syntheticReviewedRecipes(page);
 await ready(page,'f',false);
 await confirmNutrition(page);
 await page.locator('fitlab-personal-dashboard .nutrition .photo').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 let nutrition=page.locator('fitlab-nutrition');
 await nutrition.locator('#preferences > summary').click();
 await nutrition.locator('label:has(input[name=allergy][value=Milch])').click();
 await nutrition.getByRole('button',{name:'Speichern',exact:true}).click();
 await expect(nutrition.getByText('Für deine aktuellen Angaben gibt es keine passende persönliche Empfehlung.')).toBeVisible();
 await nutrition.getByRole('button',{name:'Alle Rezepte'}).click();
 await expect(nutrition.locator('#catalog-list > details')).toHaveCount(30);
 await nutrition.locator('#catalog-list > details').first().locator('summary').click();
 await expect(nutrition.getByRole('button',{name:'Ins Tagebuch übernehmen'})).toBeDisabled();
 await page.reload();
 await page.locator('fitlab-personal-dashboard .nutrition .photo').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 await nutrition.locator('#preferences > summary').click();
 await expect(nutrition.locator('input[name=allergy][value=Milch]')).toBeChecked();
});

test('Recipe ranking uses the actual combined-goal targets and changes with the day intake',async({page})=>{
 await syntheticReviewedRecipes(page);
 await ready(page,'m',false);
 await confirmNutrition(page);
 await page.evaluate(()=>{state.p.goals=[0,2];state.p.priority='auto';state.p.kind='strength';premiumDashboard()});
 const target=await page.evaluate(()=>({actual:xpNutritionModel().target,calculated:calc(state.p)}));
 expect(target.actual).toMatchObject({kcal:target.calculated.k,protein_g:target.calculated.protein,available_carbs_g:target.calculated.carbs,fat_g:target.calculated.fat});
 await page.locator('fitlab-personal-dashboard .nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 const nutrition=page.locator('fitlab-nutrition');
 await nutrition.locator('#meal').selectOption('mittag');
 await expect(nutrition.getByText('Fett reduzieren',{exact:true})).toBeVisible();
 await expect(nutrition.getByText('Muskelaufbau',{exact:true})).toBeVisible();
 await nutrition.locator('.slide img').first().waitFor();
 const heading=nutrition.locator('#slide-copy h2');
 const original=await heading.textContent();
 await nutrition.locator('.slider').press('ArrowRight');
 await expect(heading).not.toHaveText(original);
 await nutrition.getByRole('link',{name:/Tagebuch/}).click();
 await addStudioMeal(page,'Synthetisches Tagesbudget',4000);
 await page.getByRole('button',{name:'Story',exact:true}).click();
 await page.locator('fitlab-personal-dashboard .nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 await nutrition.locator('#meal').selectOption('mittag');
 await expect(nutrition.getByText(/keine passende persönliche Empfehlung/)).toBeVisible();
 await expect(nutrition.getByText(/keine Empfehlung, eine Mahlzeit auszulassen/)).toBeVisible();
 await nutrition.getByRole('button',{name:'Alle Rezepte'}).click();
 for(const width of [320,375,390,430]){
  await page.setViewportSize({width,height:844});
  await expect(nutrition.locator('#catalog-list > details')).toHaveCount(30);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
 }
 await nutrition.locator('#sort').selectOption('time');
 const ids=await nutrition.locator('#catalog-list > details').evaluateAll(nodes=>nodes.map(node=>node.dataset.id));
 const times=await page.evaluate(async ids=>{
  const d=await (await fetch('nutrition/recipes.json')).json();
  return ids.map(id=>d.recipes.find(r=>r.id===id).minutes);
 },ids);
 expect(times).toEqual([...times].sort((a,b)=>a-b));
});

test('Intelligent Safety fails closed on damaged canonical and legacy protection while retaining the catalog',async({page})=>{
 await syntheticReviewedRecipes(page);
 await ready(page,'m',false);
 await confirmNutrition(page,{diet:'Vegan',allergy:['Milch'],exclusions:['F002']});
 await page.evaluate(async()=>{
  state.nutritionProtection.selection.allergy.push('UNKNOWN');
  await save();
 });
 await page.reload();
 const dash=page.locator('fitlab-personal-dashboard');
 await dash.locator('.nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 const n=page.locator('fitlab-nutrition');
 await expect(n.getByText(/unvollständig oder nicht lesbar/).first()).toBeVisible();
 await n.getByRole('button',{name:'Alle Rezepte'}).click();
 await expect(n.locator('#catalog-list > details')).toHaveCount(30);
 await n.locator('[data-id=R001] summary').click();
 await expect(n.getByRole('button',{name:'Ins Tagebuch übernehmen'})).toBeDisabled();
 expect(await page.evaluate(()=>xpNutritionModel().blocked)).toBe(true);
 expect(Object.values((await canonical(page)).log).flat()).toEqual([]);

 await page.evaluate(async()=>{
  delete state.nutritionProtection;
  fitStore161.setItem(xpNutritionPreferenceKey,'{"diet":"Vegan","allergy":');
  await save();
 });
 await page.reload();
 await page.waitForFunction(()=>xpIDBReady);
 expect(await page.evaluate(()=>xpNutritionProfile().status)).toBe('damaged');
});

test('Intelligent Safety restores protection in a fresh installation and retains it on old imports',async({page,browser})=>{
 await ready(page,'m',false);
 await confirmNutrition(page,{diet:'Vegan',allergy:['Milch'],exclusions:['F002']});
 const exportEvent=page.waitForEvent('download');
 await page.evaluate(()=>$('export').click());
 const fs=require('node:fs/promises');
 const exported=await fs.readFile(await (await exportEvent).path());
 const context=await browser.newContext({baseURL:new URL(page.url()).origin});
 try{
  const restored=await context.newPage();
  await restored.goto('/');
  await restored.waitForFunction(()=>xpIDBReady);
  expect(await restored.evaluate(()=>xpNutritionProfile().status)).toBe('setup');
  const importRecord=async(buffer)=>{
   await restored.locator('#import').setInputFiles({name:'backup.json',buffer,mimeType:'application/json'});
   await restored.getByRole('dialog',{name:'Sicherung wiederherstellen'}).getByRole('button',{name:'Sicherung übernehmen'}).click();
   await expect(restored.locator('#importstatus')).toContainText('Sicherung erfolgreich gespeichert');
  };
  await importRecord(exported);
  await expect.poll(async()=> (await canonical(restored)).nutritionProtection.selection.allergy).toEqual(['Milch']);
  const first=await canonical(restored);
  const older=JSON.parse(exported.toString('utf8'));delete older.nutritionProtection;older.waterGoal=3000;
  await importRecord(Buffer.from(JSON.stringify(older)));
  await expect.poll(async()=> (await canonical(restored)).waterGoal).toBe(3000);
  const next=await canonical(restored);
  expect(next.nutritionProtection.selection).toEqual(first.nutritionProtection.selection);
  expect(next.nutritionProtection.revision).not.toBe(first.nutritionProtection.revision);
 }finally{await context.close()}
});

test('Intelligent Safety invalidates a pending recipe confirmation inside the canonical cross-tab transaction',async({page,context})=>{
 await syntheticReviewedRecipes(page);
 await ready(page,'m',false);
 await confirmNutrition(page);
 await page.locator('fitlab-personal-dashboard .nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 const n=page.locator('fitlab-nutrition');
 await n.getByRole('button',{name:'Alle Rezepte'}).click();
 await n.locator('[data-id=R001] summary').click();
 await expect(n.getByRole('button',{name:'Ins Tagebuch übernehmen'})).toBeEnabled();

 const other=await context.newPage();
 await other.goto('/');
 await other.waitForFunction(()=>xpIDBReady);
 // Simulate a delayed BroadcastChannel message while the confirmation is pending.
 await page.evaluate(()=>{
  if(xpIDBChannel)xpIDBChannel.onmessage=null;
 });
 // Keep the first view stale even if its visibility triggers a normal sync.
 await page.evaluate(()=>{xpIDBSynchronize=async()=>{}});
 await n.getByRole('button',{name:'Ins Tagebuch übernehmen'}).click();
 await expect(n.getByRole('dialog')).toBeVisible();
 await confirmNutrition(other,{diet:'Vegan',allergy:['Milch']});
 await n.getByRole('dialog').getByRole('button',{name:'Bestätigen'}).click();
 await expect(n.getByText(/Ernährungsprofil, Rezeptfreigabe oder Datum hat sich geändert/)).toBeVisible();
 const saved=await canonical(other);
 expect(saved.nutritionProtection.selection.allergy).toEqual(['Milch']);
 expect(Object.values(saved.log).flat()).toEqual([]);
 await other.close();
});

test('Intelligent Safety serializes competing profile updates as whole revisions',async({page,context})=>{
 await ready(page,'m',false);
 await confirmNutrition(page);
 const other=await context.newPage();await other.goto('/');await other.waitForFunction(()=>xpIDBReady);
 for(const tab of [page,other])await tab.evaluate(()=>{xpIDBSynchronize=async()=>{};if(xpIDBChannel)xpIDBChannel.onmessage=null});
 const attempts=await Promise.allSettled([confirmNutrition(page,{allergy:['Milch']}),confirmNutrition(other,{allergy:['Ei']})]);
 expect(attempts.filter(x=>x.status==='fulfilled')).toHaveLength(1);
 const saved=await canonical(page);
 expect([['Milch'],['Ei']]).toContainEqual(saved.nutritionProtection.selection.allergy);
 await other.close();
});

test('Intelligent Safety holds unknown exclusions and the remaining production draft while distinguishing product checks',async({page})=>{
 await ready(page,'m',false);
 await confirmNutrition(page,{allergy:['Milch']});
 await page.locator('fitlab-personal-dashboard .nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 const n=page.locator('fitlab-nutrition');
 await n.getByRole('button',{name:'Alle Rezepte'}).click();
 await expect(n.locator('[data-id=R001] summary')).toContainText('Enthält Milch');
 await expect(n.locator('[data-id=R002] summary')).toContainText('Produktprüfung erforderlich für Milch');
 await page.getByRole('navigation',{name:'Studionavigation'}).getByRole('button',{name:'Story'}).click();
 await confirmNutrition(page);
 await page.locator('fitlab-personal-dashboard .nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 await n.getByRole('button',{name:'Alle Rezepte'}).click();
 await expect(n.locator('#catalog-list summary')).toHaveCount(30);
 await expect(n.locator('[data-id=R003] summary')).toContainText('Fachliche Rezeptfreigabe offen');
 await expect(n.locator('#catalog-list summary').filter({hasText:'Fachliche Rezeptfreigabe offen'})).toHaveCount(1);
 await page.evaluate(()=>xpNutritionStore({...xpNutritionProfile().selection,exclusions:['F999']},xpNutritionProfile().revision));
 expect(await page.evaluate(()=>xpNutritionProfile().status)).toBe('damaged');
});

test('Intelligent Safety validates goal wishes, requires confirmation, and pauses after protected changes',async({page})=>{
 await ready(page,'m',false);
 await page.evaluate(async()=>{Object.assign(state.p,{weight:90,goals:[0,2]});await save();xpGoalOpen()});
 const goal=page.locator('fitlab-goal');
 const check=async(target,days)=>{
  await goal.locator('#target').fill(String(target));await goal.locator('#days').fill(String(days));
  await goal.getByRole('button',{name:'Ziel prüfen',exact:true}).click();
 };
 await check(40,90);
 await expect(goal.locator('#reason')).toContainText('Untergewichtsbereich');
 await expect(goal.locator('#confirm')).toBeDisabled();
 for(const days of [1,7]){
  await check(85,days);
  await expect(goal.locator('#reason')).toContainText('Zeitraum zu kurz');
  await expect(goal.locator('#confirm')).toBeDisabled();
 }
 expect((await canonical(page)).goalIntelligence).toBeUndefined();
 await goal.locator('#adopt').click();
 expect(Number(await goal.locator('#days').inputValue())).toBeGreaterThan(7);
 await expect(goal.locator('#confirm')).toBeEnabled();
 await goal.locator('#muscle').fill('10');
 await goal.locator('#evaluate').click();
 await expect(goal.locator('#reason')).toContainText('Muskelzuwachs');
 await goal.locator('#muscle').clear();
 await check(85,98);
 await goal.locator('#confirm').click();
 await expect(goal.locator('#status')).toContainText('Ziel bestätigt');
 const accepted=(await canonical(page)).goalIntelligence;
 expect(accepted.goal.kinds).toEqual(['fatLoss','muscleGain']);
 const effects=await page.evaluate(()=>({goal:xpGoalCurrent().state,kcal:xpNutritionModel().target?.kcal,plan:makePlan(state.p).length,gate:xpBTrainingState().canStart}));
 expect(effects.goal).toBe('confirmed');expect(effects.kcal).toBeGreaterThan(0);expect(effects.plan).toBeGreaterThan(0);expect(effects.gate).toBe(true);
 await check(84,120);
 await goal.locator('#confirm').click();
 await expect(goal.locator('#status')).toContainText('Ziel bestätigt');
 expect((await canonical(page)).goalIntelligence.revision).not.toBe(accepted.revision);
 await page.evaluate(async()=>{state.p.minutes=70;await save()});
 expect(await page.evaluate(()=>[xpGoalCurrent().state,xpNutritionModel().target,xpBTrainingState().canStart])).toEqual(['paused',null,false]);
});

test('Intelligent Safety goal uses load, confirmed low intake, incomplete profile and recovery guards',async({page})=>{
 await ready(page,'m',false);
 const result=await page.evaluate(()=>{
  const engine=fitLabGoalIntelligence;
  const input={target:85,days:110,kinds:['fatLoss','muscleGain'],muscleKg:null};
  const base=structuredClone(state);base.p.weight=90;base.p.goals=[0,2];
  const status=state=>engine.evaluate(xpGoalContext(state),input).state;
  const high=structuredClone(base);Object.assign(high.p,{days:7,minutes:180,intensity:'7',adjust:-300});
  const incomplete=structuredClone(base);incomplete.p.age='';
  const low=structuredClone(high);const date=dateKey();
  low.log[date]=[{n:'Synthetisch',k:100,p:3,c:13,f:4,g:325,meal:'Mittagessen'}];low.coach={days:{[date]:{complete:true}}};
  const recovery=structuredClone(base);recovery.coach={days:{[date]:{sleep:4}}};
  const existing=state;state=recovery;
  try{return [status(base),status(high),status(incomplete),status(low),status(recovery),xpBTrainingState().canStart]}
  finally{state=existing}
 });
 expect(result).toEqual(['candidate','revise','blocked','blocked','blocked',false]);
});

test('Intelligent Safety books every recipe and supported portion via the guarded transaction in synthetic reviewed data',async({page})=>{
 test.setTimeout(120000);
 await syntheticReviewedRecipes(page);
 await ready(page,'m',false);
 await confirmNutrition(page);
 const failures=await page.evaluate(async()=>{
  const json=async name=>(await fetch('nutrition/'+name+'.json')).json();
  const [r,f,matrix]=await Promise.all(['recipes','foods','allergen-matrix'].map(json));
  const engine=fitLabNutritionEngine;
  const recipes=fitLabNutritionSafety.attachMatrix(engine.enrich(r.recipes,f.foods),matrix);
  const attributes={kcal:'k',protein_g:'p',available_carbs_g:'c',fat_g:'f',fiber_g:'fiber'};
  const errors=[],date=dateKey(),revision=xpNutritionProfile().revision;
  for(const recipe of recipes)for(const portion of engine.portions){
   const start=(state.log[date]||[]).length;
   const booked=await xpNutritionBook(recipe,portion,'Mittagessen',revision,date);
   const rows=(await xpIDBRead()).log[date]?.slice(start)||[];
   if(!booked||rows.length!==recipe.rows.length||!engine.nutrients.every(key=>recipe.values[key]==null
    ?rows.some(row=>row[attributes[key]]===null)
    :Math.abs(rows.reduce((sum,row)=>sum+row[attributes[key]]*row.g/100,0)-recipe.values[key]*portion)<1e-7)){
    errors.push([recipe.id,portion,booked,rows.length]);
   }
  }
  return errors;
 });
 expect(failures).toEqual([]);
});

test('Recipe Release shows actual recommendations and refreshes the budget after a real booking',async({page})=>{
 await ready(page,'m',false);
 await page.evaluate(async()=>{state.p.goals=[0,2];await save();premiumDashboard()});
 await confirmNutrition(page,{diet:'Vegan'});
 await page.locator('fitlab-personal-dashboard .nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 const n=page.locator('fitlab-nutrition');
 await n.locator('#meal').selectOption('mittag');
 await expect(n.locator('.slide img').first()).toBeVisible();
 await expect(n.getByText('Muskelaufbau',{exact:true})).toBeVisible();
 const initialBudget=await page.evaluate(()=>xpNutritionModel().budget);
 const current=await n.locator('.slide img').first().getAttribute('src');
 const id=current.match(/R\d{3}/)[0];
 const selected=n.locator('.recipe [data-action=portion][data-value="1"]');
 await selected.click();
 await n.locator('.recipe').getByRole('button',{name:'Ins Tagebuch übernehmen'}).click();
 await n.getByRole('dialog').getByRole('button',{name:'Bestätigen'}).click();
 await expect(n.getByText('Zutaten im Tagebuch gespeichert.')).toBeVisible();
 const model=await page.evaluate(()=>xpNutritionModel());
 expect(model.budget).not.toBe(initialBudget);
 expect(model.recent).toContain(id);
 await expect(n.locator('.daystats')).toHaveText(model.budget);
 expect((await canonical(page)).log[await page.evaluate(()=>dateKey())].every(row=>row.source.startsWith('FITLAB '+id))).toBe(true);
 await n.getByRole('button',{name:'Alle Rezepte'}).click();
 await expect(n.locator('#catalog-list > details')).toHaveCount(30);
 const held=n.locator('[data-id=R003]');
 await held.locator('summary').click();
 await expect(held.getByRole('button',{name:'Ins Tagebuch übernehmen'})).toBeDisabled();
});

test('Recipe Release checks 174 real bookings and six holds with no release override',async({page})=>{
 test.setTimeout(120000);
 await ready(page,'m',false);
 await confirmNutrition(page);
 const result=await page.evaluate(async()=>{
  const json=async name=>(await fetch('nutrition/'+name+'.json?v=391')).json();
  const [r,f,matrix]=await Promise.all(['recipes','foods','allergen-matrix'].map(json));
  const engine=fitLabNutritionEngine,safety=fitLabNutritionSafety;
  const recipes=safety.attachMatrix(engine.enrich(r.recipes,f.foods),matrix);
  const revision=xpNutritionProfile().revision,date=dateKey();
  const dietCounts=safety.diets.map(diet=>recipes.filter(recipe=>safety.recipeGate(recipe,safety.envelope('confirmed',revision,engine.defaults({diet}))).status==='checked').length);
  const attributes={kcal:'k',protein_g:'p',available_carbs_g:'c',fat_g:'f',fiber_g:'fiber'};
  const errors=[];let allowed=0,blocked=0;
  for(const recipe of recipes)for(const portion of engine.portions){
   const before=(state.log[date]||[]).length;
   const booked=await xpNutritionBook(recipe,portion,'Mittagessen',revision,date);
   const rows=(await xpIDBRead()).log[date]?.slice(before)||[];
   if(booked)allowed++;else blocked++;
   const correct=recipe.id==='R003'?!booked&&!rows.length:booked&&rows.length===recipe.rows.length&&engine.nutrients.every(key=>recipe.values[key]===null
    ?rows.some(row=>row[attributes[key]]===null)
    :Math.abs(rows.reduce((total,row)=>total+row[attributes[key]]*row.g/100,0)-recipe.values[key]*portion)<1e-7);
   if(!correct)errors.push([recipe.id,portion,booked,rows.length]);
  }
  return {allowed,blocked,dietCounts,errors};
 });
 expect(result).toEqual({allowed:174,blocked:6,dietCounts:[29,20,16,7],errors:[]});
});

test('Recipe Release shows the R017 notice in the catalog and confirmation before any booking',async({page})=>{
 await ready(page,'m',false);
 await confirmNutrition(page);
 await page.locator('fitlab-personal-dashboard .nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 const n=page.locator('fitlab-nutrition');
 await n.getByRole('button',{name:'Alle Rezepte'}).click();
 const card=n.locator('[data-id=R017]');
 await expect(card.locator('summary')).toContainText('Schwangerschaft und Stillzeit');
 await card.locator('summary').click();
 await card.getByRole('button',{name:'Ins Tagebuch übernehmen'}).click();
 await expect(n.getByRole('dialog')).toContainText('Schwangerschaft und Stillzeit');
 await n.getByRole('dialog').getByRole('button',{name:'Abbrechen'}).click();
 expect(Object.values((await canonical(page)).log).flat()).toHaveLength(0);
});

async function addStudioMeal(page,label,grams){
 await page.evaluate(()=>tab('nutrition'));
 const studio=page.locator('fitlab-food-studio');
 await studio.getByText('Weitere Tagebuchfunktionen',{exact:false}).click();
 await studio.getByRole('link',{name:/Eigenes Lebensmittel erfassen/}).click();
 const form=studio.getByRole('dialog');
 await form.getByLabel('Name',{exact:true}).fill(label);
 for(const [key,value] of Object.entries({k:'172',p:'10',c:'24',f:'4',g:String(grams)})){
  await form.locator('[name='+key+']').fill(value);
 }
 await form.getByRole('button',{name:'Eintragen',exact:true}).click();
 await expectMealSaved(page,label,grams);
}

test('Central Safety agrees across the baseline plan, recipes, coach and training and reopens after correction',async({page})=>{
 await ready(page,'m',false);
 await confirmNutrition(page);
 const snapshot=()=>page.evaluate(()=>{
  const d=xpSafetyDecision();
  return {target:calc(state.p)?.k??null,recipeTarget:xpNutritionModel().target?.kcal??null,
   recipesBlocked:xpNutritionModel().blocked,plan:makePlan(state.p).length,canStart:xpBTrainingState().canStart,
   coach:xp15Advice().title,recovery:xp161aRecoveryGate().reason,recoveryCard:recoveryHTML(),decision:d.advice?.title??null,goal:d.active.state};
 });
 const normal=await snapshot();
 expect(normal).toMatchObject({recipesBlocked:false,canStart:true,goal:'baseline'});
 expect(normal.plan).toBeGreaterThan(0);
 await page.evaluate(async()=>{
  state.p.goals=[0,2];await save();tab('profile');
  for(const [id,value] of Object.entries({days:'7',minutes:'180',intensity:'7',adjust:'-300'})){
   const input=$(id);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));await xpAQueue;
  }
  tab('today');
 });
 await page.reload();await page.waitForFunction(()=>xpIDBReady);
 const held=await snapshot();
 expect(held).toMatchObject({target:null,recipeTarget:null,recipesBlocked:true,plan:0,canStart:false,
  decision:'Trainingslast und Energieziel abstimmen',coach:'Trainingslast und Energieziel abstimmen',goal:'baseline'});
 expect(held.recovery).toContain('1.260 geplante Minuten');
 expect(held.recoveryCard).toContain(held.recovery);
 await page.locator('fitlab-personal-dashboard .nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
 const nutrition=page.locator('fitlab-nutrition');
 await expect(nutrition.getByText(/keine passende persönliche Empfehlung/)).toBeVisible();
 await nutrition.getByRole('button',{name:'Alle Rezepte'}).click();
 await expect(nutrition.locator('#catalog-list summary')).toHaveCount(30);
 await nutrition.locator('[data-id=R003] summary').click();
 await expect(nutrition.locator('[data-id=R003] [data-action=book]')).toBeDisabled();
 await nutrition.locator('[data-id=R001] summary').click();
 await expect(nutrition.locator('[data-id=R001] [data-action=book]')).toBeEnabled();
 await nutrition.locator('[data-id=R001] [data-action=book]').click();
 await nutrition.getByRole('dialog').getByRole('button',{name:'Bestätigen'}).click();
 await expect(nutrition.getByText('Zutaten im Tagebuch gespeichert.')).toBeVisible();
 await nutrition.getByRole('link',{name:/Tagebuch/}).click();
 await addStudioMeal(page,'Manuelles Tagebuch während Schutzpause',125);

 // A protected day may already contain entries. Only the live budget reopens, never the historic snapshot.
 await page.evaluate(async()=>{Object.assign(state.p,{days:4,minutes:60});await save();render()});
 const resumed=await snapshot();
 expect(resumed).toMatchObject({recipesBlocked:false,canStart:true,decision:null});
 expect(resumed.target).toBeGreaterThan(0);
 expect(resumed.plan).toBeGreaterThan(0);
 expect((await canonical(page)).dayTargets?.[await page.evaluate(()=>dateKey())]).toBeUndefined();
});

test('Central Safety reevaluates confirmed goals, high load at maintenance, and low intake',async({page})=>{
 await ready(page,'m',false);
 await confirmNutrition(page);
 const decision=()=>page.evaluate(()=>{const d=xpSafetyDecision();return [d.active.state,d.target?.k??null,d.training.locked,d.recommendationsAllowed]});
 await page.evaluate(async()=>{Object.assign(state.p,{weight:90,goals:[0,2]});await save()});
 expect(await page.evaluate(()=>xpGoalConfirm({target:85,days:120,kinds:['fatLoss','muscleGain'],muscleKg:null},fitLabGoalIntelligence.fingerprint(state.p)))).toBe(true);
 expect(await decision()).toEqual(['confirmed',expect.any(Number),false,true]);
 await page.evaluate(async()=>{Object.assign(state.p,{days:7,minutes:180,intensity:'7'});await save()});
 expect(await decision()).toEqual(['paused',null,true,false]);
 expect(await page.evaluate(()=>xpGoalConfirm({target:90,days:60,kinds:['maintain'],muscleKg:null},fitLabGoalIntelligence.fingerprint(state.p)))).toBe(true);
 expect(await decision()).toEqual(['confirmed',expect.any(Number),false,true]);
 await page.evaluate(async()=>{
  const date=dateKey();
  state.log[date]=[{n:'Synthetisch',g:325,k:100,p:3,c:13,f:4,meal:'Mittagessen',_fid:xpAId()}];
  await save();
  coachData().days[date]={complete:true};
  await save();
 });
 expect(await decision()).toEqual(['paused',null,true,false]);
});

for(const kind of ['scheduled','free']){
 test('Central Safety denies a stale '+kind+' start against canonical profile changes in another tab',async({page,context})=>{
  await ready(page,'m',false);
  const other=await context.newPage();await other.goto('/');await other.waitForFunction(()=>xpIDBReady);
  await page.evaluate(()=>{xpIDBSynchronize=async()=>{};if(xpIDBChannel)xpIDBChannel.onmessage=null;window.alert=()=>{}});
  expect(await page.evaluate(()=>xpBTrainingState().canStart)).toBe(true);
  await other.evaluate(async()=>{Object.assign(state.p,{days:7,minutes:180,intensity:'7',goals:[0,2],adjust:-300});await save()});
  expect(await page.evaluate(()=>xpBTrainingState().canStart)).toBe(true);
  const result=await page.evaluate(async kind=>{
   if(kind==='scheduled'){selectedTrainingDay=0;startTraining()}
   else{xp13Mode='free';xp13Ids=xp13Eligible().slice(0,1).map(x=>x[0]);if(!xp13Ids.length)throw Error('No eligible free exercise');xp13Start()}
   await xpAQueue;
   return {draft:!!state.trainingDraft,canonical:!!(await xpIDBRead()).trainingDraft,storageLocked:xpABlocked};
  },kind);
  expect(result).toEqual({draft:false,canonical:false,storageLocked:false});
  await addStudioMeal(page,'Tagebuch nach verweigertem Start',125);
  expect((await canonical(other)).p.days).toBe(7);
  await other.close();
 });
}

test('Unified Premium diary keeps a fixed studio during native document scrolling and reflects real entries',async({page})=>{
 await ready(page,'m',false);
 await page.evaluate(()=>xpPersonalNavigate('diary'));
 const studio=page.locator('fitlab-food-studio');
 await studio.getByText('Weitere Tagebuchfunktionen').click();
 await studio.getByRole('link',{name:/Eigenes Lebensmittel erfassen/}).click();
 const form=studio.getByRole('dialog');
 await form.getByLabel('Name',{exact:true}).fill('Food Studio Gegenprobe');
 for(const [key,value] of Object.entries({k:'172',p:'10',c:'24',f:'4',g:'100'}))await form.locator('[name='+key+']').fill(value);
 await form.getByRole('button',{name:'Eintragen',exact:true}).click();
 await expect(studio.locator('[data-intake]')).toHaveText('172');
 const background=()=>studio.evaluate(el=>{
  const style=getComputedStyle(el,'::before');
  return [style.position,style.backgroundImage,style.top];
 });
 const before=await background();
 expect(before[0]).toBe('fixed');expect(before[1]).toContain('food-studio');
 await page.evaluate(()=>window.scrollTo({top:480,behavior:'instant'}));
 expect(await page.evaluate(()=>scrollY)).toBe(480);
 expect(await background()).toEqual(before);
 const outer=await page.evaluate(()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]);
 expect(outer[1]).toBe(outer[0]);
});

test('Unified Premium goal chart distinguishes measured history and an unconfirmed goal',async({page})=>{
 await ready(page,'m',false);
 await page.evaluate(()=>xpGoalOpen());
 const g=page.locator('fitlab-goal');
 await expect(g.locator('#goal-chart')).toContainText('Noch keine dokumentierten Gewichte');
 await g.getByRole('button',{name:'Zurück'}).click();
 await page.evaluate(()=>{
  coachData().days[coachDate(-5)]={weight:81.5};coachData().days[coachDate(-1)]={weight:80};
  xpGoalOpen();
 });
 await expect(g.getByRole('img',{name:/Gemessener Gewichtsverlauf/})).toBeVisible();
 await expect(g.locator('#goal-chart circle')).toHaveCount(2);
 await expect(g.locator('#goal-chart [stroke-dasharray]')).toHaveCount(0);
 await expect(g.locator('.goal-scene')).toHaveCSS('position','fixed');
});

test('Unified Premium recipe rail responds to a native touch swipe and keeps the detail in sync',async({browser,browserName})=>{
 test.skip(browserName!=='chromium','Native touch input uses Chromium CDP; WebKit covers the visible tap and keyboard controls.');
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,baseURL:test.info().project.use.baseURL});
 try{
  const page=await context.newPage();
  await ready(page,'m',false);await confirmNutrition(page);
  await page.locator('fitlab-personal-dashboard .nutrition .action').click();
 await page.locator('fitlab-food-studio').getByRole('link',{name:/Rezeptwelt/}).click();
  const n=page.locator('fitlab-nutrition');
  await n.locator('#meal').selectOption('mittag');
  const track=n.locator('.slider');
  await track.scrollIntoViewIfNeeded();
  const title=n.locator('#slide-copy h2');
  const before=await title.textContent();
  const {x,y,width,height}=await track.boundingBox();
  const cdp=await context.newCDPSession(page);
  const center=y+height/2;
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x+width*.83,y:center}]});
  for(let i=1;i<=7;i++){
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+width*(.83-i*.095),y:center}]});
  }
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await expect(title).not.toHaveText(before);
  await expect.poll(async()=>n.evaluate(host=>{
   const root=host.shadowRoot, rail=root.querySelector('.slider');
   const active=root.querySelector('#slide-copy'), detail=root.querySelector('.recipe h2');
   const slide=active?.closest('.slide');
   if(!slide||!detail)return false;
   const distance=slide.offsetLeft-rail.firstElementChild.offsetLeft-rail.scrollLeft;
   return Math.abs(distance)<=1&&active.querySelector('h2')?.textContent===detail.textContent;
  })).toBe(true);
  await expect(track).toHaveCSS('scroll-snap-type','x mandatory');
 }finally{await context.close()}
});

test('Unified Premium workout uses the actual exercise and preserves draft on horizontal navigation',async({page})=>{
 await ready(page,'f',false);
 await page.evaluate(()=>{tab('training');selectedTrainingDay=0;startTraining()});
 await expect.poll(async()=>Boolean((await canonical(page)).trainingDraft)).toBe(true);
 const before=(await canonical(page)).trainingDraft;
 const header=page.locator('#trainingout .workHero');
 await expect(header).toBeVisible();
 const scene=page.locator('#fitlab-scene');
 await expect(scene).toHaveCSS('position','fixed');
 await expect(page.locator('body')).toHaveAttribute('data-premium-avatar','f');
 await expect(page.locator('body')).toHaveAttribute('data-premium-exercise',before.items[0].id);
 await header.evaluate(el=>{
  el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:8,clientX:275,clientY:30}));
  el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:8,clientX:100,clientY:31}));
 });
 await expect.poll(()=>page.evaluate(()=>focus63)).toBe(1);
 await expect(page.locator('body')).toHaveAttribute('data-premium-exercise',before.items[1].id);
 expect((await canonical(page)).trainingDraft).toEqual(before);
});

test('Design Fidelity diary emphasizes both energy rings and uses the dark studio for active inputs',async({page})=>{
 await page.setViewportSize({width:320,height:812});
 await ready(page,'m',false);
 await addStudioMeal(page,'Studio balance',100);
 const studio=page.locator('fitlab-food-studio');
 const energy=studio.locator('.energy-ring'),macros=studio.locator('.mini-dial');
 await expect(energy).toHaveCount(2);
 await expect(macros).toHaveCount(3);
 const widths=elements=>elements.map(el=>el.offsetWidth);
 const [intake,burn]=await energy.evaluateAll(widths);
 const [protein,carbs,fat]=await macros.evaluateAll(widths);
 expect(intake).toBe(burn);
 expect(intake).toBeGreaterThan(2*protein);
 expect([carbs,fat]).toEqual([protein,protein]);
 await studio.locator('a[href="#date"]').click();
 const dialog=studio.getByRole('dialog',{name:'Datum wählen'});
 await expect(dialog.getByLabel('Datum',{exact:true})).toHaveCSS('color-scheme','dark');
 await expect(dialog).toHaveCSS('background-image',/linear-gradient/);
 await expect(dialog).toHaveCSS('background-image',/rgba\(18, 29, 24,/);
});

test('Design Fidelity training and recovery show only recorded and planned values',async({page})=>{
 await ready(page,'m',false);
 await page.evaluate(()=>tab('training'));
 const ring=page.locator('#xpPremiumTraining .ring-meter');
 const planned=await page.evaluate(()=>makePlan(state.p).length);
 await expect(ring).toHaveText('0 / '+planned);
 await expect(page.locator('#xpPremiumTraining .plan-photo')).toBeVisible();
 await page.evaluate(()=>{tab('today');xpOpen('coach')});
 const signals=page.locator('.recovery-rings .ring-meter');
 await expect(signals).toHaveText(['–','–','–']);
 await page.evaluate(async()=>{
  coachData().days[dateKey()]={sleep:5,energy:2,soreness:3,complete:false};
  await save();render();xpOpen('coach');
 });
 await expect(signals).toHaveText(['5 h','2/5','3/4']);
 await expect(page.locator('.recovery-guidance')).toContainText('Heute Erholung priorisieren');
 expect(await page.evaluate(()=>xpBTrainingState().canStart)).toBe(false);
});

test('Design Fidelity goal chart requires a confirmed goal and removes the path on a live safety pause',async({page})=>{
 await ready(page,'m',false);
 await page.evaluate(async()=>{
  Object.assign(state.p,{weight:88,goals:[0,2]});
  const measured=weight=>({weight,waist:null,fat:null,sleep:7.5,energy:4,soreness:1,complete:false});
  coachData().days[coachDate(-7)]=measured(89);
  coachData().days[dateKey()]=measured(88);
  if(!await save())throw new Error('Could not persist synthetic measurements');
  xpGoalOpen();
 });
 const goal=page.locator('fitlab-goal');
 await expect(goal.locator('.goal-path')).toHaveCount(0);
 await goal.locator('#target').fill('85');
 await goal.locator('#days').fill('84');
 await goal.locator('#evaluate').click();
 await goal.locator('#confirm').click();
 await expect(goal.locator('.goal-path')).toBeVisible();
 await expect(goal.locator('.goal-path-legend')).toContainText('Keine Vorhersage');
 await page.evaluate(async()=>{
  Object.assign(coachData().days[dateKey()],{sleep:4,soreness:4,energy:1});
  await save();render();
 });
 await expect(goal.locator('#goal-chart circle')).toHaveCount(2);
 await expect(goal.locator('.goal-path')).toHaveCount(0);
});

test('Design Fidelity import dialog cancels and rejects a stale confirmation across tabs',async({page,context})=>{
 await ready(page,'m',false);
 const original=await canonical(page);
 const payload={name:'other-backup.json',mimeType:'application/json',
  buffer:Buffer.from(JSON.stringify({...original,waterGoal:2750}))};
 const dialog=page.getByRole('dialog',{name:'Sicherung wiederherstellen'});
 await page.locator('#import').setInputFiles(payload);
 await expect(dialog.getByRole('button',{name:'Abbrechen'})).toBeFocused();
 await page.keyboard.press('Escape');
 await expect(dialog).toHaveCount(0);
 expect(await canonical(page)).toEqual(original);
 await page.locator('#import').setInputFiles(payload);
 await expect(dialog).toBeVisible();
 const other=await context.newPage();
 try{
  await other.goto(page.url());await other.waitForFunction(()=>xpIDBReady);
  await other.evaluate(async()=>{state.waterGoal=3050;await save()});
  await expect.poll(()=>page.evaluate(()=>state.waterGoal)).toBe(3050);
  await dialog.getByRole('button',{name:'Sicherung übernehmen'}).click();
  const stale=page.getByRole('dialog',{name:'Daten geändert'});
  await expect(stale).toContainText('Die Daten wurden inzwischen geändert');
  expect((await canonical(page)).waterGoal).toBe(3050);
  await stale.getByRole('button',{name:'Schließen'}).click();
 }finally{await other.close()}
});

test('Design Fidelity chips stay operable with keyboard and keep protection fields separate',async({page})=>{
 await ready(page,'m',false);await confirmNutrition(page);
 await page.evaluate(()=>xpNutritionOpen());
 const form=page.locator('fitlab-nutrition .profile-food');
 await page.locator('fitlab-nutrition #preferences > summary').click();
 const chip=form.getByRole('checkbox',{name:'Milch',exact:true}).first();
 await expect(chip).toHaveCSS('clip-path','inset(50%)');
 await chip.focus();await page.keyboard.press('Space');
 await expect(chip).toBeChecked();
 await form.getByRole('button',{name:'Speichern'}).click();
 await expect.poll(async()=> (await canonical(page)).nutritionProtection.selection.allergy).toContain('Milch');
});

test('Premium dashboard reflects saved cockpit selection and order after reload',async({page})=>{
 await ready(page,'m',false);
 const dashboard=page.locator('fitlab-personal-dashboard');
 await dashboard.getByRole('link',{name:'Einstellungen'}).click();
 const studio=page.locator('fitlab-studio');
 await studio.locator('[data-cockpit]').click();
 await studio.getByLabel('Kalorien',{exact:true}).uncheck();
 await studio.getByLabel('Protein',{exact:true}).check();
 await studio.getByRole('button',{name:'Protein nach oben'}).click();
 await page.locator('#studioChrome .studio-back').click();
 const labels=dashboard.locator('.tiles .tile > span');
 await expect(labels).toHaveText(['Training','Wasser','Protein','Coach']);
 await page.goto('/');
 await page.reload();
 await expect(labels).toHaveText(['Training','Wasser','Protein','Coach']);
 await expect(dashboard.locator('.tile[data-metric=water] strong')).toHaveText('0,00 l');
});

test('Progress Studio opens and focuses the existing training history beyond its period filter',async({page})=>{
 await ready(page,'m',false);
 await page.evaluate(async()=>{
  state.trainingHistory=[{date:coachDate(-40),type:'full',minutes:37,items:[{id:'bp',sets:[{reps:8,weight:14,done:true}]}]}];
  await save();
 });
 const before=await canonical(page);
 await page.goto('/?bereich=progress');
 const studio=page.locator('fitlab-studio');
 await studio.getByRole('button',{name:'Training',exact:true}).click();
 await expect(studio).toContainText('Keine abgeschlossenen Einheiten im Zeitraum.');
 await studio.getByRole('button',{name:'Trainingshistorie öffnen'}).click();
 const panel=page.locator('#xpTrainingHistory');
 await expect(panel).toHaveAttribute('open','');
 await expect(panel.locator('[data-training-history-title]')).toBeFocused();
 await expect(panel.locator('[data-training-index="0"]')).toContainText('37 Min.');
 expect((await canonical(page)).trainingHistory).toEqual(before.trainingHistory);
});

test('Premium training start shows the actual week, plan selection and guarded workout entry',async({page})=>{
 await ready(page,'f',false);
 await page.goto('/?bereich=training');
 const hero=page.locator('#xpPremiumTraining');
 await expect(hero.getByRole('heading',{name:'Dein Training.'})).toBeVisible();
 await expect(page.locator('#fitlab-scene')).toHaveCSS('background-image',/training-female/);
 const plan=await page.evaluate(()=>makePlan(state.p));
 await expect(hero.locator('.ring-meter')).toHaveText('0 / '+plan.length);
 await page.evaluate(async()=>{
  const slot=makePlan(state.p)[0];
  state.trainingHistory=[{date:dateKey(),type:slot.type,planDay:slot.day,origin:'weekly',items:[{id:slot.items[0].id,sets:[{reps:8,weight:0,done:true}]}]}];
  await save();render();
 });
 await expect(hero.locator('.ring-meter')).toHaveText('1 / '+plan.length);
 await hero.locator('[data-plan-index="1"]').click();
 await expect(hero.locator('[data-plan-index="1"]')).toHaveAttribute('aria-pressed','true');
 await expect(hero.locator('.training-totals dd')).toHaveText([plan[1].duration+' Min.',String(plan[1].items.length),String(plan[1].items.reduce((sum,it)=>sum+it.sets,0))]);
 await page.evaluate(async()=>{await xpSaveRecoveryCheck({sleep:4,energy:1,soreness:4});render();});
 expect(await page.evaluate(()=>xpBTrainingState().canStart)).toBe(false);
 await expect(hero.locator('[data-plan-start]:enabled')).toHaveCount(0);
 await page.evaluate(async()=>{await xpSaveRecoveryCheck({sleep:8,energy:5,soreness:0});render();});
 await hero.locator('[data-plan-index="1"]').click();
 await hero.locator('[data-plan-start]').click();
 await expect(page.locator('#xpPremiumWorkout')).toBeVisible();
 expect((await canonical(page)).trainingDraft.day).toBe(plan[1].day);
});

test('Immersive set entry persists load, repetitions and confirmation after reopening',async({page})=>{
 await ready(page,'m',false);
 await page.goto('/?bereich=training');
 await page.locator('#xpPremiumTraining [data-plan-start]').click();
 const card=page.locator('#trainingout .workFocus:visible');
 const row=card.locator('.setline').first();
 await expect(card.locator('.set-panel-head')).toContainText('Deine Sätze.');
 const inputs=row.getByRole('spinbutton');
 await inputs.nth(1).fill('12.5');
 await inputs.first().fill('9');
 await row.getByRole('button').click();
 const stored=async()=>(await canonical(page)).trainingDraft?.items[0].sets[0];
 await expect.poll(stored).toMatchObject({weight:12.5,reps:9,done:true});
 await page.reload();
 await page.getByRole('button',{name:'Training fortsetzen',exact:true}).click();
 await expect(inputs.nth(1)).toHaveValue('12.5');
 await expect(inputs.first()).toHaveValue('9');
 await expect(row.getByRole('button')).toHaveAttribute('aria-pressed','true');
 await expect(card.locator('.set-panel-head small')).toHaveText(/^1 \/ /);
});

test('Immersive rest timer extends, restores remaining time and skips the pause',async({page})=>{
 await page.setViewportSize({width:375,height:812});
 await ready(page,'m',false);
 await page.goto('/?bereich=training');
 await page.locator('#xpPremiumTraining [data-plan-start]').click();
 const row=page.locator('#trainingout .workFocus:visible .setline').first();
 await row.getByRole('spinbutton').first().fill('9');
 await row.getByRole('button').click();
 const panel=page.locator('#pauseDisplay');
 await expect(panel.getByText('Satzpause',{exact:true})).toBeVisible();
 const clock=panel.getByRole('timer');
 await expect(clock).toHaveCSS('font-size','28px');
 const saved=()=>page.evaluate(()=>JSON.parse(fitStore161.getItem('fitnesslab-pause')));
 const initial=await saved();
 await panel.getByRole('button',{name:'+15 s',exact:true}).click();
 const end=initial.end+15000;
 expect((await saved()).end).toBe(end);
 await page.clock.setFixedTime(new Date(end-17000));
 await page.reload();
 await page.getByRole('button',{name:'Training fortsetzen',exact:true}).click();
 await expect(clock).toHaveText('00:17');
 await panel.getByRole('button',{name:'Weiter'}).click();
 await expect(panel).toBeHidden();
 expect(await saved()).toBeNull();
 await page.reload();
 await page.getByRole('button',{name:'Training fortsetzen',exact:true}).click();
 await expect(row.getByRole('button')).toHaveAttribute('aria-pressed','true');
 await expect(panel).toBeHidden();
});

test('Immersive exercise navigation shows the selected exercise and its actual set progress',async({page})=>{
 await page.setViewportSize({width:375,height:812});
 await ready(page,'m',false);
 await page.goto('/?bereich=training');
 await page.locator('#xpPremiumTraining [data-plan-start]').click();
 const items=await page.evaluate(()=>state.trainingDraft.items.map(item=>({name:exBy(item.id)[1],sets:item.sets.length})));
 const hero=page.locator('#xpPremiumWorkout');
 const choices=page.getByRole('group',{name:'Übung auswählen'}).getByRole('button');
 const card=page.locator('.workFocus:visible');
 const check=async(index,done)=>{
  await expect(hero.getByRole('heading')).toHaveText(items[index].name);
  await expect(hero.locator('.premium-kicker')).toHaveText('Aktives Workout · '+String(index+1).padStart(2,'0')+' / '+String(items.length).padStart(2,'0'));
  await expect(hero.locator('p')).toContainText(done+' / '+items[index].sets+' Sätze');
  await expect(card.locator('.set-panel-head small')).toHaveText(done+' / '+items[index].sets+' Sätze');
  await expect(choices.nth(index)).toHaveAttribute('aria-current','true');
 };
 await check(0,0);
 const row=card.locator('.setline').first();
 await row.getByRole('spinbutton').first().fill('9');
 await row.getByRole('button').click();
 await check(0,1);
 await expect(choices.nth(1)).toHaveText(items[1].name);
 await choices.nth(1).click();
 await check(1,0);
 await card.getByRole('button',{name:'‹ '+items[0].name,exact:true}).click();
 await check(0,1);
 await card.getByRole('button',{name:items[1].name+' →',exact:true}).click();
 await check(1,0);
});

test('Immersive workout finish reflects confirmed data and opens the persisted history entry',async({page})=>{
 await page.setViewportSize({width:375,height:812});
 await ready(page,'m',false);
 await page.goto('/?bereich=training');
 await page.locator('#xpPremiumTraining [data-plan-start]').click();
 const row=page.locator('.workFocus:visible .setline').first();
 await row.getByRole('spinbutton').nth(1).fill('12.5');
 await row.getByRole('spinbutton').first().fill('9');
 await row.getByRole('button').click();
 const draft=(await canonical(page)).trainingDraft;
 const total=draft.items.reduce((sum,item)=>sum+item.sets.length,0);
 await page.locator('.workHero').getByRole('button',{name:'Zum Abschluss'}).click();
 await page.getByLabel('Tatsächliche Trainingsdauer (Minuten)').fill('23');
 await page.getByRole('button',{name:'Training speichern',exact:true}).click();
 const confirm=page.getByRole('dialog',{name:'Teilabschluss speichern'});
 await expect(confirm).toBeVisible();
 expect((await canonical(page)).trainingHistory||[]).toHaveLength(0);
 await confirm.getByRole('button',{name:'Teilabschluss speichern'}).click();
 const summary=page.getByRole('dialog',{name:'Teilweise absolviert'});
 await expect(summary.getByRole('heading',{name:'Stark gemacht.'})).toBeVisible();
 await expect(summary).toContainText('1/'+total+' Sätze');
 await expect(summary).toContainText('23,0 Min.');
 await summary.getByRole('button',{name:'Ergebnis ansehen'}).click();
 await expect(page.locator('#xpTrainingHistory [data-training-index="0"]')).toBeFocused();
 await page.reload();
 const saved=await canonical(page);
 expect(saved.trainingDraft).toBeFalsy();
 expect(saved.trainingHistory).toHaveLength(1);
 expect(saved.trainingHistory[0]).toMatchObject({minutes:23,type:draft.type,items:draft.items});
 expect(saved.trainingHistory[0].items.flatMap(item=>item.sets).filter(set=>set.done)).toMatchObject([{weight:12.5,reps:9}]);
});

test('Mobile training has one primary start and docked exercise controls',async({browser})=>{
 const context=await browser.newContext({viewport:{width:375,height:812},isMobile:true,hasTouch:true});
 try{
  const page=await context.newPage();
  const cdp=await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{bottom:34}});
  await ready(page,'m',false);
  await page.goto('/?bereich=training');
  await expect(page.getByRole('heading',{name:/^Dein Training\.?$/})).toHaveCount(1);
  const start=page.locator('#training :is([data-today-start],[data-plan-start]):visible');
  await expect(start).toHaveCount(1);
  const hit=locator=>locator.evaluate(el=>{
   const r=el.getBoundingClientRect();
   return r.top>=0&&r.bottom<=innerHeight&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  });
  const nav=page.locator('#studioChrome nav');
  expect(await page.evaluate(()=>scrollY)).toBe(0);
  expect(await hit(start)).toBe(true);
  expect((await start.boundingBox()).y+(await start.boundingBox()).height).toBeLessThan((await nav.boundingBox()).y);
  await start.tap();
  const card=page.locator('.workFocus:visible');
  const controls=card.locator('.workSteps');
  const next=controls.getByRole('button').last();
  const docked=async()=>{
   await expect.poll(async()=>Math.abs(await controls.evaluate(el=>el.getBoundingClientRect().bottom)-(await nav.boundingBox()).y)).toBeLessThan(2);
   expect(await hit(next)).toBe(true);
  };
  await docked();
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
  await docked();
  await page.evaluate(()=>scrollTo({top:550,behavior:'instant'}));
  expect(await page.evaluate(()=>scrollY)).toBeGreaterThan(0);
  await docked();
  const row=card.locator('.setline').last();
  await row.evaluate(el=>el.scrollIntoView({block:'end',behavior:'instant'}));
  expect(await row.evaluate(el=>el.getBoundingClientRect().bottom)).toBeLessThanOrEqual((await controls.boundingBox()).y);
  const reps=row.getByRole('spinbutton').first();
  expect(await hit(reps)).toBe(true);
  await reps.tap();
  await reps.fill('11');
  expect(await hit(reps)).toBe(true);
  const firstName=await card.locator('h3').first().textContent();
  await next.tap();
  await expect(card.locator('h3').first()).not.toHaveText(firstName);
  await controls.getByRole('button').first().tap();
  await expect(card.locator('h3').first()).toHaveText(firstName);
  await expect(reps).toHaveValue('11');
 }finally{await context.close()}
});

test('Food Studio energy overview compares diary intake with the full-day model',async({page},testInfo)=>{
 await page.setViewportSize({width:390,height:844});
 await ready(page,'m',false);
 await page.evaluate(async()=>{
  state.log[dateKey()]=[{n:'Haferflocken',meal:meals[0],g:100,k:360,p:13,c:60,f:7,fiber:10,_fid:'test-oats'}];
  state.water[dateKey()]=750;
  await save();
 });
 await page.evaluate(()=>xpPersonalNavigate('diary'));
 const studio=page.locator('fitlab-food-studio');
 const model=await page.evaluate(()=>studioRead(dateKey()));
 const fmt=n=>n.toLocaleString('de-DE',{maximumFractionDigits:1});
 expect(model.target.tdee).toBeGreaterThan(360);
 await expect(studio.locator('[data-burn]')).toHaveText(fmt(model.target.tdee));
 await expect(studio.locator('[data-intake]')).toHaveText('360');
 await expect(studio.locator('[data-balance]')).toHaveText(fmt(360-model.target.tdee)+' kcal');
 await expect(studio.locator('.remaining b')).toHaveText(fmt(model.target.k-360)+' kcal');
 await expect(studio.locator('.mini-meter').first()).toContainText('13');
 expect(await studio.evaluate(el=>getComputedStyle(el,'::before').position)).toBe('fixed');
 await page.screenshot({path:testInfo.outputPath('energie.png'),animations:'disabled'});
 await studio.locator('.water').scrollIntoViewIfNeeded();
 await expect(studio.locator('.water')).toContainText('0,75 l');
 await page.screenshot({path:testInfo.outputPath('tagebuch.png'),animations:'disabled'});
 await studio.getByRole('link',{name:'Vortag'}).click();
 await expect(studio.locator('[data-burn]')).toHaveText('–');
 await expect(studio.locator('[data-balance]')).toHaveText('–');
});

test('Food Studio mobile capture returns to the meal and refreshes the diary',async({page},testInfo)=>{
 await page.setViewportSize({width:390,height:844});
 await ready(page,'m',false);
 await page.evaluate(async()=>{
  const oat={n:'Haferflocken',k:360,p:13,c:60,f:7,fiber:10,g:80,meal:meals[0]};
  state.log[coachDate(-1)]=[{...oat,_fid:'prior-oats'}];
  state.favorites=[{n:'Naturjoghurt',k:60,p:4,c:5,f:2}];await save();
  xpPersonalNavigate('diary');
 });
 const studio=page.locator('fitlab-food-studio'),dialog=studio.getByRole('dialog');
 const open=studio.getByRole('link',{name:'Mittagessen hinzufügen'});
 await open.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
 const y=await page.evaluate(()=>scrollY);
 await open.click();
 await expect(dialog.getByRole('button',{name:'Naturjoghurt'})).toBeVisible();
 await expect(dialog.getByRole('heading',{name:'Zuletzt verwendet'})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('suche.png'),animations:'disabled'});
 await dialog.getByRole('button',{name:'Haferflocken',exact:true}).click();
 await expect(dialog.getByRole('radio',{name:'Mittagessen'})).toBeChecked();
 await dialog.getByRole('button',{name:'100 g',exact:true}).click();
 await dialog.getByRole('button',{name:'+10 g',exact:true}).click();
 await dialog.getByRole('button',{name:'−10 g',exact:true}).click();
 await dialog.getByRole('radio',{name:'Abendessen'}).check();
 await page.screenshot({path:testInfo.outputPath('portion.png'),animations:'disabled'});
 await dialog.getByRole('button',{name:'Eintragen',exact:true}).click();
 await expect(studio.locator('[data-intake]')).toHaveText('360');
 await expect(studio.locator('.mini-meter').first()).toContainText('13');
 const target=await page.evaluate(()=>studioRead(dateKey()).target.tdee);
 await expect(studio.locator('[data-balance]')).toHaveText((360-target).toLocaleString('de-DE')+' kcal');
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(y);
 await expect(studio.locator('.meal').filter({hasText:'Abendessen'})).toContainText('Haferflocken');
 await studio.getByRole('button',{name:'Bearbeiten',exact:true}).click();
 await dialog.getByLabel('Menge in Gramm').fill('50');
 await dialog.getByRole('button',{name:'Änderung speichern'}).click();
 await expect(studio.locator('[data-intake]')).toHaveText('180');
 await studio.getByRole('button',{name:'Haferflocken löschen'}).click();
 await dialog.getByRole('button',{name:'Bestätigen'}).click();
 await expect(studio.locator('[data-intake]')).toHaveText('–');
});

for(const width of [320,390]){
 test('Food Studio audit corrections at '+width+'px',async({page},testInfo)=>{
  await page.setViewportSize({width,height:width===320?568:844});
  await ready(page,'m',false);
  await page.evaluate(()=>xpPersonalNavigate('diary'));
  const studio=page.locator('fitlab-food-studio'),dialog=studio.getByRole('dialog');
  const back=()=>dialog.getByRole('button',{name:'Zurück',exact:true}).click();
  const shot=async name=>{
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
   if(await dialog.count())expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
   await page.screenshot({path:testInfo.outputPath(name+'-'+width+'.jpg'),animations:'disabled'});
  };
  await expect(studio.locator('[data-bookings]')).toHaveText('Noch keine Aufnahme erfasst');
  await page.evaluate(async()=>{
   const base={n:'Haferflocken',k:370,p:13,c:59,f:7,g:50,meal:meals[0],_fid:'audit-oats'};
   state.log[dateKey()]=[base];state.favorites=[base];await save();render();
  });
  const budget=studio.locator('.remaining b');
  const validBudget=await budget.textContent();
  expect(validBudget).toBe('1.915 kcal');
  const raw=await page.evaluate(async()=>{
   const row={n:'Altwert',k:450,p:60,c:50,f:10,g:100,meal:meals[0],_fid:'audit-old'};
   state.log[dateKey()].push(row);await save();render();return row;
  });
  for(const field of [budget,studio.locator('[data-intake]'),studio.locator('[data-balance]')])await expect(field).toHaveText('–');
  await expect(studio.locator('.mini-meter small')).toHaveText(['Ungeprüft','Ungeprüft','Ungeprüft']);
  await expect(studio.locator('.journal-row').filter({hasText:'Altwert'})).toContainText('Ungeprüft');
  expect(await page.evaluate(async()=>(await xpIDBRead()).log[dateKey()][1])).toMatchObject(raw);
  await studio.locator('.limits').scrollIntoViewIfNeeded();
  await shot('datenpruefung');
  await studio.locator('.journal-row').filter({hasText:'Altwert'}).getByRole('button',{name:'Bearbeiten',exact:true}).click();
  await dialog.locator('summary').click();
  await dialog.getByLabel('Protein',{exact:true}).fill('40');
  await dialog.getByLabel('kcal',{exact:true}).fill('450');
  await dialog.getByRole('button',{name:'Änderung speichern'}).click();
  await expect(studio.locator('[data-intake]')).toHaveText('635');
  await expect(budget).toHaveText('1.465 kcal');
  await studio.getByRole('link',{name:/Lebensmittel suchen/}).click();
  await dialog.getByRole('searchbox').fill('Haferflocken');
  await dialog.getByRole('button',{name:'Haferflocken, trocken'}).click();
  expect(await dialog.locator('h2').evaluate(el=>getComputedStyle(el).fontFamily)).toBe(await studio.locator('h1').evaluate(el=>getComputedStyle(el).fontFamily));
  await dialog.getByLabel('Menge in Gramm').fill('137');
  await back();
  await shot('entwurf');
  await dialog.getByRole('button',{name:'Entwurf verwerfen'}).click();
  await expect(dialog.getByRole('searchbox')).toHaveValue('Haferflocken');
  expect(await page.evaluate(()=>xp22ReadPortion())).toBeNull();
  await back();
  await studio.getByText('Weitere Tagebuchfunktionen').click();
  await studio.getByRole('link',{name:'Tagebuch verwalten'}).click();
  await shot('verwaltung');
  await dialog.getByRole('button',{name:'Eigenes Rezept erstellen'}).click();
  await shot('rezepteditor');
  await back();
  const savedData=()=>page.evaluate(async()=>{
   const {favorites,log}=await xpIDBRead();return {favorites,log};
  });
  const before=await savedData();
  expect(before.favorites).toHaveLength(1);
  expect(before.favorites[0]).toMatchObject({_fid:'audit-oats',n:'Haferflocken'});
  await dialog.getByRole('button',{name:'Favoriten & Rezepte'}).click();
  await dialog.getByRole('button',{name:'Übernehmen',exact:true}).click();
  await expect(dialog.getByRole('heading',{name:'Haferflocken',exact:true})).toBeVisible();
  await back();
  await dialog.getByRole('button',{name:'Entwurf verwerfen',exact:true}).click();
  await expect(dialog.getByRole('heading',{name:'Favoriten & Rezepte'})).toBeVisible();
  await back();
  await expect(dialog.getByRole('heading',{name:'Tagebuch verwalten'})).toBeVisible();
  await back();
  await expect(dialog).toHaveCount(0);
  expect(await savedData()).toEqual(before);
  expect(await page.evaluate(()=>xp22ReadPortion())).toBeNull();
 });
}

for(const width of [320,390]){
 test('Unified studio dock, return paths and protected activities at '+width+'px',async({page},testInfo)=>{
  await page.setViewportSize({width,height:width===320?568:844});
  await ready(page,'m',false);
  const dock=page.getByRole('navigation',{name:'Studionavigation'});
  const story=page.locator('fitlab-personal-dashboard');
  const kitchen=page.locator('fitlab-food-studio');
  const recipes=page.locator('fitlab-nutrition');
  const back=page.locator('#studioChrome .studio-back');
  const go=name=>dock.getByRole('button',{name,exact:true}).click();
  const shot=name=>page.screenshot({path:testInfo.outputPath(name+'-'+width+'.jpg'),animations:'disabled'});
  await expect(story).toBeVisible();await expect(dock).toBeHidden();
  await shot('story');
  const enterKitchen=()=>story.getByRole('link',{name:'Deine Ernährung öffnen'}).click();
  await enterKitchen();
  await expect(kitchen).toBeVisible();
  await expect(dock.getByRole('button')).toHaveCount(4);
  await expect(kitchen.locator('.bottom')).toBeHidden();
  await shot('kueche');
  await kitchen.getByRole('link',{name:/Rezeptwelt/}).click();
  await expect(recipes).toBeVisible();await expect(dock).toBeVisible();
  await shot('rezeptwelt');
  await go('Story');await enterKitchen();await expect(kitchen).toBeVisible();await expect(recipes).toHaveCount(0);
  await kitchen.getByRole('link',{name:/Rezeptwelt/}).click();await back.click();await expect(kitchen).toBeVisible();
  await kitchen.getByRole('link',{name:/Lebensmittel suchen/}).click();
  const dialog=kitchen.getByRole('dialog');
  await dialog.getByRole('searchbox').fill('Haferflocken');
  await dialog.getByRole('button',{name:'Haferflocken, trocken'}).click();
  await dialog.getByLabel('Menge in Gramm').fill('137');
  await dialog.getByRole('button',{name:'Zurück',exact:true}).click();
  await dialog.getByRole('button',{name:'Entwurf beibehalten'}).click();
  await dialog.getByRole('button',{name:'Zurück',exact:true}).click();
  await go('Erholung');await expect(page.locator('fitlab-studio[data-route=recovery]')).toBeVisible();
  await shot('erholung');
  await page.locator('fitlab-studio [data-route=coach]').click();
  await back.click();await expect(page.locator('fitlab-studio[data-route=recovery]')).toBeVisible();
  await go('Training');await shot('training');await page.locator('#xpPremiumTraining [data-plan-start]').click();
  const workout=page.locator('#xpPremiumWorkout');await expect(workout).toBeVisible();
  const row=page.locator('#trainingout .workFocus:visible .setline').first();
  await row.getByRole('spinbutton').first().fill('9');await row.getByRole('button').click();
  const snapshot=(await canonical(page)).trainingDraft;
  await go('Ernährung');await shot('trainingsschutz');
  await page.locator('#fitlab-confirmation [data-cancel]').click();await expect(workout).toBeVisible();
  await go('Ernährung');await page.locator('#fitlab-confirmation [data-accept]').click();
  await expect(kitchen).toBeVisible();expect(await page.evaluate(()=>xp22ReadPortion().fields.grams)).toBe('137');
  expect((await canonical(page)).trainingDraft).toEqual(snapshot);
  await go('Training');await expect(page.locator('#xpPremiumTraining')).toBeVisible();
  await expect(workout).toBeHidden();await page.getByRole('button',{name:'Training fortsetzen',exact:true}).click();await expect(workout).toBeVisible();
  expect((await canonical(page)).trainingDraft).toEqual(snapshot);
  const next=page.locator('#trainingout .workFocus:visible .workSteps');
  expect((await next.boundingBox()).y+(await next.boundingBox()).height).toBeLessThanOrEqual((await dock.boundingBox()).y+1);
 });
}

for(const width of [320,390])test('Nutrition Journal meal presentation at '+width+'px',async({page},info)=>{
 await page.setViewportSize({width,height:width===320?568:844});
 await ready(page,'m',false);
 await confirmNutrition(page);
 await page.evaluate(()=>xpPersonalNavigate('diary'));
 const studio=page.locator('fitlab-food-studio'),cards=studio.locator('[data-meals]');
 await expect(studio.locator('.remaining b')).toHaveText(await studio.locator('[data-goal]').innerText());
 const values=await page.evaluate(async()=>{
  const read=async name=>(await fetch('nutrition/'+name+'.json')).json();
  const [r,f,m]=await Promise.all(['recipes','foods','allergen-matrix'].map(read));
  const recipe=fitLabNutritionSafety.attachMatrix(fitLabNutritionEngine.enrich(r.recipes,f.foods),m)[0];
  const date=dateKey();
  state.log[date]=[{n:'Banane',g:100,k:92,p:1,c:21,f:0.4,meal:meals[0],_fid:xpAId()}];
  await save();
  if(!await xpNutritionBook(recipe,1,meals[1],xpNutritionProfile().revision,date))throw Error('Buchung fehlgeschlagen');
  const fmt=n=>n.toLocaleString('de-DE',{maximumFractionDigits:1});
  return {name:recipe.name,count:recipe.rows.length,k:fmt(recipe.values.kcal),total:fmt(92+recipe.values.kcal),
   macros:[['protein_g','Protein'],['available_carbs_g','KH'],['fat_g','Fett']].map(([key,label])=>fmt(recipe.values[key])+' g '+label).join(' · '),
   remaining:fmt(studioRead(date).target.k-92-recipe.values.kcal)+' kcal'};
 });
 const lunch=cards.locator('.meal').nth(1),dish=lunch.locator('.journal-dish');
 await expect(lunch.locator('.journal-kcal')).toHaveText(values.k+' kcal');
 await expect(lunch.locator('.journal-macros')).toHaveText(values.macros);
 await expect(dish.locator('summary')).toHaveText(values.name);
 await expect(studio.locator('[data-intake]')).toHaveText(values.total);
 await expect(studio.locator('.remaining b')).toHaveText(values.remaining);
 await expect(cards.locator('.meal').first()).toContainText('Banane');
 const capture=async mode=>{
  await cards.evaluate(e=>window.scrollBy({top:e.getBoundingClientRect().top-54,behavior:'instant'}));
  expect(await cards.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  await page.screenshot({path:info.outputPath(mode+'-'+width+'.jpg'),type:'jpeg',quality:84});
 };
 await capture('kompakt');
 await dish.locator('summary').click();
 await expect(dish.locator('.journal-row')).toHaveCount(values.count);
 await expect(dish.locator('.journal-row').first()).toBeVisible();
 expect(await cards.innerText()).not.toMatch(/FITLAB R\d|BLS |[a-f0-9]{8}-[a-f0-9]{4}/i);
 await capture('aufgeklappt');
 await studio.getByRole('link',{name:'Abendessen hinzufügen'}).click();
 await expect(studio.getByRole('dialog')).toBeVisible();
 await studio.getByRole('dialog').getByRole('button',{name:'Zurück',exact:true}).click();
 await page.evaluate(async()=>{
  const date=dateKey(),rows=state.log[date].filter(r=>r.meal===meals[1]);
  state.log[date].push(...studioCopyRows(rows),...studioCopyRows(rows.slice(0,1)));
  await save();render();
 });
 await expect(lunch.locator('.journal-dish')).toHaveCount(2);
 await expect(lunch.locator(':scope > .journal-row')).toHaveCount(1);
 await page.reload();await page.evaluate(()=>xpPersonalNavigate('diary'));
 await expect(lunch.locator('.journal-dish')).toHaveCount(2);
 const own=await page.evaluate(async()=>{
  const ing={n:'Naturjoghurt',g:100,k:60,p:4,c:5,f:2};
  const recipe=recipeValues('Joghurtcreme',100,[ing]);
  const result=await xpDiaryWrite({date:dateKey(),row:{n:recipe.n,source:recipe.source,g:50,k:60,p:4,c:5,f:2,meal:meals[2]},product:recipe},async()=>true);
  return result.status;
 });
 expect(own).toBe('ok');
 const dinner=cards.locator('.meal').nth(2);
 await dinner.locator('.journal-dish summary').click();
 await expect(dinner.locator('.journal-row').first()).toHaveText('Naturjoghurt50 g');
 await expect(dinner.locator('.journal-kcal')).toHaveText('30 kcal');
});

for(const width of [320,390])test('Training Studio 22B at '+width+'px',async({page},info)=>{
 await page.setViewportSize({width,height:width===320?568:844});
 await ready(page,'m',false);
 await page.evaluate(async()=>{
  state.p.equipment=[1];
  state.p.trainingGear={home:[1],gym:[1,3,10]};
  state.trainingHistory=[{date:dateKey(),type:'full',origin:'custom',minutes:37,items:[{id:'bp',sets:[{reps:8,weight:14,done:true}]}]}];
  await save();xpPersonalNavigate('training');
 });
 const hero=page.locator('#xpPremiumTraining'),dock=page.locator('#studioChrome nav');
 const back=page.getByRole('button',{name:'Zurück',exact:true}).first();
 const button=name=>hero.getByRole('button',{name,exact:true});
 const prior=await canonical(page),start=hero.locator('[data-plan-start]');
 await expect(start).toBeInViewport({ratio:1});
 expect((await start.boundingBox()).y+(await start.boundingBox()).height).toBeLessThanOrEqual((await dock.boundingBox()).y);
 await expect(page.getByRole('heading',{name:'Dein Training.'})).toHaveCount(1);
 await expect(page.locator('#fitlab-scene')).toHaveCSS('position','fixed');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
 const shot=name=>page.screenshot({path:info.outputPath(name+'-'+width+'.jpg'),type:'jpeg',quality:85,animations:'disabled'});
 await shot('start');
 await button('Studio').click();await expect(button('Studio')).toHaveAttribute('aria-pressed','true');
 expect((await canonical(page)).p).toEqual(prior.p);
 await button('Ausstattung ändern').click();
 const dialog=page.getByRole('dialog');
 await expect(dialog.getByLabel('Hantelbank',{exact:true})).toBeChecked();
 await dialog.getByLabel('Hantelbank',{exact:true}).uncheck();
 await dialog.getByRole('button',{name:'Speichern'}).click();await expect(dialog).toHaveCount(0);
 expect((await canonical(page)).p.equipment).toEqual([1]);
 await button('Zuhause').click();await button('Ausstattung ändern').click();
 await expect(dialog.getByLabel('Hantelbank',{exact:true})).not.toBeChecked();
 await expect(dialog.getByLabel('Kurzhanteln',{exact:true})).toBeChecked();
 await dialog.getByLabel('Trainingsmatte',{exact:true}).check();
 await dialog.getByRole('button',{name:'Speichern'}).click();
 await expect.poll(async()=>(await canonical(page)).p.trainingGear.home).toEqual([1,7]);
 expect((await canonical(page)).p.equipment).toEqual([1]);
 await button('Studio').click();await button('Ausstattung ändern').click();
 await expect(dialog.getByLabel('Hantelbank',{exact:true})).not.toBeChecked();
 await dialog.getByRole('button',{name:'Abbrechen'}).click();
 await hero.locator('.training-links').scrollIntoViewIfNeeded();
 await shot('woche');expect(await page.evaluate(()=>scrollY)).toBeGreaterThan(0);
 for(const [label,selector] of [['Trainingsplan','#trainingout'],['Freies Training','#xpMusclePanel'],['Übungsbibliothek','#xp3AtlasSearch'],['Trainingshistorie','[data-training-history-title]']]){
  await button(label).click();await expect(page.locator(selector).first()).toBeVisible();
  await back.click();await expect(start).toBeVisible();
 }
 const expected=await page.evaluate(()=>makePlan(state.p)[selectedTrainingDay??xpPlanIndex(makePlan(state.p))].items.map(i=>i.id));
 await start.click();await expect(page.locator('#xpPremiumWorkout')).toBeVisible();
 await expect.poll(async()=>(await canonical(page)).trainingDraft?.setting.place).toBe('gym');
 const draft=(await canonical(page)).trainingDraft;
 expect(draft.items.map(i=>i.id)).toEqual(expected);expect(draft.setting.place).toBe('gym');
 await dock.getByRole('button',{name:'Training',exact:true}).click();
 await page.locator('#fitlab-confirmation [data-accept]').click();
 await expect(button('Ausstattung ändern')).toBeDisabled();await expect(button('Zuhause')).toBeDisabled();
 await button('Trainingshistorie').click();
 await expect(page.locator('#xpTrainingReadHistory')).toContainText('37 Min.');
 await back.click();await expect(button('Training fortsetzen')).toBeVisible();
 await page.goto('/?bereich=training');
 await expect(button('Studio')).toHaveAttribute('aria-pressed','true');
 await button('Training fortsetzen').click();await expect(page.locator('#xpPremiumWorkout')).toBeVisible();
 expect((await canonical(page)).trainingDraft).toEqual(draft);
 expect((await canonical(page)).trainingHistory).toEqual(prior.trainingHistory);
});

test('24A follows local midnight and resume, preserves dated portions and legacy targets',async({page})=>{
  await page.clock.install({time:new Date('2026-11-21T23:55:00')});
  await ready(page,'m',false);
  await page.evaluate(()=>tab('nutrition'));
  const studio=page.locator('fitlab-food-studio');
  const dialog=studio.getByRole('dialog');
  const day=await page.evaluate(()=>dateKey());
  const yesterday=await page.evaluate(()=>coachDate(-1));
  await page.evaluate(async({day,yesterday})=>{
    const row={n:'Testmahlzeit',meal:meals[0],source:'Eigene Angabe',k:172,p:10,c:24,f:4,g:100};
    state.log[day]=[{...row,_fid:xpAId()}];
    state.log[yesterday]=[{...row,_fid:xpAId()}]; // Older diary without a target snapshot.
    await save();render();
  },{day,yesterday});
  const original=await canonical(page);
  expect(original.dayTargets[day].k).toBeGreaterThan(0);
  expect(original.dayTargets[yesterday]).toBeUndefined();
  await expect(studio.locator('[data-goal]')).toContainText('kcal');
  await studio.getByRole('button',{name:'Bearbeiten'}).click();
  await dialog.getByLabel('Menge in Gramm').fill('150');
  await page.clock.fastForward('06:00');
  const next=await page.evaluate(()=>dateKey());
  expect(next).not.toBe(day);
  await expect(dialog.getByLabel('Menge in Gramm')).toHaveValue('150');
  await dialog.getByRole('button',{name:'Änderung speichern'}).click();
  await expect(studio.locator('.day strong')).toHaveText('Heute');
  await expect(studio.locator('[data-bookings]')).toHaveText('Noch keine Aufnahme erfasst');
  let saved=await canonical(page);
  expect(saved.log[day]).toEqual([{...original.log[day][0],g:150,fiber:null}]);
  expect(saved.log[next]).toBeUndefined();
  expect(saved.dayTargets).toEqual(original.dayTargets);
  expect(saved.coach?.days?.[day]?.complete).toBeFalsy();
  await studio.getByRole('link',{name:'Vortag'}).click();
  await expect(studio.locator('[data-intake]')).toHaveText('258');
  await expect(studio.locator('.mini-meter strong').first()).toContainText('15');
  await expect(studio.locator('[data-goal]')).toContainText('kcal');
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await expect(studio.locator('.day small')).toHaveText(day);
  await studio.getByRole('link',{name:'Vortag'}).click();
  await expect(studio.locator('[data-goal]')).toHaveText('–');
  await expect(studio.locator('[data-intake]')).toHaveText('172');
  await studio.getByRole('button',{name:'Bearbeiten'}).click();
  await dialog.getByLabel('Menge in Gramm').fill('50');
  await dialog.getByRole('button',{name:'Änderung speichern'}).click();
  await expect(studio.locator('[data-intake]')).toHaveText('86');
  await page.reload();
  await page.waitForFunction(()=>xpIDBReady);
  saved=await canonical(page);
  expect(saved.dayTargets).toEqual(original.dayTargets);
  expect(saved.log[yesterday]).toEqual([{...original.log[yesterday][0],g:50,fiber:null}]);
  await page.evaluate(()=>tab('nutrition'));
  await page.clock.setSystemTime(new Date('2026-11-27T09:00:00'));
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await expect(studio.locator('.day strong')).toHaveText('Heute');
  await expect(studio.locator('.day small')).toContainText('27.');
  await page.clock.fastForward('15:01:00');
  await expect(studio.locator('.day small')).toContainText('28.');
  expect((await canonical(page)).log).toEqual(saved.log);
});

for(const width of [320,390])test('24B.3 journal touch targets and booking above the dock at '+width+'px',async({page},info)=>{
 await page.setViewportSize({width,height:width===320?568:844});
 await ready(page,'m',false);
 await page.locator('fitlab-personal-dashboard').getByRole('link',{name:'Deine Ernährung öffnen'}).click();
 const studio=page.locator('fitlab-food-studio'),dialog=studio.getByRole('dialog');
 const dock=page.locator('#studioChrome nav'),book=studio.getByRole('link',{name:/Mahlzeit eintragen/});
 await expect(book).toBeVisible();
 const label='Vollkornbrot mit Sonnenblumenkernen';
 await page.evaluate(async n=>{
  state.log[dateKey()]=[{n,g:100,k:172,p:10,c:24,f:4,meal:meals[0],_fid:xpAId()}];
  await save();render();
 },label);
 const row=studio.locator('.journal-row').filter({hasText:label}),edit=row.locator('[data-edit]'),remove=row.locator('[data-delete]');
 const [entry,nav,pen,bin]=await Promise.all([book,dock,edit,remove].map(el=>el.boundingBox()));
 console.log(JSON.stringify({width,entry,nav,pen,bin}));
 expect(entry.y).toBeGreaterThanOrEqual(0);
 expect(entry.y+entry.height).toBeLessThanOrEqual(nav.y);
 for(const box of [pen,bin]){expect(box.width).toBeGreaterThanOrEqual(44);expect(box.height).toBeGreaterThanOrEqual(44);}
 expect(pen.x+pen.width).toBeLessThanOrEqual(bin.x);
 const shot=name=>page.screenshot({path:info.outputPath(name+'-'+width+'.jpg'),type:'jpeg',quality:88,animations:'disabled'});
 await shot('einstieg');
 await book.tap();
 await dialog.getByRole('searchbox').fill('Haferflocken');
 await dialog.getByRole('button',{name:'Haferflocken, trocken'}).tap();
 await dialog.getByLabel('Menge in Gramm').fill('137');
 await dialog.getByRole('button',{name:'Zurück',exact:true}).tap();
 await dialog.getByRole('button',{name:'Weiter bearbeiten'}).tap();
 await expect(dialog.getByLabel('Menge in Gramm')).toHaveValue('137');
 await dialog.getByRole('button',{name:'Eintragen',exact:true}).tap();
 await expect(studio.locator('.journal-row').filter({hasText:'Haferflocken, trocken'})).toContainText('137 g');
 await studio.locator('.journal-title').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
 for(const el of [edit,remove])expect(await el.evaluate(b=>{
  const r=b.getBoundingClientRect();
  return r.bottom<=document.querySelector('#studioChrome nav').getBoundingClientRect().top&&r.left>=0&&r.right<=innerWidth&&b.getRootNode().elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b;
 })).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await shot('journal');
 await edit.tap();
 await dialog.getByLabel('Menge in Gramm').fill('75');
 await dialog.getByRole('button',{name:'Änderung speichern'}).tap();
 await expect(row).toContainText('75 g');
 await remove.tap();
 await dialog.getByRole('button',{name:'Zurück',exact:true}).tap();
 await expect(row).toContainText('75 g');
 await remove.tap();
 await dialog.getByRole('button',{name:'Bestätigen'}).tap();
 await expect(row).toHaveCount(0);
 const entries=await page.evaluate(async()=>(await xpIDBRead()).log[dateKey()]);
 expect(entries.map(item=>[item.n,item.g])).toEqual([['Haferflocken, trocken',137]]);
});

test('27B.1 reviews a historical confirmation atomically and rechecks safety after restart',async({playwright,baseURL},info)=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),'fitlab-review-'));
 const launch=()=>playwright.chromium.launchPersistentContext(profile,{...info.project.use.launchOptions,baseURL});
 let context=await launch();
 try{
 let page=context.pages()[0];
 await ready(page,'m',false);
 const date=await page.evaluate(async()=>{
  const d=coachDate(-3);
  const target=calc(state.p);
  state.log[d]=[{_fid:'review-oats',n:'Testportion',meal:'Frühstück',k:363.5,p:28,c:32.5,f:13.5,g:200}];
  state.dayTargets={[d]:{...target,recordedAt:d+'T08:00:00Z'}};
  coachData().days[d]={complete:true,weight:80,waist:null,fat:null,sleep:null,energy:null,soreness:null};
  if(!await save('replace'))throw Error('fixture');
  render();return d;
 });
 const before=await canonical(page);
 async function goalReview(p){
  await p.evaluate(()=>xpGoalOpen());
  await p.locator('fitlab-goal').getByRole('button',{name:'Ernährungstag prüfen'}).click();
  return p.locator('#fitlab-confirmation');
 }
 const box=await goalReview(page);
 await expect(box).toContainText('Testportion');
 await expect(box).toContainText('727 kcal');
 const submit=box.getByRole('button',{name:'Entscheidung speichern'});
 await expect(submit).toBeDisabled();
 await box.getByRole('button',{name:'Abbrechen'}).click();
 expect(await canonical(page)).toEqual(before);
 await page.locator('#review-day').click();
 const other=await context.newPage();await other.goto('/');await other.waitForFunction(()=>xpIDBReady);
 const second=await goalReview(other);
 await second.getByRole('combobox').selectOption('complete');
 await second.getByRole('button',{name:'Entscheidung speichern'}).click();
 await expect(second).toContainText('Tagesbestätigung beibehalten');
 expect(await other.evaluate(()=>xpSafetyDecision().training.locked)).toBe(true);
 await box.getByRole('combobox').selectOption('unknown');await submit.click();
 await expect(box).toContainText('Tagesdaten wurden geändert');
 expect((await canonical(page)).dayConfirmationReviews[date]).toHaveLength(1);
 await box.getByRole('button',{name:'Schließen'}).click();
 await other.close();
 await page.locator('#review-day').click();
 await box.getByRole('combobox').selectOption('unknown');await submit.click();
 await expect(box).toContainText('Tagesbestätigung zurückgenommen');
 await context.close();context=await launch();page=context.pages()[0];
 await page.goto('/');await page.waitForFunction(()=>xpIDBReady);
 const after=await canonical(page);
 expect(after.dayConfirmationReviews[date]).toEqual([
  {at:expect.any(String),from:true,to:true,reason:'complete'},
  {at:expect.any(String),from:true,to:false,reason:'unknown'}]);
 const expected=structuredClone(before);expected.coach.days[date].complete=false;
 const {dayConfirmationReviews,...rest}=after;
 expect(rest).toEqual(expected);
 expect(await page.evaluate(()=>[xpBTrainingState().canStart,!!calc(state.p),nutritionReview(state).low])).toEqual([true,true,null]);
 await page.evaluate(async()=>{state.p.restricted=true;await save()});
 expect(await page.evaluate(()=>[xpBTrainingState().canStart,calc(state.p)])).toEqual([false,null]);
 }finally{await context.close();await fs.rm(profile,{recursive:true,force:true})}
});

test('27B.1 training warning reviews only the selected date and keeps a second low day locked',async({page})=>{
 await ready(page,'m',false);
 const dates=await page.evaluate(async()=>{
  const dates=[coachDate(-1),coachDate(-2)];
  for(const date of dates){
   state.log[date]=[{_fid:'meal-'+date,n:'Testportion',meal:'Mittagessen',g:200,k:300,p:20,c:37,f:8}];
   coachData().days[date]={complete:true,weight:null,waist:null,fat:null,sleep:null,energy:null,soreness:null};
  }
  if(!await save('replace'))throw Error('fixture');
  return dates;
 });
 await page.goto('/?bereich=training');
 const entry=page.locator('[data-review-day]');
 await entry.click();
 const box=page.locator('#fitlab-confirmation');
 await expect(box).toContainText(await page.evaluate(d=>dateDE(d),dates[0]));
 await box.getByRole('combobox').selectOption('missing');
 await box.getByRole('button',{name:'Entscheidung speichern'}).click();
 await expect(box).toContainText('Tagesbestätigung zurückgenommen');
 await expect(box).toContainText(await page.evaluate(d=>dateDE(d),dates[1]));
 await box.getByRole('button',{name:'Schließen'}).click();
 await page.reload();await page.waitForFunction(()=>xpIDBReady);
 expect(await page.evaluate(([first,second])=>[state.dayConfirmationReviews[first][0].reason,state.coach.days[first].complete,state.coach.days[second].complete,xpBTrainingState().canStart,xpSafetyDecision().training.reviewDate,calc(state.p)],dates)).toEqual(['missing',false,true,false,dates[1],null]);
});

for(const width of [320,390])test('28A First Launch: welcome opens blank Personal Identity at '+width+' px',async({page},info)=>{
 await page.setViewportSize({width,height:width===320?568:844});
 await page.goto('/');
 const start=page.getByRole('button',{name:'Meine Reise starten',exact:true});
 await expect(start).toBeInViewport({ratio:1});
 await expect(page.locator('#studioChrome')).toBeHidden();
 await expect(page.locator('body > .nav')).toBeHidden();
 await page.screenshot({path:info.outputPath('welcome.png')});
 const before=await canonical(page);
 await start.tap();
 const identity=page.locator('fitlab-studio[data-route=identity]');
 await expect(identity.getByRole('heading',{name:/Personal\s*Identity/i})).toBeFocused();
 for(const label of ['Gewicht (kg)','Größe (cm)','Alter (Jahre)'])await expect(identity.getByLabel(label,{exact:true})).toHaveValue('');
 await expect(identity.locator('#body select')).toHaveValue('');
 await expect(identity.locator('[name=avatar]:checked,#goals input:checked,#equipment input:checked')).toHaveCount(0);
 await page.locator('#studioChrome').getByRole('button',{name:'Zurück'}).click();
 await expect(start).toBeVisible();
 expect(await canonical(page)).toEqual(before);
});

test('28A First Launch: offline restart restores a draft and a saved profile skips welcome',async({playwright,baseURL},info)=>{
 const directory=info.outputPath('browser-profile');
 const launch={viewport:{width:390,height:844},hasTouch:true,executablePath:info.project.use.launchOptions?.executablePath};
 let browser=await playwright.chromium.launchPersistentContext(directory,launch);
 try{
  let page=browser.pages()[0];
  await page.goto(baseURL);
  await page.getByRole('button',{name:'Meine Reise starten',exact:true}).click();
  let identity=page.locator('fitlab-studio[data-route=identity]');
  const before=await canonical(page);
  await identity.getByLabel('Gewicht (kg)',{exact:true}).fill('84');
  await identity.getByLabel('Muskelaufbau',{exact:true}).check();
  await identity.getByLabel('Kurzhanteln',{exact:true}).check();
  expect(await canonical(page)).toEqual(before);
  await page.locator('#studioChrome').getByRole('button',{name:'Zurück'}).click();
  await expect(page.getByRole('button',{name:'Einrichtung fortsetzen'})).toBeVisible();
  await expect.poll(()=>page.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration())?.active),{timeout:20000}).toBe(true);
  await browser.close();

  browser=await playwright.chromium.launchPersistentContext(directory,{...launch,offline:true});
  page=browser.pages()[0];
  await page.goto(baseURL);
  await page.getByRole('button',{name:'Einrichtung fortsetzen'}).click();
  identity=page.locator('fitlab-studio[data-route=identity]');
  await expect(identity.getByLabel('Gewicht (kg)',{exact:true})).toHaveValue('84');
  await expect(identity.getByLabel('Muskelaufbau',{exact:true})).toBeChecked();
  await expect(identity.getByLabel('Kurzhanteln',{exact:true})).toBeChecked();
  await expect(identity.getByLabel('Größe (cm)',{exact:true})).toHaveValue('');
  expect(await canonical(page)).toEqual(before);
  await identity.getByLabel('Größe (cm)',{exact:true}).fill('178');
  await identity.getByLabel('Alter (Jahre)',{exact:true}).fill('39');
  await identity.locator('#body select').selectOption('f');
  await identity.getByRole('button',{name:'Profil prüfen & speichern'}).tap();
  await expect(identity.getByRole('heading',{name:'Dein Weg beginnt jetzt.'})).toBeFocused();
  const saved=await canonical(page);
  expect(saved.p).toMatchObject({weight:84,height:178,age:39,sex:'f',goals:[2],equipment:[1]});
  expect({...saved,p:before.p}).toEqual(before);
  expect(await page.evaluate(()=>fitStore161.getItem(xpSetupDraftKey))).toBeNull();
  await page.locator('#studioChrome').getByRole('button',{name:'Story',exact:true}).click();
  await expect(page.locator('fitlab-personal-dashboard')).toBeVisible();
  await browser.close();

  browser=await playwright.chromium.launchPersistentContext(directory,{...launch,offline:true});
  page=browser.pages()[0];
  await page.goto(baseURL);
  await expect(page.locator('fitlab-personal-dashboard')).toBeVisible();
  await expect(page.locator('#xpHome .xpFirstWelcome')).toHaveCount(0);
  expect(await canonical(page)).toEqual(saved);
 }finally{await browser.close();}
});

test('28A First Launch: complete legacy profile bypasses welcome and retains data',async({page})=>{
 await ready(page,'f',false);
 await expect(page.locator('fitlab-personal-dashboard')).toBeVisible();
 const before=await canonical(page);
 await page.reload();
 await expect(page.locator('fitlab-personal-dashboard')).toBeVisible();
 await expect(page.locator('#xpHome .xpFirstWelcome')).toHaveCount(0);
 expect((await canonical(page)).p).toMatchObject({weight:80,height:180,age:40,sex:'f',goals:[0]});
 expect(await canonical(page)).toEqual(before);
});
