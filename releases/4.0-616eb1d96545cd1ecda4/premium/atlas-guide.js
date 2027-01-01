/* Presentation only. Receives the complete, already gated read projection. */
(() => {
 'use strict';
 function render(panel,fields) {
  const guide=document.createElement('article');
  guide.className='atlasGuide';
  const sections=document.createElement('dl');
  sections.className='atlasGuideSteps';
  for(const field of fields){
   const section=document.createElement('div');
   const title=document.createElement('dt');
   const text=document.createElement('dd');
   title.textContent=field.label;
   text.textContent=field.value;
   if(field.label==='Sicherheitshinweise')section.className='atlasGuideSafety';
   section.append(title,text);
   sections.append(section);
  }
  const motion=document.createElement('section');
  motion.className='atlasGuideMotion';
  motion.setAttribute('aria-label','Bewegungsansicht');
  motion.dataset.atlasMotion='';
  const placeholder=document.createElement('p');
  placeholder.textContent='Bewegungsansicht noch nicht verfügbar.';
  motion.append(placeholder);
  guide.append(sections,motion);
  panel.replaceChildren(guide);
 }
 window.fitlabAtlasGuide=Object.freeze({render});
})();
