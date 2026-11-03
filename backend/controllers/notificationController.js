const { sql, connectDB } = require('../config/db');
const { getVapidPublicKey, saveSubscription, removeSubscription, sendPushToUser } = require('../utils/webPush');

/**
 * GET /api/notifications
 * Current user's notifications, unread first, most recent within each
 * group first. Query params: `limit` (default 20, max 100), and
 * `unreadOnly=true` to return only unread rows (used by the
 * notification panel's "Unread" filter toggle).
 */
const listNotifications = async (req, res) => {
  try {
    const pool = await connectDB();
    let limit = parseInt(req.query.limit, 10);
    if (!Number.isFinite(limit) || limit < 1) limit = 20;
    if (limit > 100) limit = 100;
    const unreadOnly = req.query.unreadOnly === 'true' || req.query.unreadOnly === '1';

    const request = pool.request();
    request.input('userId', sql.Int, req.user.userId);
    request.input('limit', sql.Int, limit);
    const result = await request.query(`
      SELECT TOP (@limit) notification_id, request_id, message, channel, is_read, created_at
      FROM tbl_notifications
      WHERE user_id = @userId AND channel = 'InApp' ${unreadOnly ? 'AND is_read = 0' : ''}
      ORDER BY is_read ASC, created_at DESC
    `);

    const unreadCountResult = await pool.request().input('userId', sql.Int, req.user.userId).query(`
      SELECT COUNT(*) AS unreadCount FROM tbl_notifications WHERE user_id = @userId AND channel = 'InApp' AND is_read = 0
    `);

    return res.status(200).json({ rows: result.recordset, unreadCount: unreadCountResult.recordset[0].unreadCount });
  } catch (error) {
    console.error('Failed to list notifications:', error);
    return res.status(500).json({ message: 'Server error while listing notifications.' });
  }
};

/**
 * POST /api/notifications/:id/read
 */
const markNotificationRead = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const result = await pool.request()
      .input('id', sql.Int, id)
      .input('userId', sql.Int, req.user.userId)
      .query(`
        UPDATE tbl_notifications SET is_read = 1
        OUTPUT INSERTED.notification_id
        WHERE notification_id = @id AND user_id = @userId
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Notification not found.' });
    }

    return res.status(200).json({ message: 'Marked as read.' });
  } catch (error) {
    console.error('Failed to mark notification read:', error);
    return res.status(500).json({ message: 'Server error while updating the notification.' });
  }
};

/**
 * POST /api/notifications/read-all
 * Marks every one of the current user's unread InApp notifications as
 * read in one call — backs the notification panel's "Read All" button.
 */
const markAllNotificationsRead = async (req, res) => {
  try {
    const pool = await connectDB();
    const result = await pool.request()
      .input('userId', sql.Int, req.user.userId)
      .query(`
        UPDATE tbl_notifications SET is_read = 1
        OUTPUT INSERTED.notification_id
        WHERE user_id = @userId AND channel = 'InApp' AND is_read = 0
      `);

    return res.status(200).json({ message: 'All notifications marked as read.', updatedCount: result.recordset.length });
  } catch (error) {
    console.error('Failed to mark all notifications read:', error);
    return res.status(500).json({ message: 'Server error while updating notifications.' });
  }
};

/**
 * DELETE /api/notifications/:id
 * Removes a single notification belonging to the current user — backs
 * the notification panel's per-row "Delete" action.
 */
const deleteNotification = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const result = await pool.request()
      .input('id', sql.Int, id)
      .input('userId', sql.Int, req.user.userId)
      .query(`
        DELETE FROM tbl_notifications
        OUTPUT DELETED.notification_id
        WHERE notification_id = @id AND user_id = @userId
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Notification not found.' });
    }

    return res.status(200).json({ message: 'Notification deleted.' });
  } catch (error) {
    console.error('Failed to delete notification:', error);
    return res.status(500).json({ message: 'Server error while deleting the notification.' });
  }
};

/**
 * GET /api/notifications/push/public-key
 * VAPID public key the browser needs to create a push subscription.
 */
const getPushPublicKey = async (req, res) => {
  const publicKey = getVapidPublicKey();
  if (!publicKey) {
    return res.status(503).json({ message: 'Desktop notifications are not configured on the server.' });
  }
  return res.status(200).json({ publicKey });
};

/**
 * POST /api/notifications/push/subscribe
 * Body: { subscription: PushSubscription.toJSON() }
 */
const subscribePush = async (req, res) => {
  const subscription = req.body?.subscription;
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    return res.status(400).json({ message: 'A valid push subscription is required.' });
  }
  if (subscription.endpoint.length > 800) {
    return res.status(400).json({ message: 'Push subscription endpoint is too long.' });
  }

  try {
    await saveSubscription(req.user.userId, subscription, req.headers['user-agent']);
    return res.status(200).json({ message: 'Desktop notifications turned on.' });
  } catch (error) {
    console.error('Failed to save push subscription:', error);
    return res.status(500).json({ message: 'Server error while turning on desktop notifications.' });
  }
};

/**
 * POST /api/notifications/push/unsubscribe
 * Body: { endpoint }
 */
const unsubscribePush = async (req, res) => {
  const endpoint = req.body?.endpoint;
  if (!endpoint) {
    return res.status(400).json({ message: 'endpoint is required.' });
  }

  try {
    await removeSubscription(endpoint, req.user.userId);
    return res.status(200).json({ message: 'Desktop notifications turned off for this browser.' });
  } catch (error) {
    console.error('Failed to remove push subscription:', error);
    return res.status(500).json({ message: 'Server error while turning off desktop notifications.' });
  }
};

/**
 * POST /api/notifications/push/test
 * Sends a test desktop notification to every browser the current user
 * has enabled — shown even while a Travel Desk tab is focused.
 */
const sendTestPush = async (req, res) => {
  try {
    const delivered = await sendPushToUser(req.user.userId, {
      body: 'Desktop notifications are working. You will get these even when Travel Desk is closed.',
      url: '/',
      force: true
    });
    if (delivered === 0) {
      return res.status(404).json({ message: 'No browser has desktop notifications turned on for your account.' });
    }
    return res.status(200).json({ message: `Test notification sent to ${delivered} browser(s).`, delivered });
  } catch (error) {
    console.error('Failed to send test push:', error);
    return res.status(500).json({ message: 'Server error while sending the test notification.' });
  }
};

module.exports = {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  getPushPublicKey,
  subscribePush,
  unsubscribePush,
  sendTestPush
};
