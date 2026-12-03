// ==========================================================
// Minimal mail helper. If SMTP_* env vars are configured it sends a real
// email via nodemailer; otherwise it falls back to logging the message to
// the console so local/dev flows still work without an SMTP server.
// MAIL_DEV_LOG=true always logs instead of sending (local testing only).
// Emails sent with `required: true` (account and password emails) never
// fall back silently: they throw when SMTP isn't configured.
// MAIL_REDIRECT_TO=<address> (UAT) sends every email to that address
// instead of the real recipient — see applyRedirect below.
// ==========================================================
const fs = require('fs');
const path = require('path');
const { LOGO_CID } = require('./emailTemplate');

// Rubamin logo, embedded in branded emails as an inline (cid:) image so
// it shows even when the app server isn't reachable from the recipient.
const LOGO_PATH = path.join(__dirname, '..', 'assets', 'logo-web.png');

function inlineLogoAttachments(html) {
  if (!html || !html.includes(`cid:${LOGO_CID}`) || !fs.existsSync(LOGO_PATH)) return [];
  return [{ filename: 'rubamin-logo.png', path: LOGO_PATH, cid: LOGO_CID }];
}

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

function logEmail({ to, cc, subject, html, text }, reason) {
  console.log(`--- [mailer] ${reason}, logging email instead ---`);
  console.log(`To: ${to}`);
  if (cc && [].concat(cc).length) console.log(`CC: ${[].concat(cc).join(', ')}`);
  console.log(`Subject: ${subject}`);
  console.log(text || html);
  console.log('------------------------------------------------------------');
  return { delivered: false, simulated: true };
}

// Office 365 / Exchange Online (smtp.office365.com:587) and any other
// STARTTLS server: connect in plain text on 587, then upgrade with
// STARTTLS (secure:false + requireTLS:true). Port 465 servers use
// implicit TLS instead (SMTP_SECURE=true).
function getTransport() {
  if (!nodemailer || !isSmtpConfigured()) return null;

  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    // STARTTLS is mandatory (never fall back to an unencrypted session).
    requireTLS: !secure,
    tls: {
      servername: process.env.SMTP_HOST,
      minVersion: 'TLSv1.2'
    },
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
 * The "From" address. Office 365 only lets a mailbox send as itself
 * (otherwise: "554 5.2.252 SendAsDenied"), so it defaults to SMTP_USER.
 * SMTP_FROM may be set only to an address that mailbox has "Send As"
 * rights on. SMTP_FROM_NAME is the display name ("Travel Desk").
 */
function getFromAddress() {
  let from = String(process.env.SMTP_FROM || '').trim();
  // The old placeholder (no-reply@traveldesk.local) is not a real mailbox.
  if (/\.local$/i.test(from)) from = '';
  const address = from || String(process.env.SMTP_USER || '').trim() || 'no-reply@traveldesk.local';
  const name = String(process.env.SMTP_FROM_NAME || '').trim();
  return name ? { name, address } : address;
}

// ---- UAT redirect -------------------------------------------------
// MAIL_REDIRECT_TO=someone@company.com sends EVERY e-mail (notifications,
// reminders, sign-in / password e-mails, vendor e-mails) to that one
// address instead of the real recipient. The subject and a yellow banner
// at the top show who it was really meant for. Leave it empty in
// production so e-mails go to the real people again.
function getRedirectAddress() {
  return String(process.env.MAIL_REDIRECT_TO || '').trim();
}

const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function applyRedirect({ to, cc, subject, html, text }) {
  const redirectTo = getRedirectAddress();
  if (!redirectTo) return { to, cc, subject, html, text };

  // CC addresses are not sent while redirecting; they are named in the note instead.
  const ccList = [].concat(cc || []).filter(Boolean);
  const original = ([].concat(to || []).filter(Boolean).join(', ') || '(no recipient)')
    + (ccList.length ? ` (CC: ${ccList.join(', ')})` : '');
  const note = `UAT: this e-mail was meant for ${original} — redirected to ${redirectTo}.`;
  const banner = `<div style="background:#fff3cd;border:1px solid #ffe08a;color:#664d03;padding:10px 14px;margin:0 0 12px;font:14px Arial,sans-serif;">
    <strong>UAT</strong> — this e-mail was meant for <strong>${escapeHtml(original)}</strong> (redirected to ${escapeHtml(redirectTo)}).</div>`;

  let newHtml = html;
  if (html) {
    newHtml = /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (tag) => `${tag}${banner}`) : `${banner}${html}`;
  }

  return {
    to: redirectTo,
    subject: `[UAT → ${original}] ${subject || ''}`,
    html: newHtml,
    text: text ? `${note}\n\n${text}` : (html ? undefined : note)
  };
}

/**
 * Send an email. Falls back to console logging when SMTP isn't configured
 * (or MAIL_DEV_LOG=true). With `required: true` a missing SMTP setup
 * throws instead, and any send failure always throws.
 */
async function sendMail(message) {
  const { required = false } = message;
  const { to, cc, subject, html, text } = applyRedirect(message);

  if (isDevLogEnabled()) {
    return logEmail({ to, cc, subject, html, text }, 'MAIL_DEV_LOG=true');
  }

  const transport = getTransport();

  if (!transport) {
    if (required) {
      throw new Error(SMTP_NOT_CONFIGURED_MESSAGE);
    }
    return logEmail({ to, cc, subject, html, text }, 'SMTP not configured');
  }

  await transport.sendMail({
    from: getFromAddress(),
    to,
    ...(cc && [].concat(cc).length ? { cc } : {}),
    subject,
    html,
    text,
    // Templated e-mails (utils/emailTemplates) bring their own logo
    // attachment (the one uploaded on the Email Templates screen).
    attachments: message.attachments || inlineLogoAttachments(html)
  });

  return { delivered: true, simulated: false };
}

module.exports = { sendMail };
