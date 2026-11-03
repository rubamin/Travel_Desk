const { sql } = require('../config/db');

const PENDING_ACTION = 'Pending';

/**
 * The oldest still-'Pending' row for a given request + level -- this
 * is "the next stage's Pending row" a decision advances.
 */
async function getPendingStage(pool, requestId, approvalLevel) {
  const result = await pool.request()
    .input('requestId', sql.Int, requestId)
    .input('approvalLevel', sql.VarChar, approvalLevel)
    .input('pendingAction', sql.VarChar, PENDING_ACTION)
    .query(`
      SELECT TOP 1 log_id
      FROM tbl_approval_log
      WHERE request_id = @requestId AND approval_level = @approvalLevel AND action = @pendingAction
        AND claim_id IS NULL   -- expense-claim steps live in the same table
      ORDER BY log_id ASC
    `);
  return result.recordset[0] || null;
}

/**
 * Resolves ("advances") the current stage: if a 'Pending' row already
 * exists for this request + level (written up front when the chain
 * was seeded), UPDATE it in place -- this is what leaves the
 * next stage's own pre-seeded 'Pending' row as the next actionable
 * one, with nothing further to insert. Otherwise (an ad-hoc entry not
 * part of the pre-seeded chain, e.g. a Manager Escalation on a Domestic
 * request that has no BusinessHead stage) falls back to a plain
 * INSERT, matching the original pre-chain behaviour.
 */
async function resolveStageOrInsert(pool, { requestId, approvalLevel, approverUserId, action, comment }) {
  const pending = await getPendingStage(pool, requestId, approvalLevel);

  if (pending) {
    await pool.request()
      .input('logId', sql.Int, pending.log_id)
      .input('approverUserId', sql.Int, approverUserId)
      .input('action', sql.VarChar, action)
      .input('comment', sql.NVarChar, comment || null)
      .query(`
        UPDATE tbl_approval_log
        SET approver_user_id = @approverUserId, action = @action, comment = @comment, acted_at = GETUTCDATE()
        WHERE log_id = @logId
      `);
    return;
  }

  await pool.request()
    .input('requestId', sql.Int, requestId)
    .input('approvalLevel', sql.VarChar, approvalLevel)
    .input('approverUserId', sql.Int, approverUserId)
    .input('action', sql.VarChar, action)
    .input('comment', sql.NVarChar, comment || null)
    .query(`
      INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment)
      VALUES (@requestId, @approvalLevel, @approverUserId, @action, @comment)
    `);
}

module.exports = { resolveStageOrInsert };