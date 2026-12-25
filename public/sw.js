/**
 * Offline app shell. Two strategies, split by request type:
 *
 * Navigations (index.html) go network-first, so a browser tab open online always sees the latest
 * deploy — falling back to whatever shell is cached the moment there's no connection. Everything
 * else (the hashed /assets/* bundle Vite emits, the icons) goes cache-first: those filenames are
 * content-hashed and therefore immutable, so a cache hit is always correct and there's no reason
 * to pay for a network round trip once one exists.
 *
 * Nothing is precached at install beyond the shell's static, unhashed files — the hashed bundle
 * filenames aren't known until Vite builds, so the fetch handler fills the cache in as requests
 * for them arrive. That means the very first load has to happen online; every one after, on the
 * same deploy, works with no connection at all.
 */
// Bump this whenever one of the unhashed shell files below changes. They're the one exception to
// the immutability the cache-first strategy assumes: `apple-touch-icon.png` keeps its name across
// a redesign, so without a new cache name an installed client serves the old artwork forever.
// v2: recentred the taxi in the icon and gave it a contact shadow.
// v3: manifest gained `display_override: ["fullscreen"]` — the manifest is cache-first, so
//     without a bump an installed client keeps the status bar forever.
// v4: the icons are rendered in the engine now (tools/icon/), the SVG favicon is gone and the
//     manifest gained a 192.
// v5: the manifest's `background_color` went from the sky to black, with the startup screen.
// v6: icons re-rendered with today's taxi — deck chequer, no roof sign, the garage glint.
const CACHE_NAME = 'sim-taxi-v9';

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/garage/index.html',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/apple-touch-icon-512.png',
  '/favicon-16.png',
  '/favicon-32.png',
  '/manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // The shell's own <script>/<link> requests, on the load that registers this worker, race the
    // worker's install and are not guaranteed to be intercepted by the fetch handler below — so
    // without this, a device that was only ever online for that one visit could still come up
    // empty offline. Pulling the hashed bundle's real filenames out of the shipped index.html and
    // precaching them here (rather than leaving it to the fetch handler to catch lazily) is what
    // makes a single online visit enough. The filenames aren't knowable ahead of time — Vite
    // fingerprints /assets/* fresh on every build.
    const shellHtml = await (await fetch('/index.html', { cache: 'no-store' })).text();
    // The garage shop is a page of its own that the game opens in a frame (src/game/garageshop.js).
    const garageHtml = await (await fetch('/garage/index.html', { cache: 'no-store' })).text();
    const assetPaths = [...(shellHtml + garageHtml).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    // One level further: the game itself is not in the page. src/boot.js imports it dynamically
    // behind the startup screen, so its chunk is named only inside the entry chunk — in Vite's
    // preload list as `assets/main-<hash>.js`. Read the page's scripts for those names too, or a
    // single online visit would leave an offline launch with a startup screen and nothing after it.
    for (const script of assetPaths.filter((path) => path.endsWith('.js'))) {
      const source = await (await fetch(script, { cache: 'no-store' })).text();
      for (const m of source.matchAll(/["'`]\/?(assets\/[\w.-]+\.(?:js|css))["'`]/g)) assetPaths.push(`/${m[1]}`);
    }

    await cache.addAll([...PRECACHE_URLS, ...new Set(assetPaths)]);
    // Take over from any previous worker immediately rather than waiting for every tab of the
    // old version to close — a game reload (play-again) is the normal way this app cycles.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // POSTs etc. can't be cached, and cross-origin requests are out of scope — there are none in
  // this app today, but a stray one should hit the network exactly as it would with no worker
  // installed rather than fail against a cache that was never going to have it.
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          return response;
        })
        // The page asked for if it was kept, whatever its query: the garage's frame falling back to the
        // game would boot a second game inside it.
        .catch(async () => (await caches.match(request, { ignoreSearch: true })) ?? caches.match('/index.html')),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      return response;
    })),
  );
});
