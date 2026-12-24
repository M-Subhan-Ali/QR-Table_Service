// Service worker: shows notifications even when the dashboard is closed.
self.addEventListener('push', (event) => {
  const { title, body, tag } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, {
    body, tag, renotify: true, icon: '/staff/icon-192.png', vibrate: [200, 100, 200],
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((w) => new URL(w.url).pathname === '/staff');
    return open ? open.focus() : clients.openWindow('/staff');
  })());
});
