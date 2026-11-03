// ==========================================================
// Account and password emails: new account details, admin password
// reset, forgot-password code and the "password changed" notice. All
// use the shared branded shell (emailTemplate.js) with the company red
// line, and every one carries a plain-text version.
// ==========================================================
const { sendMail } = require('./mailer');
const { buildEmailHtml, escapeHtml } = require('./emailTemplate');
const { buildFrontendLink } = require('./appUrl');
const { OTP_VALID_MINUTES } = require('./passwordConstants');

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

module.exports = {
  EmailDeliveryError,
  sendNewAccountEmail,
  sendAdminResetEmail,
  sendPasswordOtpEmail,
  sendPasswordChangedEmail
};
