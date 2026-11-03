import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSocket } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';
import { playNotificationChime } from '../utils/notificationSound';
import { enablePushNotifications, isPushActive } from '../utils/pushNotifications';

const AUTO_DISMISS_MS = 6000;
const MAX_TOASTS = 3;

function relativeTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.round(minutes / 60)}h ago`;
}

let toastIdCounter = 0;

/**
 * Small top-right stacked toast for realtime notifications — same
 * visual pattern as Claude.ai/WhatsApp Web's incoming-message toast.
 * Mounted once in App.jsx so it's global (visible from any page), and
 * is the single owner of the cross-cutting "a notification just
 * arrived" reactions: the toast itself, the chime, and turning on
 * desktop (Web Push) notifications — see utils/pushNotifications.js — NotificationBell.jsx
 * separately listens for the same socket event purely to refresh its
 * own badge/list state.
 */
const NotificationToast = () => {
  const socket = useSocket();
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [toasts, setToasts] = useState([]);
  const permissionRequestedRef = useRef(false);

  // Turn on desktop (Web Push) notifications once the person is logged
  // in: registers public/sw.js and sends this browser's subscription to
  // the backend, so OS notifications arrive even with every Travel Desk
  // tab closed. Asks for permission only if it's never been answered;
  // if already granted it just re-syncs silently on every load (keeps
  // the server copy fresh after a login on a shared machine).
  useEffect(() => {
    if (!isAuthenticated || permissionRequestedRef.current) return;
    permissionRequestedRef.current = true;
    enablePushNotifications({ prompt: true }).catch(() => {});
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) permissionRequestedRef.current = false;
  }, [isAuthenticated]);

  // Clicking an OS notification while a Travel Desk tab is already open
  // focuses that tab and asks it (via public/sw.js) to route in-place
  // instead of opening a second window.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onMessage = (event) => {
      if (event.data?.type === 'td:navigate' && event.data.url) {
        navigate(event.data.url);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((notification) => {
    toastIdCounter += 1;
    const id = `toast-${toastIdCounter}`;
    const toast = {
      id,
      title: 'Travel Desk',
      body: notification.message,
      requestId: notification.request_id,
      createdAt: notification.created_at || new Date().toISOString()
    };

    setToasts((prev) => [toast, ...prev].slice(0, MAX_TOASTS));
    setTimeout(() => dismiss(id), AUTO_DISMISS_MS);
  }, [dismiss]);

  useEffect(() => {
    if (!socket) return undefined;

    const handleNewNotification = (notification) => {
      pushToast(notification);
      playNotificationChime(); // no-ops itself if the user has muted sound

      // When desktop push is active, public/sw.js shows the OS
      // notification itself (even with no tab open), so nothing to do
      // here. This is only the fallback for browsers/URLs where push
      // isn't available (e.g. plain http on an IP address): a native
      // Notification from this tab while it's in the background.
      if (!isPushActive() && document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          const nativeNotification = new Notification('Travel Desk', {
            body: notification.message,
            icon: '/td-notification-icon.png'
          });
          nativeNotification.onclick = () => {
            window.focus();
            if (notification.request_id) {
              navigate(`/requests/${notification.request_id}`);
            }
          };
        } catch (err) {
          // Never let a native-Notification failure break the in-page
          // toast, which has already fired above.
        }
      }
    };

    socket.on('notification:new', handleNewNotification);
    return () => socket.off('notification:new', handleNewNotification);
  }, [socket, pushToast, navigate]);

  const handleToastClick = (toast) => {
    dismiss(toast.id);
    if (toast.requestId) {
      navigate(`/requests/${toast.requestId}`);
    }
  };

  if (toasts.length === 0) return null;

  return (
    <div
      className="position-fixed d-flex flex-column gap-2"
      style={{ top: '72px', right: '16px', zIndex: 2000, width: '320px' }}
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="card shadow border-0"
          role="button"
          tabIndex={0}
          onClick={() => handleToastClick(toast)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleToastClick(toast); }}
          style={{ cursor: 'pointer' }}
        >
          <div className="card-body py-2 px-3">
            <div className="d-flex justify-content-between align-items-start">
              <div className="fw-semibold small">{toast.title}</div>
              <button
                type="button"
                className="btn-close"
                style={{ fontSize: '0.65rem' }}
                aria-label="Dismiss"
                onClick={(e) => {
                  e.stopPropagation();
                  dismiss(toast.id);
                }}
              />
            </div>
            <div className="small text-truncate">{toast.body}</div>
            <div className="text-muted" style={{ fontSize: '0.7rem' }}>{relativeTime(toast.createdAt)}</div>
          </div>
        </div>
      ))}
    </div>
  );
};

export default NotificationToast;