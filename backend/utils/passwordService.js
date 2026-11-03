const bcrypt = require('bcryptjs');
const { sql, connectDB } = require('../config/db');
const { BCRYPT_ROUNDS, PASSWORD_HISTORY_DEPTH } = require('./passwordConstants');
const { findPasswordProblems } = require('./passwordPolicy');

const CURRENT_PASSWORD_RULE = 'Not your current password';
const RECENT_PASSWORD_RULE = `Not one of your last ${PASSWORD_HISTORY_DEPTH} passwords`;

const ACCOUNT_COLUMNS = `
  id, employee_code, employee_name, official_email, role, password,
  is_active, must_change_password, password_changed_at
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
    email: account.official_email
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

module.exports = {
  findAccountById,
  findAccountByEmail,
  hashPassword,
  findNewPasswordProblems,
  describePasswordProblems,
  replacePassword
};
