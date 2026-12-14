'use strict';
window.fitLabFoodStudio=(()=>{
 const number=new Intl.NumberFormat('de-DE',{maximumFractionDigits:1});
 const dateLabel=new Intl.DateTimeFormat('de-DE',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'});
 const fmt=value=>number.format(value);
 const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 const buttons=(label,key)=>`<button type="button" data-action="${key}">${label}</button>`;
 const bookingPattern=/^FITLAB (R[0-9]+) · (.+) · ([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;
 const booking=row=>bookingPattern.exec(row.source||'');
 let layout,catalog;
 function loadLayout(){
  layout??=fetch('premium/food-studio.html').then(response=>{
   if(!response.ok)throw Error('Food Studio');
   return response.text();
  }).catch(error=>{layout=null;throw error;});
  return layout;
 }
 function loadCatalog(){
  const json=async name=>{const response=await fetch('nutrition/'+name+'.json');if(!response.ok)throw Error();return response.json();};
  catalog??=Promise.all([json('recipes'),json('foods')]).then(([recipes,foods])=>{
   const byId=new Map(foods.foods.map(food=>[food.id,food]));
   return new Map(recipes.recipes.map(recipe=>[recipe.id,{name:recipe.name,ingredients:recipe.ingredients.map(i=>byId.get(i.food_id))}]));
  }).catch(()=>{catalog=null;return new Map();});
  return catalog;
 }
 function ingredientLabel(row,catalog){
  const match=booking(row);
  if(!match&&row.source!=='FITNESS LAB Rezeptzutat')return null;
  const recipe=match?catalog.get(match[1]):null;
  if(match&&!recipe)return null;
  let label=null;
  for(const entry of recipe?[recipe]:catalog.values()){
   for(const food of entry.ingredients){
    if(!food||row.n!==entry.name+' · '+food.name)continue;
    if(match&&food.source+' '+food.source_record_id!==match[2])continue;
    if(label)return null;
    label={name:food.name,recipe:entry.name};
   }
  }
  return label;
 }
 function mealCard(items,meal,index,unchecked,catalog){
  const groups=new Map(),dishes=new Map();
  for(const item of items){
   const match=booking(item);
   if(match){const group=groups.get(match[3])||[];group.push(item);groups.set(match[3],group);}
  }
  for(const group of groups.values()){
   const id=booking(group[0])[1],recipe=catalog.get(id);
   if(!recipe||recipe.ingredients.length!==group.length)continue;
   const pending=recipe.ingredients.slice();
   if(group.every(row=>{
    const [,recipeId,record]=booking(row);
    const i=pending.findIndex(food=>food&&recipeId===id&&food.source+' '+food.source_record_id===record&&row.n===recipe.name+' · '+food.name);
    if(i<0)return false;
    pending.splice(i,1);return true;
   }))group.forEach(row=>dishes.set(row,group));
  }
  const bad=items.some(row=>unchecked.includes(row._fid));
  const sum=key=>fmt(items.reduce((total,row)=>total+row[key]*row.g/100,0));
  const line=(row,name,recipe)=>{
   const label=`<span>${escape(name)}${unchecked.includes(row._fid)?' · Ungeprüft':''}</span>`;
   const display=recipe?`<div class="journal-label">${label}<small class="journal-context">Aus ${escape(recipe)}</small></div>`:label;
   return `<div class="journal-row">${display}<small>${fmt(row.g)} g</small><button aria-label="Bearbeiten" data-edit="${escape(row._fid)}" title="Bearbeiten">✎</button><button aria-label="${escape(row.n)} löschen" data-delete="${escape(row._fid)}">×</button></div>`;
  };
  const content=items.map(row=>{
   const group=dishes.get(row);
   let title,inside;
   if(group){
    if(row!==group[0])return '';
    title=catalog.get(booking(row)[1]).name;
    inside=group.map(r=>line(r,r.n.slice(title.length+3))).join('');
   }else if(row.source==='Eigenes Rezept'&&row.yieldGrams>0&&Array.isArray(row.ingredients)&&row.ingredients.length&&row.ingredients.every(i=>i&&typeof i.n==='string'&&Number.isFinite(i.g)&&i.g>0)){
    title=row.n;
    inside=row.ingredients.map(i=>`<div class="journal-row"><span>${escape(i.n)}</span><small>${fmt(i.g*row.g/row.yieldGrams)} g</small></div>`).join('')+line(row,'Gebuchte Portion');
   }else{
    const label=ingredientLabel(row,catalog);
    return line(row,label?.name??row.n,label?.recipe);
   }
   return `<details class="journal-dish" data-disclosure="${escape(row._fid)}"><summary>${escape(title)}</summary>${inside}</details>`;
  }).join('');
  const paths=['M3 11h18a9 9 0 0 1-18 0ZM8 7l1-2m4 2 1-2m4 2 1-2','M5 3v6m3-6v6m3-6v6c0 3-6 3-6 0m3 3v9m10-18c-3 3-4 7-3 10h3m0-10v18','M3 17h18M5 15a7 7 0 0 1 14 0M12 6V4','M8 6c-5-3-7 6-3 12 2 3 4 2 7 1 3 1 5 2 7-1 4-6 2-15-3-12-2 1-4 2-8 0Zm4 1c0-3 2-5 5-5'];
  const icon=`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[index]||paths[0]}"/></svg>`;
  return `<section class="meal"><div class="mealhead">${icon}<h3>${escape(meal)}</h3>${items.length?`<span class="journal-kcal">${bad?'Ungeprüft':sum('k')+' kcal'}</span>`:''}<a href="#search" data-meal="${index}" aria-label="${meal} hinzufügen">${items.length?'＋':'＋ Hinzufügen'}</a></div>
  ${items.length&&!bad?`<p class="journal-macros">${sum('p')} g Protein · ${sum('c')} g KH · ${sum('f')} g Fett</p>`:''}${content}
  <details class="meal-options" data-disclosure="options-${index}"><summary aria-label="Optionen für ${meal}" title="Optionen für ${meal}">···</summary><button type="button" data-copy="${index}">Vom Vortag</button>${items.length?`<button type="button" data-meal-save="${index}">Mahlzeit als Favorit speichern</button>`:''}</details></section>`;
 }

 function create(port,shell){
  const host=document.createElement('fitlab-food-studio'),root=host.attachShadow({mode:'open'});
  host.toggleAttribute('data-shared-nav',!!document.getElementById('studioChrome'));
  const loadingStyle=document.createElement('style');
  loadingStyle.textContent=`
   :host {display:block}
   :host([data-loading]) main,.studio-load-status[hidden] {display:none!important}
   .studio-load-status {
    display:grid;place-items:center;min-height:100svh;margin:0;padding:24px;
    box-sizing:border-box;color:#c7cdbf;text-align:center;font:500 14px/1.5 system-ui,sans-serif;
   }
  `;
  const loadStatus=document.createElement('p');
  loadStatus.className='studio-load-status';
  loadStatus.setAttribute('role','status');
  root.append(loadingStyle,loadStatus);
  let css,opening=0;
  function loadStyles(){
   if(css?.sheet)return Promise.resolve();
   css?.remove();
   css=document.createElement('link');
   css.rel='stylesheet';css.href='premium/food-studio.css';
   return new Promise((resolve,reject)=>{
    css.onload=resolve;
    css.onerror=()=>reject(Error('Food Studio Stylesheet'));
    root.append(css);
   });
  }
  let date=shell.date(),model,stopCamera=()=>{},ingredientDraft=[];
  let followToday=date===shell.today();
  let recipes=new Map(),lastMeals;
  const $=selector=>root.querySelector(selector);
  const status=(message)=>{const area=$('dialog[open] [role=status]')||$('[data-status]');if(area)area.textContent=message;};
  function dial(element,used,goal){
   const arc=goal>0?Math.max(0,Math.min(used/goal,1))*295.3097:0;
   const progress=element.querySelector('.dial-progress');
   progress.style.setProperty('--arc',String(arc));
   progress.setAttribute('stroke-dasharray',arc+' 295.3097');
   progress.style.visibility=arc?'visible':'hidden';
  }
  function update(){
   if(!host.isConnected||host.hasAttribute('data-loading')||!$('main'))return;
   if(followToday&&!$('dialog[open]'))date=shell.today();
   model=port.read(date);
   const {used,target,day,rows,fiber,fiberTarget,water,waterGoal}=model;
   $('.day strong').textContent=date===model.today?'Heute':dateLabel.format(new Date(date+'T00:00:00Z'));
   $('.day small').textContent=date===model.today?dateLabel.format(new Date(date+'T00:00:00Z')):date;
   const burn=Number.isFinite(target?.tdee)&&target.tdee>0?target.tdee:null;
   const unchecked=day.rows>0&&!day.valid;
   const intake=day.valid?used.k:null;
   const scale=Math.max(intake||0,burn||0,1);
   for(const [selector,value] of [['intake',intake],['burn',burn]]){
    $('[data-'+selector+']').textContent=value===null?'–':fmt(value);
    $('.energy-ring.'+selector).style.setProperty('--fill',(100*(value||0)/scale)+'%');
   }
   const balance=day.valid&&intake!==null&&burn!==null?intake-burn:null;
   $('[data-balance]').textContent=balance===null?'–':(balance>0?'+':'')+fmt(balance)+' kcal';
   $('.balance-axis').hidden=balance===null;
   $('.balance-axis i').style.left=(50+50*(balance||0)/scale)+'%';
   $('[data-interpretation]').textContent=balance===null?(unchecked?'Ungeprüfte Tagebucheinträge. Bitte die markierten Mahlzeiten prüfen.':intake===null?'Mahlzeit erfassen, um die Aufnahme zu sehen.':'Keine Verbrauchsprognose für diesen Tag verfügbar.'):
    balance<0?'Gebuchte Aufnahme unter dem prognostizierten Tagesverbrauch.':balance>0?'Gebuchte Aufnahme über dem prognostizierten Tagesverbrauch.':'Gebuchte Aufnahme entspricht der Tagesprognose.';
   $('[data-goal]').textContent=target?fmt(target.k)+' kcal':'–';
   $('.remaining b').textContent=target&&!unchecked?fmt(target.k-used.k)+' kcal':'–';
   $('[data-bookings]').textContent=unchecked?'Ungeprüft':day.rows?day.label:'Noch keine Aufnahme erfasst';
   root.querySelectorAll('.mini-meter').forEach((element,index)=>{
    const [key,goal]=[['p','protein'],['c','carbs'],['f','fat']][index];
    element.querySelector('strong').firstChild.textContent=day.valid?fmt(used[key]):'–';
    element.querySelector('small').textContent=unchecked?'Ungeprüft':target?'von '+fmt(target[goal])+' g':'Kein belegtes Ziel';
    dial(element,day.valid?used[key]:0,target?.[goal]);
   });
   const hydration=$('.water h2');
   hydration.firstChild.textContent=(water/1000).toLocaleString('de-DE',{maximumFractionDigits:3})+' l ';
   hydration.querySelector('small').textContent='von '+(waterGoal/1000).toLocaleString('de-DE',{maximumFractionDigits:3})+' l';
   $('.water .track i').style.width=Math.min(100,water/waterGoal*100)+'%';
   $('[data-quality]').innerHTML=`<p>${escape(day.label)} · ${unchecked?'Ballaststoffe ungeprüft':fiber.known?fmt(fiber.g)+' g Ballaststoffe erfasst':'Ballaststoffe unbekannt'}${fiber.unknown?' · '+fiber.unknown+' ohne Angabe':''} · Ziel ${fmt(fiberTarget)} g</p>${day.target?(target?'<p>Historisches Ziel bei der ersten Buchung gespeichert.</p>':'<p>Bei der ersten Buchung gespeichert: '+fmt(day.target.k)+' kcal · '+fmt(day.target.protein)+' g Protein · '+fmt(day.target.carbs)+' g Kohlenhydrate · '+fmt(day.target.fat)+' g Fett. Aktuelle Zielempfehlung pausiert.</p>'):''}`;
   if(day.confirmed&&date<model.today){
    const review=document.createElement('button');review.type='button';review.textContent='Tagesbestätigung prüfen';
    review.onclick=()=>shell.reviewDayConfirmation(date);$('[data-quality]').append(review);
   }
   const html=model.meals.map((meal,index)=>mealCard(rows.filter(row=>row.meal===meal),meal,index,model.uncheckedIds,recipes)).join('');
   if(html!==lastMeals){
    const cards=$('[data-meals]');
    const open=new Set([...cards.querySelectorAll('details[open]')].map(d=>d.dataset.disclosure));
    cards.innerHTML=html;lastMeals=html;
    for(const d of cards.querySelectorAll('details'))d.open=open.has(d.dataset.disclosure);
   }
  }
  function sheet(title,contents,replace=false){
   const previous=$('dialog[open]')?.returnFocus||root.activeElement;
   const current=$('dialog[open]');
   const returnY=current?.returnY??window.scrollY;
   const parent=replace?current?.parentSheet:current;
   const trigger=replace?current?.parentTrigger:root.activeElement;
   if(current){current.savedScroll=current.scrollTop;current.remove();}
   const dialog=document.createElement('dialog');
   dialog.className='sheet';dialog.setAttribute('aria-labelledby','studio-sheet-title');dialog.returnFocus=previous;dialog.returnY=returnY;
   dialog.innerHTML=`<div class="handle"></div><button type="button" data-close aria-label="Zurück">Zurück</button><div class="eyebrow">FITNESS LAB</div><h2 id="studio-sheet-title">${title}</h2>${contents}<p role="status"></p>`;
   dialog.parentSheet=parent;
   dialog.parentTrigger=trigger;
   const back=dialog.querySelector('[data-close]');
   dialog.goBack=()=>{dialog.restoreParent=true;dialog.close();};
   back.onclick=dialog.goBack;
   dialog.addEventListener('cancel',event=>{event.preventDefault();if(!back.disabled)back.click();});
   dialog.addEventListener('close',()=>{dialog.remove();stopCamera();
    if(dialog.restoreParent&&parent&&host.isConnected){
     parent.removeAttribute('open');root.append(parent);parent.showModal();
     trigger?.focus({preventScroll:true});parent.scrollTop=parent.savedScroll;
    }else{
     previous?.focus({preventScroll:true});if(host.isConnected)window.scrollTo({top:returnY,behavior:'instant'});
    }
    update();});
   root.append(dialog);dialog.showModal();
   return dialog;
  }
  async function action(type,payload){
   try{
    const result=await port.command(type,payload);
    status(result.message||(result.status==='ok'?'Gespeichert.':result.status==='cancelled'?'':'Aktion konnte nicht bestätigt werden.'));
    return result;
   }catch{status('Aktion nicht verfügbar. Bitte erneut versuchen.');return {status:'invalid'};}
  }
  function entry(product,meal,edit,resume){
   stopCamera();
   const dateAtOpen=resume?.date??date;
   // Compare the selected source product, never the editable name or portion.
   const identity=food=>food&&JSON.stringify([food.n,food.source||'Eigene Angabe',food.brand||'',food.k,food.p,food.c,food.f,food.fiber??null,food.yieldGrams??null]);
   if(!edit&&!resume)resume=port.read(dateAtOpen).drafts.find(d=>identity(d.food||null)===identity(product||null));
   const draftKey=edit?null:resume?(resume.draftKey||'legacy'):crypto.randomUUID();
   const row=product||{},manual=!product;
   const original=edit?structuredClone(row):null;
   const fields=[['k','kcal'],['p','Protein'],['c','Kohlenhydrate'],['f','Fett'],['fiber','Ballaststoffe (optional)']];
   const choices=row.yieldGrams?[['¼ Rezept',row.yieldGrams/4],['½ Rezept',row.yieldGrams/2],['Ganzes Rezept',row.yieldGrams]]:[...([25,50,100,150].map(g=>[g+' g',g])),...(row.servingGrams?[['Portion',row.servingGrams]]:[]),...(row.packGrams?[['Packung',row.packGrams]]:[])];
   const purpose=edit?'Eintrag bearbeiten':'Lebensmittel erfassen';
   const dialog=sheet(purpose,`<form>
    <div class="portion-stepper">
     <button type="button" data-step="-10" aria-label="−10 g">−</button>
     <label><input name="g" aria-label="Menge in Gramm" type="number" inputmode="decimal" min="0.01" max="10000" step="any" required value="${row.g??row.yieldGrams??100}"> g</label>
     <button type="button" data-step="10" aria-label="+10 g">+</button>
    </div>
    <div class="chips">${choices.map(([label,value])=>`<button type="button" data-grams="${value}">${label}</button>`).join('')}</div>
    <div class="portion-values" aria-label="Nährwerte der Portion" aria-live="polite">
     <strong data-value="k"></strong>
     <dl>${fields.slice(1,4).map(([key,label])=>`<div><dt>${label}</dt><dd data-value="${key}"></dd></div>`).join('')}</dl>
    </div>
    <fieldset class="meal-choice"><legend>Mahlzeit</legend>${model.meals.map(name=>`<label><input type="radio" name="meal" value="${escape(name)}" ${name===(meal||row.meal||model.meals[0])?'checked':''}><span>${escape(name)}</span></label>`).join('')}</fieldset>
    <details class="portion-options" ${manual?'open':''}><summary>Lebensmittel anpassen</summary>
     <label>Name<input name="n" required maxlength="500" value="${escape(row.n)}"></label>
     <fieldset><legend>Nährwerte je 100 g</legend>
     ${fields.map(([key,label])=>`<label>${label}<input name="${key}" type="number" min="0" step="any" inputmode="decimal" ${key==='fiber'?'':'required'} value="${row[key]??''}"></label>`).join('')}</fieldset>
     <label><input type="checkbox" name="favorite">Als eigenes Lebensmittel speichern</label>
     <small>${escape(booking(row)?'FITNESS LAB Rezeptwelt':row.source||'Eigene Angabe')}</small>
    </details>
    <button type="submit" class="primary">${edit?'Änderung speichern':'Eintragen'}</button></form>`);
   dialog.classList.add('portion-sheet');
   const title=dialog.querySelector('h2'),caption=dialog.querySelector('.eyebrow');
   caption.textContent=purpose;
   caption.id='portion-purpose';
   dialog.setAttribute('aria-labelledby','portion-purpose studio-sheet-title');
   const form=dialog.querySelector('form'),submit=form.querySelector('[type=submit]');
   form.addEventListener('invalid',event=>{
    const options=event.target.closest('details');
    if(options)options.open=true;
   },true);
   const fieldsByName={n:'foodname',g:'grams',meal:'meal',k:'fk',p:'fp',c:'fc',f:'ff',fiber:'fiber14'};
   if(resume){
    for(const [name,key] of Object.entries(fieldsByName)){if(typeof resume.fields[key]==='string')form.elements[name].value=resume.fields[key];}
    form.elements.favorite.checked=resume.favorite===true;
    status('Ungespeicherte Portion wiederhergestellt.');
   }
   let hasDraft=!!resume,draftSaved=!!resume,wasStored=!!resume;
   const back=dialog.querySelector('[data-close]');
   const choicesPanel=document.createElement('div');
   choicesPanel.className='draft-actions';
   choicesPanel.hidden=true;
   choicesPanel.innerHTML='<p>Ungespeicherte Portion</p>'+buttons('Entwurf beibehalten','keep')+buttons('Entwurf verwerfen','discard')+buttons('Weiter bearbeiten','continue');
   form.after(choicesPanel);
   back.onclick=()=>{
    if(!hasDraft)return dialog.goBack();
    choicesPanel.hidden=false;form.hidden=true;choicesPanel.querySelector('button').focus();
   };
   choicesPanel.onclick=async event=>{
    const choice=event.target.dataset.action;
    if(choice==='discard'&&(await action('draft.discard',{date:dateAtOpen,draftKey})).status!=='ok')return;
    if(choice==='keep'&&!draftSaved){status('Entwurf konnte nicht gespeichert werden. Bitte weiter bearbeiten.');return;}
    if(choice==='keep'||choice==='discard')dialog.goBack();
    if(choice==='continue'){choicesPanel.hidden=true;form.hidden=false;back.focus();}
   };
   const preview=(remember=false)=>{
    const {g}=form.elements;
    form.querySelectorAll('[data-grams]').forEach(button=>button.setAttribute('aria-pressed',String(Number(button.dataset.grams)===g.valueAsNumber)));
    title.textContent=form.elements.n.value.trim()||'Eigenes Lebensmittel';
    for(const output of form.querySelectorAll('[data-value]')){
     const key=output.dataset.value,field=form.elements[key];
     const available=g.validity.valid && field.value!=='' && field.validity.valid;
     output.textContent=available?fmt(field.valueAsNumber*g.valueAsNumber/100)+(key==='k'?' kcal':' g'):'–';
    }
    if(remember&&!edit){
     const existing=wasStored;hasDraft=true;
     void port.command('draft.store',{date:dateAtOpen,draftKey,existing,fields:Object.fromEntries(Object.entries(fieldsByName).map(([name,key])=>[key,form.elements[name].value])),
      source:row.source||'Eigene Angabe',food:product,favorite:form.elements.favorite.checked}).then(result=>{
       draftSaved=result.status==='ok';
       if(draftSaved)wasStored=true;
       if(!draftSaved)status(result.message);
      }).catch(()=>{draftSaved=false;status('Entwurf konnte nicht auf diesem Gerät gespeichert werden.');});
    }

   };
   form.oninput=()=>preview(true);preview(!resume&&!edit&&!!product);
   form.querySelectorAll('[data-step]').forEach(button=>button.onclick=()=>{
    const field=form.elements.g;
    field.value=Math.min(10000,Math.max(0.01,Math.round(((field.valueAsNumber||0)+Number(button.dataset.step))*100)/100));
    preview(true);
   });
   if(row.image&&/^https:\/\/images\.openfoodfacts\.org\//.test(row.image)){
    const image=document.createElement('img');image.alt='Produktbild';image.src=row.image;form.prepend(image);
   }
   if(row.brand){const brand=document.createElement('small');brand.textContent=row.brand;form.prepend(brand);}
   form.querySelectorAll('[data-grams]').forEach(button=>button.onclick=()=>{form.elements.g.value=button.dataset.grams;preview(true);});
   form.onsubmit=async event=>{
    event.preventDefault();
    const values={n:form.elements.n.value.trim(),g:form.elements.g.valueAsNumber,meal:form.elements.meal.value,source:row.source||'Eigene Angabe'};
    for(const [key] of fields)values[key]=form.elements[key].value===''?null:form.elements[key].valueAsNumber;
    if(row.image&&/^https:\/\/images\.openfoodfacts\.org\//.test(row.image))values.image=row.image;
    if(form.dataset.pending)return;form.dataset.pending='true';
    submit.disabled=true;dialog.querySelector('[data-close]').disabled=true;
    const prevent=event=>event.preventDefault();dialog.addEventListener('cancel',prevent);
    try{
     const result=await action('food.save',{date:dateAtOpen,draftKey,restored:hasDraft,row:values,edit:original?{date:dateAtOpen,id:original._fid,original}:null,favorite:form.elements.favorite.checked,product});
     if(result.status==='ok'){dialog.close();$('[data-status]').textContent='Gespeichert.';update();}
    }finally{delete form.dataset.pending;dialog.removeEventListener('cancel',prevent);submit.disabled=false;dialog.querySelector('[data-close]').disabled=false;}
   };
  }
  function search(meal,kind='search'){
   const isScanner=kind==='scan',favorite=kind==='favorites';
   const dialog=sheet(isScanner?'Barcode erfassen':favorite?'Deine Favoriten':'Was hast du gegessen?',`
    ${favorite?'':`<label>${isScanner?'EAN / Barcode':'Lebensmittel'}<input name="query" type="${isScanner?'text':'search'}" ${isScanner?'inputmode="numeric" pattern="[0-9]*"':'placeholder="z. B. Haferflocken"'}></label>
    ${buttons(isScanner?'Barcode suchen':'Online-Suche','lookup')}`}
    ${isScanner?`${buttons('Kamera','camera')}<video hidden playsinline muted></video>${buttons('Kamera schließen','stop')}<label>Barcode-Foto<input type="file" accept="image/*" capture="environment"></label>`:''}
    <div data-results></div>${!isScanner&&!favorite?'<div data-suggestions></div>':''}${buttons('Eigenes Lebensmittel','manual')}<p class="note"><a href="https://world.openfoodfacts.org/" target="_blank" rel="noopener noreferrer">Open Food Facts · ODbL</a></p>`);
   const query=dialog.querySelector('[name=query]'),results=dialog.querySelector('[data-results]');
   const productButton=item=>{
    const button=document.createElement('button');button.type='button';button.textContent=item.n;
    button.onclick=()=>entry(item,meal);return button;
   };
   const bind=items=>results.replaceChildren(...items.map(productButton));
   const suggestions=dialog.querySelector('[data-suggestions]');
   if(suggestions){
    const group=(title,items)=>{
     if(!items.length)return;
     const heading=document.createElement('h3');heading.textContent=title;
     suggestions.append(heading,...items.map(productButton));
    };
    group('Favoriten',model.favorites.slice(0,6));
    void port.command('food.recent',{}).then(result=>group('Zuletzt verwendet',result.items||[]));
   }
   const remote=async(value,online)=>{
    const result=await action('food.online',{query:value,search:online});
    if(!dialog.open)return;
    if(suggestions)suggestions.hidden=true;
    if(!online&&result.items?.length)entry(result.items[0],meal);else bind(result.items||[]);
    if(result.term){
     const link=document.createElement('a');link.href='https://world.openfoodfacts.org/cgi/search.pl?search_terms='+encodeURIComponent(result.term);link.target='_blank';link.rel='noopener noreferrer';link.textContent='Bei Open Food Facts suchen';results.append(link);
    }
   };
   if(!isScanner&&!favorite){
    let seq=0;
    query.oninput=async()=>{suggestions.hidden=!!query.value.trim();if(!suggestions.hidden){++seq;bind([]);return}const current=++seq;const result=await port.command('food.search',{query:query.value});if(current===seq)bind(result.items||[]);};
   }
   if(favorite)bind([...model.favorites,...model.recipes]);
   const lookup=dialog.querySelector('[data-action=lookup]');
   if(lookup)lookup.onclick=()=>remote(query.value,!isScanner);
   dialog.querySelector('[data-action=manual]').onclick=()=>entry(null,meal);
   if(!isScanner)return;
   const video=dialog.querySelector('video');
   let stream,timeout,attempt=0;
   stopCamera=()=>{attempt++;clearTimeout(timeout);stream?.getTracks().forEach(track=>track.stop());stream=null;video.hidden=true;};
   const detected=code=>{stopCamera();query.value=code;void remote(code,false);};
   dialog.querySelector('[data-action=stop]').onclick=stopCamera;
   dialog.querySelector('[type=file]').onchange=async event=>{
    const file=event.target.files[0];if(!file)return;
    const url=URL.createObjectURL(file);
    try{const img=new Image();img.src=url;await img.decode();const code=shell.decodeImage(img);if(code)detected(code);else status('Kein sicherer EAN-Barcode erkannt.');}
    catch{status('Bild konnte nicht gelesen werden.');}finally{URL.revokeObjectURL(url);}
   };
   dialog.querySelector('[data-action=camera]').onclick=async()=>{
    stopCamera();const current=attempt;
    try{
     const camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}}});
     if(!dialog.open||current!==attempt){camera.getTracks().forEach(track=>track.stop());return;}
     stream=camera;video.srcObject=stream;video.hidden=false;await video.play();
     const detector=typeof BarcodeDetector==='function'?new BarcodeDetector({formats:['ean_13','ean_8','upc_a','upc_e']}):null;
     let seen=null;
     const scan=async()=>{
      if(current!==attempt||!stream)return;
      try{
       const code=detector?(await detector.detect(video))[0]?.rawValue:shell.decodeImage(video);
       if(code&&(detector||seen===code)){detected(code);return;}
       seen=code;
      }catch{}
      if(current===attempt)timeout=setTimeout(scan,350);
     };
     await scan();
    }catch{stopCamera();status('Kamera nicht verfügbar. Barcode-Foto oder manuelle Eingabe verwenden.');}
   };
  }
  function pickDate(){
   const dialog=sheet('Datum wählen',`<label>Datum<input type="date" value="${date}"></label>`);
   dialog.querySelector('input').onchange=event=>{if(event.target.value){date=event.target.value;followToday=date===shell.today();dialog.close();update();}};
  }
  function confirmation(title,message,handler){
   const dialog=sheet(title,`<p>${escape(message)}</p>${buttons('Bestätigen','confirm')}`);
   const confirm=dialog.querySelector('[data-action=confirm]');
   confirm.onclick=async()=>{confirm.disabled=true;try{if((await handler()).status==='ok'){dialog.close();update();}}finally{confirm.disabled=false;}};
  }
  root.addEventListener('click',event=>{
   const button=event.target.closest('a[href^="#"],button[data-edit],button[data-delete],button[data-copy],button[data-meal-save]');
   if(!button||button.closest('dialog'))return;
   event.preventDefault();
   const meal=model.meals[button.dataset.meal];
   if(button.dataset.edit){const row=model.rows.find(row=>row._fid===button.dataset.edit);if(row)entry(row,row.meal,true);return;}
   if(button.dataset.delete){
    const row=model.rows.find(row=>row._fid===button.dataset.delete);
    if(row)confirmation('Tagebucheintrag löschen',row.n,()=>action('food.delete',{date,row}));
    return;
   }
   if(button.dataset.mealSave!==undefined){
    const meal=model.meals[button.dataset.mealSave];
    const dialog=sheet('Mahlzeit als Favorit speichern',`<form><label>Name<input name="name" maxlength="80" value="${meal}" required></label><button>Speichern</button></form>`);
    dialog.querySelector('form').onsubmit=async event=>{
     event.preventDefault();
     if((await action('meal.save',{date,meal,name:event.target.elements.name.value.trim()})).status==='ok')dialog.close();
    };
    return;
   }
   if(button.dataset.copy!==undefined){void action('food.copy',{date,meal:model.meals[button.dataset.copy]});return;}
   const dest=button.getAttribute('href').slice(1);
   if(['previous','next'].includes(dest)){
    const day=new Date(date+'T00:00:00Z');day.setUTCDate(day.getUTCDate()+(dest==='next'?1:-1));date=day.toISOString().slice(0,10);followToday=date===shell.today();update();
   }else if(dest==='date')pickDate();
   else if(dest==='manual')entry(null,meal);
   else if(['search','scan','favorites'].includes(dest))search(meal,dest);
   else if(dest==='water')void action('water.change',{date,delta:250});
   else if(dest==='manage')manage();
   else if(dest!=='top')shell.navigate(dest==='dashboard'?'today':dest);
  });
  function savedMeals(replace=false){
   const groups=[['Lebensmittel','favorites',model.favorites],['Rezepte','recipes',model.recipes],['Mahlzeiten','mealFavorites14',model.savedMeals]];
   const dialog=sheet('Favoriten & Rezepte',groups.map(([title,key,items])=>`<h3>${title}</h3>${items.map((item,index)=>`<div class="entry"><b>${escape(item.n||item.name)}</b><button type="button" data-key="${key}" data-index="${index}" data-use>Übernehmen</button><button type="button" data-key="${key}" data-index="${index}" data-remove>Löschen</button></div>`).join('')||'<p>Noch nichts gespeichert.</p>'}`).join(''),replace===true);
   dialog.querySelectorAll('[data-index]').forEach(button=>button.onclick=async()=>{
    const key=button.dataset.key,item=groups.find(group=>group[1]===key)[2][button.dataset.index];
    if(button.hasAttribute('data-remove')){if((await action('saved.delete',{key,item})).status==='ok'){update();savedMeals(true);}return;}
    if(key==='mealFavorites14')void action('meal.book',{date,item});else entry(item);
   });
  }
  function recipeBuilder(){
   const dialog=sheet('Eigenes Rezept erstellen',`<section class="task"><h3>Zutaten wählen</h3><label>Zutat suchen<input type="search"></label><div data-ingredients></div>
    <div data-draft></div></section><details class="task"><summary>Rezept fertigstellen</summary><form><label>Rezeptname<input name="name" required maxlength="500"></label>
    <label>Fertiges Gesamtgewicht (g)<input name="weight" type="number" inputmode="decimal" min="0.01" step="any" required></label><button class="primary">Rezept speichern</button></form></details>`);
   const draft=dialog.querySelector('[data-draft]');
   const show=()=>{draft.innerHTML=ingredientDraft.map((item,index)=>`<p>${escape(item.n)} · ${fmt(item.g)} g <button type="button" data-remove="${index}">Entfernen</button></p>`).join('');
    draft.querySelectorAll('[data-remove]').forEach(button=>button.onclick=()=>{ingredientDraft.splice(Number(button.dataset.remove),1);show();});};
   show();
   const results=dialog.querySelector('[data-ingredients]');
   const query=dialog.querySelector('[type=search]');let version=0;
   query.oninput=async()=>{
    const id=++version,result=await port.command('food.search',{query:query.value});
    if(id!==version)return;
    results.replaceChildren(...(result.items||[]).map(item=>{
     const group=document.createElement('div'),label=document.createElement('label'),field=document.createElement('input'),button=document.createElement('button');
     label.textContent=item.n+' · Gramm';field.type='number';field.min='0.01';field.step='any';field.inputMode='decimal';field.value='100';label.append(field);
     button.type='button';button.textContent='Als Zutat hinzufügen';
     button.onclick=()=>{if(field.valueAsNumber>0&&field.valueAsNumber<=10000){ingredientDraft.push({...item,g:field.valueAsNumber,meal:model.meals[0]});show();results.replaceChildren();query.value='';dialog.querySelector('details').open=true;}};
     group.append(label,button);return group;
    }));
   };
   dialog.querySelector('form').onsubmit=async event=>{
    event.preventDefault();const form=event.target.elements;
    if((await action('recipe.save',{name:form.name.value,weight:form.weight.valueAsNumber,items:ingredientDraft})).status==='ok'){
     ingredientDraft=[];dialog.close();
    }
   };
  }
  function manage(){
   const dialog=sheet('Tagebuch verwalten',`<details class="task"><summary>Trinkmenge buchen</summary><label>Individuelle Wassermenge (ml)<input name="water" type="number" min="1" max="5000" inputmode="numeric"></label>
    ${buttons('Wasser hinzufügen','plus')}${buttons('Wasser abziehen','minus')}</details><details class="task"><summary>Tagesziele anpassen</summary>
    <label>Trinkziel (ml)<input name="goal" type="number" min="250" max="10000" inputmode="numeric" value="${model.waterGoal}"></label>
    ${buttons('Trinkziel speichern','goal')}
    <label>Ballaststoffziel (g)<input name="fiber" type="number" min="5" max="100" inputmode="numeric" value="${model.fiberTarget}"></label>
    ${buttons('Ballaststoffziel speichern','fiber')}</details><section class="task"><h3>Einträge übernehmen</h3>${buttons('Gesamten Vortag übernehmen','copy')}
    ${buttons('Favoriten & Rezepte','saved')}${buttons('Eigenes Rezept erstellen','recipe')}</section>`);
   const get=name=>dialog.querySelector('[name='+name+']').valueAsNumber;
   dialog.querySelector('[data-action=plus]').onclick=()=>action('water.change',{date,delta:get('water')});
   dialog.querySelector('[data-action=minus]').onclick=()=>action('water.change',{date,delta:-get('water')});
   dialog.querySelector('[data-action=goal]').onclick=()=>action('water.goal',{goal:get('goal')});
   dialog.querySelector('[data-action=fiber]').onclick=()=>action('fiber.goal',{goal:get('fiber')});
   dialog.querySelector('[data-action=saved]').onclick=savedMeals;
   dialog.querySelector('[data-action=recipe]').onclick=recipeBuilder;
   dialog.querySelector('[data-action=copy]').onclick=()=>action('food.copy',{date,meal:null});
  }
  loadCatalog().then(result=>{recipes=result;update();});
  host.open=async()=>{
   const attempt=++opening;
   const active=()=>host.isConnected&&attempt===opening;
   host.setAttribute('data-loading','');
   loadStatus.hidden=false;
   loadStatus.textContent='Food Studio wird geladen …';
   try{
    const [html]=await Promise.all([loadLayout(),loadStyles()]);
    if(!active())return;
    let draft;
    if(!$('main')){
     const template=document.createElement('template');template.innerHTML=html;root.append(template.content);
     draft=shell.firstDraft();
     if(draft){date=draft.date;followToday=date===shell.today();}
    }
    loadStatus.hidden=true;
    host.removeAttribute('data-loading');
    update();
    if(draft)entry(draft.food||null,undefined,false,draft);
   }catch{
    if(!active())return;
    host.setAttribute('data-loading','');
    loadStatus.hidden=false;
    loadStatus.textContent='Food Studio konnte nicht geladen werden. Bitte erneut öffnen.';
   }
  };
  const observer=new MutationObserver(()=>{
   if(!host.isConnected){stopCamera();$('dialog[open]')?.close();}
  });
  observer.observe(document.body,{childList:true});
  port.subscribe(update);
  return host;
 }
 return {create,booking};
})();
