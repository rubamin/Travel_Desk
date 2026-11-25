// ==========================================================
// Settings for the secure login flow: password rules, temporary
// passwords, forgot-password codes and sign-in sessions. The frontend
// mirrors the password rules in frontend/src/utils/passwordRules.js.
// ==========================================================

const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 15;
const PASSWORD_HISTORY_DEPTH = 3;
// A password older than this must be replaced at the next sign-in.
const PASSWORD_EXPIRY_DAYS = 90;
// Words no password may contain (besides the person's own identifiers).
// Empty: the company name "Rubamin" is allowed.
const BLOCKED_PASSWORD_WORDS = Object.freeze([]);

// Wrong passwords in a row before the account is locked, and for how long.
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 30;
const BCRYPT_ROUNDS = 10;

// Name parts / email IDs shorter than this are too common to block.
const MIN_IDENTITY_TOKEN_LENGTH = 3;

// Temporary passwords leave out look-alike characters (0/O/o, 1/l/I).
const TEMP_PASSWORD_LENGTH = 14;
const TEMP_PASSWORD_SETS = Object.freeze({
  upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  lower: 'abcdefghijkmnpqrstuvwxyz',
  digits: '23456789',
  special: '@#$%&*!?-+='
});

const OTP_LENGTH = 6;
const OTP_VALID_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MIN_INTERVAL_SECONDS = 60;
const OTP_MAX_PER_HOUR = 5;
const OTP_PURPOSE = Object.freeze({ FORGOT_PASSWORD: 'ForgotPassword' });

// Bumped whenever the session token shape changes: older tokens are
// rejected once and the person simply signs in again.
const SESSION_TOKEN_VERSION = 2;
const PASSWORD_CHANGE_TOKEN_EXPIRY = '30m';

const AUTH_ERROR_CODES = Object.freeze({
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
  SESSION_ENDED: 'SESSION_ENDED'
});

// tbl_audit_log.action values for sign-in and password events.
const AUTH_AUDIT_ACTIONS = Object.freeze({
  LOGIN: 'Login',
  LOGIN_FAILED: 'LoginFailed',
  PASSWORD_SET_FIRST_SIGN_IN: 'PasswordSetFirstSignIn',
  PASSWORD_CHANGED: 'PasswordChanged',
  PASSWORD_OTP_SENT: 'PasswordOtpSent',
  PASSWORD_RESET_BY_OTP: 'PasswordResetByOtp',
  PASSWORD_RESET_BY_ADMIN: 'PasswordResetByAdmin',
  PASSWORD_SET_BY_SCRIPT: 'PasswordSetByScript',
  ACCOUNT_LOCKED: 'AccountLocked',
  ACCOUNT_UNLOCKED_BY_ADMIN: 'AccountUnlockedByAdmin',
  USER_CREATED: 'UserCreated'
});

module.exports = {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_HISTORY_DEPTH,
  PASSWORD_EXPIRY_DAYS,
  BLOCKED_PASSWORD_WORDS,
  MAX_FAILED_LOGINS,
  LOCKOUT_MINUTES,
  BCRYPT_ROUNDS,
  MIN_IDENTITY_TOKEN_LENGTH,
  TEMP_PASSWORD_LENGTH,
  TEMP_PASSWORD_SETS,
  OTP_LENGTH,
  OTP_VALID_MINUTES,
  OTP_MAX_ATTEMPTS,
  OTP_MIN_INTERVAL_SECONDS,
  OTP_MAX_PER_HOUR,
  OTP_PURPOSE,
  SESSION_TOKEN_VERSION,
  PASSWORD_CHANGE_TOKEN_EXPIRY,
  AUTH_ERROR_CODES,
  AUTH_AUDIT_ACTIONS
};
