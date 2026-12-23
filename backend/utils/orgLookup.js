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
 * Profit Center Name of each profit center: { '1001': 'Metal', ... }
 * (tbl_organization.profit_center_name — database/scripts/048). Profit
 * centers without a name are left out. {} before 048 is run.
 */
async function profitCenterNames(pool) {
  const db = pool || await connectDB();
  try {
    const result = await db.request().query(`
      SELECT LTRIM(RTRIM(profit_center)) AS profit_center, MAX(LTRIM(RTRIM(profit_center_name))) AS profit_center_name
      FROM tbl_organization
      WHERE profit_center IS NOT NULL AND LTRIM(RTRIM(ISNULL(profit_center_name, ''))) <> ''
      GROUP BY LTRIM(RTRIM(profit_center))
    `);
    const names = {};
    result.recordset.forEach((r) => { names[r.profit_center] = r.profit_center_name; });
    return names;
  } catch (error) {
    if (error.number === 207) return {}; // 048 not run yet: no names
    throw error;
  }
}

/** "1001 - Metal", or just "1001" when it has no name. */
const profitCenterLabel = (code, names) => (code && names && names[code] ? `${code} - ${names[code]}` : (code || ''));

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

module.exports = { listProfitCenters, profitCenterNames, profitCenterLabel, findProfitCenter, notInOrgMasterMessage };
