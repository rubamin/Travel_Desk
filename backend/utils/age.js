/**
 * Date of Birth -> Age.
 *
 * The DOB itself is admin-only data (Main Admin enters / edits it in
 * Employee Master and is the only one who ever sees it). Everywhere
 * else the app only sends the AGE, computed on the server from the DOB
 * as of today's date in India.
 */

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_RE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;

function isRealDate(y, m, d) {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * Accepts 'YYYY-MM-DD', 'dd/mm/yyyy' (or dd-mm-yyyy / dd.mm.yyyy) or an
 * Excel date serial number. Blank -> { value: null }.
 * @returns {{ value: string|null, error?: string }}
 */
function parseDateOfBirth(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return { value: null };
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    raw = `${raw.getFullYear()}-${pad(raw.getMonth() + 1)}-${pad(raw.getDate())}`;
  }
  const text = String(raw).trim();
  let y; let m; let d;
  let match = text.match(ISO_RE);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = text.match(DMY_RE))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if (/^\d{4,6}(\.\d+)?$/.test(text)) {
    // Excel serial (days since 1899-12-30).
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(text)) * 86400000);
    [y, m, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
  } else {
    return { value: null, error: `Date of Birth "${text}" is not a valid date (use dd/mm/yyyy).` };
  }
  if (!isRealDate(y, m, d)) return { value: null, error: `Date of Birth "${text}" is not a real calendar date.` };
  const pad = (n) => String(n).padStart(2, '0');
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const age = ageFromDob(iso);
  if (age === null || age < 14 || age > 100) {
    return { value: null, error: `Date of Birth "${text}" gives an age of ${age} — please check it.` };
  }
  return { value: iso };
}

/** Today's date in India as 'YYYY-MM-DD'. */
function todayInIndia() {
  const ist = new Date(Date.now() + 330 * 60000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`;
}

/** Completed years between the DOB and today (India). */
function ageFromDob(dob) {
  if (!dob) return null;
  let iso = dob;
  if (dob instanceof Date) {
    // DATE column -> UTC midnight of that day.
    const pad = (n) => String(n).padStart(2, '0');
    iso = `${dob.getUTCFullYear()}-${pad(dob.getUTCMonth() + 1)}-${pad(dob.getUTCDate())}`;
  }
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const [ty, tm, td] = todayInIndia().split('-').map(Number);
  const [by, bm, bd] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age;
}

/**
 * SQL expression for the age of a DATE column, as of today in India.
 * Use it in SELECTs instead of ever returning the DOB itself.
 */
function ageSql(column) {
  const today = 'CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE)';
  return `CASE WHEN ${column} IS NULL THEN NULL ELSE
    DATEDIFF(YEAR, ${column}, ${today})
    - CASE WHEN DATEADD(YEAR, DATEDIFF(YEAR, ${column}, ${today}), ${column}) > ${today} THEN 1 ELSE 0 END END`;
}

module.exports = { parseDateOfBirth, ageFromDob, ageSql, todayInIndia };
