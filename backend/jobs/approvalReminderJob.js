const cron = require('node-cron');
const { sql, connectDB } = require('../config/db');
const { formatDateTime } = require('../utils/dateFormat');
const { notify } = require('../utils/notificationService');
const { resolveHRAdminsForRequest } = require('../utils/hrRouting');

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
        SELECT tr.request_id, tr.requester_code, tr.approver_user_id, tr.current_step_since AS acted_at
        FROM tbl_travel_requests tr
        WHERE tr.status = 'Pending Manager' AND tr.current_step_since <= DATEADD(HOUR, -@staleHours, GETUTCDATE())
      `);

    let managerReminderCount = 0;
    for (const row of pendingManager.recordset) {
      if (!row.approver_user_id) continue;
      const message =
        `Reminder: request #${row.request_id} from ${row.requester_code} has been awaiting your ` +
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
        SELECT tr.request_id, tr.requester_code, tr.current_step_since AS acted_at
        FROM tbl_travel_requests tr
        WHERE tr.status = 'Pending HR' AND tr.current_step_since <= DATEADD(HOUR, -@staleHours, GETUTCDATE())
      `);

    let hrReminderCount = 0;
    for (const row of pendingHr.recordset) {
      // eslint-disable-next-line no-await-in-loop
      const resolution = await resolveHRAdminsForRequest(row.request_id);
      const notified = new Set();
      const message =
        `Reminder: request #${row.request_id} from ${row.requester_code} has been awaiting Admin / HR action ` +
        `since ${formatDateTime(row.acted_at)}.`;
      for (const service of resolution.services) {
        if (!service.assignedHRAdminUserId || notified.has(service.assignedHRAdminUserId)) continue;
        notified.add(service.assignedHRAdminUserId);
        // eslint-disable-next-line no-await-in-loop
        await notify(service.assignedHRAdminUserId, row.request_id, message, ['Email'], null, {
          template: 'approval_reminder_hr',
          vars: { requesterCode: row.requester_code, pendingSince: formatDateTime(row.acted_at), pendingHours: STALE_HOURS }
        });
      }
      if (notified.size > 0) hrReminderCount += 1;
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