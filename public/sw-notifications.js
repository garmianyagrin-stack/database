self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'SYNC_APP_BADGE') {
    const count = Math.max(0, Math.floor(Number(data.count) || 0));
    event.waitUntil(
      (async () => {
        try {
          if (count > 0 && typeof self.navigator?.setAppBadge === 'function') {
            await self.navigator.setAppBadge(count);
          } else if (count === 0 && typeof self.navigator?.clearAppBadge === 'function') {
            await self.navigator.clearAppBadge();
          }
        } catch {
          // ignore unsupported badge environments
        }
        if (count === 0 && self.registration?.getNotifications) {
          try {
            const list = await self.registration.getNotifications();
            list.forEach((n) => n.close());
          } catch {
            // ignore
          }
        }
      })()
    );
  }
});

// True closed-app background Web Push receiver (runs even when all browsers/apps are closed)
self.addEventListener('push', (event) => {
  let payload = {
    title: 'شەهریار ستۆریج',
    body: '',
    tag: 'shahriyar-push-' + Date.now(),
    url: '/',
    lang: 'ckb',
    silent: false,
    urgent: false,
    badgeCount: 0,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' ? parsed.body : '',
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : payload.tag,
          url: typeof parsed.url === 'string' && parsed.url.startsWith('/') ? parsed.url : '/',
          lang: typeof parsed.lang === 'string' ? parsed.lang : 'ckb',
          silent: Boolean(parsed.silent),
          urgent: Boolean(parsed.urgent),
          badgeCount: Math.max(0, Math.floor(Number(parsed.badgeCount) || 0)),
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {
        // ignore unparseable payload
      }
    }
  }

  const notifOptions = {
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.tag,
    renotify: true,
    requireInteraction: Boolean(payload.urgent),
    silent: Boolean(payload.silent),
    vibrate: payload.silent ? undefined : [220, 80, 220, 80, 280],
    dir: 'rtl',
    lang: payload.lang,
    data: {
      url: payload.url,
      tag: payload.tag,
    },
  };

  event.waitUntil(
    (async () => {
      try {
        if (payload.badgeCount > 0 && typeof self.navigator?.setAppBadge === 'function') {
          await self.navigator.setAppBadge(payload.badgeCount);
        }
      } catch {
        // ignore badge errors
      }

      await self.registration.showNotification(payload.title, notifOptions);

      // Inform any open windows so foreground schedule hooks can record the tag without double-popping
      try {
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clients) {
          client.postMessage({
            type: 'BACKGROUND_PUSH_RECEIVED',
            tag: payload.tag,
            title: payload.title,
            body: payload.body,
          });
        }
      } catch {
        // ignore client broadcast errors
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data &&
      typeof event.notification.data.url === 'string' &&
      event.notification.data.url.startsWith('/') &&
      event.notification.data.url) ||
    '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            try {
              client.postMessage({ type: 'NOTIFICATION_CLICKED', url: targetUrl });
            } catch {
              // ignore
            }
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
