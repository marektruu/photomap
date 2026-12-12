const CACHE = "photomap-v2";
const SHELL = [
  "./", "./index.html", "./style.css", "./app.js", "./config.js",
  "./geo.js", "./roads.js", "./zip.js",
  "./manifest.webmanifest", "./vendor/leaflet.js", "./vendor/leaflet.css",
  "./icons/icon-180.png", "./icons/icon-192.png", "./icons/icon-512.png",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Rakenduse failid: võrk esmalt (et uuendused jõuaksid kohale), vahemälu varuks.
// Kaardiplaadid, WFS-päringud ja Google API lähevad otse võrku.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match("./index.html")))
  );
});
