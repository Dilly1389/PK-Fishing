// PK Fishing service worker. Push notifications, map tiles, and (as of this
// version) the app shell itself - everything else still relies on live
// Supabase reads, so intercepting those would risk serving stale data and
// isn't done here.

self.addEventListener('install', () => {
  self.skipWaiting();
});

// Cache-first for map tiles, so a venue or pin-drop map still shows tiles
// you've already viewed even with no signal - logging already works
// offline, the map tiles themselves were the one piece that didn't.
const MAP_TILE_HOSTS = ['tile.openstreetmap.org', 'server.arcgisonline.com', 'tile.opentopomap.org'];
const TILE_CACHE = 'pk-fishing-map-tiles-v1';

function isMapTileRequest(url) {
  return MAP_TILE_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h));
}

// App shell: network-first, falling back to the last cached copy only when
// the network request itself fails. This is deliberately NOT stale-while-
// revalidate - with any connection at all, every load is a real fetch and
// the cache is only ever overwritten with what the network just returned,
// so there's no window where a connected user sees an old version. It only
// matters the one time there's no connection to fetch with at all - without
// this, opening the app fresh (not already running) with zero signal would
// just fail outright, even though logging a catch already works offline
// once the page is open.
const SHELL_CACHE = 'pk-fishing-shell-v1';

self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  let url;
  try {
    url = new URL(event.request.url);
  } catch (e) {
    return;
  }
  if (event.request.method !== 'GET' || !isMapTileRequest(url)) return;

  event.respondWith(
    caches.open(TILE_CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      try {
        const response = await fetch(event.request);
        if (response.ok) cache.put(event.request, response.clone());
        return response;
      } catch (e) {
        return cached || Response.error();
      }
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = { title: 'PK Fishing', body: 'You have a new notification', url: 'https://pksport.co.za/fishing' };
  try {
    if (event.data) data = Object.assign(data, event.data.json());
  } catch (e) {
    // Not JSON - fall back to the defaults above rather than failing silently
    if (event.data) data.body = event.data.text() || data.body;
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      // The large icon shown in the notification body - full colour, opaque
      // background, this is the actual logo.
      icon: 'icon-192.png?v=3',
      // Android renders "badge" (the small status-bar icon) as a plain white
      // silhouette using only the image's alpha channel, ignoring colour -
      // icon-192.png's fully opaque square background used to make that
      // silhouette a solid white SQUARE. This is a transparent-background
      // cutout of the same logo mark, so the silhouette is actually recognisable.
      badge: 'badge-icon.png',
      data: { url: data.url },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || 'https://pksport.co.za/fishing';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(url) && 'focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});
