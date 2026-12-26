const cacheName = "krikbuzz-1";
const assets = ["/", "/app.js", "/style.css", "/app.webmanifest", "/icon.svg"];
self.oninstall = (e) =>
  e.waitUntil(caches.open(cacheName).then((c) => c.addAll(assets)));
self.onfetch = (e) => {
  if (assets.includes(new URL(e.request.url).pathname))
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
};
