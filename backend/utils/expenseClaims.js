const { sql, connectDB } = require('../config/db');

/**
 * Recomputes tbl_expense_claims.total_claimed from its line items and
 * writes the cached value back. Called after any item add/remove.
 */
async function recalculateClaimTotal(claimId) {
  const pool = await connectDB();
  const sumResult = await pool.request().input('claimId', sql.Int, claimId).query(`
    SELECT ISNULL(SUM(amount), 0) AS total FROM tbl_expense_claim_items WHERE claim_id = @claimId
  `);
  const total = sumResult.recordset[0].total;

  await pool.request().input('claimId', sql.Int, claimId).input('total', sql.Decimal(10, 2), total).query(`
    UPDATE tbl_expense_claims SET total_claimed = @total WHERE claim_id = @claimId
  `);

  return total;
}

/**
 * Builds the "Expense Summary Details" panel numbers: Trip Cost,
 * Advance Given, Total Claimed, Advance Used, Remaining Advance,
 * Actual Total Cost.
 */
function buildExpenseSummary({ tripCost, advanceGiven, totalClaimed }) {
  const advance = advanceGiven || 0;
  const claimed = totalClaimed || 0;
  const advanceUsed = Math.min(advance, claimed);
  const remainingAdvance = Math.max(advance - claimed, 0);
  const reimbursementDue = Math.max(claimed - advance, 0);

  return {
    tripCost: tripCost || 0,
    advanceGiven: advance,
    totalClaimed: claimed,
    advanceUsed,
    remainingAdvance,
    reimbursementDue,
    actualTotalCost: claimed
  };
}

module.exports = { recalculateClaimTotal, buildExpenseSummary };