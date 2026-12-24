/* Heritage Auto Finance — Service Worker (same-origin static cache, safe offline fallback) */
const CACHE_NAME = "heritage-af-v20261223-cards1";
const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/new-car-finance.html",
  "/used-car-loan-mehsana.html",
  "/commercial-vehicle-finance-north-gujarat.html",
  "/car-refinance.html",
  "/home-loan.html",
  "/insurance-services.html",
  "/motor-insurance-renewal-gujarat.html",
  "/data-deletion",
  "/favicon.svg",
  "/manifest.webmanifest",
  "/pwa-192x192.png",
  "/pwa-512x512.png",
  "/apple-touch-icon.png",
  "/styles.css?v=20261022-font-link",
  "/premium.css",
  "/next-level.css?v=20261014-1205",
  "/elite-upgrade.css?v=20261022-elite1",
  "/elite-finish.css?v=20261024-mobile-no-letterbox",
  "/next-level-pro.css?v=20261220-pro1",
  "/dsa-pro.css?v=20261221-clean",
  "/suite-pro.css?v=20261221-clean2",
  "/services-upgrade.css?v=20261223-cards1",
  "/app.js?v=20261223-home",
  "/lead-tracking.js?v=20261220-3d1",
  "/dsa-features.js?v=20261221-clean2",
  "/suite-pro.js?v=20261221-clean2",
  "/i18n-full.js?v=20261222-upg1",
  "/api-config.js?v=20261223-render",
  "/services-upgrade.js?v=20261223-render"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      Promise.allSettled(PRECACHE_URLS.map(url => cache.add(url)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-first for HTML pages so updates show quickly while staying offline-capable.
  if (req.mode === "navigate" || (req.headers.get("accept") || "").includes("text/html")) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then(hit => hit || caches.match("/index.html")))
    );
    return;
  }

  // Cache-first for static same-origin assets.
  event.respondWith(
    caches.match(req).then(cached => {
      if (cached) return cached;
      return fetch(req).then(res => {
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
