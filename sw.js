// The release packager embeds the manifest here so a worker update is self-contained.
importScripts('./pwa/development-manifest.js');
const scope=self.registration.scope;
const prefix='fitnesslab-release:'+scope+':';
const cacheName=prefix+RELEASE.id;
const root=new URL(scope);
function asset(path){
 const url=new URL(RELEASE.directory+path,scope);
 if(!RELEASE.directory)url.searchParams.set('fitlab-build',RELEASE.id);
 return url.href;
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(cacheName);
 // addAll validates every integrity digest before its single cache transaction.
 const requests=Object.entries(RELEASE.files).map(([path,integrity])=>
  new Request(asset(path),{integrity,cache:'reload',redirect:'error'}));
 await cache.addAll(requests);
 // Open documents keep their original controller until all its clients close.
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys()){
  if((key.startsWith(prefix)&&key!==cacheName)||key.startsWith('fitnesslab-experience-'+encodeURIComponent(root.pathname)+'-'))await caches.delete(key);
 }
})()));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==root.origin||!url.pathname.startsWith(root.pathname))return;
 const relative=url.pathname.slice(root.pathname.length);
 const entry=request.mode==='navigate'&&(relative===''||relative==='index.html');
 const qualified=RELEASE.directory?relative.startsWith(RELEASE.directory):url.searchParams.has('fitlab-build');
 const path=entry?'index.html':qualified&&RELEASE.directory?relative.slice(RELEASE.directory.length):relative;
 if(!entry&&!Object.hasOwn(RELEASE.files,path)){
  if(relative.startsWith('releases/')||/^(media|premium|nutrition)\//.test(relative)||['script','style','manifest'].includes(request.destination))event.respondWith(Response.error());
  return;
 }
 if(!entry&&!qualified){
  event.respondWith(Response.redirect(asset(path)));
  return;
 }
 if(!entry&&url.searchParams.has('fitlab-build')&&url.searchParams.get('fitlab-build')!==RELEASE.id){
  event.respondWith(Response.error());return;
 }
 event.respondWith((async()=>{
  const cache=await caches.open(cacheName),response=await cache.match(asset(path));
  if(!response)return Response.error();
  // Keep the entry document at its installed URL, including its tenant and storage namespace.
  return entry?new Response(response.body,{headers:response.headers}):response;
 })());
});
