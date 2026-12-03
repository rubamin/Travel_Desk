const { sql, connectDB } = require('../config/db');
const { getEmployeeProfileById } = require('./employeeProfile');
const { sendTemplatedEmail } = require('./emailTemplates');
const { sendPushToUser } = require('./webPush');

const { buildFrontendLink } = require('./appUrl');

// Set once, at server startup, by backend/server.js right after it
// creates the Socket.IO server (see attachSocketServer below). Kept
// as module-level state here — rather than a separate socket module —
// so notify() can emit without either file needing to import the
// other in a cycle. Stays null (and emits are skipped) for any
// process that never calls attachSocketServer, e.g. a one-off script
// or test run.
let io = null;

/**
 * Called once by backend/server.js after it creates the Socket.IO
 * server attached to the shared HTTP server. Every user connects into
 * a `user:<userId>` room (see server.js's io.on('connection', ...)) —
 * notify() emits into that same room below.
 */
function attachSocketServer(socketIoInstance) {
  io = socketIoInstance;
}

/**
 * Central NotificationService. Every status transition anywhere in the
 * app (submission, Manager/HR approve/reject, escalation, vendor
 * quotation sent/submitted/finalized, ticket uploaded/approved,
 * expense submitted, finance approved/rejected, settled, ...) should
 * call this instead of writing to tbl_notifications or calling the
 * mailer directly.
 *
 * This is now the ONLY notification call site in the codebase.
 * backend/utils/notifier.js was an empty, unimported stub and has
 * been deleted; backend/utils/notifications.js (recordNotifications /
 * sendNotificationEmail) was already deprecated in favor of this file
 * and unimported, and has also been deleted. mailer.js is kept purely
 * as the SMTP transport, reached through utils/emailTemplates (the
 * Main Admin's editable e-mail templates) — nothing else should call
 * it directly.
 *
 * @param {number} userId - tbl_employees.id of the recipient
 * @param {number|null} requestId - tbl_travel_requests.request_id this
 *   notification relates to (nullable for non-request-scoped events)
 * @param {string} message
 * @param {('InApp'|'Email')[]} channels - defaults to both
 * @param {import('mssql').Transaction} [tx] - pass an existing
 *   transaction to have the tbl_notifications INSERT(s) participate in
 *   it. The actual email send (if 'Email' is requested) always runs
 *   outside any transaction — there's no rolling back a sent email.
 *   The realtime socket emit (for 'InApp') is likewise skipped while
 *   inside a transaction, for the same reason: no point pushing a
 *   notification to someone's open tab for a row that might still get
 *   rolled back. The caller is expected to fire a follow-up notify()
 *   call after commit for the realtime push, same pattern already
 *   used for the Email side (see requestController.js:
 *   createTravelRequest).
 * @param {{template?: string, vars?: Object, cc?: string[]}} [email] - send this e-mail
 *   template instead of the general "Travel request notification" (the
 *   reminders use their own). name / message / requestId / requestUrl
 *   are filled in automatically. `cc`: addresses copied on the e-mail.
 */
