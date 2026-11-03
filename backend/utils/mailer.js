// ==========================================================
// Minimal mail helper. If SMTP_* env vars are configured it sends a real
// email via nodemailer; otherwise it falls back to logging the message to
// the console so local/dev flows still work without an SMTP server.
// MAIL_DEV_LOG=true always logs instead of sending (local testing only).
// Emails sent with `required: true` (account and password emails) never
// fall back silently: they throw when SMTP isn't configured.
// ==========================================================
let nodemailer;
try {
  // eslint-disable-next-line global-require
  nodemailer = require('nodemailer');
} catch (err) {
  nodemailer = null;
}

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

// Account emails are sent while a database transaction is open, so a
// stuck SMTP server must fail quickly instead of holding it for minutes.
const SMTP_TIMEOUTS_MS = Object.freeze({ connection: 20000, greeting: 20000, socket: 30000 });

const SMTP_NOT_CONFIGURED_MESSAGE =
  'Email is not configured on the server: set SMTP_HOST, SMTP_USER and SMTP_PASS in backend/.env';

function isDevLogEnabled() {
  return process.env.MAIL_DEV_LOG === 'true';
}

function logEmail({ to, subject, html, text }, reason) {
  console.log(`--- [mailer] ${reason}, logging email instead ---`);
  console.log(`To: ${to}`);
  console.log(`Subject: ${subject}`);
  console.log(text || html);
  console.log('------------------------------------------------------------');
  return { delivered: false, simulated: true };
}

function getTransport() {
  if (!nodemailer || !isSmtpConfigured()) return null;

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    connectionTimeout: SMTP_TIMEOUTS_MS.connection,
    greetingTimeout: SMTP_TIMEOUTS_MS.greeting,
    socketTimeout: SMTP_TIMEOUTS_MS.socket,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

/**
 * Send an email. Falls back to console logging when SMTP isn't configured
 * (or MAIL_DEV_LOG=true). With `required: true` a missing SMTP setup
 * throws instead, and any send failure always throws.
 */
async function sendMail({ to, subject, html, text, required = false }) {
  if (isDevLogEnabled()) {
    return logEmail({ to, subject, html, text }, 'MAIL_DEV_LOG=true');
  }

  const transport = getTransport();

  if (!transport) {
    if (required) {
      throw new Error(SMTP_NOT_CONFIGURED_MESSAGE);
    }
    return logEmail({ to, subject, html, text }, 'SMTP not configured');
  }

  await transport.sendMail({
    from: process.env.SMTP_FROM || 'no-reply@traveldesk.local',
    to,
    subject,
    html,
    text
  });

  return { delivered: true, simulated: false };
}

module.exports = { sendMail };
