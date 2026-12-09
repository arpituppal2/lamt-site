const CACHE_NAME = 'lamt-live-v4';
const APP_SHELL = [
  '/live',
  '/app',
  '/LAMTBear.png',
  '/LAMTBear-dark.png',
  '/icon-192.png',
  '/manifest.webmanifest',
];

const CACHEABLE_API_PATHS = [
  '/api/live/state',
  '/live/state',
  '/schedule',
  '/announcements',
  '/settings',
];
const IS_LOCAL_DEV = self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  if (IS_LOCAL_DEV) return;
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(APP_SHELL.map((url) => cache.add(url))),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (IS_LOCAL_DEV) return;
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never cache admin APIs or auth state
  const isSameOrigin = url.origin === self.location.origin;
  if (url.pathname.startsWith('/admin') || url.pathname.startsWith('/session')) return;

  const isLiveNav = isSameOrigin && request.mode === 'navigate' && url.pathname.startsWith('/live');
  const isCacheableApi = CACHEABLE_API_PATHS.includes(url.pathname);
  const isAsset =
    isSameOrigin &&
    (APP_SHELL.includes(url.pathname) ||
      url.pathname.startsWith('/_next/static/'));

  if (!isLiveNav && !isCacheableApi && !isAsset) return;

  // StaleWhileRevalidate for live state/schedule/updates API so basement hall signal drops still render instantly
  if (isCacheableApi) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          const networkFetch = fetch(request)
            .then((response) => {
              if (response && response.ok) {
                cache.put(request, response.clone()).catch(() => {});
              }
              return response;
            })
            .catch(() => cached);
          return cached || networkFetch;
        }),
      ),
    );
    return;
  }

  // Navigation shell: network-first with cached /live fallback
  if (isLiveNav) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('/live'))),
    );
    return;
  }

  // Static Next assets & logos: cache-first with background refresh
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        }),
    ),
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'LAMT Live',
    body: 'New tournament update available.',
    url: '/live?tab=updates',
    tag: 'lamt-live-update',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
      const liveClients = clientsList.filter((client) => client.url && client.url.includes('/live'));
      const foregroundClient = liveClients.find(
        (client) => client.visibilityState === 'visible' || client.focused,
      );

      if (foregroundClient) {
        for (const client of liveClients) {
          client.postMessage({ type: 'lamt-push-received', payload });
        }
        return undefined;
      }

      const actions = [
        self.registration.showNotification(payload.title, {
          body: payload.body,
          icon: '/icon-192.png',
          badge: '/favicon-32.png',
          tag: payload.tag,
          renotify: true,
          data: { url: payload.url || '/live' },
        }),
      ];
      if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
        actions.push(self.navigator.setAppBadge().catch(() => {}));
      }
      return Promise.all(actions);
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/live';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if ('focus' in client && client.url.includes('/live')) {
          if ('navigate' in client) {
            return client.navigate(targetUrl).then((c) => (c ? c.focus() : client.focus()));
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    }),
  );
});
