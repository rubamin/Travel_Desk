import api from '../services/api';

/**
 * Desktop (Web Push) notifications — browser side.
 *
 * Registers public/sw.js, asks for notification permission, creates a
 * push subscription with the server's VAPID public key and hands it to
 * the backend (POST /notifications/push/subscribe). From then on the
 * backend can reach this browser even when no Travel Desk tab is open.
 *
 * Requires a secure context: https://, or http://localhost. On a plain
 * http://<ip-address> URL browsers disable service workers and push.
 */

const SW_URL = '/sw.js';
const STATUS_EVENT = 'td:push-status';

let pushActive = false;

function setPushActive(next) {
  pushActive = next;
  window.dispatchEvent(new CustomEvent(STATUS_EVENT, { detail: { active: next } }));
}

/** True once this tab has a working subscription registered with the server. */
export function isPushActive() {
  return pushActive;
}

export function onPushStatusChange(handler) {
  const listener = (e) => handler(e.detail);
  window.addEventListener(STATUS_EVENT, listener);
  return () => window.removeEventListener(STATUS_EVENT, listener);
}

export function isPushSupported() {
  return typeof window !== 'undefined'
    && window.isSecureContext
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

/** 'unsupported' | 'insecure' | 'default' | 'granted' | 'denied' */
export function getPushPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (!window.isSecureContext) return 'insecure';
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  return Notification.permission;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((ch) => ch.charCodeAt(0)));
}

function sameKey(subscription, keyBytes) {
  const existing = subscription?.options?.applicationServerKey;
  if (!existing) return true; // can't tell — assume fine
  const a = new Uint8Array(existing);
  if (a.length !== keyBytes.length) return false;
  return a.every((byte, i) => byte === keyBytes[i]);
}

/**
 * Turns desktop notifications on for this browser + logged-in user.
 * @param {{prompt?: boolean}} options prompt=false never shows the
 *   browser's permission dialog (used for silent re-sync on page load).
 * @returns {Promise<{status: string, message?: string}>}
 */
export async function enablePushNotifications({ prompt = true } = {}) {
  const permissionState = getPushPermission();
  if (permissionState === 'unsupported' || permissionState === 'insecure') {
    return { status: permissionState };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    if (!prompt) return { status: 'default' };
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    setPushActive(false);
    return { status: permission };
  }

  try {
    const registration = await navigator.serviceWorker.register(SW_URL);
    await navigator.serviceWorker.ready;

    const { data } = await api.get('/notifications/push/public-key');
    const keyBytes = urlBase64ToUint8Array(data.publicKey);

    let subscription = await registration.pushManager.getSubscription();
    if (subscription && !sameKey(subscription, keyBytes)) {
      // Server keys changed — the old subscription can never be used again.
      await subscription.unsubscribe().catch(() => {});
      subscription = null;
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes
      });
    }

    await api.post('/notifications/push/subscribe', { subscription: subscription.toJSON() });
    setPushActive(true);
    return { status: 'granted' };
  } catch (error) {
    setPushActive(false);
    return {
      status: 'error',
      message: error.response?.data?.message || error.message || 'Could not turn on desktop notifications.'
    };
  }
}

/**
 * Turns desktop notifications off for this browser. Called on logout so
 * the next person to use this computer doesn't get the previous user's
 * notifications. Pass the session token explicitly because logout
 * clears localStorage straight after calling this.
 */
export async function disablePushNotifications(token) {
  setPushActive(false);
  if (!isPushSupported()) return;

  try {
    const registration = await navigator.serviceWorker.getRegistration(SW_URL);
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;

    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    await api.post('/notifications/push/unsubscribe', { endpoint: subscription.endpoint }, { headers }).catch(() => {});
    await subscription.unsubscribe().catch(() => {});
  } catch (error) {
    // Logging out must never fail because of this.
  }
}

export async function sendTestPush() {
  const { data } = await api.post('/notifications/push/test');
  return data;
}
