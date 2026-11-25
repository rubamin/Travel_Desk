// Mirrors backend/utils/passwordPolicy.js. Drives the live checklist
// only: the server always makes the final decision.

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 15;
export const PASSWORD_HISTORY_DEPTH = 3;
export const PASSWORD_EXPIRY_DAYS = 90;
const MIN_IDENTITY_TOKEN_LENGTH = 3;
// Empty: the company name "Rubamin" is allowed.
const BLOCKED_PASSWORD_WORDS = [];

function identityTokens({ name, email, employeeCode, mobile }) {
  const nameParts = String(name || '').toLowerCase().split(/[^\p{L}\p{N}]+/u);
  const emailId = String(email || '').toLowerCase().split('@')[0];
  const code = String(employeeCode || '').toLowerCase().trim();
  const mobileDigits = String(mobile || '').replace(/\D/g, '');
  return [...nameParts, emailId, code, mobileDigits]
    .filter((token) => token.length >= MIN_IDENTITY_TOKEN_LENGTH)
    .concat(BLOCKED_PASSWORD_WORDS);
}

/**
 * Every rule with whether the password meets it, in display order.
 */
export function checkPasswordRules(password, identity = {}) {
  const value = String(password || '');
  const lowered = value.toLowerCase();
  const containsIdentity = identityTokens(identity).some((token) => lowered.includes(token));

  return [
    {
      label: `${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters`,
      met: value.length >= PASSWORD_MIN_LENGTH && value.length <= PASSWORD_MAX_LENGTH
    },
    { label: 'An upper-case letter', met: /[A-Z]/.test(value) },
    { label: 'A lower-case letter', met: /[a-z]/.test(value) },
    { label: 'A number', met: /[0-9]/.test(value) },
    { label: 'A special character', met: /[^A-Za-z0-9\s]/.test(value) },
    { label: 'No spaces', met: value.length > 0 && !/\s/.test(value) },
    {
      label: 'Does not contain your name, email ID, employee code or mobile number',
      met: value.length > 0 && !containsIdentity
    }
  ];
}
