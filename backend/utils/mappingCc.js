/**
 * CC e-mail(s) on the Admin / HR mapping (database/scripts/032).
 *
 * A mapping row (Service + Profit Center -> Responsible Person) can carry
 * one or more CC addresses, e.g. "admin@rubamin.com" or a back-up
 * colleague. They are copied on every e-mail the mapped person gets for a
 * request routed through that mapping (utils/notificationService.js).
 */

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const CC_MAX_LENGTH = 500;

/** "a@x.com; b@y.com , a@x.com" -> ['a@x.com', 'b@y.com'] (lower-cased, de-duplicated). */
function splitCcEmails(value) {
  const seen = new Set();
  return String(value || '')
    .split(/[,;\s]+/)
    .map((v) => v.trim().toLowerCase())
    .filter((v) => v && !seen.has(v) && seen.add(v));
}

/**
 * Validates + normalizes what the Mapping form sent.
 * @returns {{ value: string|null, error?: string }}
 */
function normalizeCcEmails(value) {
  const list = splitCcEmails(value);
  if (list.length === 0) return { value: null };
  const bad = list.filter((e) => !EMAIL_RE.test(e));
  if (bad.length) return { value: null, error: `Invalid CC e-mail: ${bad.join(', ')}` };
  const joined = list.join(', ');
  if (joined.length > CC_MAX_LENGTH) return { value: null, error: `CC e-mails are too long (max ${CC_MAX_LENGTH} characters).` };
  return { value: joined };
}

// cc_email only exists once 032 has been run. "Yes" is cached for the
// process; "no" is re-checked each time, so running 032 needs no restart.
// Until then routing simply works without CC.
let ccColumnKnown = false;
async function ccColumnExists(pool) {
  if (ccColumnKnown) return true;
  const result = await pool.request()
    .query("SELECT COL_LENGTH('tbl_hr_admin_service_mapping', 'cc_email') AS len");
  ccColumnKnown = result.recordset[0].len !== null;
  return ccColumnKnown;
}

const CC_MIGRATION_MESSAGE = 'Run database/scripts/032_mapping_cc_email.sql first (adds the CC e-mail column).';

module.exports = { splitCcEmails, normalizeCcEmails, ccColumnExists, CC_MIGRATION_MESSAGE };
