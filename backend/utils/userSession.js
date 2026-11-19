// ==========================================================
// Employee sign-in sessions. Every authenticated REST call and socket
// connection is checked against the current tbl_employees row, so a
// password change, an admin reset or a deactivation ends older
// sessions straight away.
// ==========================================================
const { sql, connectDB } = require('../config/db');
const { verifyUserToken, signUserToken, signPasswordChangeToken, SCOPE } = require('./jwt');
const { SESSION_TOKEN_VERSION, AUTH_ERROR_CODES } = require('./passwordConstants');
const { PASSWORD_EXPIRED_SQL } = require('./passwordService');

/** A session problem with the HTTP status (and optional code) to return. */
class SessionError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function passwordStamp(passwordChangedAt) {
  return passwordChangedAt ? new Date(passwordChangedAt).getTime() : 0;
}

/**
 * Token for a signed-in account: the limited password-change token when
 * the account must set a new password first (new account, admin reset,
 * or the password expired), a normal session otherwise.
 */
function issueSessionToken(account) {
  const claims = {
    userId: account.id,
    employeeId: account.employee_code,
    role: account.role,
    passwordStamp: passwordStamp(account.password_changed_at)
  };
  const mustSetNew = account.must_change_password || account.password_expired;
  return mustSetNew ? signPasswordChangeToken(claims) : signUserToken(claims);
}

async function loadSessionAccount(userId) {
  const request = (await connectDB()).request();
  request.input('id', sql.Int, userId);
  const result = await request.query(`
    SELECT TOP 1 is_active, must_change_password, password_changed_at,
      ${PASSWORD_EXPIRED_SQL} AS password_expired
    FROM tbl_employees
    WHERE id = @id
  `);
  return result.recordset[0] || null;
}

function decodeToken(token) {
  try {
    return verifyUserToken(token);
  } catch (error) {
    throw new SessionError(401, 'Invalid or expired token.');
  }
}

/**
 * Verifies a session token against the account as it is now.
 * Returns { user, passwordChangeRequired } or throws SessionError.
 */
async function resolveSession(token) {
  const decoded = decodeToken(token);

  if (decoded.ver !== SESSION_TOKEN_VERSION) {
    throw new SessionError(401, 'Please sign in again.', AUTH_ERROR_CODES.SESSION_ENDED);
  }

  const isPasswordChangeToken = decoded.scope === SCOPE.PASSWORD_CHANGE;
  // A vendor-scoped token must never be usable as an employee session.
  if (decoded.scope && !isPasswordChangeToken) {
    throw new SessionError(403, 'This token is not valid for this resource.');
  }

  const account = await loadSessionAccount(decoded.userId);
  if (!account || !account.is_active) {
    throw new SessionError(401, 'This account is not active.', AUTH_ERROR_CODES.SESSION_ENDED);
  }
  if (passwordStamp(account.password_changed_at) !== decoded.pwdAt) {
    throw new SessionError(401, 'Your password was changed. Please sign in again.', AUTH_ERROR_CODES.SESSION_ENDED);
  }

  return {
    user: { userId: decoded.userId, employeeId: decoded.employeeId, role: decoded.role },
    passwordChangeRequired: isPasswordChangeToken
      || Boolean(account.must_change_password)
      || Boolean(account.password_expired)
  };
}

module.exports = { SessionError, issueSessionToken, resolveSession };
