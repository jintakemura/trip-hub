/* Only public viewer code is cached here. Never cache API traffic, signed links,
   personal files, account data, share links or the authenticated application. */
const version='triphub-ticket-v4';
const publicFiles=['wallet.html','wallet.js','wallet.css','vendor/pdf.min.js','vendor/pdf.worker.min.js','vendor/jsQR.js']
  .map(file=>new URL(file,self.registration.scope).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
  await (await caches.open(version)).addAll(publicFiles.map(url=>new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys()) if(name.startsWith('triphub-ticket-') && name!==version) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request, url=new URL(req.url);
  if(req.method!=='GET' || url.origin!==location.origin || url.search) return;
  if(publicFiles.includes(url.href)) {
    event.respondWith((async()=> (await (await caches.open(version)).match(req)) || fetch(req))());
  }else if(req.mode==='navigate' && [self.registration.scope,new URL('index.html',self.registration.scope).href].includes(url.href)){
    event.respondWith(fetch(req).catch(async()=> (await caches.open(version)).match(publicFiles[0])));
  }
});
