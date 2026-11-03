const fs = require('fs');
const path = require('path');
const { sql, connectDB } = require('../config/db');

/**
 * Web Push (OS-level desktop notifications) — the piece that makes a
 * Travel Desk notification pop up in the Windows/macOS notification
 * area even when no Travel Desk tab is open, the same way Claude.ai,
 * Gmail or WhatsApp Web do it.
 *
 * How it fits with the rest of the notification system:
 *   notificationService.notify()
 *     -> INSERT tbl_notifications            (durable record)
 *     -> Socket.IO 'notification:new'        (open tabs: toast + chime)
 *     -> sendPushToUser() in this file       (browser push service ->
 *                                             frontend/public/sw.js ->
 *                                             OS notification)
 *
 * VAPID keys: read from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY in .env.
 * If they're not set, a key pair is generated ONCE and saved to
 * backend/.vapid-keys.json so it survives restarts — the keys must
 * never change casually, because every browser subscription is bound
 * to the public key it was created with.
 */

let webpush = null;
try {
  // eslint-disable-next-line global-require
  webpush = require('web-push');
} catch (error) {
  console.warn('[web-push] Package not installed — run `npm install` in backend/. Desktop push notifications are disabled until then.');
}

const KEYS_FILE = path.join(__dirname, '..', '.vapid-keys.json');
const PUSH_TTL_SECONDS = 24 * 60 * 60; // push service keeps it 24h if the browser is offline/closed

let configured = false;
let vapidPublicKey = null;

function loadOrCreateVapidKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }

  try {
    if (fs.existsSync(KEYS_FILE)) {
      const stored = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8'));
      if (stored.publicKey && stored.privateKey) return stored;
    }
  } catch (error) {
    console.error('[web-push] Could not read .vapid-keys.json:', error.message);
  }

  const generated = webpush.generateVAPIDKeys();
  try {
    fs.writeFileSync(KEYS_FILE, JSON.stringify(generated, null, 2));
    console.log(`[web-push] Generated new VAPID keys and saved them to ${KEYS_FILE}. Copy them into .env (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) for production.`);
  } catch (error) {
    console.error('[web-push] Generated VAPID keys but could not save them — they will change on restart:', error.message);
  }
  return generated;
}

function ensureConfigured() {
  if (configured) return true;
  if (!webpush) return false;

  try {
    const keys = loadOrCreateVapidKeys();
    // Must be a mailto: or https: URL — push services use it to contact
    // the sender if something goes wrong.
    const subject = process.env.VAPID_SUBJECT
      || `mailto:${process.env.SMTP_FROM || 'admin@traveldesk.local'}`;
    webpush.setVapidDetails(subject, keys.publicKey, keys.privateKey);
    vapidPublicKey = keys.publicKey;
    configured = true;
  } catch (error) {
    console.error('[web-push] VAPID configuration failed:', error.message);
  }
  return configured;
}

function getVapidPublicKey() {
  return ensureConfigured() ? vapidPublicKey : null;
}

/**
 * Saves (or re-assigns) a browser's push subscription to a user. Keyed
 * by endpoint: the same browser logging in as a different employee
 * just moves its subscription over to that employee.
 */
async function saveSubscription(userId, subscription, userAgent) {
  const pool = await connectDB();
  await pool.request()
    .input('userId', sql.Int, userId)
    .input('endpoint', sql.VarChar(800), subscription.endpoint)
    .input('p256dh', sql.VarChar(255), subscription.keys.p256dh)
    .input('auth', sql.VarChar(100), subscription.keys.auth)
    .input('userAgent', sql.NVarChar(400), (userAgent || '').slice(0, 400))
    .query(`
      MERGE tbl_push_subscriptions AS target
      USING (SELECT @endpoint AS endpoint) AS source
        ON target.endpoint = source.endpoint
      WHEN MATCHED THEN
        UPDATE SET user_id = @userId, p256dh = @p256dh, auth = @auth,
                   user_agent = @userAgent, updated_at = GETUTCDATE()
      WHEN NOT MATCHED THEN
        INSERT (user_id, endpoint, p256dh, auth, user_agent)
        VALUES (@userId, @endpoint, @p256dh, @auth, @userAgent);
    `);
}

async function removeSubscription(endpoint, userId = null) {
  const pool = await connectDB();
  const request = pool.request().input('endpoint', sql.VarChar(800), endpoint);
  let where = 'endpoint = @endpoint';
  if (userId) {
    request.input('userId', sql.Int, userId);
    where += ' AND user_id = @userId';
  }
  await request.query(`DELETE FROM tbl_push_subscriptions WHERE ${where}`);
}

/**
 * Sends one push message to every browser/device the user has enabled
 * desktop notifications on. Best-effort and never throws. Dead
 * subscriptions (browser data cleared, permission revoked, keys
 * rotated) come back as 404/410 and are pruned automatically.
 *
 * @param {number} userId
 * @param {{title?: string, body: string, url?: string, requestId?: number|null,
 *          notificationId?: number|null, force?: boolean}} payload
 *   force: show the OS notification even if a Travel Desk tab is
 *   focused (used by the "Send test" button).
 * @returns {Promise<number>} how many devices accepted the push
 */
async function sendPushToUser(userId, payload) {
  if (!userId || !ensureConfigured()) return 0;

  let subscriptions = [];
  try {
    const pool = await connectDB();
    const result = await pool.request()
      .input('userId', sql.Int, userId)
      .query('SELECT endpoint, p256dh, auth FROM tbl_push_subscriptions WHERE user_id = @userId');
    subscriptions = result.recordset;
  } catch (error) {
    // Most likely the table doesn't exist yet (018 script not run).
    console.error('[web-push] Could not load subscriptions (non-fatal):', error.message);
    return 0;
  }

  const body = JSON.stringify({
    title: payload.title || 'Travel Desk',
    body: payload.body,
    url: payload.url || (payload.requestId ? `/requests/${payload.requestId}` : '/'),
    requestId: payload.requestId || null,
    notificationId: payload.notificationId || null,
    force: Boolean(payload.force),
    sentAt: new Date().toISOString()
  });

  let delivered = 0;
  await Promise.all(subscriptions.map(async (row) => {
    const subscription = { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } };
    try {
      await webpush.sendNotification(subscription, body, { TTL: PUSH_TTL_SECONDS, urgency: 'high' });
      delivered += 1;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410 || error.statusCode === 403) {
        await removeSubscription(row.endpoint).catch(() => {});
      } else {
        console.error(`[web-push] Send failed for user ${userId} (non-fatal):`, error.statusCode || '', error.body || error.message);
      }
    }
  }));

  return delivered;
}

module.exports = {
  getVapidPublicKey,
  saveSubscription,
  removeSubscription,
  sendPushToUser
};
