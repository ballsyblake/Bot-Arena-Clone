// Boltyard service worker: lets the game open and play with no internet.
// A service worker is a small script the browser runs beside the page. It can answer the page's
// file requests itself, so here it keeps a copy of every game file on the phone.
// Strategy "network first": when online, always fetch the newest file (so site updates show up
// straight away) and refresh the stored copy; when offline or very slow, use the stored copy.
const CACHE = 'boltyard-v2';
const FILES = [
  './', 'index.html', 'privacy.html', 'manifest.webmanifest', 'favicon.svg',
  'css/style.css', 'fonts/chakra-petch-500.woff2', 'fonts/chakra-petch-700.woff2',
  'icons/icon-192.png', 'icons/icon-512.png',
  'js/main.js', 'js/data.js', 'js/arenas.js', 'js/bot.js', 'js/sim.js', 'js/render.js',
  'js/duel.js', 'js/sfx.js', 'js/back.js', 'js/tutorial.js',
];
const TIMEOUT_MS = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('boltyard-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(networkFirst(req, e));
});

async function networkFirst(req, e) {
  const cache = await caches.open(CACHE);
  const fromNet = fetch(req).then((res) => {
    if (res.ok) e.waitUntil(cache.put(req, res.clone()));
    return res;
  });
  fromNet.catch(() => {}); // a late failure after the timeout is not an error
  const timeout = new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS, null));
  try {
    const res = await Promise.race([fromNet, timeout]);
    if (res) return res;
  } catch (err) { /* offline: fall through to the stored copy */ }
  const hit = await cache.match(req, { ignoreSearch: true })
    || (req.mode === 'navigate' ? await cache.match('./') : null);
  if (hit) return hit;
  return fromNet; // nothing stored: wait for the network after all (or fail as normal)
}
