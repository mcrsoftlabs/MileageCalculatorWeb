/* FuelTrack service worker
 * Isolated for a shared origin (https://mcrsoftlabs.github.io/).
 * Bump VERSION whenever you deploy changes to cached files.
 */
const VERSION = 'v8';
const PREFIX  = 'fueltrack-';
const CACHE   = PREFIX + VERSION;

// "https://mcrsoftlabs.github.io/MileageCalculatorWeb/"  and  "/MileageCalculatorWeb/"
const SCOPE      = self.registration.scope;
const SCOPE_PATH = new URL(self.registration.scope).pathname;

const ROOT_URL  = new URL('./', SCOPE).href;
const INDEX_URL = new URL('index.html', SCOPE).href;

const APP_SHELL = [
  './',
  'index.html',
  'style.css',
  'script.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png'
].map((p) => new URL(p, SCOPE).href);

const JSPDF = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
const RUNTIME_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

/* ---------- install: precache shell (+ optional jsPDF) ---------- */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);

    // cache:'reload' bypasses the HTTP cache so we never precache stale files
    await cache.addAll(APP_SHELL.map((u) => new Request(u, { cache: 'reload' })));

    // Optional: failure here must not break installation
    try { await cache.add(JSPDF); } catch (e) { /* cached at runtime on next online load */ }

    await self.skipWaiting();
  })());
});

/* ---------- activate: delete ONLY our own old caches ---------- */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith(PREFIX) && k !== CACHE)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

/* ---------- fetch ---------- */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return;            // let the browser handle partial requests

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  if (sameOrigin) {
    // Isolation: ignore everything on this origin outside our own folder
    if (!url.pathname.startsWith(SCOPE_PATH)) return;
  } else if (!RUNTIME_HOSTS.includes(url.hostname)) {
    // Ignore cross-origin hosts we don't explicitly use
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(handleNavigation(req));
    return;
  }

  event.respondWith(staleWhileRevalidate(event));
});

/* Network-first for pages; offline fallback to cached index.html or ./ */
async function handleNavigation(req) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await fetch(req);

    // Keep the cached shell up to date when the app root/index loads normally
    const u = new URL(req.url);
    const isShellPage = !u.search &&
      (u.pathname === SCOPE_PATH || u.pathname === SCOPE_PATH + 'index.html');
    if (fresh && fresh.ok && !fresh.redirected && isShellPage) {
      cache.put(u.pathname === SCOPE_PATH ? ROOT_URL : INDEX_URL, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (err) {
    return (await cache.match(INDEX_URL)) ||
           (await cache.match(ROOT_URL)) ||
           Response.error();
  }
}

/* Stale-while-revalidate from OUR cache only */
async function staleWhileRevalidate(event) {
  const req = event.request;
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req);

  const update = fetch(req).then((res) => {
    if (res && (res.status === 200 || res.type === 'opaque')) {
      cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  }).catch(() => null);

  if (cached) {
    event.waitUntil(update);       // finish the background refresh even after responding
    return cached;
  }
  return (await update) || Response.error();
}