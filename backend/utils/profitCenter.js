/**
 * Profit Center is stored as its first 4 digits only:
 *   "1009A1005-IT" -> "1009", " 1001 " -> "1001".
 * A value that does not start with 4 digits is kept as typed (trimmed)
 * — same rule as database/scripts/025_profit_center_4digit_dynamic_workflow.sql.
 * 'ALL' (the Admin / HR mapping wildcard) is never touched.
 */
function normalizeProfitCenter(value) {
  const text = String(value ?? '').trim();
  const match = text.match(/^(\d{4})/);
  return match ? match[1] : text;
}

module.exports = { normalizeProfitCenter };
