const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { sql, connectDB } = require('../config/db');
const {
  BCRYPT_ROUNDS,
  OTP_LENGTH,
  OTP_VALID_MINUTES,
  OTP_MAX_ATTEMPTS,
  OTP_MIN_INTERVAL_SECONDS,
  OTP_MAX_PER_HOUR,
  OTP_PURPOSE
} = require('./passwordConstants');

const PURPOSE = OTP_PURPOSE.FORGOT_PASSWORD;
const OTP_PATTERN = new RegExp(`^\\d{${OTP_LENGTH}}$`);
const INVALID_OTP_MESSAGE = 'The code is invalid or has expired. Request a new code.';
const TOO_MANY_ATTEMPTS_MESSAGE = 'Too many wrong attempts. Request a new code.';

function isOtpFormat(value) {
  return OTP_PATTERN.test(String(value || ''));
}

/**
 * True when a new code may be sent: none in the last
 * OTP_MIN_INTERVAL_SECONDS and fewer than OTP_MAX_PER_HOUR in the last hour.
 */
async function canIssueOtp(userId) {
  const request = (await connectDB()).request();
  request.input('userId', sql.Int, userId);
  request.input('purpose', sql.VarChar, PURPOSE);
  request.input('interval', sql.Int, OTP_MIN_INTERVAL_SECONDS);
  const result = await request.query(`
    SELECT
      COUNT(*) AS last_hour,
      SUM(CASE WHEN created_at > DATEADD(SECOND, -@interval, SYSUTCDATETIME()) THEN 1 ELSE 0 END) AS last_interval
    FROM tbl_password_otps
    WHERE user_id = @userId AND purpose = @purpose
      AND created_at > DATEADD(HOUR, -1, SYSUTCDATETIME())
  `);
  const { last_hour: lastHour, last_interval: lastInterval } = result.recordset[0];
  return !lastInterval && lastHour < OTP_MAX_PER_HOUR;
}

/**
 * Cancels any open code for the user and stores a new one (hash only)
 * inside `tx`. Returns the plain code so it can be emailed.
 */
async function issueOtp(tx, userId) {
  const code = String(crypto.randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');
  const request = new sql.Request(tx);
  request.input('userId', sql.Int, userId);
  request.input('purpose', sql.VarChar, PURPOSE);
  request.input('otpHash', sql.VarChar, await bcrypt.hash(code, BCRYPT_ROUNDS));
  request.input('validMinutes', sql.Int, OTP_VALID_MINUTES);
  await request.query(`
    UPDATE tbl_password_otps
    SET used_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
    WHERE user_id = @userId AND purpose = @purpose AND used_at IS NULL;

    INSERT INTO tbl_password_otps (user_id, purpose, otp_hash, expires_at)
    VALUES (@userId, @purpose, @otpHash, DATEADD(MINUTE, @validMinutes, SYSUTCDATETIME()));
  `);
  return code;
}

async function loadOpenOtp(userId) {
  const request = (await connectDB()).request();
  request.input('userId', sql.Int, userId);
  request.input('purpose', sql.VarChar, PURPOSE);
  const result = await request.query(`
    SELECT TOP 1 id, otp_hash, attempts,
      CASE WHEN expires_at > SYSUTCDATETIME() THEN 0 ELSE 1 END AS is_expired
    FROM tbl_password_otps
    WHERE user_id = @userId AND purpose = @purpose AND used_at IS NULL
    ORDER BY created_at DESC, id DESC
  `);
  return result.recordset[0] || null;
}

async function countWrongAttempt(otpId) {
  const request = (await connectDB()).request();
  request.input('id', sql.Int, otpId);
  await request.query(`
    UPDATE tbl_password_otps
    SET attempts = attempts + 1, updated_at = SYSUTCDATETIME()
    WHERE id = @id
  `);
}

/**
 * Checks a code against the user's open code. A wrong code counts as an
 * attempt. Returns { otpId } on success or { error } with a message.
 */
async function checkOtp(userId, code) {
  const otp = await loadOpenOtp(userId);
  if (!otp || otp.is_expired) return { error: INVALID_OTP_MESSAGE };
  if (otp.attempts >= OTP_MAX_ATTEMPTS) return { error: TOO_MANY_ATTEMPTS_MESSAGE };

  if (await bcrypt.compare(String(code), otp.otp_hash)) return { otpId: otp.id };

  await countWrongAttempt(otp.id);
  const attemptsLeft = OTP_MAX_ATTEMPTS - otp.attempts - 1;
  return {
    error: attemptsLeft > 0
      ? `The code is incorrect. ${attemptsLeft} attempt(s) left.`
      : TOO_MANY_ATTEMPTS_MESSAGE
  };
}

/**
 * Marks the code used inside `tx`. Returns false when it was already
 * used (e.g. two submits at once), so a code can only work once.
 */
async function markOtpUsed(tx, otpId) {
  const request = new sql.Request(tx);
  request.input('id', sql.Int, otpId);
  const result = await request.query(`
    UPDATE tbl_password_otps
    SET used_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
    WHERE id = @id AND used_at IS NULL
  `);
  return result.rowsAffected[0] === 1;
}

module.exports = { INVALID_OTP_MESSAGE, isOtpFormat, canIssueOtp, issueOtp, checkOtp, markOtpUsed };
