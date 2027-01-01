// Fixifoot demo – network-first service worker (offline fallback to last cached copy)
// v15.5: HTML/JS/CSS/manifest always revalidated from the network (cache: 'no-store'), old caches deleted on activate,
// skipWaiting + clients.claim so a new version takes over at once.
const VERSION = '21.2.1';
const CACHE = 'fixifoot-demo-v' + VERSION.replace('.', '-');
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  // Only same-origin GET page assets. Never cache API / auth / cloud calls (those are cross-origin anyway)
  // and never cache POST/PUT or Range requests, so a sign-in or a file download cannot be served stale.
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (req.headers.has('range')) return;
  const dest = req.destination, p = url.pathname;
  const isDoc = dest === 'document' || p.endsWith('.html') || p.endsWith('/');
  const revalidate = isDoc || /\.(m?js|css|webmanifest|json)$/.test(p) || dest === 'script' || dest === 'style';
  // Network-first. For code and pages bypass the browser HTTP cache too (GitHub Pages sends max-age=600),
  // so a phone never keeps running an old app.js / index.html after a deploy.
  const net = revalidate ? fetch(req.url, { cache: 'no-store', credentials: 'same-origin' }) : fetch(req);
  e.respondWith(net.then(r => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then(ca => ca.put(isDoc && p.endsWith('/') ? new Request(url.origin + p) : req, c)).catch(() => {}); }
    return r;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then(m => m || (isDoc ? caches.match(new Request(url.origin + p.replace(/[^/]*$/, '') + 'index.html'), { ignoreSearch: true }) : undefined)).then(m => m || Response.error())));
});
