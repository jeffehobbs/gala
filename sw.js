/*
 * GALA - service worker: offline mode.
 *
 * Network-first for page navigations (fresh HTML each launch, with the
 * cached page as the offline fallback) and cache-first for everything
 * else (CSS/JS/manifest/icons/Google Fonts). The shell + fonts are
 * precached on install, so the game works offline right after the first
 * visit. The cache is versioned: bump CACHE_NAME together with the ?v=
 * tag in index.html whenever the app shell changes — old caches are
 * pruned on activate, so stale assets can never linger.
 *
 * If the Google Fonts link in index.html changes, update FONT_CSS_URL
 * below to match.
 */
'use strict';

const CACHE_NAME = 'gala-shell-20261209b';

const SHELL = [
  './',
  './index.html',
  './style.css?v=20261209b',
  './engine.js?v=20261209b',
  './audio.js?v=20261209b',
  './sprites.js?v=20261209b',
  './script.js?v=20261209b',
  './highscores.js?v=20261209b',
  './manifest.webmanifest?v=20261209b',
  './icon-192.png?v=20261209b',
  './icon-512.png?v=20261209b',
  './icon-maskable-512.png?v=20261209b',
  './apple-touch-icon.png?v=20261209b',
  './favicon.png?v=20261209b'
];

const FONT_CSS_URL = 'https://fonts.googleapis.com/css2?family=Press+Start+2P&display=swap';

function precacheFonts(cache) {
  return fetch(FONT_CSS_URL).then(function (res) {
    if (!res || !res.ok) return;
    // Cache the stylesheet itself, then the font files it references.
    cache.put(FONT_CSS_URL, res.clone());
    return res.clone().text().then(function (css) {
      const urls = [...css.matchAll(/url\(([^)]+)\)/g)]
        .map(function (m) { return m[1].replace(/['"]/g, '').trim(); });
      return Promise.all(urls.map(function (u) {
        return fetch(u).then(function (r) {
          if (r && r.ok) return cache.put(u, r);
        }).catch(function () {});
      }));
    });
  }).catch(function () {});
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(SHELL).then(function () { return precacheFonts(cache); });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return k !== CACHE_NAME; })
            .map(function (k) { return caches.delete(k); })
      );
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isFonts = url.origin === 'https://fonts.googleapis.com' ||
                  url.origin === 'https://fonts.gstatic.com';
  if (!isSameOrigin && !isFonts) return; // leave other cross-origin traffic alone

  // Navigations: fresh HTML when online, cached page when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(function (c) { c.put(req, clone); });
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (cached) {
          return cached || caches.match('./');
        });
      })
    );
    return;
  }

  // Everything else: cache-first, then network, then cache the copy.
  event.respondWith(
    caches.match(req).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (res) {
        if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(function (c) { c.put(req, clone); });
        }
        return res;
      });
    })
  );
});