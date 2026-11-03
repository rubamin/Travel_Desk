const { sql } = require('../config/db');

/**
 * Alternate user on the Admin / HR & Finance Mapping (tbl_mapping_delegation —
 * database/scripts/030). The Main Admin can give a mapped user ONE alternate
 * with a From / To date range (e.g. while they are on leave). Inside that
 * range — IST dates, both days included — everything mapped to the user is
 * handled by the alternate instead: routing, notifications, approve / book
 * rights and list pages. Outside it, or when the alternate is inactive, the
 * mapped user handles it as usual.
 */

// Today in IST, as a DATE.
const TODAY_IST_SQL = 'CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE)';

/** "Delegation row `d` is in force now" (its alternate is active). */
const activeDelegationSql = (alias = 'd') => `
  ${alias}.from_date <= ${TODAY_IST_SQL} AND ${alias}.to_date >= ${TODAY_IST_SQL}
  AND EXISTS (SELECT 1 FROM tbl_employees dde WHERE dde.id = ${alias}.delegate_user_id AND dde.is_active = 1)
`;

/**
 * SQL: "the logged-in user (@userId) handles what is mapped to `userIdExpr`" —
 * they are that user and have no alternate in force, or they are that
 * user's alternate in force.
 */
const mappedToMeSql = (userIdExpr) => `
  ((${userIdExpr} = @userId AND NOT EXISTS (
      SELECT 1 FROM tbl_mapping_delegation dm WHERE dm.user_id = ${userIdExpr} AND ${activeDelegationSql('dm')}))
    OR EXISTS (
      SELECT 1 FROM tbl_mapping_delegation dd
      WHERE dd.user_id = ${userIdExpr} AND dd.delegate_user_id = @userId AND ${activeDelegationSql('dd')}))
`;

/**
 * Alternates in force now, by mapped user id.
 * @returns {Promise<Map<number, {delegateUserId: number, delegateName: string,
 *   delegateCode: string, delegateEmail: string, toDate: Date}>>}
 */
async function getActiveDelegations(pool) {
  let rows = [];
  try {
    rows = (await pool.request().query(`
      SELECT d.user_id, d.delegate_user_id, d.to_date,
             e.employee_name, e.employee_code, e.official_email
      FROM tbl_mapping_delegation d
      INNER JOIN tbl_employees e ON e.id = d.delegate_user_id
      WHERE ${activeDelegationSql('d')}
    `)).recordset;
  } catch (error) {
    if (error.number !== 208) throw error; // 030 not applied yet -> no alternates
  }
  return new Map(rows.map((r) => [r.user_id, {
    delegateUserId: r.delegate_user_id,
    delegateName: r.employee_name,
    delegateCode: r.employee_code,
    delegateEmail: r.official_email,
    toDate: r.to_date
  }]));
}

/** Every alternate set up (past, current and future), by mapped user id. */
async function listDelegations(pool) {
  let rows = [];
  try {
    rows = (await pool.request().query(`
      SELECT d.user_id, d.delegate_user_id, d.from_date, d.to_date,
             e.employee_name AS delegate_name, e.employee_code AS delegate_code, e.is_active AS delegate_active,
             CASE WHEN ${activeDelegationSql('d')} THEN 1 ELSE 0 END AS in_force,
             CASE WHEN d.from_date > ${TODAY_IST_SQL} THEN 1 ELSE 0 END AS upcoming
      FROM tbl_mapping_delegation d
      INNER JOIN tbl_employees e ON e.id = d.delegate_user_id
    `)).recordset;
  } catch (error) {
    if (error.number !== 208) throw error;
  }
  return new Map(rows.map((r) => [r.user_id, r]));
}

/** Sets (or replaces) a user's alternate. */
async function saveDelegation(pool, { userId, delegateUserId, fromDate, toDate, updatedBy }) {
  await pool.request()
    .input('userId', sql.Int, userId)
    .input('delegateId', sql.Int, delegateUserId)
    .input('fromDate', sql.Date, fromDate)
    .input('toDate', sql.Date, toDate)
    .input('by', sql.Int, updatedBy || null)
    .query(`
      MERGE tbl_mapping_delegation AS t
      USING (SELECT @userId AS user_id) AS s ON t.user_id = s.user_id
      WHEN MATCHED THEN UPDATE SET delegate_user_id = @delegateId, from_date = @fromDate, to_date = @toDate,
                                   updated_by = @by, updated_at = GETUTCDATE()
      WHEN NOT MATCHED THEN INSERT (user_id, delegate_user_id, from_date, to_date, updated_by)
                            VALUES (@userId, @delegateId, @fromDate, @toDate, @by);
    `);
}

async function removeDelegation(pool, userId) {
  const result = await pool.request().input('userId', sql.Int, userId)
    .query('DELETE FROM tbl_mapping_delegation OUTPUT DELETED.delegation_id WHERE user_id = @userId');
  return result.recordset.length > 0;
}

module.exports = {
  activeDelegationSql,
  mappedToMeSql,
  getActiveDelegations,
  listDelegations,
  saveDelegation,
  removeDelegation
};
