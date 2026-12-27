/* Service worker: guarda la app en el móvil para que funcione sin internet.
   Al cambiar cualquier archivo de la app, sube la versión para que los móviles se actualicen. */
const VERSION = "pages-v5";
const ARCHIVOS = [
  "./",
  "index.html",
  "styles.css",
  "app.js",
  "data.js",
  "config.js",
  "manifest.webmanifest",
  "vendor/supabase.js",
  "vendor/qrcode.js",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-512-maskable.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Solo archivos de la propia app; Supabase (fichaje, acceso) siempre va por internet.
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  // Abrir la app (también desde el QR ?fichar=...): primero internet, si no hay, la copia guardada.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then((r) => {
        const copia = r.clone();
        caches.open(VERSION).then((c) => c.put("index.html", copia));
        return r;
      }).catch(() => caches.match("index.html"))
    );
    return;
  }
  // Resto: la copia guardada al momento y se actualiza en segundo plano.
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((guardada) => {
      const red = fetch(req).then((r) => {
        if (r.ok) { const copia = r.clone(); caches.open(VERSION).then((c) => c.put(req, copia)); }
        return r;
      }).catch(() => guardada);
      return guardada || red;
    })
  );
});
