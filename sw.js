// Opens Tempo without internet. The saved copy comes first; a new version replaces it when NAME changes.
// Map pictures you have looked at are kept too. Nothing is fetched ahead: OpenStreetMap asks apps not to.
const NAME = 'tempo-c9ad190b', MAP = 'tempo-map', MOST = 1500;
const SHELL = ['./', 'style.css', 'app.js', 'geo.js', 'coach.js', 'native.js', 'webstore.js', 'awake.js', 'places.js', 'citymap.js', 'streets.js', 'discover.js', 'img/day.webp', 'img/night.webp', 'elevation.js', 'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/onest-400.woff2', 'vendor/onest-600.woff2', 'vendor/onest-700.woff2', 'vendor/onest-800.woff2', 'app.webmanifest', 'icon-180.png', 'icon-512.png'].map((p) => new URL(p, registration.scope).href);
self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('tempo') && k !== NAME && k !== MAP).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
async function tile(e) {
  const c = await caches.open(MAP), old = await c.match(e.request); if (old) return old;
  const r = await fetch(e.request);
  if (r.ok) { const copy = r.clone(); e.waitUntil(c.put(e.request, copy).then(async () => { if (Math.random() < .02) { const ks = await c.keys(); await Promise.all(ks.slice(0, Math.max(0, ks.length - MOST)).map((k) => c.delete(k))); } }).catch(() => {})); }
  return r;
}
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return; const u = e.request.url.split(/[?#]/)[0];
  if (u.startsWith('https://tile.openstreetmap.org/')) return e.respondWith(tile(e));
  if (SHELL.includes(u)) e.respondWith(caches.match(u, { cacheName: NAME }).then((r) => r ?? fetch(e.request)));
});
