/* Billy offline scanner shell. OCR remains a separately connected backend. */
const CACHE = "billydpi-orbit-v223-audit-fuel-continuation";
const ASSETS = ["./","./index.html","./release-status.js","./release-status.css","./styles.css","./brand.css","./billydpi-logo.svg","./artonomy-lockup.svg","./upload-new-mark.svg","./review.css","./excel-preview.css","./ramp-review.css","./vision-regions.css","./accounts.css","./document-type.css","./simple.css","./financial.css","./financial-cards.css","./financial-payments.css","./financial-reports.css","./financial-categories.js","./financial.js","./financial-reports.js","./financial-reconciliation.js","./financial-cards.js","./multi-documents.css","./scanner-enhance.css","./quickscan.css","./quickscan.js","./snap.css","./snap.webmanifest","./install.html","./install.css","./install.js","./simple.js","./piggy-persona.js","./piggy-pdf-export.js","./intelligence-assistant.js","./piggy-analytics-hud.js","./piggybank-hud.js","./piggybank-stroll.js","./piggybank-mark.svg","./intelligence-assistant.css","./airport-intelligence.js","./documents-index.js","./flight-import.js","./flight-shadow.js","./flight-import.css","./organization-inbox.js","./documents-hub.js","./fleet/yr-wnt.webp","./fleet/yr-dsr.webp","./fleet/yr-who.webp","./fleet/yr-ddn.webp","./fleet/yr-wsf.webp","./fleet/yr-nka.webp","./fleet/yr-big.webp","./document-preview.js","./original-archive.js","./preloader.css","./preloader.js","./account-config.js","./accounts.js","./vision-regions.js","./vision-review.js","./excel-preview.js","./quickverify-crop.js","./ramp-review.js","./nested-mitosis.js","./nested-mitosis.css","./nested-transition.js","./nested-documents.js","./background-intelligence.js","./hq-pending.js","./audit-lab.js","./ramp-intake.js","./pdf-separation.js","./performance-diagnostics.js","./app.js","./workspace.js","./scanner.js","./perspective.js","./manifest.webmanifest","./favicon.svg","./icon-192.png","./icon-512.png"];
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS.map(asset=>new Request(asset,{cache:"reload"})))).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>(k.startsWith("billy-")||k.startsWith("billydpi-"))&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
  const request=event.request;
  if(request.method!=="GET" || new URL(request.url).origin!==self.location.origin) return;
  // Never cache or serve a stale release manifest as a successful update check.
  if(new URL(request.url).pathname.endsWith("/release.json"))return;
  if(/\/reset-password\.(?:html|js)$/.test(new URL(request.url).pathname)){event.respondWith(fetch(request,{cache:"no-store"}));return;}
  if(request.mode==="navigate") {
    // Keep offline install instructions separate from the application's main shell.
    const fallback = new URL(request.url).pathname.endsWith("/install.html") ? "./install.html" : "./index.html";
    // Force fresh HTML when online, even if iOS keeps an HTTP cache.
    event.respondWith(fetch(request,{cache:"no-store"}).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(fallback,copy));}
      return response;
    }).catch(()=>caches.match(fallback)));
    return;
  }
  // Network-first keeps new app releases fresh; cached files remain usable offline.
  const path = new URL(request.url).pathname;
  const critical = /\/(?:airport-intelligence\.js|documents-hub\.js|financial-categories\.js|financial\.js|financial-reconciliation\.js|financial-cards\.js|financial-cards\.css|financial-payments\.css|financial-reports\.js|financial-reports\.css|financial\.css|organization-inbox\.js|document-preview\.js|documents-index\.js|flight-import\.js|flight-shadow\.js|flight-import\.css|performance-diagnostics\.js|nested-mitosis\.js|nested-mitosis\.css|nested-documents\.js|background-intelligence\.js|hq-pending\.js|ramp-intake\.js|pdf-separation\.js|nested-transition\.js|piggybank-stroll\.js|intelligence-assistant\.css|piggy-persona\.js|intelligence-assistant\.js|piggy-analytics-hud\.js|piggy-pdf-export\.js|piggybank-hud\.js|simple\.css|simple\.js|scanner\.js|scanner-enhance\.css|quickscan\.css|quickscan\.js|vision-regions\.css|vision-regions\.js|vision-review\.js|excel-preview\.js|excel-preview\.css|quickverify-crop\.js|ramp-review\.js|ramp-review\.css|review\.css|release-status\.js|release-status\.css|app\.js|preloader\.js|preloader\.css|upload-new-mark\.svg)$/.test(path);
  event.respondWith(fetch(request,critical ? {cache:"no-store"} : undefined).then(response=>{
    if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy));}
    return response;
  }).catch(()=>caches.match(request,{ignoreSearch:true})));
});
