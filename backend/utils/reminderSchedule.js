// ==========================================================
// When the reminder e-mails go out (backend/.env, with defaults).
// Read by the reminder jobs AND the Email Templates screen, so the
// screen always shows the schedule the server really uses.
// Read on every call: backend/.env is loaded after some modules.
// ==========================================================

function approvalReminderSettings() {
  return {
    cron: process.env.APPROVAL_REMINDER_CRON_SCHEDULE || '0 8 * * *',
    staleHours: Number(process.env.APPROVAL_REMINDER_STALE_HOURS) || 48
  };
}

function tripReminderSettings() {
  return {
    cron: process.env.REMINDER_CRON_SCHEDULE || '0 8 * * *',
    leadHoursMin: Number(process.env.REMINDER_LEAD_HOURS_MIN) || 24,
    leadHoursMax: Number(process.env.REMINDER_LEAD_HOURS_MAX) || 48
  };
}

const pad = (n) => String(n).padStart(2, '0');

/** "0 8 * * *" -> "every day at 08:00 (IST)"; anything else -> the cron text. */
function describeCron(cron) {
  const daily = /^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*$/.exec(String(cron).trim());
  if (daily) return `every day at ${pad(daily[2])}:${pad(daily[1])} (IST)`;
  const multi = /^(\d{1,2})\s+([\d,]+)\s+\*\s+\*\s+\*$/.exec(String(cron).trim());
  if (multi) return `every day at ${multi[2].split(',').map((h) => `${pad(h)}:${pad(multi[1])}`).join(', ')} (IST)`;
  return `on the schedule "${cron}"`;
}

module.exports = { approvalReminderSettings, tripReminderSettings, describeCron };
