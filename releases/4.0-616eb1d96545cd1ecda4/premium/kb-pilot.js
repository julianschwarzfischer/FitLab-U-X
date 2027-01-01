/* Read-only Exercise Atlas content projection. No access to app data or training decisions. */
(() => {
 'use strict';
 const REVISION='30B.4-C-r1';
 const MANIFEST_HASH='sha256-8NtCBxSjgaudPrbzCcEhVCoG509f+OeWrWdc1ld70ds=';
 const PATH='premium/kb-pilot.json';
 const BINDINGS=Object.freeze({
  sq:Object.freeze({variantKey:'fl:sq#bodyweight',assignmentId:'d1fd1e9b4caa2f92e795a138c06de17f44bf2d92f65fc2f5d203b67d1b3e1573',title:'Kniebeuge mit Körpergewicht'}),
  pu:Object.freeze({variantKey:'fl:pu#wall',assignmentId:'c47b49c0ce390606d3f04db7ce50cdb60312777a75839a579cddf0dc2f232f3d',title:'Wandliegestütz'}),
  db:Object.freeze({variantKey:'fl:db#contralateral',assignmentId:'925a641079ff358158ef3d6e7643cf86c1d1ab8a46bb93eed900a560845c2f',title:'Dead Bug · Gegenarm und Gegenbein'})
 });
 const LABELS={start:'Ausgangsposition',movement:'Bewegungsausführung',breathing:'Atmung',errors:'Typische Fehler',safety:'Sicherheitshinweise'};
 let contextRevision=0;
 const present=value=>typeof value==='string'&&value.trim().length>0;
 const variantRevision=record=>[record.exerciseId,record.assignmentId,record.variantKey,record.revision].join('|');
 const approved=(proof,revision)=>proof?.status==='approved'&&proof.binding===revision&&present(proof.reference);

 function resolve(manifest,request,currentRelease) {
  if(currentRelease!==true||manifest?.schema!==1||manifest.kbVersion!=='0.22.0'||manifest.revision!==REVISION||
     !Array.isArray(manifest.records)||!Object.hasOwn(BINDINGS,request?.nativeId))return null;
  const expected=BINDINGS[request.nativeId];
  if(request.variantKey!==expected.variantKey)return null;
  const matches=manifest.records.filter(row=>row?.nativeId===request.nativeId&&row.variantKey===request.variantKey);
  if(matches.length!==1)return null;
  const row=matches[0];
  if(row.exerciseId!=='fl:'+request.nativeId||row.assignmentId!==expected.assignmentId||row.revision!=='r1'||
     row.title!==expected.title||row.publication!=='approved')return null;
  const revision=variantRevision(row);
  if(!approved(row.review,revision)||!present(row.review.reviewer)||!present(row.review.qualification)||
     !approved(row.identityRights,revision))return null;
  // A partial guide could omit context or warnings. All five fields are mandatory.
  const fields=Object.entries(LABELS).map(([field,label])=>{
   const value=row.fields?.[field];
   return present(value?.value)&&present(value.source)&&approved(value.rights,revision+'|'+field)
    ?{label,value:value.value}:null;
  });
  return fields.every(Boolean)?fields:null;
 }

 async function verifiedManifest(bytes,currentRelease) {
  if(currentRelease!==true)return null;
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const integrity='sha256-'+btoa(String.fromCharCode(...digest));
  if(integrity!==MANIFEST_HASH)return null;
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }

 function workerBinding(source,versionLabel) {
  const declaration=source.match(/^const RELEASE=(\{[\s\S]*?^\});/m);
  if(!declaration)return null;
  const active=JSON.parse(declaration[1]);
  if(!/^4\.0-[a-f0-9]{20}$/.test(active.id)||active.directory!==`releases/${active.id}/`||
     active.files?.[PATH]!==MANIFEST_HASH||
     !versionLabel?.includes('PWA 10 · '+active.id.split('-')[1].slice(0,8)))return null;
  return active.directory;
 }

 async function loadCurrent() {
  if(!navigator.serviceWorker?.controller||!navigator.onLine)return null;
  const registration=await navigator.serviceWorker.getRegistration();
  if(!registration||registration.active!==navigator.serviceWorker.controller)return null;
  const scope=new URL(registration.scope);
  const workerURL=new URL('sw.js',scope);
  // Online worker check bypasses the HTTP cache. The existing worker does not cache sw.js.
  const response=await fetch(workerURL,{cache:'no-store',redirect:'error'});
  if(!response.ok||response.url!==workerURL.href)return null;
  const directory=workerBinding(await response.text(),document.getElementById('appVersion')?.textContent);
  if(!directory)return null;
  const url=new URL(directory+PATH,scope);
  const asset=await fetch(url,{cache:'no-store',redirect:'error'});
  if(!asset.ok||asset.url!==url.href||!navigator.onLine)return null;
  return verifiedManifest(await asset.arrayBuffer(),true);
 }

 function mount(parent,nativeId) {
  if(!Object.hasOwn(BINDINGS,nativeId))return;
  const binding=BINDINGS[nativeId];
  const box=document.createElement('section');
  box.className='xp3AtlasNote atlasGuidePanel';
  box.dataset.kbPilot='';
  const heading=document.createElement('h4');
  heading.textContent='Trainingsanleitung';
  const label=document.createElement('label');
  label.textContent='Ausführung';
  const chooser=document.createElement('select');
  chooser.add(new Option('Ausführung auswählen',''));
  chooser.add(new Option(binding.title,'pilot'));
  if(nativeId==='pu')chooser.add(new Option('Bodenliegestütz','floor'));
  label.append(chooser);
  const button=document.createElement('button');
  button.type='button';
  button.className='secondary';
  button.textContent='Anleitung prüfen';
  button.disabled=true;
  const panel=document.createElement('div');
  panel.setAttribute('role','status');
  box.append(heading,label,button,panel);
  parent.append(box);
  let selection=0;
  chooser.onchange=()=>{
   selection++;
   panel.replaceChildren();
   button.disabled=chooser.value!=='pilot';
   if(chooser.value==='floor')panel.textContent='Für den Bodenliegestütz liegt keine freigegebene Anleitung vor.';
  };
  button.onclick=async()=>{
   if(chooser.value!=='pilot')return;
   const selected=selection;
   panel.replaceChildren();
   const context=contextRevision;
   button.disabled=true;
   try {
    const manifest=await loadCurrent();
    const fields=resolve(manifest,{nativeId,variantKey:binding.variantKey},navigator.onLine);
    if(!box.isConnected||context!==contextRevision||selected!==selection)return;
    if(!fields)throw Error('Content unavailable');
    window.fitlabAtlasGuide.render(panel,fields);
   } catch {
    if(selected===selection&&context===contextRevision&&box.isConnected)
     panel.textContent='Keine freigegebene Anleitung für diese Variante verfügbar.';
   } finally {
    if(selected===selection)button.disabled=chooser.value!=='pilot';
   }
  };
 }

 if(typeof module!=='undefined'&&module.exports)module.exports={resolve,verifiedManifest,workerBinding};
 else {
  const invalidate=()=>{
   contextRevision++;
   document.querySelectorAll('[data-kb-pilot] [role=status]').forEach(panel=>panel.replaceChildren());
  };
  window.addEventListener('offline',invalidate);
  window.addEventListener('pagehide',invalidate);
  document.addEventListener('visibilitychange',invalidate);
  navigator.serviceWorker?.addEventListener('controllerchange',invalidate);
  window.fitlabKbPilot=Object.freeze({mount});
 }
})();
