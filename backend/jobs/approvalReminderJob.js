const cron = require('node-cron');
const { sql, connectDB } = require('../config/db');
const { formatDateTime } = require('../utils/dateFormat');
const { notify } = require('../utils/notificationService');
const { notifyServiceTeams } = require('../utils/hrRouting');

// Configurable via env vars — not hardcoded. Defaults: remind once a
// request has sat at 'Pending Manager' or 'Pending HR' with no action for
// more than 48 hours, checked once daily. Because the job itself only
// runs once/day, a request that's still overdue tomorrow simply gets
// reminded again tomorrow — unlike flightReminderJob's one-shot
// ticket reminder, no "already reminded" tracking column is needed.
// (APPROVAL_REMINDER_STALE_HOURS / APPROVAL_REMINDER_CRON_SCHEDULE — read in
// utils/reminderSchedule.js, which the Email Templates screen also uses.)
const { approvalReminderSettings } = require('../utils/reminderSchedule');

const { staleHours: STALE_HOURS, cron: CRON_SCHEDULE } = approvalReminderSettings(); // 48h, 8am daily

/**
 * Reminds the pending approver on any request stuck at 'Pending Manager'
 * or 'Pending HR' for more than STALE_HOURS.
 *
 * "How long has it been pending" is tbl_travel_requests.current_step_since,
 * set whenever the approval workflow opens a step (see
 * utils/approvalWorkflow.js: activateNextStep).
 */
async function runApprovalReminderJob() {
  try {
    const pool = await connectDB();

    const pendingManager = await pool.request()
      .input('staleHours', sql.Int, STALE_HOURS)
      .query(`
        -- One workflow per service (database/scripts/047): each service's open step.
        SELECT tr.request_id, tr.requester_code, st.approver_user_id, st.current_step_since AS acted_at, st.service_type
        FROM tbl_request_service_tracks st
        INNER JOIN tbl_travel_requests tr ON tr.request_id = st.request_id
        WHERE st.track_status = 'Pending Manager' AND st.current_step_since <= DATEADD(HOUR, -@staleHours, GETUTCDATE())
      `);

    let managerReminderCount = 0;
    for (const row of pendingManager.recordset) {
      if (!row.approver_user_id) continue;
      const message =
        `Reminder: request #${row.request_id} (${row.service_type}) from ${row.requester_code} has been awaiting your ` +
        `approval since ${formatDateTime(row.acted_at)}.`;
      // eslint-disable-next-line no-await-in-loop
      await notify(row.approver_user_id, row.request_id, message, ['Email'], null, {
        template: 'approval_reminder_approver',
        vars: { requesterCode: row.requester_code, pendingSince: formatDateTime(row.acted_at), pendingHours: STALE_HOURS }
      });
      managerReminderCount += 1;
    }

    const pendingHr = await pool.request()
      .input('staleHours', sql.Int, STALE_HOURS)
      .query(`
        SELECT tr.request_id, tr.requester_code, st.current_step_since AS acted_at, st.service_type
        FROM tbl_request_service_tracks st
        INNER JOIN tbl_travel_requests tr ON tr.request_id = st.request_id
        WHERE st.track_status = 'Pending HR' AND st.current_step_since <= DATEADD(HOUR, -@staleHours, GETUTCDATE())
      `);

    let hrReminderCount = 0;
    for (const row of pendingHr.recordset) {
      // eslint-disable-next-line no-await-in-loop
      const message =
        `Reminder: request #${row.request_id} (${row.service_type}) from ${row.requester_code} has been awaiting Admin / HR action ` +
        `since ${formatDateTime(row.acted_at)}.`;
      // Every Responsible Person of the mapping(s); CC users are CC'd on the e-mail.
      // eslint-disable-next-line no-await-in-loop
      const notified = await notifyServiceTeams(row.request_id, message, {
        channels: ['Email'],
        services: [row.service_type],
        email: {
          template: 'approval_reminder_hr',
          vars: { requesterCode: row.requester_code, pendingSince: formatDateTime(row.acted_at), pendingHours: STALE_HOURS }
        }
      });
      if (notified.length > 0) hrReminderCount += 1;
    }

    if (pendingManager.recordset.length > 0 || pendingHr.recordset.length > 0) {
      console.log(
        `[approvalReminderJob] Sent ${managerReminderCount} Reporting Manager reminder(s) and ${hrReminderCount} HR reminder(s) ` +
        `for requests pending > ${STALE_HOURS}h.`
      );
    }
  } catch (error) {
    console.error('[approvalReminderJob] Failed to run:', error);
  }
  // NOTE: intentionally does not close the pool — this job shares the
  // one global connection pool with every web request (see
  // backend/config/db.js).
}

/**
 * Registers the daily cron schedule. Call once at server startup.
 */
function startApprovalReminderJob() {
  cron.schedule(CRON_SCHEDULE, runApprovalReminderJob);
  console.log(`[approvalReminderJob] Scheduled ("${CRON_SCHEDULE}"), reminding on requests pending > ${STALE_HOURS}h.`);
}

module.exports = { startApprovalReminderJob, runApprovalReminderJob };