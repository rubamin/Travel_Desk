// ==========================================================
// Account and password emails: new account details, admin password
// reset, forgot-password code and the "password changed" notice. All
// use the shared branded shell (emailTemplate.js) with the company red
// line, and every one carries a plain-text version.
// ==========================================================
const { sendMail } = require('./mailer');
const { buildEmailHtml, escapeHtml } = require('./emailTemplate');
const { buildFrontendLink } = require('./appUrl');
const { formatDateTime } = require('./dateFormat');
const { OTP_VALID_MINUTES, MAX_FAILED_LOGINS, LOCKOUT_MINUTES } = require('./passwordConstants');

const COMPANY_RED = '#c8102e';
const SIGN_IN_PATH = '/login';
const SUBJECT_PREFIX = 'Travel Desk';

/** Thrown when an account email could not be delivered. */
class EmailDeliveryError extends Error {}

function paragraphHtml(text) {
  return `<p style="margin:0 0 12px;">${escapeHtml(text)}</p>`;
}

function detailsHtml(details) {
  const rows = details.map(([label, value]) => (
    `<tr><td style="padding:4px 12px 4px 0; color:#64748b;">${escapeHtml(label)}</td>` +
    `<td style="padding:4px 0; font-family:Consolas, Menlo, monospace; font-size:15px; font-weight:600;">${escapeHtml(value)}</td></tr>`
  )).join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 16px; padding:12px 16px; background:#f8fafc; border:1px solid #e5e7f0; border-radius:8px;">${rows}</table>`;
}

/**
 * Builds the HTML and plain-text versions from the same parts.
 * `before` / `after` are plain-text paragraphs around the details box.
 */
function buildMessage({ heading, preheader, before, details = [], after = [], withSignIn }) {
  const signInUrl = buildFrontendLink(SIGN_IN_PATH);
  const bodyHtml = before.map(paragraphHtml).join('') +
    (details.length ? detailsHtml(details) : '') +
    after.map(paragraphHtml).join('');
  const text = [
    ...before,
    ...details.map(([label, value]) => `${label}: ${value}`),
    ...after,
    ...(withSignIn ? [`Sign in: ${signInUrl}`] : [])
  ].join('\n\n');

  return {
    text,
    html: buildEmailHtml({
      preheader,
      heading,
      bodyHtml,
      accentColor: COMPANY_RED,
      cta: withSignIn ? { label: 'Sign in', url: signInUrl } : undefined
    })
  };
}

async function deliver(to, subject, message) {
  try {
    await sendMail({ to, subject: `${SUBJECT_PREFIX} - ${subject}`, ...message, required: true });
  } catch (error) {
    throw new EmailDeliveryError(error.message);
  }
}

function sendNewAccountEmail({ name, email, tempPassword }) {
  return deliver(email, 'Your account details', buildMessage({
    heading: 'Your Travel Desk account',
    preheader: 'Your login ID and temporary password',
    before: [`Hi ${name},`, 'An account has been created for you on Travel Desk. Your sign-in details are:'],
    details: [['Login ID', email], ['Temporary password', tempPassword]],
    after: ['When you sign in with this temporary password you will be asked to set your own password before you can continue.'],
    withSignIn: true
  }));
}

function sendAdminResetEmail({ name, email, tempPassword }) {
  return deliver(email, 'Your password was reset', buildMessage({
    heading: 'Your password was reset',
    preheader: 'A new temporary password for Travel Desk',
    before: [`Hi ${name},`, 'An administrator has reset your Travel Desk password. Your old password no longer works. Your new sign-in details are:'],
    details: [['Login ID', email], ['Temporary password', tempPassword]],
    after: ['When you sign in with this temporary password you will be asked to set your own password before you can continue.'],
    withSignIn: true
  }));
}

function sendPasswordOtpEmail({ name, email, code }) {
  return deliver(email, 'Your password reset code', buildMessage({
    heading: 'Your password reset code',
    preheader: `Your code is valid for ${OTP_VALID_MINUTES} minutes`,
    before: [`Hi ${name},`, 'Use this code on the Travel Desk "Forgot password" page to set a new password:'],
    details: [['Code', code]],
    after: [
      `The code is valid for ${OTP_VALID_MINUTES} minutes and can be used once.`,
      'If you did not ask for this, ignore this email. Your password stays the same.'
    ],
    withSignIn: false
  }));
}

function sendPasswordChangedEmail({ name, email }) {
  return deliver(email, 'Your password was changed', buildMessage({
    heading: 'Your password was changed',
    preheader: 'Your Travel Desk password was just changed',
    before: [`Hi ${name},`, 'The password for your Travel Desk account was just changed.'],
    after: ['If this was not you, use "Forgot password" on the sign-in page straight away or contact your administrator.'],
    withSignIn: true
  }));
}

/**
 * After MAX_FAILED_LOGINS wrong passwords: tells the employee, and
 * separately every Main Admin (who can unlock it from Employee Master).
 */
async function sendAccountLockedEmails({ name, email, employeeCode, lockedUntil, adminEmails }) {
  const until = formatDateTime(lockedUntil);
  const sends = [deliver(email, 'Your account is locked', buildMessage({
    heading: 'Your account is locked',
    preheader: `Locked for ${LOCKOUT_MINUTES} minutes after ${MAX_FAILED_LOGINS} wrong passwords`,
    before: [
      `Hi ${name},`,
      `Your Travel Desk account was locked after ${MAX_FAILED_LOGINS} wrong password attempts in a row.`
    ],
    details: [['Login ID', email], ['Locked until', `${until} (IST)`]],
    after: [
      `You can sign in again after ${LOCKOUT_MINUTES} minutes, or ask your administrator to unlock it sooner.`,
      'If these attempts were not made by you, change your password after signing in or contact your administrator.'
    ],
    withSignIn: false
  }))];

  if (adminEmails.length > 0) {
    sends.push(deliver(adminEmails.join(', '), `Account locked: ${name}`, buildMessage({
      heading: 'An account was locked',
      preheader: `${name} - ${MAX_FAILED_LOGINS} wrong passwords`,
      before: [`The Travel Desk account below was locked after ${MAX_FAILED_LOGINS} wrong password attempts in a row.`],
      details: [['Employee', name], ['Employee code', employeeCode || '-'], ['Login ID', email], ['Locked until', `${until} (IST)`]],
      after: ['To unlock it now, open Employee Master, find the employee and click "Unlock".'],
      withSignIn: true
    })));
  }

  const results = await Promise.allSettled(sends);
  results.filter((r) => r.status === 'rejected')
    .forEach((r) => console.error('Failed to send an account-locked email:', r.reason?.message || r.reason));
}

module.exports = {
  EmailDeliveryError,
  sendAccountLockedEmails,
  sendNewAccountEmail,
  sendAdminResetEmail,
  sendPasswordOtpEmail,
  sendPasswordChangedEmail
};
