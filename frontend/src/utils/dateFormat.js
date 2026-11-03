/**
 * App-wide date format: dd/mm/yyyy everywhere, with time shown
 * separately as hh:mm AM/PM — ALWAYS in India time (Asia/Kolkata,
 * UTC+05:30), whatever time zone the viewer's computer is set to.
 * Every page should display dates through these helpers instead of
 * toLocaleString().
 *
 * The API sends moments as UTC ISO strings ("2026-11-05T01:30:00.000Z"
 * = 07:00 IST). Form values without a zone ("2026-11-05T07:00") are
 * already India time.
 */
const pad = (n) => String(n).padStart(2, '0');
const IST_OFFSET_MS = 330 * 60000;

// A pure date from SQL DATE columns arrives as "2026-10-12" or
// "2026-10-12T00:00:00.000Z" — read the parts directly so it never
// shifts a day because of the time zone.
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})(T00:00:00(\.000)?Z?)?$/;
// "2026-11-05T07:00" / "2026-11-05T07:00:00" — no Z / offset = IST wall clock.
const NAIVE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = String(value);
  const d = new Date(NAIVE_RE.test(text) ? `${text.length === 16 ? `${text}:00` : text}+05:30` : text);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Calendar parts of a moment as seen in India. */
function istParts(d) {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(), month: ist.getUTCMonth() + 1, day: ist.getUTCDate(),
    hours: ist.getUTCHours(), minutes: ist.getUTCMinutes()
  };
}

/** 12/10/2026 */
export function formatDate(value, fallback = '—') {
  if (typeof value === 'string') {
    const m = value.match(DATE_ONLY_RE);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  }
  const d = toDate(value);
  if (!d) return fallback;
  const p = istParts(d);
  return `${pad(p.day)}/${pad(p.month)}/${p.year}`;
}

/** 10:30 AM (IST) */
export function formatTime(value, fallback = '—') {
  const d = toDate(value);
  if (!d) return fallback;
  const { hours, minutes } = istParts(d);
  return `${pad(hours % 12 || 12)}:${pad(minutes)} ${hours < 12 ? 'AM' : 'PM'}`;
}

/** 12/10/2026, 10:30 AM (IST) */
export function formatDateTime(value, fallback = '—') {
  const d = toDate(value);
  return d ? `${formatDate(d)}, ${formatTime(d)}` : fallback;
}

/** Today's date in India as 'YYYY-MM-DD'. */
export function todayIso() {
  const p = istParts(new Date());
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

// ---- Conversions used by the date/time inputs ----------------------

/** 'YYYY-MM-DD' -> 'dd/mm/yyyy' (for showing an ISO value in a text box) */
export function isoDateToDisplay(iso) {
  const m = (iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** 'dd/mm/yyyy' -> 'YYYY-MM-DD', or '' if it isn't a real calendar date */
export function displayDateToIso(text) {
  const m = (text || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return '';
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (year < 1900 || month < 1 || month > 12 || day < 1) return '';
  const lastDay = new Date(year, month, 0).getDate();
  if (day > lastDay) return '';
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/**
 * Anything the API returns (full ISO timestamp) -> the
 * 'YYYY-MM-DDTHH:mm' India-time value the booking forms keep in state.
 */
export function toLocalDateTimeValue(value) {
  const d = toDate(value);
  if (!d) return '';
  const p = istParts(d);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hours)}:${pad(p.minutes)}`;
}

/** Same as above for date-only fields -> 'YYYY-MM-DD' */
export function toIsoDateValue(value) {
  if (typeof value === 'string') {
    const m = value.match(DATE_ONLY_RE);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  const d = toDate(value);
  if (!d) return '';
  const p = istParts(d);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}
