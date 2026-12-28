// Keeps a copy of the app on the phone so it opens without a connection.
// The deploy workflows replace "dev" with the commit, which makes phones fetch the new version.
const VERSION = 'dev';
const CACHE = `mylifestory-app-${VERSION}`;
const FILES = [
  '/app/',
  '/app/styles.css',
  '/app/manifest.webmanifest',
  '/app/js/account.js',
  '/app/js/app.js',
  '/app/js/cloud.js',
  '/app/js/clips.js',
  '/app/js/dom.js',
  '/app/js/install.js',
  '/app/js/podcast.js',
  '/app/js/questions.js',
  '/app/js/recorder.js',
  '/app/js/review.js',
  '/app/js/setup.js',
  '/app/js/store.js',
  '/app/js/words.js',
  '/app/icons/icon-192.png',
  '/app/vendor/supabase-2.121.0.js',
  '/app/vendor/tus-4.3.1.min.js',
  '/fonts/nunito-latin-wght-normal.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map((url) => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('mylifestory-app-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(request.mode === 'navigate' ? '/app/' : request);
    return saved || fetch(request);
  })());
});
