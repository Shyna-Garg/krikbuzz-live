const cacheName = "krikbuzz-2";
const assets = ["/", "/app.js", "/style.css", "/app.webmanifest", "/icon.svg"];
self.oninstall = (e) =>
  e.waitUntil(caches.open(cacheName).then((c) => c.addAll(assets)));
self.onfetch = (e) => {
  if (assets.includes(new URL(e.request.url).pathname))
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
};
self.onpush = (e) => {
  const { title, body, seq } = e.data.json();
  e.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: "wicket-" + seq,
      icon: "/icon.svg",
    }),
  );
};
self.onnotificationclick = (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients
      .matchAll({ type: "window" })
      .then((tabs) => tabs[0]?.focus() || self.clients.openWindow("/")),
  );
};
