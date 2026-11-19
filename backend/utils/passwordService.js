const bcrypt = require('bcryptjs');
const { sql, connectDB } = require('../config/db');
const {
  BCRYPT_ROUNDS,
  PASSWORD_HISTORY_DEPTH,
  PASSWORD_EXPIRY_DAYS,
  MAX_FAILED_LOGINS,
  LOCKOUT_MINUTES
} = require('./passwordConstants');
const { findPasswordProblems } = require('./passwordPolicy');

const CURRENT_PASSWORD_RULE = 'Not your current password';
const RECENT_PASSWORD_RULE = `Not one of your last ${PASSWORD_HISTORY_DEPTH} passwords`;

// password_expired: the password is older than PASSWORD_EXPIRY_DAYS (or
// its age is unknown) and must be replaced at sign-in.
// is_locked: too many wrong passwords, locked_until is still ahead.
const PASSWORD_EXPIRED_SQL = `CASE WHEN password_changed_at IS NULL
  OR password_changed_at < DATEADD(DAY, -${PASSWORD_EXPIRY_DAYS}, SYSUTCDATETIME()) THEN 1 ELSE 0 END`;
const IS_LOCKED_SQL = 'CASE WHEN locked_until > SYSUTCDATETIME() THEN 1 ELSE 0 END';

const ACCOUNT_COLUMNS = `
  id, employee_code, employee_name, official_email, mobile_number, role, password,
  is_active, must_change_password, password_changed_at,
  failed_login_count, locked_until,
  ${PASSWORD_EXPIRED_SQL} AS password_expired,
  ${IS_LOCKED_SQL} AS is_locked
`;

async function findAccount(whereSql, name, type, value) {
  const request = (await connectDB()).request();
  request.input(name, type, value);
  const result = await request.query(`SELECT TOP 1 ${ACCOUNT_COLUMNS} FROM tbl_employees WHERE ${whereSql}`);
  return result.recordset[0] || null;
}

function findAccountById(id) {
  return findAccount('id = @id', 'id', sql.Int, id);
}

function findAccountByEmail(email) {
  return findAccount('official_email = @email', 'email', sql.NVarChar, String(email || '').trim());
}

function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

async function matchesAnyHash(password, hashes) {
  const results = await Promise.all(hashes.filter(Boolean).map((hash) => bcrypt.compare(password, hash)));
  return results.some(Boolean);
}

async function loadRecentHashes(userId) {
  const request = (await connectDB()).request();
  request.input('userId', sql.Int, userId);
  request.input('depth', sql.Int, PASSWORD_HISTORY_DEPTH);
  const result = await request.query(`
    SELECT TOP (@depth) password_hash
    FROM tbl_password_history
    WHERE user_id = @userId
    ORDER BY created_at DESC, id DESC
  `);
  return result.recordset.map((row) => row.password_hash);
}

/**
 * Every rule the new password breaks for this account, including reuse
 * of the current or a recent password. Empty array = allowed.
 */
async function findNewPasswordProblems(account, newPassword) {
  const problems = findPasswordProblems(newPassword, {
    name: account.employee_name,
    email: account.official_email,
    employeeCode: account.employee_code,
    mobile: account.mobile_number
  });
  if (await matchesAnyHash(newPassword, [account.password])) {
    problems.push(CURRENT_PASSWORD_RULE);
  } else if (await matchesAnyHash(newPassword, await loadRecentHashes(account.id))) {
    problems.push(RECENT_PASSWORD_RULE);
  }
  return problems;
}

function describePasswordProblems(problems) {
  return `The new password does not meet these rules: ${problems.join('; ')}.`;
}

async function archivePassword(tx, userId, passwordHash) {
  const request = new sql.Request(tx);
  request.input('userId', sql.Int, userId);
  request.input('passwordHash', sql.VarChar, passwordHash);
  request.input('depth', sql.Int, PASSWORD_HISTORY_DEPTH);
  await request.query(`
    INSERT INTO tbl_password_history (user_id, password_hash) VALUES (@userId, @passwordHash);

    DELETE FROM tbl_password_history
    WHERE user_id = @userId
      AND id NOT IN (
        SELECT TOP (@depth) id FROM tbl_password_history
        WHERE user_id = @userId
        ORDER BY created_at DESC, id DESC
      );
  `);
}

