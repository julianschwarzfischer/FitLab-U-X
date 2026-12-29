/* Shared navigation for the regular studios. Modal workflows own their return path. */
(()=>{
 if(!regularStudios)return;
 const body=document.body,chrome=document.createElement('div');
 chrome.id='studioChrome';chrome.hidden=true;
 const targets=[['story','Story','M3 11l9-8 9 8 M5 10v11h14V10'],['training','Training','M3 9v6m4-10v14m0-7h10m0-7v14m4-10v6'],['nutrition','Ernährung','M3 12h18a9 9 0 0 1-18 0z M8 8l2-4m3 4 2-4'],['recovery','Erholung','M20 15a9 9 0 0 1-11-12 9 9 0 1 0 11 12z']];
 chrome.innerHTML='<button class="studio-back" type="button" aria-label="Zurück">‹ Zurück</button><nav aria-label="Studionavigation">'+targets.map(([key,label,icon])=>`<button type="button" data-studio="${key}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icon}"/></svg>${label}</button>`).join('')+'</nav>';
 body.prepend(chrome);
 const dock=chrome.querySelector('nav');
 function current(){
  const studio=document.querySelector('fitlab-studio');
  if(studio)return studio.dataset.route;
  if(document.querySelector('fitlab-nutrition'))return 'recipes';
  if(document.querySelector('fitlab-food-studio'))return 'nutrition';
  if(document.querySelector('fitlab-design-story,fitlab-personal-dashboard'))return 'story';
  if(!$('training').classList.contains('hidden'))return 'training';
  if(!$('today').classList.contains('hidden')&&xpView!=='home')return xpView;
  return 'story';
 }
 function sync(){
  const route=current(),visible=route!=='story'&&xpIDBReady&&!xpABlocked;
  chrome.hidden=!visible;
  body.toggleAttribute('data-studio-nav',visible);
  if(route==='identity')positionIdentityFooter();
  for(const button of dock.children){
   const key=button.dataset.studio;
   button.disabled=brand.modules[key]===false;
   if(key===({recipes:'nutrition',coach:'recovery',check:'recovery'}[route]||route))button.setAttribute('aria-current','page');
   else button.removeAttribute('aria-current');
  }
 }
 const observer=new MutationObserver(sync);
 observer.observe(body,{childList:true,attributes:true,attributeFilter:['data-premium-area']});
 for(const id of ['today','training','nutrition'])observer.observe($(id),{attributes:true,attributeFilter:['class']});
 new ResizeObserver(()=>{if(!chrome.hidden)document.documentElement.style.setProperty('--studio-dock-height',dock.offsetHeight+'px');}).observe(dock,{box:'border-box'});
 function parent(route){
  if(route==='recipes')return document.querySelector('fitlab-nutrition').dataset.parent;
  if(route==='identity'&&document.querySelector('fitlab-studio[data-setup]'))return 'story';
  if(['vault','identity'].includes(route))return 'settings';
  if(route==='coach'||route==='check')return 'recovery';
  if(route==='training'){
   const history=$('xpTrainingHistory');
   if(history?.open)return history.dataset.parent||'training';
   if((body.dataset.trainingView&&body.dataset.trainingView!=='home')||xpMuscleMode||(state.trainingDraft&&!body.hasAttribute('data-training-landing')))return 'training';
  }
  return 'story';
 }
 // The native keyboard and modal forms retain focus until their own flow ends.
 const viewport=window.visualViewport;
 function keyboard(){
  const target=document.activeElement?.shadowRoot?.activeElement||document.activeElement;
  chrome.toggleAttribute('data-keyboard',!!viewport&&window.innerHeight-viewport.height>110&&target?.matches('input,textarea,select'));
 }
 function positionIdentityFooter(){
  const identity=document.querySelector('fitlab-studio[data-route="identity"]');
  if(identity&&viewport){
   const inset=Math.max(0,window.innerHeight-viewport.offsetTop-viewport.height);
   identity.style.setProperty('--identity-viewport-inset',inset+'px');
  }
 }
 viewport?.addEventListener('resize',positionIdentityFooter);
 viewport?.addEventListener('scroll',positionIdentityFooter);
 viewport?.addEventListener('resize',keyboard);
 document.addEventListener('focusout',()=>requestAnimationFrame(keyboard));
 let navigating=false;
 chrome.addEventListener('click',async event=>{
  const button=event.target.closest('button');
  if(!button||navigating||!chrome.contains(button)||xpABlocked)return;
  const route=current(),host=document.querySelector('fitlab-studio,fitlab-nutrition');
  if(document.querySelector('dialog[open],fitlab-goal')||host?.navigationBusy?.()||host?.shadowRoot?.querySelector('dialog[open]'))return;
  if(!button.dataset.studio&&host?.backWithinView?.())return;
  const workout=route==='training'&&state.trainingDraft&&!body.hasAttribute('data-training-landing');
  const target=button.dataset.studio||parent(route);
  navigating=true;
  try{
   if(workout&&!await xpConfirm('Dein laufendes Workout bleibt gespeichert. Ansicht wechseln?',{title:'Training verlassen?',action:'Ansicht wechseln'}))return;
   if(host?.hasUnsavedChanges?.()&&!await xpConfirm('Ungespeicherte Eingaben in dieser Ansicht können verloren gehen.',{title:'Ansicht verlassen?',action:'Ansicht wechseln'}))return;
   if(['progress','settings'].includes(target)){
    document.querySelector('fitlab-nutrition')?.remove();studioNavigateRoute(target);
   }else studioHome(target);
   sync();
  }finally{navigating=false;}
 });
 sync();
})();
