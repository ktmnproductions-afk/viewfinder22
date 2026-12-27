const CACHE_NAME = "photo-scout-shell-v35";
const APP_SHELL = ["./", "./index.html", "./photo-scout.html", "./manifest.webmanifest", "./app-icon.svg"];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  // Only this app's own old caches. Every app on this site shares one cache store, and
  // deleting the rest would wipe the offline trips saved in scout/.
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith("photo-scout-shell-") && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Never intercept map tiles, geographic APIs, reference photography or image-generation services.
  if (url.origin !== self.location.origin) return;
  // Photo Scout v2 in scout/ is a separate app with its own worker (scout/sw.js): always go to the network.
  if (url.pathname.includes("/scout/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      // Always prefer the newest deployed app shell and skip the browser HTTP cache.
      // A stale service-worker page previously hid newly added photo-idea controls.
      fetch(new Request(request, { cache: "no-store" }))
        .then(response => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put("./index.html", copy));
          return response;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(cached => cached || fetch(request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    }))
  );
});
