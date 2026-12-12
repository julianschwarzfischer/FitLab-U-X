const {test,expect}=require('@playwright/test');

const recipeName='Beef-Bohnen-Chili';
const original=recipeName+' · Rapsöl';

for(const viewport of [{width:320,height:568},{width:390,height:844}]){
 test.describe('28C-F journal at '+viewport.width+' px',()=>{
  test.use({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1,serviceWorkers:'block'});
  test('shows verified ingredients first and preserves unmatched historical names',async({page})=>{
   let catalog='normal';
   await page.route('**/nutrition/recipes.json',async route=>{
    if(catalog==='missing')return route.abort();
    if(catalog==='normal')return route.continue();
    const response=await route.fetch();
    const body=await response.json();
    body.recipes.push({...body.recipes.find(recipe=>recipe.id==='R013'),id:'R999'});
    await route.fulfill({response,json:body});
   });
   await page.goto('/');
   await page.waitForFunction(()=>xpIDBReady);
   const date=await page.evaluate(async name=>{
    Object.assign(state.p,{weight:80,height:180,age:40,sex:'m',goals:[0]});
    const day=coachDate(-1),oil={g:10,k:900,p:0,c:0,f:100,fiber:0,meal:meals[1]};
    state.log[day]=[
     {...oil,n:name,_fid:'verified',source:'FITLAB R013 · BLS Q180000 · 11111111-2222-4333-8444-555555555555'},
     {...oil,n:name,_fid:'recent',source:'FITNESS LAB Rezeptzutat'},
     {...oil,n:name,_fid:'unknown',source:'FITLAB R013 · BLS N000000 · 11111111-2222-4333-8444-555555555555'},
     {...oil,n:name,_fid:'manual',source:'Eigene Angabe'},
    ];
    state.dayTargets={[day]:{...calc(state.p),recordedAt:day+'T08:00:00Z'}};
    if(!await save('replace'))throw Error(xpALastError);
    render();
    return day;
   },original);
   const canonical=()=>page.evaluate(()=>xpIDBRead());
   const before=await canonical();
   const studio=page.locator('fitlab-food-studio');
   const lunch=studio.locator('.meal').nth(1);
   const row=id=>lunch.locator('.journal-row').filter({has:page.locator('[data-edit="'+id+'"]')});
   async function historicalDay(){
    await page.locator('fitlab-personal-dashboard').getByRole('link',{name:'Deine Ernährung öffnen'}).tap();
    await studio.getByRole('link',{name:'Vortag',exact:true}).tap();
   }
   await historicalDay();
   for(const id of ['verified','recent']){
    await expect(row(id).locator('span')).toHaveText('Rapsöl');
    await expect(row(id).locator('.journal-context')).toHaveText('Aus '+recipeName);
   }
   for(const id of ['unknown','manual']){
    await expect(row(id).locator('span')).toHaveText(original);
    await expect(row(id).locator('.journal-context')).toHaveCount(0);
   }
   await expect(lunch.locator('.journal-kcal')).toHaveText('360 kcal');
   expect(await canonical()).toEqual(before);

   await row('recent').getByRole('button',{name:'Bearbeiten'}).tap();
   const dialog=studio.getByRole('dialog');
   await dialog.getByLabel('Menge in Gramm').fill('15');
   await dialog.getByRole('button',{name:'Änderung speichern',exact:true}).tap();
   await expect(row('recent')).toContainText('15 g');
   await expect(lunch.locator('.journal-kcal')).toHaveText('405 kcal');
   const edited=structuredClone(before);
   edited.log[date].find(record=>record._fid==='recent').g=15;
   expect(await canonical()).toEqual(edited);

   catalog='ambiguous';
   await page.reload();await historicalDay();
   await expect(row('verified').locator('.journal-context')).toHaveText('Aus '+recipeName);
   await expect(row('recent').locator('span')).toHaveText(original);
   await expect(row('recent').locator('.journal-context')).toHaveCount(0);
   await expect(row('recent')).toContainText('15 g');
   expect(await canonical()).toEqual(edited);

   catalog='missing';
   await page.reload();await historicalDay();
   await expect(row('verified').locator('span')).toHaveText(original);
   await expect(row('verified').locator('.journal-context')).toHaveCount(0);
   await row('recent').locator('[data-delete]').tap();
   await dialog.getByRole('button',{name:'Bestätigen',exact:true}).tap();
   await expect(row('recent')).toHaveCount(0);
   await expect(lunch.locator('.journal-kcal')).toHaveText('270 kcal');
   edited.log[date]=edited.log[date].filter(record=>record._fid!=='recent');
   expect(await canonical()).toEqual(edited);
  });
 });
}
