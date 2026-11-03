const { sql, connectDB } = require('../config/db');
const { normalizeProfitCenter } = require('./profitCenter');

/**
 * Org Master (tbl_organization) is the single source of truth for
 * Profit Center values. Every place in the app that asks for a Profit
 * Center (Visitor booking, Employee Master, HR Admin Service Mapping,
 * bulk upload) validates against this list instead of accepting free
 * text.
 */

async function listProfitCenters(pool) {
  const db = pool || await connectDB();
  const result = await db.request().query(`
    SELECT DISTINCT LTRIM(RTRIM(profit_center)) AS profit_center
    FROM tbl_organization
    WHERE profit_center IS NOT NULL AND LTRIM(RTRIM(profit_center)) <> ''
    ORDER BY profit_center
  `);
  return result.recordset.map((r) => r.profit_center);
}

/**
 * Returns the Org Master's own spelling of the profit center if it
 * exists (comparison follows the DB collation, usually case-insensitive),
 * or null if it doesn't.
 */
async function findProfitCenter(pool, value) {
  // Profit Center is matched on its first 4 digits ("1009A1005-IT" -> "1009").
  const trimmed = normalizeProfitCenter(value);
  if (!trimmed) return null;
  const db = pool || await connectDB();
  const result = await db.request()
    .input('pc', sql.NVarChar, trimmed)
    .query('SELECT TOP 1 LTRIM(RTRIM(profit_center)) AS profit_center FROM tbl_organization WHERE LTRIM(RTRIM(profit_center)) = @pc');
  return result.recordset[0]?.profit_center || null;
}

const notInOrgMasterMessage = (value) => `Profit Center "${value}" does not exist in Org Master. Pick one from the list, or ask the Main Admin to add it to Org Master first.`;

module.exports = { listProfitCenters, findProfitCenter, notInOrgMasterMessage };
