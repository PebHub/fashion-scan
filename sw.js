// Keeps FashionScan working offline. Change VERSION with every release, so phones fetch the new
// files. Other apps can share this web address, so only FashionScan's own caches are touched.

const VERSION = 'fashionscan-4'; // the same as APP_VERSION in js/config.js

// The cut-out model, about 45 MB. In a cache of its own, so a new app version doesn't fetch it
// again. Raise the number only when the files in vendor/magictouch/ change.
const MODELS = 'fashionscan-models-1';
const MODELS_PATH = new URL('vendor/magictouch/', self.registration.scope).pathname;

const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/backup.js',
  'js/catalog.js',
  'js/colors.js',
  'js/config.js',
  'js/cut.js',
  'js/dropbox.js',
  'js/local-only.js',
  'js/mask.js',
  'js/pictures.js',
  'js/segment-worker.js',
  'js/segment.js',
  'js/store.js',
  'js/sync.js',
  'js/syncing.js',
  'js/ui.js',
  'js/update.js',
  'js/zip.js',
  'js/screens/backup.js',
  'js/screens/camera.js',
  'js/screens/cutout.js',
  'js/screens/details.js',
  'js/screens/item.js',
  'js/screens/menu.js',
  'js/screens/outfits.js',
  'js/screens/wardrobe.js',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

const isOld = (name) =>
  (/^fashionscan-\d+$/.test(name) && name !== VERSION) || (/^fashionscan-models-\d+$/.test(name) && name !== MODELS);

self.addEventListener('install', (event) => {
  // Fresh from the website, not from the browser's own short-term cache, so no old file slips in.
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter(isOld).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  event.respondWith(url.pathname.startsWith(MODELS_PATH) ? model(request) : shell(request));
});

async function shell(request) {
  const cache = await caches.open(VERSION);
  return (await cache.match(request, { ignoreSearch: true })) ?? fetch(request);
}

/** Kept once fetched. */
async function model(request) {
  const cache = await caches.open(MODELS);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  const response = await fetch(request);
  // Without room for it, it still works now, but not offline.
  if (response.status === 200) await cache.put(request, response.clone()).catch((e) => console.warn('Model not kept', e));
  return response;
}
