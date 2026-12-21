// Guscio dell'app servito dalla copia locale: si apre subito e anche senza rete. V cambia a ogni deploy (pages.yml):
// il browser vede il file diverso, scarica tutto in una cache nuova e app.js ricarica quando la pagina passa in secondo piano.
// I dati (api.github.com) non passano di qui.
const V = "dev";
const SHELL = ["./", "css/fonts.css", "css/app.css", "js/bio.js", "js/config.js", "js/store.js", "js/cfi.js", "js/app.js",
  "fonts/geist.woff2", "fonts/geist-mono.woff2", "fonts/icons.woff2", "manifest.webmanifest", "icons/icon-192.png"];
self.addEventListener("install", e => e.waitUntil(caches.open("sq-" + V)
  .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting())));
// Solo le proprie: la Cache Storage è condivisa con le altre app su rdagmr98.github.io.
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(l => Promise.all(l.filter(k => k.startsWith("sq-") && k !== "sq-" + V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const r = e.request;
  if (V === "dev" || r.method !== "GET" || new URL(r.url).origin !== location.origin) return;
  e.respondWith(caches.open("sq-" + V).then(c => c.match(r, { ignoreSearch: true })).then(m => m || fetch(r)));
});

// Web Push (inviato da push/notify.mjs nell'Action di squadrone-data): arriva anche ad app chiusa
self.addEventListener("push", e => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(d.title || "Squadrone H7", { body: d.body || "", icon: "icons/icon-192.png", badge: "icons/badge-h7.png" }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true })
    .then(l => (l[0] ? l[0].focus() : clients.openWindow("./"))));
});
