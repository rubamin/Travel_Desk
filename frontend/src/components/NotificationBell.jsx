import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, BellRing, Trash2, Volume2, VolumeX } from 'lucide-react';
import api from '../services/api';
import { useSocket } from '../context/SocketContext';
import { isNotificationSoundMuted, toggleNotificationSoundMuted } from '../utils/notificationSound';
import {
  enablePushNotifications,
  getPushPermission,
  isPushActive,
  onPushStatusChange,
  sendTestPush
} from '../utils/pushNotifications';
import { formatDateTime as formatAppDateTime } from '../utils/dateFormat';

const POLL_INTERVAL_MS = 30000; // 30s fallback, in case the socket connection drops

const formatDateTime = (value) => formatAppDateTime(value, '');

const NotificationBell = () => {
  const navigate = useNavigate();
  const socket = useSocket();
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [soundMuted, setSoundMuted] = useState(isNotificationSoundMuted);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const containerRef = useRef(null);
  const [pushPermission, setPushPermission] = useState(getPushPermission);
  const [pushOn, setPushOn] = useState(isPushActive);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState('');

  useEffect(() => onPushStatusChange(({ active }) => {
    setPushOn(active);
    setPushPermission(getPushPermission());
  }), []);

  // Re-read permission each time the panel opens — the person may have
  // changed it from the browser's site settings in the meantime.
  useEffect(() => {
    if (isOpen) setPushPermission(getPushPermission());
  }, [isOpen]);

  // Sound-on-arrival is now owned by NotificationToast.jsx (fired
  // straight off the realtime 'notification:new' socket event, see
  // SocketContext.jsx) — this component just re-fetches to keep its
  // own badge/list in sync, via the same event or the poll fallback
  // below, without chiming a second time.
  const load = useCallback(async (unreadOnlyOverride) => {
    try {
      const params = { limit: 15 };
      if (unreadOnlyOverride ?? unreadOnly) params.unreadOnly = true;
      const response = await api.get('/notifications', { params });
      setNotifications(response.data.rows);
      setUnreadCount(response.data.unreadCount);
    } catch (err) {
      // silent — polling shouldn't spam the UI with errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadOnly]);

  useEffect(() => {
    load();
    const interval = setInterval(() => load(), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [load]);

  useEffect(() => {
    if (!socket) return undefined;
    const onNew = () => load();
    socket.on('notification:new', onNew);
    return () => socket.off('notification:new', onNew);
  }, [socket, load]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Clicking a notification row navigates to its request — everything
  // else in this panel (the Unread toggle, Read All, and each row's
  // Delete button) must NOT trigger that navigation. Bug fix: those
  // controls now call e.stopPropagation() before doing anything else,
  // and none of them call navigate()/change the URL themselves — they
  // only call the API and update local state in place, so using them
  // never redirects the user away from whatever page they're on.
  const handleNotificationClick = async (notification) => {
    if (!notification.is_read) {
      try {
        await api.post(`/notifications/${notification.notification_id}/read`);
        setNotifications((prev) => prev.map((n) => (n.notification_id === notification.notification_id ? { ...n, is_read: true } : n)));
        setUnreadCount((prev) => Math.max(prev - 1, 0));
      } catch (err) {
        // non-fatal — still navigate even if marking-read failed
      }
    }
    setIsOpen(false);
    if (notification.request_id) {
      navigate(`/requests/${notification.request_id}`);
    }
  };

  const handleToggleMute = (e) => {
    e.stopPropagation();
    setSoundMuted(toggleNotificationSoundMuted());
  };

  const handleEnablePush = async (e) => {
    e.stopPropagation();
    setPushBusy(true);
    setPushMessage('');
    const result = await enablePushNotifications({ prompt: true });
    setPushPermission(getPushPermission());
    if (result.status === 'error') setPushMessage(result.message);
    setPushBusy(false);
  };

  const handleTestPush = async (e) => {
    e.stopPropagation();
    setPushBusy(true);
    setPushMessage('');
    try {
      await sendTestPush();
      setPushMessage('Test sent. It should appear in your system notifications in a few seconds.');
    } catch (err) {
      setPushMessage(err.response?.data?.message || 'Could not send a test notification.');
    } finally {
      setPushBusy(false);
    }
  };

  const renderPushRow = () => {
    if (pushPermission === 'unsupported') return null;

    let content;
    if (pushPermission === 'insecure') {
      content = (
        <span className="text-muted">
          Desktop notifications need a secure (https) address. Ask IT to serve Travel Desk over https.
        </span>
      );
    } else if (pushPermission === 'denied') {
      content = (
        <span className="text-muted">
          Desktop notifications are blocked. Click the lock icon in the address bar, set Notifications to Allow, then reload.
        </span>
      );
    } else if (pushPermission === 'granted' && pushOn) {
      content = (
        <>
          <span className="d-flex align-items-center gap-1 text-success">
            <BellRing size={13} /> Desktop notifications on
          </span>
          <button type="button" className="btn btn-sm btn-link p-0" onClick={handleTestPush} disabled={pushBusy}>
            Send test
          </button>
        </>
      );
    } else {
      content = (
        <>
          <span className="text-muted">Get alerts even when Travel Desk is closed.</span>
          <button type="button" className="btn btn-sm btn-primary py-0" onClick={handleEnablePush} disabled={pushBusy}>
            Turn on
          </button>
        </>
      );
    }

    return (
      <div className="px-2 pb-2 mb-1 border-bottom" style={{ fontSize: '0.75rem' }}>
        <div className="d-flex justify-content-between align-items-center gap-2">{content}</div>
        {pushMessage && <div className="text-muted mt-1">{pushMessage}</div>}
      </div>
    );
  };

  const handleToggleUnreadOnly = (e) => {
    e.stopPropagation();
    const next = !unreadOnly;
    setUnreadOnly(next);
    load(next);
  };

  const handleReadAll = async (e) => {
    e.stopPropagation();
    if (unreadCount === 0 || busy) return;
    setBusy(true);
    try {
      await api.post('/notifications/read-all');
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
    } catch (err) {
      // non-fatal — panel just stays as-is, no redirect either way
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (e, notification) => {
    e.stopPropagation();
    try {
      await api.delete(`/notifications/${notification.notification_id}`);
      setNotifications((prev) => prev.filter((n) => n.notification_id !== notification.notification_id));
      if (!notification.is_read) setUnreadCount((prev) => Math.max(prev - 1, 0));
    } catch (err) {
      // non-fatal — leave the row in place if the delete failed
    }
  };

  return (
    <div className="position-relative" ref={containerRef}>
      <button
        className="btn btn-outline-light btn-sm position-relative"
        aria-label="Notifications"
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <Bell size={16} />
        {unreadCount > 0 && (
          <span className="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          className="card shadow-sm position-absolute end-0 mt-2"
          style={{ width: '360px', maxHeight: '440px', overflowY: 'auto', zIndex: 20 }}
        >
          <div className="card-body p-2">
            <div className="d-flex justify-content-between align-items-center px-2 pt-1 mb-1">
              <h6 className="fw-semibold small text-muted mb-0">Notifications</h6>
              <button
                type="button"
                className="btn btn-sm btn-light p-1"
                title={soundMuted ? 'Unmute notification sound' : 'Mute notification sound'}
                onClick={handleToggleMute}
              >
                {soundMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </div>

            {renderPushRow()}

            <div className="d-flex justify-content-between align-items-center px-2 pb-2 border-bottom mb-1">
              <button
                type="button"
                className={`btn btn-sm ${unreadOnly ? 'btn-primary' : 'btn-outline-secondary'}`}
                onClick={handleToggleUnreadOnly}
              >
                Unread
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={handleReadAll}
                disabled={unreadCount === 0 || busy}
              >
                Read All
              </button>
            </div>

            {notifications.length === 0 ? (
              <p className="text-muted small text-center py-3 mb-0">
                {unreadOnly ? 'No unread notifications.' : 'No notifications yet.'}
              </p>
            ) : (
              <ul className="list-unstyled mb-0">
                {notifications.map((n) => (
                  <li key={n.notification_id} className="d-flex align-items-start gap-1 mb-1">
                    {/* This row navigates on click; the Delete button next
                        to it stops propagation so it never triggers that
                        navigation — no full-page redirect from either
                        action, both just call the API and update state. */}
                    <div
                      role="button"
                      tabIndex={0}
                      className={`btn btn-light flex-grow-1 text-start rounded py-2 ${n.is_read ? '' : 'border-start border-3 border-primary'}`}
                      onClick={() => handleNotificationClick(n)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleNotificationClick(n); }}
                    >
                      <div className="small">{n.message}</div>
                      <div className="text-muted" style={{ fontSize: '0.7rem' }}>{formatDateTime(n.created_at)}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-light text-danger"
                      title="Delete notification"
                      onClick={(e) => handleDelete(e, n)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;