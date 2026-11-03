/**
 * App-wide date display format: dd/mm/yyyy, time shown separately as
 * hh:mm AM/PM — always India time (Asia/Kolkata, UTC+05:30), whatever
 * time zone the server runs in. Used for e-mails, notifications and
 * reminder messages. Mirrors frontend/src/utils/dateFormat.js.
 *
 * Moments come from SQL Server as UTC (config/db.js: useUTC). A string
 * without a zone ("2026-11-05T07:00") is a form value — already IST.
 */
const pad = (n) => String(n).padStart(2, '0');
const IST_OFFSET_MS = 330 * 60000;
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

function formatDate(value) {
  const d = toDate(value);
  if (!d) return '';
  const p = istParts(d);
  return `${pad(p.day)}/${pad(p.month)}/${p.year}`;
}

function formatTime(value) {
  const d = toDate(value);
  if (!d) return '';
  const { hours, minutes } = istParts(d);
  return `${pad(hours % 12 || 12)}:${pad(minutes)} ${hours < 12 ? 'AM' : 'PM'}`;
}

function formatDateTime(value) {
  const d = toDate(value);
  return d ? `${formatDate(d)}, ${formatTime(d)}` : '';
}

module.exports = { formatDate, formatTime, formatDateTime };
