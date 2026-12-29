'use strict';
window.fitLabStudios=(()=>{
 const templates=new Map();
 const allowed=new Set(['identity','settings','vault','progress','recovery']);
 const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 const option=(value,label)=>`<option value="${escape(value)}">${escape(label)}</option>`;
 function create({read,commands,navigate,back}){
  let revision=0,host;
  function close(){revision++;host?.remove();host=null;}
  async function show(route,{setup=false}={}){
   if(!allowed.has(route))throw TypeError('Unbekannte Ansicht');
   close();const version=revision,previous=document.activeElement;
   host=document.createElement('fitlab-studio');host.dataset.route=route;
   if(setup)host.dataset.setup='';
   const root=host.attachShadow({mode:'open'});
   host.tabIndex=-1;document.body.append(host);
   window.scrollTo(0,0);
   try{
    if(!templates.has(route))templates.set(route,fetch('premium/'+route+'.html').then(response=>{
     if(!response.ok)throw Error('Ansicht nicht verfügbar');
     return response.text();
    }).catch(error=>{templates.delete(route);throw error;}));
    const template=await templates.get(route);
    if(version!==revision)return;
    root.innerHTML=template;
    const $=selector=>root.querySelector(selector);
    if(document.getElementById('studioChrome')){
     const localBack=$('[data-back]');localBack.hidden=true;localBack.style.display='none';
     root.querySelector('nav.nav')?.remove();
    }
    const notify=(message,id='#status')=>{const status=$(id);if(status)status.textContent=message;};
    $('[data-back]').onclick=()=>{close();back(route,setup);previous?.focus({preventScroll:true});};
    root.addEventListener('keydown',event=>{if(event.key==='Escape'&&route!=='identity')(document.querySelector('#studioChrome:not([hidden]) .studio-back')||$('[data-back]')).click();});
    let dirty=false,working=false;
    const owner=host;
    owner.hasUnsavedChanges=()=>dirty;
    owner.navigationBusy=()=>working;
    if(!setup&&['identity','vault','recovery'].includes(route)){
     root.addEventListener('input',()=>{dirty=true;});
     if(route==='recovery')root.addEventListener('click',event=>{if(event.target.closest('#energy button,#sore button'))dirty=true;});
    }
    const heading=$('h1');heading.tabIndex=-1;heading.focus({preventScroll:true});
    async function run(button,command,id='#status'){
     button.disabled=true;working=true;
     try{notify(await command(),id);dirty=false;}catch(error){notify(error.message,id);}finally{button.disabled=false;working=false;}
    }
    if(route==='vault'){
     const file=$('#file'),confirm=$('#confirm'),restore=$('#restore');
     let selected,request=0;
     $('#export').onclick=event=>run(event.currentTarget,commands.download,'#exportstatus');
     file.onchange=async()=>{
      const running=++request;selected=null;confirm.checked=false;confirm.disabled=true;restore.disabled=true;
      notify('Datei wird geprüft.','#filestatus');notify('','#restorestatus');
      try{
       const result=await commands.stage(file.files[0]);
       if(request!==running)return;
       selected=result;confirm.disabled=false;notify('Geprüft: '+file.files[0].name+'. Die Wiederherstellung ersetzt die vorhandenen lokalen Daten.','#filestatus');
      }catch(error){if(request===running)notify(error.message,'#filestatus');}
     };
     confirm.onchange=()=>{restore.disabled=!confirm.checked||!selected;};
     restore.onclick=async()=>{
      if(!selected||!confirm.checked)return;
      const staged=selected;selected=null;confirm.checked=false;confirm.disabled=true;file.disabled=true;
      restore.disabled=true;working=true;
      try{notify(await commands.restore(staged),'#restorestatus');}catch(error){notify(error.message,'#restorestatus');}finally{file.disabled=false;file.value='';working=false;dirty=false;}
     };
    }else if(route==='settings'){
     const model=read('settings'),name=$('[data-name]');
     name.value=model.name;
     name.onchange=()=>{try{commands.name(name.value);notify('Name gespeichert.');}catch(error){notify(error.message);}};
     root.querySelectorAll('[name=theme]').forEach(field=>{
      field.checked=field.value===model.theme;field.onchange=()=>{try{commands.theme(field.value);notify('Darstellung gespeichert.');}catch(error){notify(error.message);}};
     });
     const toggle=$('[data-cockpit]'),options=$('#cockpit-options');
     function renderOptions(){
      const {metrics,tiles}=read('cockpit');
      const keys=[...tiles,...Object.keys(metrics).filter(key=>!tiles.includes(key))];
      options.replaceChildren();
      for(const key of keys){
       const row=document.createElement('div'),label=document.createElement('label'),field=document.createElement('input');
       row.className='settingrow';field.type='checkbox';field.checked=tiles.includes(key);
       label.append(field,' '+metrics[key]);row.append(label);
       function change(action){
        commands.cockpit(key,action);renderOptions();
        options.querySelector('[data-focus="'+key+'-'+action+'"]:not(:disabled)')?.focus();
       }
       field.dataset.focus=key+'-toggle';field.onchange=()=>change('toggle');
       if(field.checked){
        const controls=document.createElement('div');controls.className='chips';
        for(const [action,text,disabled] of [['up','↑',key===tiles[0]],['down','↓',key===tiles.at(-1)]]){
         const button=document.createElement('button');button.type='button';button.className='chip';
         button.textContent=text;button.disabled=disabled;button.dataset.focus=key+'-'+action;
         button.setAttribute('aria-label',metrics[key]+(action==='up'?' nach oben':' nach unten'));
         button.onclick=()=>change(action);controls.append(button);
        }
        row.append(controls);
       }
       options.append(row);
      }
     }
     toggle.onclick=()=>{
      options.hidden=!options.hidden;toggle.setAttribute('aria-expanded',String(!options.hidden));
      toggle.textContent=options.hidden?'Öffnen ›':'Schließen';if(!options.hidden)renderOptions();
     };
     root.querySelectorAll('[data-route]').forEach(button=>button.onclick=()=>navigate(button.dataset.route));
    }else if(route==='recovery'){
     $('[data-route=coach]').onclick=async()=>{
      if(working)return;
      if(dirty&&!await xpConfirm('Ungespeicherte Eingaben in dieser Ansicht können verloren gehen.',{title:'Ansicht verlassen?',action:'Ansicht wechseln'}))return;
      if(host===owner&&!working)navigate('coach');
     };
     const sleep=$('#sleep');
     let formDate;
     const readForm=selector=>{const button=$(selector+' [aria-pressed=true]');return button?Number(button.textContent):null;};
     function refresh(fill){
      const model=read('recovery'),values=model.today;
      const format=(value,unit)=>Number.isFinite(value)?value.toLocaleString('de-DE')+unit:'–';
      $('#rSleep').textContent=format(values.sleep,' h');
      $('#rEnergy').textContent=format(values.energy,'/5');
      $('#rSore').textContent=format(values.soreness,'/4');
      $('#sleepSummary').textContent=Number.isFinite(values.sleep)?format(values.sleep,' Stunden laut Check-in'):'Für heute ist noch keine Schlafdauer erfasst.';
      $('#muscle').textContent=Number.isFinite(values.soreness)?'Muskelkater laut Check-in: '+format(values.soreness,' von 4'):'Heute noch keine Angabe zum Muskelkater.';
      $('#headline').textContent=model.blocked?'Trainingsschutz aktiv':'Dein Coach';
      $('#message').innerHTML=model.guidance;
      const days=Object.entries(model.days).filter(([,day])=>day&&['sleep','energy','soreness'].some(key=>Number.isFinite(day[key]))).sort(([a],[b])=>b.localeCompare(a));
      $('#history').innerHTML=days.map(([date,day])=>`<p><b>${escape(date.split('-').reverse().join('.'))}</b><small>Schlaf ${format(day.sleep,' h')} · Energie ${format(day.energy,'/5')} · Muskelkater ${format(day.soreness,'/4')}</small></p>`).join('')||'Noch keine Check-ins erfasst.';
      if(fill){formDate=model.date;sleep.value=values.sleep??'';}
      $('#checkin h2').textContent=formDate===model.date?'Dein persönlicher Check-in':'Dein Check-in vom '+dateDE(formDate);
      for(const [id,key] of [['energy','energy'],['sore','soreness']])$(`#${id}`).querySelectorAll('button').forEach(button=>{
       if(fill)button.setAttribute('aria-pressed',String(+button.textContent===values[key]));
       button.onclick=()=>$(`#${id}`).querySelectorAll('button').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
      });
     }
     owner.refreshCalendar=()=>refresh(!dirty&&!working);
     $('#edit').onclick=()=>{ $('#checkin').scrollIntoView(); sleep.focus({preventScroll:true}); };
     $('#save').onclick=event=>run(event.currentTarget,async()=>{
      const savedDate=formDate;
      const message=await commands.recovery({date:savedDate,sleep:sleep.valueAsNumber,energy:readForm('#energy'),soreness:readForm('#sore')});
      refresh(true);return formDate===savedDate?message:'Check-in für '+dateDE(savedDate)+' gespeichert.';
     },'#notice');
     refresh(true);
    }else if(route==='identity'){
     const model=read('identity'),form=$('form'),bindings={};
     const draft=setup?commands.readSetupDraft():null;
     const values={...model.profile,...draft?.values};
     function bind(element,name,options){
      if(options)element.innerHTML=options.map(([value,label])=>option(value,label)).join('');
      if(element.type==='checkbox')element.checked=!!values[name];else element.value=values[name]??'';
      bindings[name]=element;
     }
     const bodyFields=$('#body').querySelectorAll('input[type=number]');
     model.fields.forEach(([name,,min,max],index)=>{const input=bodyFields[index];input.min=min;input.max=max;bind(input,name);});
     bind($('#body select'),'sex',[['','Bitte auswählen'],['m','Männlich'],['f','Weiblich']]);bind($('#body input[type=checkbox]'),'restricted');
     bind($('#goals select'),'priority',[['auto','Automatisch'],['loss','Fettabbau'],['gain','Aufbau'],['maintain','Gewicht halten']]);
     const section=$('#training');
     const selectors=[...section.querySelectorAll('select')],numeric=[...section.querySelectorAll('input')];
     const replace=(element,key,items)=>{
      const select=document.createElement('select');element.replaceWith(select);bind(select,key,items);
     };
     const entries=Object.fromEntries(model.selects.map(([name,,items])=>[name,items]));
     bind(selectors[0],'activity',entries.activity);replace(numeric[0],'sleep',entries.sleep);
     bind(selectors[1],'experience',entries.experience);bind(selectors[2],'kind',entries.kind);
     bind(numeric[1],'days');bind(numeric[2],'minutes');replace(numeric[3],'intensity',entries.intensity);
     const environmentGroup=$('#training-environments .chips');
     const environmentKeys=model.environments.map(([key])=>key);
     const legacyPlace=draft?.values.place??model.profile.place;
     const noPlaceChosen=setup&&!draft&&legacyPlace==='home';
     const selectedPlaces=values.trainingEnvironments??(!noPlaceChosen&&environmentKeys.includes(legacyPlace)?[legacyPlace]:[]);
     environmentGroup.innerHTML=model.environments.map(([key,label])=>
      `<label class="chip"><input type="checkbox" value="${escape(key)}">${escape(label)}</label>`).join('');
     for(const input of environmentGroup.querySelectorAll('input'))input.checked=selectedPlaces.includes(input.value);
     bind($('#equipment input[type=text]'),'extra');bind($('#equipment textarea'),'limits');
     const adjustment=$('#adjust');
     // Older profiles can contain an offset outside the original slider's steps.
     adjustment.min=Math.min(-300,Number(values.adjust));
     if(Number(values.adjust)%50!==0)adjustment.step='any';
     bind(adjustment,'adjust');
     const formatNumber=value=>value.toLocaleString('de-DE',{maximumFractionDigits:2});
     function showAdjustment(){
      const offset=adjustment.valueAsNumber;
      const amount=(offset>0?'+':'')+formatNumber(offset);
      $('#delta').textContent=offset?'Manuell · '+amount+' kcal pro Tag':'Standard · keine manuelle Anpassung';
      $('#reset-adjust').disabled=offset===0;
     }
     function showCalorieTarget(){
      $('#calorie-target').textContent=model.calorieTarget===null
       ?'Für dein gespeichertes Profil ist derzeit kein berechnetes Kalorienziel verfügbar.'
       :'Berechnetes Tagesziel für dein gespeichertes Profil · '+formatNumber(model.calorieTarget)+' kcal pro Tag';
     }
     adjustment.oninput=showAdjustment;showAdjustment();showCalorieTarget();
     $('#reset-adjust').onclick=()=>{
      adjustment.value=0;
      adjustment.dispatchEvent(new Event('input',{bubbles:true}));
      adjustment.focus();
     };
     root.querySelectorAll('[name=avatar]').forEach((input,i)=>{
      input.value=['m','f'][i];
      input.checked=input.value===(setup?draft?.avatar:model.avatar);
     });
     const groups=Object.fromEntries(['goals','equipment'].map(key=>[key,[...root.querySelectorAll('#'+key+' input[type=checkbox]')]]));
     for(const [key,controls] of Object.entries(groups)){
      controls.forEach((input,index)=>{input.checked=values[key].includes(index);});
     }
     const collect=()=>{
      const patch=Object.fromEntries(Object.entries(bindings).map(([key,element])=>[key,element.type==='checkbox'?element.checked:element.value]));
      for(const [key,controls] of Object.entries(groups))patch[key]=controls.flatMap((input,index)=>input.checked?[index]:[]);
      patch.trainingEnvironments=[...environmentGroup.querySelectorAll('input:checked')].map(input=>input.value);
      return {patch,avatar:root.querySelector('[name=avatar]:checked')?.value};
     };
     const persistDraft=({patch,avatar})=>{
      try{commands.storeSetupDraft(model.profile,patch,avatar);return true;}
      catch{notify('Der Entwurf konnte auf diesem Gerät nicht gespeichert werden.');return false;}
     };
     if(setup){
      $('#top p').textContent='Wähle dein Ziel, ergänze deine Körperdaten und richte dein Training ein. Deine Eingaben bleiben auf diesem Gerät.';
      if(draft)notify('Deine Eingaben wurden wiederhergestellt.');
      form.addEventListener('input',()=>{
       // Retain any partial number in the open form if the browser cannot serialize it.
       if([...bodyFields].some(input=>input.validity.badInput)||numeric.some(input=>input.validity.badInput)){
        dirty=true;
        return;
       }
       dirty=!persistDraft(collect());
      });
     }
     $('#open-cockpit').onclick=()=>navigate('setup-cockpit');
     form.onsubmit=event=>{
      event.preventDefault();
      if(working)return;
      const input=collect();
      return run(event.submitter,async()=>{
       const {message,completed}=await commands.profile(input.patch,model.profile,input.avatar,{setup});
       Object.assign(model,read('identity'));
       showCalorieTarget();
       if(!setup)return message;
       const draftUpdated=persistDraft(completed?input:collect());
       if(completed&&host===owner){
        for(const selector of ['#top','.jump','form','.foot'])$(selector).hidden=true;
        owner.dataset.profileCompleted='';
        $('#profile-completed').hidden=false;
        window.scrollTo({top:0,behavior:'instant'});
        $('#profile-completed-title').focus({preventScroll:true});
        return message;
       }
       return draftUpdated
        ?message+' Ergänze Ziel, Gewicht, Größe, Alter und Geschlecht, um die Einrichtung abzuschließen.'
        :message+' Der Entwurf konnte nicht aktualisiert werden.';
      });
     };
    }else{
     let period=30,section='Überblick',metric='weight';
     const render=()=>{
      const model=read('progress',{period,section,metric});
      $('.scene').dataset.portrait=model.portrait;
      $('#period').innerHTML=[7,14,30,90,0].map(value=>`<button type="button" data-period="${value}" aria-pressed="${value===period}">${value?value+' Tage':'Gesamt'}</button>`).join('');
      $('#sections').innerHTML=['Überblick','Körper','Training','Ernährung'].map(value=>`<button type="button" data-section="${value}" aria-pressed="${value===section}">${value}</button>`).join('');
      $('#content').innerHTML=model.markup;
      if($('#metric'))$('#metric').onchange=event=>{metric=event.target.value;render();};
     };
     root.addEventListener('click',event=>{
      const button=event.target.closest('button');
      if(!button)return;
      if(button.dataset.period!==undefined){period=Number(button.dataset.period);render();}
      if(button.dataset.section){section=button.dataset.section;render();}
      if(button.dataset.route)navigate(button.dataset.route);
     });
     render();
    }
   }catch(error){
    if(version===revision){root.textContent=error.message;const button=document.createElement('button');button.textContent='Zurück';button.onclick=()=>{close();back(route,setup);};root.append(button);}
   }
  }
  return {show,close};
 }
 return {create};
})();
