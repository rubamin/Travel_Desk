const cron = require('node-cron');
const { sql, connectDB } = require('../config/db');
const { formatDateTime } = require('../utils/dateFormat');
const { notify } = require('../utils/notificationService');

// Configurable via env vars — not hardcoded. Defaults: remind travelers
// whose next leg departs 24-48 hours from now, checked once daily.
// (REMINDER_LEAD_HOURS_MIN / _MAX / REMINDER_CRON_SCHEDULE — read in
// utils/reminderSchedule.js, which the Email Templates screen also uses.)
const { tripReminderSettings } = require('../utils/reminderSchedule');

const { leadHoursMin: LEAD_HOURS_MIN, leadHoursMax: LEAD_HOURS_MAX, cron: CRON_SCHEDULE } = tripReminderSettings(); // 24-48h, 8am daily

/**
 * Finds every ticket whose request has a journey leg departing within
 * the configured lead-time window and hasn't already had a reminder
 * sent (tbl_tickets.reminder_sent_at), notifies the traveler (InApp +
 * Email via the central notify()), and marks the ticket as reminded so
 * the next daily run doesn't send it again.
 */
async function runFlightReminderJob() {
  try {
    const pool = await connectDB();
    const result = await pool.request()
      .input('leadMin', sql.Int, LEAD_HOURS_MIN)
      .input('leadMax', sql.Int, LEAD_HOURS_MAX)
      .query(`
        SELECT
          t.ticket_id, t.request_id, t.pnr_booking_id,
          tr.requester_code, tr.target_employee_code,
          j.from_city, j.to_city, j.departure_datetime
        FROM tbl_tickets t
        INNER JOIN tbl_travel_requests tr ON tr.request_id = t.request_id
        INNER JOIN tbl_travel_request_journey j ON j.request_id = t.request_id
        WHERE t.reminder_sent_at IS NULL
          AND j.departure_datetime BETWEEN DATEADD(HOUR, @leadMin, GETUTCDATE()) AND DATEADD(HOUR, @leadMax, GETUTCDATE())
        ORDER BY j.departure_datetime ASC
      `);

    let sentCount = 0;

    for (const row of result.recordset) {
      const travelerCode = row.target_employee_code || row.requester_code;
      // eslint-disable-next-line no-await-in-loop
      const travelerLookup = await pool.request().input('code', sql.VarChar, travelerCode).query(
        'SELECT id FROM tbl_employees WHERE employee_code = @code'
      );

      if (travelerLookup.recordset.length > 0) {
        const message =
          `Reminder: your trip from ${row.from_city} to ${row.to_city} departs at ` +
          `${formatDateTime(row.departure_datetime)}. ` +
          `PNR/Booking ID: ${row.pnr_booking_id || 'N/A'}.`;
        // eslint-disable-next-line no-await-in-loop
        await notify(travelerLookup.recordset[0].id, row.request_id, message, undefined, null, {
          template: 'trip_reminder',
          vars: {
            fromCity: row.from_city,
            toCity: row.to_city,
            departure: formatDateTime(row.departure_datetime),
            pnr: row.pnr_booking_id || 'N/A'
          }
        });
        sentCount += 1;
      }

      // Mark reminded regardless of whether a matching employee row was
      // found — either way, this ticket shouldn't be picked up again.
      // eslint-disable-next-line no-await-in-loop
      await pool.request().input('ticketId', sql.Int, row.ticket_id).query(
        'UPDATE tbl_tickets SET reminder_sent_at = GETUTCDATE() WHERE ticket_id = @ticketId'
      );
    }

    if (result.recordset.length > 0) {
      console.log(`[flightReminderJob] Sent ${sentCount} departure reminder(s) out of ${result.recordset.length} candidate ticket(s).`);
    }
  } catch (error) {
    console.error('[flightReminderJob] Failed to run:', error);
  }
  // NOTE: intentionally does not call sql.close() — this job shares the
  // one global connection pool with every web request (see
  // backend/config/db.js). Closing it here would break any request
  // in flight when this cron job happens to fire.
}

/**
 * Registers the daily cron schedule. Call once at server startup.
 */
function startFlightReminderJob() {
  cron.schedule(CRON_SCHEDULE, runFlightReminderJob);
  console.log(`[flightReminderJob] Scheduled ("${CRON_SCHEDULE}"), lead window ${LEAD_HOURS_MIN}-${LEAD_HOURS_MAX}h before departure.`);
}

module.exports = { startFlightReminderJob, runFlightReminderJob };