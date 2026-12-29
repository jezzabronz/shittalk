// {{v}}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response('<!doctype html><meta name="viewport" content="width=device-width"><title>{{app}}</title><body style="font:18px system-ui;background:#17181b;color:#f4f4f1;display:grid;place-content:center;height:90vh;text-align:center"><p>{{app}} can\'t reach the server.<p><a style="color:#d6f24a" href="/">Try again</a>', { headers: { 'content-type': 'text/html; charset=utf-8' } })));
});
self.addEventListener('push', e => {
  let n = {}; try { n = e.data.json(); } catch { /* show the plain one */ }
  e.waitUntil(self.registration.showNotification(n.title || '{{app}}', { body: n.body || 'Something new', tag: n.tag, renotify: !!n.tag, icon: '/icon-192.png', badge: '/badge.png', data: { channel: n.channel } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const channel = e.notification.data?.channel;
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0];
    if (!open) return self.clients.openWindow('/' + (channel ? '#c=' + channel : ''));
    open.postMessage({ channel });
    return open.focus();
  })());
});
