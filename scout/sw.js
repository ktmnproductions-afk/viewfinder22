// Photo Scout's own service worker. It exists so the app opens without signal and
// so saved trips can feed the map. It must never keep Val, or anyone, on an old
// version, so the app's own files always come from the network when it answers;
// the stored copy is only for when it fails, or takes over 4 seconds.
//
// Nothing is stored here on install. js/trips.js stores the app's files (one
// complete build at a time) and the trips.
const TILES = 'photo-scout-offline-tiles-v1';
const SHELL = 'photo-scout-offline-shell-v1';
const PATIENCE = 4000;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
// A hard refresh leaves the page outside the worker; the page asks to be taken back in.
self.addEventListener('message', e => { if (e.data === 'claim') e.waitUntil(self.clients.claim()); });

// OpenFreeMap puts the data's date in tile addresses. Saved tiles are found
// whatever the date. Same rule as tileKey() in js/trips.js (a unit test compares them).
function tileKey(url) { return url.replace(/(tiles\.openfreemap\.org\/planet\/)[^/]+(\/\d+\/\d+\/\d+\.pbf).*$/, '$1saved$2'); }

async function stored(cacheName, key) {
  try { return await (await caches.open(cacheName)).match(key, { ignoreVary: true }) || null; } catch { return null; }
}

/** Network first; the stored copy when the network fails or is slower than PATIENCE. */
function networkFirst(live, getStored) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(async () => { const s = await getStored(); if (s) resolve(s); }, PATIENCE);
    live.then(async res => {
      clearTimeout(timer);
      if (res.status >= 500) { const s = await getStored(); if (s) { resolve(s); return; } }
      resolve(res);
    }, async err => {
      clearTimeout(timer);
      const s = await getStored();
      if (s) resolve(s); else reject(err);
    });
  });
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  // Saving or updating a trip asks for new copies: stay out of the way.
  if (request.cache === 'reload' && request.mode !== 'navigate') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    const scope = new URL(self.registration.scope).pathname;
    if (!url.pathname.startsWith(scope)) return;
    if (request.mode === 'navigate') {
      // "no-cache" also skips GitHub Pages' ten-minute browser cache, so updates show at once.
      event.respondWith(networkFirst(fetch(new Request(request, { cache: 'no-cache' })), () => stored(SHELL, `${self.registration.scope}index.html`)));
      return;
    }
    event.respondWith(networkFirst(fetch(request), () => stored(SHELL, request.url)));
    return;
  }

  if (url.host === 'tiles.openfreemap.org') {
    const key = tileKey(request.url);
    const isTile = /\/\d+\/\d+\/\d+\.\w+$/.test(url.pathname);
    const isGlyph = /\/fonts\/.*\.pbf$/.test(url.pathname);
    event.respondWith((async () => {
      if (isTile || isGlyph) {
        const hit = await stored(TILES, key);
        if (hit) return hit;
        try { return await fetch(request); } catch (err) {
          // A letter range that wasn't saved must not take the whole tile's labels down.
          if (isGlyph) return new Response(new Uint8Array(0), { headers: { 'Content-Type': 'application/x-protobuf' } });
          throw err;
        }
      }
      return networkFirst(fetch(request), () => stored(TILES, key));
    })());
    return;
  }

  if (url.pathname.startsWith('/elevation-tiles-prod/')) {
    event.respondWith(stored(TILES, request.url).then(hit => hit || fetch(request)));
    return;
  }

  // Saved photos: only looked up when the network can't deliver them.
  // Wikimedia serves them from more than one address (upload., thumb.).
  if (request.destination === 'image' && url.host.endsWith('.wikimedia.org')) {
    event.respondWith(networkFirst(fetch(request), async () => {
      for (const name of await caches.keys()) {
        if (!name.startsWith('photo-scout-trip-')) continue;
        const hit = await stored(name, request.url);
        if (hit) return hit;
      }
      return null;
    }));
  }
});