/**
 * Replaces the account's password inside `tx`. The old hash goes into
 * tbl_password_history, password_changed_at moves forward (which ends
 * every older session) and must_change_password is set as given.
 * Returns the new password_changed_at.
 */
async function replacePassword(tx, { account, newPassword, mustChange }) {
  const passwordHash = await hashPassword(newPassword);
  if (account.password) {
    await archivePassword(tx, account.id, account.password);
  }

  const request = new sql.Request(tx);
  request.input('id', sql.Int, account.id);
  request.input('passwordHash', sql.VarChar, passwordHash);
  request.input('mustChange', sql.Bit, mustChange);
  const result = await request.query(`
    UPDATE tbl_employees
    SET password = @passwordHash,
        must_change_password = @mustChange,
        password_changed_at = SYSUTCDATETIME()
    OUTPUT INSERTED.password_changed_at
    WHERE id = @id
  `);
  return result.recordset[0].password_changed_at;
}

/**
 * True when the account must set a new password before anything else:
 * new account / admin reset, or the password is older than
 * PASSWORD_EXPIRY_DAYS.
 */
function needsNewPassword(account) {
  return Boolean(account && (account.must_change_password || account.password_expired));
}

/**
 * Counts one wrong password. On the MAX_FAILED_LOGINS-th in a row the
 * account is locked for LOCKOUT_MINUTES and the counter starts again.
 * Done in one UPDATE so parallel attempts can't slip past the limit.
 * Returns { locked, lockedUntil, attemptsLeft }.
 */
async function recordFailedLogin(userId) {
  const request = (await connectDB()).request();
  request.input('id', sql.Int, userId);
  request.input('maxFailed', sql.Int, MAX_FAILED_LOGINS);
  request.input('lockMinutes', sql.Int, LOCKOUT_MINUTES);
  const result = await request.query(`
    UPDATE tbl_employees
    SET locked_until = CASE WHEN failed_login_count + 1 >= @maxFailed
                            THEN DATEADD(MINUTE, @lockMinutes, SYSUTCDATETIME()) ELSE locked_until END,
        failed_login_count = CASE WHEN failed_login_count + 1 >= @maxFailed THEN 0 ELSE failed_login_count + 1 END
    OUTPUT INSERTED.failed_login_count, INSERTED.locked_until,
           CASE WHEN INSERTED.locked_until > SYSUTCDATETIME() THEN 1 ELSE 0 END AS is_locked
    WHERE id = @id
  `);
  const row = result.recordset[0] || {};
  const locked = Boolean(row.is_locked);
  return {
    locked,
    lockedUntil: row.locked_until || null,
    attemptsLeft: locked ? 0 : MAX_FAILED_LOGINS - (row.failed_login_count || 0)
  };
}

/** Clears the wrong-password counter and any lock (sign-in, admin unlock). */
async function clearFailedLogins(userId) {
  const request = (await connectDB()).request();
  request.input('id', sql.Int, userId);
  const result = await request.query(`
    UPDATE tbl_employees SET failed_login_count = 0, locked_until = NULL
    OUTPUT DELETED.locked_until
    WHERE id = @id
  `);
  return result.recordset[0] || null;
}

/** Official emails of every active Main Admin (told when an account is locked). */
async function findAdminEmails() {
  const result = await (await connectDB()).request().query(`
    SELECT official_email FROM tbl_employees
    WHERE role = 'MainAdmin' AND is_active = 1 AND official_email IS NOT NULL AND official_email <> ''
  `);
  return result.recordset.map((row) => row.official_email);
}

module.exports = {
  PASSWORD_EXPIRED_SQL,
  IS_LOCKED_SQL,
  needsNewPassword,
  recordFailedLogin,
  clearFailedLogins,
  findAdminEmails,
  findAccountById,
  findAccountByEmail,
  hashPassword,
  findNewPasswordProblems,
  describePasswordProblems,
  replacePassword
};
