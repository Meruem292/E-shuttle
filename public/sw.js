// Service Worker for E-Shuttle PWA & FCM / Web Push Background Driver Alerts
const CACHE_NAME = 'eshuttle-v2';
const ASSETS_TO_CACHE = [
  '/',
  '/index.html',
  '/manifest.json',
  '/official_logo.jpg',
  '/scs_logo.jpg',
  '/cct_logo.jpg',
  '/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => {
        return cache.addAll(ASSETS_TO_CACHE);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames.map((cache) => {
            if (cache !== CACHE_NAME) {
              return caches.delete(cache);
            }
          })
        );
      })
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Never intercept Vite dev server modules, node_modules deps, or cross-origin API calls
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/@')
  ) {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(() => {
      return caches.match(event.request);
    })
  );
});

// 1. Handle FCM & Web Push events when app is closed or in the background
self.addEventListener('push', (event) => {
  let payload = {
    title: 'New E-Shuttle Pickup Request!',
    body: 'A passenger in your operating zone is requesting a pickup.',
    icon: '/official_logo.jpg',
    badge: '/icon.svg',
    tag: 'eshuttle-fcm-booking',
    data: { url: '/' },
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      const notif = parsed.notification || parsed;
      payload = {
        title: notif.title || payload.title,
        body: notif.body || notif.message || payload.body,
        icon: notif.icon || '/official_logo.jpg',
        badge: '/icon.svg',
        tag: notif.tag || parsed?.data?.bookingId || 'eshuttle-fcm-booking',
        data: parsed.data || notif.data || { url: '/' },
      };
    } catch (e) {
      payload.body = event.data.text() || payload.body;
    }
  }

  const options = {
    body: payload.body,
    icon: payload.icon,
    badge: payload.badge,
    tag: payload.tag,
    renotify: true,
    requireInteraction: true,
    vibrate: [250, 100, 250, 100, 250],
    data: payload.data,
    actions: [
      { action: 'open_driver', title: 'View & Accept Request' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

// 2. Allow client/background sync to trigger OS-level Service Worker Push Notifications
self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'SHOW_SW_PUSH_NOTIFICATION') {
    const { title, body, tag, data, requireInteraction } = event.data.payload || {};
    const options = {
      body: body || 'New E-Shuttle notification',
      icon: '/official_logo.jpg',
      badge: '/icon.svg',
      tag: tag || `eshuttle-push-${Date.now()}`,
      renotify: true,
      requireInteraction: requireInteraction !== false,
      vibrate: [250, 100, 250, 100, 250],
      data: data || { url: '/' },
      actions: [
        { action: 'open_driver', title: 'Open E-Shuttle' },
        { action: 'dismiss', title: 'Dismiss' },
      ],
    };

    event.waitUntil(
      self.registration.showNotification(title || 'E-Shuttle Dispatch Alert', options)
    );
  }
});

// 3. Handle notification click to focus or open the driver app immediately
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') {
    return;
  }

  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({
            type: 'FCM_NOTIFICATION_CLICKED',
            data: event.notification.data || {},
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
