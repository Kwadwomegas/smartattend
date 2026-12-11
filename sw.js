// ============================================================
// SmartAttend — Service Worker
// Strategy:
//   API calls    → network only (never cache live data)
//   App shell    → network first, cache fallback, offline page
//   Static assets (CSS/JS/images) → stale-while-revalidate
//   Face models  → cache once, serve forever (models don't change)
// ============================================================

const SW_VERSION   = '1.1.0';
const CACHE_SHELL  = `sa-shell-${SW_VERSION}`;
const CACHE_STATIC = `sa-static-${SW_VERSION}`;
const CACHE_MODELS = `sa-models-${SW_VERSION}`;
const OFFLINE_URL  = '/Attendance/public/offline.html';

// ── Files to pre-cache on install (small, critical) ──────────────────────────
const PRECACHE = [
  '/Attendance/',
  '/Attendance/public/offline.html',
];

// ── Install ───────────────────────────────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_SHELL)
      .then(cache => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())        // activate immediately
      .catch(err => console.warn('[SW] Pre-cache failed:', err))
  );
});

// ── Activate: delete caches from old SW versions ─────────────────────────────
self.addEventListener('activate', event => {
  const current = new Set([CACHE_SHELL, CACHE_STATIC, CACHE_MODELS]);
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => !current.has(k)).map(k => {
          console.log('[SW] Deleting old cache:', k);
          return caches.delete(k);
        })
      ))
      .then(() => self.clients.claim())      // take control of open tabs
  );
});

// ── Fetch ─────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET and cross-origin (CDN fonts, Lucide, Chart.js CDN)
  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  const path = url.pathname;

  // ── 1. API calls: network only ────────────────────────────────────────────
  if (path.startsWith('/Attendance/api/')) {
    event.respondWith(
      fetch(request).catch(() =>
        new Response(
          JSON.stringify({
            success: false,
            message: 'No internet connection. Please check your network and try again.',
          }),
          {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    return;
  }

  // ── 2. Face recognition models: cache-first (models never change) ─────────
  if (path.startsWith('/Attendance/public/assets/models/')) {
    event.respondWith(
      caches.open(CACHE_MODELS).then(async cache => {
        const cached = await cache.match(request);
        if (cached) return cached;
        // Not cached yet — fetch and store
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      })
    );
    return;
  }

  // ── 3. Navigation requests: network first → cache → offline page ──────────
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          const clone = response.clone();
          caches.open(CACHE_SHELL).then(c => c.put(request, clone));
          return response;
        })
        .catch(async () => {
          const cached =
            (await caches.match(request)) ||
            (await caches.match('/Attendance/'));
          return cached || (await caches.match(OFFLINE_URL));
        })
    );
    return;
  }

  // ── 4. Static assets (CSS/JS/images): stale-while-revalidate ─────────────
  // Serve cache immediately for speed; refresh in background silently.
  event.respondWith(
    caches.open(CACHE_STATIC).then(async cache => {
      const cached = await cache.match(request);

      // Always kick off a network fetch to keep cache fresh
      const networkFetch = fetch(request)
        .then(response => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => null);

      // Return cached immediately if available, else wait for network
      return cached ?? networkFetch;
    })
  );
});

// ── Push notifications (presence checks) ─────────────────────────────────────
// The server sends an encrypted JSON payload: { title, body, tag, url, kind, sticky }.
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { /* show defaults */ }

  const title = data.title || 'SmartAttend';
  const options = {
    body:    data.body || 'Open SmartAttend for details.',
    tag:     data.tag || 'smartattend',            // same tag replaces, not stacks
    renotify: true,                                // …but still buzzes again
    requireInteraction: !!data.sticky,             // presence checks stay until tapped
    icon:    '/Attendance/public/assets/img/icon-192.png',
    vibrate: [200, 100, 200],
    data:    { url: data.url || '/Attendance/' },
  };

  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    // If SmartAttend is already open, let it check for the due check right away.
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    wins.forEach(c => c.postMessage({ type: 'sa-push', kind: data.kind || null }));
  })());
});

// Tapping the notification: reuse an open SmartAttend tab, else open one.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/Attendance/', self.location.origin).href;

  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = wins.find(c => c.url.startsWith(self.location.origin + '/Attendance'));
    if (open) {
      await open.focus();
      open.postMessage({ type: 'sa-push-open' });
      return;
    }
    await self.clients.openWindow(target);
  })());
});