async function notify(userId, requestId, message, channels = ['InApp', 'Email'], tx = null, email = null) {
  if (!userId || !message) return;

  // `new sql.Request(tx)` is fine — that's explicitly bound to the
  // caller's own transaction. Without a tx, this must go through the
  // shared pool (`pool.request()`) rather than the bare
  // `new sql.Request()` this used previously — see the fix note in
  // backend/config/db.js explaining why the implicit-global-pool
  // pattern causes ENOCONN/"No connection is specified for that
  // request" errors.
  const pool = tx ? null : await connectDB();

  for (const channel of channels) {
    if (channel !== 'InApp' && channel !== 'Email') continue; // matches CK_notifications_channel

    const request = tx ? new sql.Request(tx) : pool.request();
    request.input('userId', sql.Int, userId);
    request.input('requestId', sql.Int, requestId || null);
    request.input('message', sql.NVarChar, message);
    request.input('channel', sql.VarChar, channel);
    // eslint-disable-next-line no-await-in-loop
    const insertResult = await request.query(`
      INSERT INTO tbl_notifications (user_id, request_id, message, channel)
      OUTPUT INSERTED.notification_id, INSERTED.created_at
      VALUES (@userId, @requestId, @message, @channel)
    `);

    // Realtime push over Socket.IO, straight after the DB row exists —
    // 'InApp' only (an 'Email' row has nothing for an open tab to
    // render). Best-effort: no socket server attached yet, or nobody
    // from this user currently connected, are both normal, not errors.
    if (channel === 'InApp' && io && !tx) {
      const inserted = insertResult.recordset[0];
      io.to(`user:${userId}`).emit('notification:new', {
        notification_id: inserted.notification_id,
        request_id: requestId || null,
        message,
        channel,
        is_read: false,
        created_at: inserted.created_at
      });
    }

    // OS-level desktop notification via Web Push (see utils/webPush.js
    // and frontend/public/sw.js) — this is what reaches the person when
    // no Travel Desk tab is open. Same rule as the socket emit: skipped
    // inside a transaction. Fire-and-forget so a slow push service never
    // delays the API response.
    if (channel === 'InApp' && !tx) {
      const inserted = insertResult.recordset[0];
      sendPushToUser(userId, {
        body: message,
        requestId: requestId || null,
        notificationId: inserted.notification_id
      }).catch((error) => console.error('NotificationService: push send failed (non-fatal):', error));
    }
  }

  // The actual email send is deliberately best-effort and never throws
  // — the InApp row + the Email row in tbl_notifications are the
  // durable record; whether the SMTP round-trip succeeded is not.
  // Skipped entirely while inside a transaction (tx passed) — the
  // caller is expected to trigger the email after commit, same pattern
  // as the audit log (see requestController.js: createTravelRequest).
  if (channels.includes('Email') && !tx) {
    try {
      const profile = await getEmployeeProfileById(pool, userId);
      if (profile?.official_email) {
        // Every status-transition/reminder email in the app goes through
        // this one call site — see the module comment above. Its text is
        // the "Travel request notification" template the Main Admin can
        // edit (Email Templates); {{message}} is the event line.
        // email.cc: CC users of the Admin / HR mapping (hrRouting.notifyServiceTeams).
        const cc = [...new Set([].concat(email?.cc || []).filter(Boolean))]
          .filter((address) => address.toLowerCase() !== String(profile.official_email).toLowerCase());
        await sendTemplatedEmail(email?.template || 'workflow_notification', {
          to: profile.official_email,
          cc: cc.length ? cc : undefined,
          vars: {
            name: profile.employee_name,
            message,
            requestId: requestId || '',
            requestUrl: requestId ? buildFrontendLink(`/requests/${requestId}`) : '',
            ...(email?.vars || {})
          }
        });
      }
    } catch (error) {
      console.error('NotificationService: email send failed (non-fatal):', error);
    }
  }
}

/**
 * Vendors are never rows in tbl_employees (see
 * vendorAuthController.js — they only ever hold a scoped, signed
 * link/session token, not a login), so they can't go through notify()
 * above, which writes to tbl_notifications against an
 * employee/user_id FK (and so also never join a Socket.IO
 * `user:<userId>` room). This is the vendor-facing equivalent: an
 * email-only send, straight through mailer.js, for the BRD §9/§10
 * cases where the recipient is a vendor rather than an employee
 * (quotation-request links, and the finalized-quotation confirmation
 * — see hrVendorController.js / vendorAuthController.js).
 * The text is the editable template `template` (utils/emailTemplates).
 *
 * @param {{to: string, template: string, vars: Object}} params
 * @returns {Promise<{delivered: boolean, simulated: boolean}>}
 */
async function notifyVendorEmail({ to, template, vars }) {
  if (!to) return { delivered: false, simulated: true };
  try {
    return await sendTemplatedEmail(template, { to, vars });
  } catch (error) {
    console.error('NotificationService: vendor email send failed (non-fatal):', error);
    return { delivered: false, simulated: false };
  }
}

module.exports = { notify, notifyVendorEmail, attachSocketServer };