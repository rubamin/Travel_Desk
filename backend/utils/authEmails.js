// ==========================================================
// Account and password emails: new account details, admin password
// reset, forgot-password code, the "password changed" notice and the
// account-locked notices. The text of each one is an editable template
// (Main Admin > Email Templates, see utils/emailTemplates); this file
// only supplies the values for its {{placeholders}}.
// ==========================================================
const { sendTemplatedEmail } = require('./emailTemplates');
const { buildFrontendLink } = require('./appUrl');
const { formatDateTime } = require('./dateFormat');
const { OTP_VALID_MINUTES, MAX_FAILED_LOGINS, LOCKOUT_MINUTES } = require('./passwordConstants');

const SIGN_IN_PATH = '/login';
const LOCKED_ACCOUNTS_PATH = '/admin/employees?status=locked';

/** Thrown when an account email could not be delivered. */
class EmailDeliveryError extends Error {}

async function deliver(key, to, vars) {
  try {
    await sendTemplatedEmail(key, { to, vars, required: true });
  } catch (error) {
    throw new EmailDeliveryError(error.message);
  }
}

const signInUrl = () => buildFrontendLink(SIGN_IN_PATH);

function sendNewAccountEmail({ name, email, tempPassword }) {
  return deliver('new_account', email, { name, loginId: email, tempPassword, signInUrl: signInUrl() });
}

function sendAdminResetEmail({ name, email, tempPassword }) {
  return deliver('admin_password_reset', email, { name, loginId: email, tempPassword, signInUrl: signInUrl() });
}

function sendPasswordOtpEmail({ name, email, code }) {
  return deliver('password_otp', email, { name, code, validMinutes: OTP_VALID_MINUTES });
}

function sendPasswordChangedEmail({ name, email }) {
  return deliver('password_changed', email, { name, signInUrl: signInUrl() });
}

/**
 * After MAX_FAILED_LOGINS wrong passwords: tells the employee, and
 * separately every Main Admin (who can unlock it from Employee Master).
 */
async function sendAccountLockedEmails({ name, email, employeeCode, lockedUntil, adminEmails }) {
  const common = {
    name,
    loginId: email,
    lockedUntil: formatDateTime(lockedUntil),
    maxAttempts: MAX_FAILED_LOGINS,
    lockMinutes: LOCKOUT_MINUTES
  };
  const sends = [deliver('account_locked_employee', email, common)];

  if (adminEmails.length > 0) {
    sends.push(deliver('account_locked_admin', adminEmails.join(', '), {
      ...common,
      employeeCode: employeeCode || '-',
      unlockUrl: buildFrontendLink(LOCKED_ACCOUNTS_PATH)
    }));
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
