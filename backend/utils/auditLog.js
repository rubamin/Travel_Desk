const { sql, connectDB } = require('../config/db');

/**
 * Records one row in tbl_audit_log. Pass an existing `sql.Transaction`
 * as `tx` to have the write participate in a caller's transaction;
 * otherwise it runs on the shared connection pool (`pool.request()`,
 * not the bare `new sql.Request()` this used previously — see the fix
 * note in backend/config/db.js explaining why the implicit-global-pool
 * pattern causes ENOCONN/"No connection is specified for that
 * request" errors).
 */
async function writeAuditLog({ requestId = null, userId = null, action, oldValue = null, newValue = null }, tx = null) {
  const request = tx ? new sql.Request(tx) : (await connectDB()).request();
  request.input('requestId', sql.Int, requestId);
  request.input('userId', sql.Int, userId);
  request.input('action', sql.VarChar, action);
  request.input('oldValue', sql.NVarChar(sql.MAX), oldValue !== null ? String(oldValue) : null);
  request.input('newValue', sql.NVarChar(sql.MAX), newValue !== null ? String(newValue) : null);

  await request.query(`
    INSERT INTO tbl_audit_log (request_id, user_id, action, old_value, new_value)
    VALUES (@requestId, @userId, @action, @oldValue, @newValue)
  `);
}

/**
 * Positional-argument convenience wrapper matching the spec's
 * `recordAudit(requestId, userId, action, oldValue, newValue)` shape.
 * Existing call sites using the object form (`writeAuditLog({...})`)
 * continue to work unchanged — same underlying INSERT either way.
 */
function recordAudit(requestId, userId, action, oldValue = null, newValue = null, tx = null) {
  return writeAuditLog({ requestId, userId, action, oldValue, newValue }, tx);
}

module.exports = { writeAuditLog, recordAudit };