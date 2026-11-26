/**
 * Mobile numbers are stored as exactly 10 digits (tbl_vendors.mobile_number
 * is VARCHAR(10)). People often type them with a +91 / 0 prefix, spaces
 * or dashes — strip those instead of letting SQL Server reject the
 * insert with "String or binary data would be truncated".
 *
 * With `{ optional: true }` a blank value is allowed and comes back as
 * `{ value: null }` (e.g. an employee's mobile number is not mandatory);
 * a value of only zeros ("0") counts as blank too.
 *
 * @returns {{ value?: string|null, error?: string }}
 */
function normalizeMobile(raw, label = 'Mobile number', { optional = false } = {}) {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);

  // Optional numbers: only zeros ("0", "00", "0000000000" - often typed in
  // Excel for "no number") counts as blank.
  if (optional && /^0+$/.test(digits)) digits = '';
  if (!digits) return optional ? { value: null } : { error: `${label} is required.` };
  if (digits.length !== 10) {
    return { error: `${label} must be exactly 10 digits (you entered ${digits.length}).` };
  }
  return { value: digits };
}

module.exports = { normalizeMobile };
