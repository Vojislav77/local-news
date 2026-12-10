/* Lightweight Service Worker for Local News PWA installability & app badging (v3) */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // Only handle same-origin GET requests; never intercept cross-origin article images.
  // Always bypass HTTP cache for app shell files so deploys take effect immediately.
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const isAsset = /\.(?:png|ico|svg|webp|woff2)$/i.test(url.pathname);
  event.respondWith(isAsset ? fetch(event.request) : fetch(event.request, { cache: 'no-store' }));
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'SET_BADGE') return;
  const count = Number(data.count) || 0;
  if ('setAppBadge' in self.navigator) {
    if (count > 0) {
      self.navigator.setAppBadge(count).catch(() => {});
    } else if ('clearAppBadge' in self.navigator) {
      self.navigator.clearAppBadge().catch(() => {});
    }
  }
});
