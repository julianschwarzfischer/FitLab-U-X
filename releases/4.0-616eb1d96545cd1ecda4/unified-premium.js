/* Presentation adapters for the existing diary, workout and check-in state. */
(() => {
 'use strict';
 const fmt=new Intl.NumberFormat('de-DE',{maximumFractionDigits:1});
 const safe=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function meter(value,max,caption,unit=''){
  const percent=max>0&&Number.isFinite(value)?Math.min(100,Math.max(0,value/max*100)):null;
  return `<div class="ring-meter" ${percent===null?'data-unset':`style="--value:${percent}%"`} aria-label="${caption}"><span>${Number.isFinite(value)?fmt.format(value)+unit:'–'}</span></div>`;
 }
 function ring(label,used,goal,unit){
  return `<div class="macro-ring">${meter(used,goal,label)}<strong>${label}</strong><small>${goal>0?'von '+fmt.format(goal)+' '+unit:'Ohne aktives Ziel'}</small></div>`;
 }
 function appendBefore(anchor,id){
  let panel=document.getElementById(id);
  if(!panel){panel=document.createElement('section');panel.id=id;}
  if(panel.nextElementSibling!==anchor)anchor.before(panel);
  return panel;
 }
 function setMarkup(panel,markup){
  if(panel.premiumMarkup===markup)return;
  panel.premiumMarkup=markup;
  panel.innerHTML=markup;
 }
 function attach(api){
  const wall=document.createElement('div');
  wall.id='fitlab-scene';wall.setAttribute('aria-hidden','true');
  document.body.prepend(wall);
  const premiumEntry=new URLSearchParams(location.search).get('ansicht')!=='klassisch';
  const appNav=document.querySelector('body > .nav');
  const dockObserver=new ResizeObserver(entries=>{
   for(const entry of entries){
    const key=entry.target===appNav?'--app-nav-height':'--work-steps-height';
    document.documentElement.style.setProperty(key,entry.target.getBoundingClientRect().height+'px');
   }
  });
  if(appNav)dockObserver.observe(appNav);
  const places={home:'Zuhause',gym:'Studio',outside:'Draußen'};
  const gymPreset=[1,2,3,4,8,9,10,11,13,14,15];
  const gearGroups=[
   ['Kraft und freie Gewichte','strength',[1,2,3,5]],
   ['Stationen und Maschinen','station',[4,8,9,10,18]],
   ['Ausdauer','cardio',[11,12,13,14,15,16]],
   ['Zubehör','accessory',[6,7,17,19,20]]
  ];
  function editGear(temporary=false){
   const {place,equipment:ids,labels,saved,legacy}=api.trainingSettings();
   const selected=temporary?ids:saved||[];
   const dialog=document.createElement('dialog');
   dialog.className='training-gear-sheet';
   dialog.setAttribute('aria-labelledby','training-gear-title');
   const groupMarkup=gearGroups.map(([category,shape,devices])=>`<fieldset class="gear-group"><legend>${category}</legend>
    ${devices.map(id=>`<label class="gear-card"><input type="checkbox" value="${id}" ${selected.includes(id)?'checked':''}>
      <span class="gear-symbol" data-shape="${shape}" aria-hidden="true"></span><span>${safe(labels[id])}</span></label>`).join('')}</fieldset>`).join('');
   dialog.innerHTML=`<form><h2 id="training-gear-title">${temporary?'Nur für diese Einheit':'Ausstattung'} · ${places[place]}</h2>
    <p>${temporary?'Wähle die Geräte für dein heutiges Training.':'Wähle die Geräte, die dir an diesem Ort regelmäßig zur Verfügung stehen.'} Ohne Auswahl trainierst du mit Körpergewicht.</p>
    <div class="gear-options">${place==='gym'?'<button type="button" data-gym-preset>Standard-Fitnessstudio vorschlagen</button>':''}
    ${legacy?.some(id=>id>0)?'<button type="button" data-legacy-gear>Bisherige Profilauswahl übernehmen</button>':''}</div>
    <p role="status"></p>${groupMarkup}<footer><button type="button" data-cancel>Abbrechen</button><button type="submit">${temporary?'Für diese Einheit übernehmen':'Speichern'}</button></footer></form>`;
   document.body.append(dialog);dialog.showModal();
   dialog.addEventListener('close',()=>dialog.remove(),{once:true});
   const notice=dialog.querySelector('[role=status]');
   dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
   function suggest(selection,message){
    dialog.querySelectorAll('input').forEach(input=>{input.checked=input.checked||selection.includes(Number(input.value));});
    notice.textContent=message;
   }
   const presetButton=dialog.querySelector('[data-gym-preset]'),legacyButton=dialog.querySelector('[data-legacy-gear]');
   if(presetButton)presetButton.onclick=()=>suggest(gymPreset,'Vorschlag ausgewählt. Prüfe, welche Geräte dein Studio hat, und bestätige deine Auswahl unten.');
   if(legacyButton)legacyButton.onclick=()=>suggest(legacy,'Bisherige Auswahl ergänzt. Prüfe die Geräte für diesen Ort und bestätige sie unten.');
   dialog.querySelector('form').onsubmit=async event=>{
    event.preventDefault();const submit=dialog.querySelector('[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;
    const values=[...dialog.querySelectorAll('input:checked')].map(el=>Number(el.value));
    if(await api.saveTrainingGear(place,values,saved,temporary))dialog.close();
    else{notice.textContent='Speichern nicht möglich. Bitte Ausstattung erneut öffnen.';submit.disabled=false;}
   };
  }
  function trainingContext({place,locations,gate,saved,temporary}){
   const disabled=gate.hasDraft?'disabled':'';
   const title=gate.hasDraft?'Trainingsort der offenen Einheit':'Wo trainierst du heute?';
   return `<div class="studio-setting"><h3>${title}</h3>
    <div role="group" aria-label="Trainingsort für diese Einheit">${locations.map(key=>`<button data-place="${key}" aria-pressed="${place===key}" ${disabled}>${places[key]}</button>`).join('')}</div>
    ${gate.hasDraft?'<button data-gear disabled>Ausstattung ändern</button>':`<p>${temporary?'Ausstattung für diese Einheit angepasst.':saved?'Gespeicherte Ausstattung für diesen Ort.':'An diesem Ort ist noch keine Ausstattung gespeichert.'}</p>
    <button data-gear>Ausstattung ändern</button> <button data-session-gear>Nur für diese Einheit anpassen</button>`}</div>`;
  }
  function trainingContextAction(button){
   if(button.dataset.place)api.changeTrainingPlace(button.dataset.place);
   if(button.hasAttribute('data-gear'))editGear();
   if(button.hasAttribute('data-session-gear'))editGear(true);
  }
  function trainingLanding(week,model){
   const {complete,total,days,index,title,start,workout}=model;
   const context=api.trainingSettings(),{gate}=context;
   const disabled=gate.hasDraft?'disabled':'';
   setMarkup(week,`<div class="studio-training-intro"><small>FITNESS LAB · TRAINING STUDIO</small><h2>Dein Training.</h2></div>
    <div class="studio-next"><small>${gate.hasDraft?'Offenes Training':start?'Dein Workout · '+safe(model.weekday)+' · '+places[context.place]:'Dein nächstes Workout'}</small><h3>${safe(title)}</h3>
    ${workout?`<dl class="training-totals"><div><dt>Geplante Dauer</dt><dd>${workout.minutes?workout.minutes+' Min.':'–'}</dd></div><div><dt>Übungen</dt><dd>${workout.exercises}</dd></div><div><dt>Sätze</dt><dd>${workout.sets}</dd></div></dl>`:''}
    ${gate.locked?`<p>${safe(gate.reason)}</p>${gate.reviewDate?'<button data-review-day>Ernährungstag prüfen</button>':''}`:''}
    ${gate.hasDraft?`<button class="plan-start" data-view="resume">${gate.locked?'Offene Einheit prüfen':'Training fortsetzen'}</button>`:start?`<button class="plan-start" data-plan-start="${start.day}" ${start.enabled?'':'disabled'}>${start.label.includes('Zusatztraining')?'Zusatztraining starten':'Training starten'}</button>`:''}</div>
    ${trainingContext(context)}
    <div class="studio-week"><h3>Deine Trainingswoche</h3>${total?`<div class="week-progress">${meter(complete,total,'Abgeschlossene geplante Einheiten',' / '+total)}<span>Einheiten diese Woche</span></div>`:'<p>Kein aktiver Wochenplan verfügbar.</p>'}
    <div class="studio-days">${days.map(d=>`<button data-plan-index="${d.index}" aria-label="${d.label} · ${d.index<0?'Ruhetag':d.done?'Abgeschlossen':'Geplant'}" aria-pressed="${d.index>=0&&d.index===index}" ${d.index<0||gate.hasDraft?'disabled':''}>${d.label}<span aria-hidden="true">${d.done?'✓':d.index<0?'–':'○'}</span></button>`).join('')}</div></div>
    <div class="training-links">${[['plan','Trainingsplan'],['free','Freies Training'],['atlas','Übungsbibliothek'],['history','Trainingshistorie']].map(([key,label])=>`<button data-view="${key}" ${['plan','free'].includes(key)?disabled:''}>${label}<span aria-hidden="true">›</span></button>`).join('')}</div>`);
   week.onclick=event=>{
    const button=event.target.closest('button');
    if(!button||button.disabled)return;
    const d=button.dataset;
    if(d.planStart!==undefined)api.startPlanDay(Number(d.planStart));
    if(d.planIndex!==undefined)api.selectPlanDay(Number(d.planIndex));
    if(d.view)api.openTrainingView(d.view);
    if(d.reviewDay!==undefined)api.reviewDayConfirmation(gate.reviewDate);
    trainingContextAction(button);
   };
  }
  let observedSteps;
  function sync(){
   const {area,sex,exercise}=api.context();
   const body=document.body;
   if(area){
    body.dataset.premiumArea=area;body.dataset.premiumAvatar=sex??'';body.dataset.premiumExercise=exercise??'';
   }else delete body.dataset.premiumArea;
   const steps=area==='workout'?document.querySelector('.workFocus:not([hidden]) .workSteps'):null;
   if(steps!==observedSteps){
    if(observedSteps)dockObserver.unobserve(observedSteps);
    if(steps)dockObserver.observe(steps);
    observedSteps=steps;
   }
   if(area==='training'){
    const anchor=document.getElementById('xpTrainingChoice');
    if(!anchor)return;
    const week=appendBefore(anchor,'xpPremiumTraining');
    const model=api.trainingWeek();
    const {complete,total,days,index,title,workout,start}=model;
    week.toggleAttribute('data-premium-entry',premiumEntry);
    if(premiumEntry&&body.dataset.trainingView==='home'){
     trainingLanding(week,model);return;
    }
    if(premiumEntry&&['plan','free'].includes(body.dataset.trainingView)){
     setMarkup(week,trainingContext(api.trainingSettings()));
     week.onclick=event=>{const button=event.target.closest('button:not(:disabled)');if(button)trainingContextAction(button);};
     return;
    }
    anchor.toggleAttribute('data-same-start',!!start&&anchor.querySelector('[data-today-start]')?.dataset.todayStart===String(start.day));
    setMarkup(week,`<div class="plan-hero"><div class="plan-photo" aria-hidden="true"></div>
     <div class="plan-brand">╫ FITNESS LAB</div><div class="plan-intro"><small>PREMIUM TRAINING</small><h2>Dein Training.</h2><p>Jede Wiederholung bringt dich weiter.</p></div>
     <div class="training-week">${total?meter(complete,total,complete+' von '+total+' geplanten Einheiten',' / '+total)+'<small>Einheiten diese Woche</small>':'<p>Kein aktiver Wochenplan verfügbar.</p>'}</div>
     <dl class="training-totals"><div><dt>Geplante Dauer</dt><dd>${workout?workout.minutes+' Min.':'–'}</dd></div>
     <div><dt>Übungen</dt><dd>${workout?.exercises??'–'}</dd></div><div><dt>Sätze geplant</dt><dd>${workout?.sets??'–'}</dd></div></dl></div>
     <div class="plan-selector"><h3>${safe(title)}</h3>${start?`<button type="button" class="plan-start" data-plan-start="${start.day}" ${start.enabled?'':'disabled'}>${safe(start.label)}</button>`:''}
     <small>DEINE TRAININGSWOCHE</small><div class="plan-days">${days.map(day=>`<button type="button" data-plan-index="${day.index}" ${day.index<0?'disabled':`aria-pressed="${day.index===index}"`}>${safe(day.label)}</button>`).join('')}</div></div>`);
    week.onclick=event=>{
     const day=event.target.closest('button[data-plan-index]');
     if(day&&!day.disabled)api.selectPlanDay(Number(day.dataset.planIndex));
     const startButton=event.target.closest('button[data-plan-start]');
     if(startButton&&!startButton.disabled)api.startPlanDay(Number(startButton.dataset.planStart));
    };
   }
   if(area==='workout'){
    const anchor=document.querySelector('#trainingout .workHero');
    if(!anchor)return;
    const {index,count,name,pause,caps,completed}=api.workout();
    const atlas=document.getElementById('xp3Atlas');
    if(atlas&&atlas.previousElementSibling!==anchor.parentElement)anchor.parentElement.after(atlas);
    if(!name)return;
    const intro=appendBefore(anchor,'xpPremiumWorkout');
    setMarkup(intro,`<small class="premium-kicker">Aktives Workout · ${String(index+1).padStart(2,'0')} / ${String(count).padStart(2,'0')}</small><h2>${safe(name)}</h2><p>${completed} / ${caps} Sätze${pause?' · '+pause+' Sek. Satzpause':''}</p>`);
   }
   if(area==='recovery'){
    const {check,guidance,view}=api.recovery();
    const parent=document.getElementById(view==='coach'?'xpDeep':'xpCheck');
    if(!parent?.firstElementChild)return;
    const recovery=document.getElementById('xpPremiumRecovery')||document.createElement('section');
    recovery.id='xpPremiumRecovery';
    if(recovery.parentNode!==parent||recovery!==parent.firstElementChild)parent.prepend(recovery);
    setMarkup(recovery,`<small class="premium-kicker">Recovery &amp; Coach</small><h2>Erholung ist deine Stärke.</h2><p>Dein Körper gibt dir Signale. Hör auf ihn.</p>
     <section class="recovery-measures" aria-label="Dein heutiger Check-in"><h3>Dein heutiger Check-in</h3><div class="recovery-rings">${[
      ['Schlaf',check.sleep,24,' h'],['Energie',check.energy,5,'/5'],['Muskelkater',check.soreness,4,'/4']
     ].map(([title,value,max,unit])=>`<div>${meter(value,max,title,unit)}<strong>${title}</strong>${Number.isFinite(value)?'':'<small>Nicht erfasst</small>'}</div>`).join('')}</div></section>
     <section class="recovery-guidance"><h3>Dein Coach</h3>${guidance}
      ${view==='coach'?'<button type="button" data-recovery-check>Check-in ansehen</button>':''}</section>`);
    const button=recovery.querySelector('[data-recovery-check]');
    if(button)button.onclick=api.openCheck;
   }
   if(area!=='diary')return;
   const quick=document.getElementById('xpCQuick');
   if(!quick)return;
   const card=appendBefore(quick,'xpPremiumDiary');
   const {used,target}=api.diary();
   setMarkup(card,'<h3>Tagesbilanz</h3>'+[
    ['Kalorien (kcal)','k','k','kcal'],['Protein (g)','p','protein','g'],['Kohlenhydrate (g)','c','carbs','g'],['Fett (g)','f','fat','g']
   ].map(([label,intake,key,unit])=>ring(label,used[intake],target?.[key],unit)).join('')+
    `<p class="budget-copy">${target?`${fmt.format(Math.abs(target.k-used.k))} kcal ${used.k<=target.k?'im Tagesbudget':'über Tagesbudget'}`:'Deine Einträge bleiben sichtbar. Ein Ziel ist aktuell nicht verfügbar.'}</p>`);
  }
  let gesture;
  document.addEventListener('pointerdown',event=>{
   if(event.target.closest('#trainingout .workHero,#xpPremiumWorkout')&&!event.target.closest('input,button,select,a')){
    gesture={pointer:event.pointerId,x:event.clientX,y:event.clientY};
   }
  },{passive:true});
  document.addEventListener('pointercancel',()=>{gesture=null},{passive:true});
  document.addEventListener('pointerup',event=>{
   if(!gesture||gesture.pointer!==event.pointerId)return;
   const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;
   gesture=null;
   if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy)*1.5)api.changeExercise(dx<0?1:-1);
  },{passive:true});
  return {sync};
 }
 function ask(message,{title='Bitte bestätigen',action='Übernehmen',danger=false,value,type='text',min,max,step,inform=false,choices}={}){
  if(document.getElementById('fitlab-confirmation'))return Promise.resolve(null);
  const previous=document.activeElement;
  const dialog=document.createElement('dialog');
  dialog.id='fitlab-confirmation';
  dialog.setAttribute('aria-labelledby','fitlab-dialog-title');
  dialog.setAttribute('aria-describedby','fitlab-dialog-copy');
  dialog.innerHTML=`<form><h2 id="fitlab-dialog-title"></h2><p id="fitlab-dialog-copy"></p>
   <div class="fitlab-dialog-actions"><button type="button" class="secondary" data-cancel autofocus></button>
   ${inform?'':`<button type="submit" class="${danger?'danger':''}" data-accept></button>`}</div></form>`;
  const form=dialog.firstElementChild;
  const body=form.querySelector('p');
  form.querySelector('h2').textContent=title;
  body.textContent=message;
  const cancel=form.querySelector('[data-cancel]'),accept=form.querySelector('[data-accept]');
  cancel.textContent=inform?'Schließen':'Abbrechen';
  if(accept)accept.textContent=action;
  let input;
  if(choices){
   body.style.whiteSpace='pre-line';
   input=document.createElement('select');input.setAttribute('aria-label','Tagesbestätigung');input.required=true;
   input.add(new Option('Bitte auswählen',''));
   for(const [key,label] of choices)input.add(new Option(label,key));
   body.after(input);accept.disabled=true;input.onchange=()=>{accept.disabled=!input.value};
  }else if(value!==undefined){
   input=document.createElement('input');input.type=type;input.value=value;
   input.setAttribute('aria-labelledby',body.id);
   if(min!==undefined)input.min=min;
   if(max!==undefined)input.max=max;
   if(step!==undefined)input.step=step;
   body.after(input);
  }
  return new Promise(resolve=>{
   let answer=null;
   cancel.onclick=()=>dialog.close();
   form.onsubmit=event=>{event.preventDefault();answer=input?.value??'';dialog.close()};
   dialog.addEventListener('close',()=>{
    dialog.remove();
    previous?.focus({preventScroll:true});
    resolve(answer);
   },{once:true});
   document.body.append(dialog);
   dialog.showModal();
   (input||cancel).focus({preventScroll:true});
  });
 }
 window.fitLabPremium={attach,ask};
})();
