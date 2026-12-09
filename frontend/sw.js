/* Q-FLOW service worker: shows phone notifications sent by the server. It caches nothing and never touches API calls. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { /* plain text */ }
  const title = String(d.title || 'Q-FLOW').slice(0, 80), body = String(d.body || '').slice(0, 200);
  e.waitUntil(self.registration.showNotification(title, { body, tag: 'qflow-' + (d.title || 'n'), renotify: true }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontained: true }).then((l) => (l[0] ? l[0].focus() : self.clients.openWindow('/'))));
});
