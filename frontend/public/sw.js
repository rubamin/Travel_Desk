/* Travel Desk service worker — desktop (Web Push) notifications.
 *
 * Runs in the background, separately from any Travel Desk tab, so it
 * receives pushes from the backend (backend/utils/webPush.js) even when
 * every Travel Desk tab is closed, and shows them as OS notifications
 * (Windows Action Center / macOS Notification Center).
 */

const ICON = '/td-notification-icon.png';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (err) {
    data = { body: event.data ? event.data.text() : '' };
  }

  event.waitUntil((async () => {
    // If the person is looking at a Travel Desk tab right now, the
    // in-page toast + chime (NotificationToast.jsx) already covers it —
    // don't double up with an OS popup. Test pushes are always shown.
    if (!data.force) {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const someoneIsLooking = windows.some((w) => w.focused && w.visibilityState === 'visible');
      if (someoneIsLooking) return;
    }

    await self.registration.showNotification(data.title || 'Travel Desk', {
      body: data.body || 'You have a new notification.',
      icon: ICON,
      badge: ICON,
      tag: data.notificationId ? `td-notification-${data.notificationId}` : `td-${Date.now()}`,
      renotify: true,
      timestamp: data.sentAt ? Date.parse(data.sentAt) : Date.now(),
      data: { url: data.url || '/' }
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = (event.notification.data && event.notification.data.url) || '/';
  const targetUrl = new URL(path, self.registration.scope).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const appWindow = windows.find((w) => new URL(w.url).origin === self.location.origin);

    if (appWindow) {
      // Reuse the open tab: focus it and let the React app route
      // in-place (see NotificationToast.jsx's 'td:navigate' listener).
      await appWindow.focus();
      appWindow.postMessage({ type: 'td:navigate', url: path });
      return;
    }

    await self.clients.openWindow(targetUrl);
  })());
});

// Browser rotated the subscription on its own — nothing to do here
// without a session token; the app re-subscribes on next load.
self.addEventListener('pushsubscriptionchange', () => {});
