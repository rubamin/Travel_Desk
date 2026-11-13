const { sql } = require('../config/db');

/**
 * Alternate user on the Admin / HR & Finance Mapping + the mapped user's
 * own leave (database/scripts/033).
 *
 *  - The Main Admin picks ONE alternate per mapped user (tbl_mapping_delegation)
 *    — no dates.
 *  - The mapped user adds their leave from My Profile (tbl_user_leaves).
 *  - While a leave covers today (IST, both days included) and the alternate
 *    is an active user, everything mapped to the user is handled by the
 *    alternate instead: routing, notifications, approve / book rights and
 *    list pages. From the day after the leave it is the user's again.
 *    No leave today, or no / inactive alternate -> the user handles it.
 */

// Today in IST, as a DATE.
const TODAY_IST_SQL = 'CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE)';

/** "User `userIdExpr` is on leave today" (a non-cancelled leave covers today). */
const onLeaveTodaySql = (userIdExpr) => `
  EXISTS (SELECT 1 FROM tbl_user_leaves lv
          WHERE lv.user_id = ${userIdExpr} AND lv.is_cancelled = 0
            AND lv.from_date <= ${TODAY_IST_SQL} AND lv.to_date >= ${TODAY_IST_SQL})
`;

/** "Delegation row `d` is in force now": its user is on leave today and the alternate is active. */
const activeDelegationSql = (alias = 'd') => `
  ${onLeaveTodaySql(`${alias}.user_id`)}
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

const missingTable = (error) => error.number === 208; // 030 / 033 not applied yet

/**
 * Alternates in force now (user on leave today), by mapped user id.
 * @returns {Promise<Map<number, {delegateUserId: number, delegateName: string,
 *   delegateCode: string, delegateEmail: string, toDate: Date}>>}
 */
async function getActiveDelegations(pool) {
  let rows = [];
  try {
    rows = (await pool.request().query(`
      SELECT d.user_id, d.delegate_user_id,
             (SELECT MAX(lv.to_date) FROM tbl_user_leaves lv
              WHERE lv.user_id = d.user_id AND lv.is_cancelled = 0
                AND lv.from_date <= ${TODAY_IST_SQL} AND lv.to_date >= ${TODAY_IST_SQL}) AS to_date,
             e.employee_name, e.employee_code, e.official_email
      FROM tbl_mapping_delegation d
      INNER JOIN tbl_employees e ON e.id = d.delegate_user_id
      WHERE ${activeDelegationSql('d')}
    `)).recordset;
  } catch (error) {
    if (!missingTable(error)) throw error;
  }
  return new Map(rows.map((r) => [r.user_id, {
    delegateUserId: r.delegate_user_id,
    delegateName: r.employee_name,
    delegateCode: r.employee_code,
    delegateEmail: r.official_email,
    toDate: r.to_date
  }]));
}

/**
 * Leave status of every user with a current or upcoming leave, by user id:
 * { on_leave_to: 'YYYY-MM-DD'|null, next_from, next_to }.
 */
async function getLeaveStatuses(pool) {
  let rows = [];
  try {
    rows = (await pool.request().query(`
      SELECT user_id,
             CONVERT(VARCHAR(10), from_date, 23) AS from_date,
             CONVERT(VARCHAR(10), to_date, 23) AS to_date,
             CASE WHEN from_date <= ${TODAY_IST_SQL} THEN 1 ELSE 0 END AS started
      FROM tbl_user_leaves
      WHERE is_cancelled = 0 AND to_date >= ${TODAY_IST_SQL}
      ORDER BY user_id, from_date
    `)).recordset;
  } catch (error) {
    if (!missingTable(error)) throw error;
  }
  const map = new Map();
  rows.forEach((r) => {
    const s = map.get(r.user_id) || { on_leave_to: null, next_from: null, next_to: null };
    if (r.started) s.on_leave_to = r.to_date;
    else if (!s.next_from) { s.next_from = r.from_date; s.next_to = r.to_date; }
    map.set(r.user_id, s);
  });
  return map;
}

/**
 * Every alternate that is set, by mapped user id, with the user's leave
 * status: in_force (on leave today + alternate active), on_leave_to,
 * next_from / next_to.
 */
async function listDelegations(pool) {
  let rows = [];
  try {
    rows = (await pool.request().query(`
      SELECT d.user_id, d.delegate_user_id,
             e.employee_name AS delegate_name, e.employee_code AS delegate_code, e.is_active AS delegate_active
      FROM tbl_mapping_delegation d
      INNER JOIN tbl_employees e ON e.id = d.delegate_user_id
    `)).recordset;
  } catch (error) {
    if (!missingTable(error)) throw error;
  }
  const leaves = await getLeaveStatuses(pool);
  return new Map(rows.map((r) => {
    const leave = leaves.get(r.user_id) || {};
    return [r.user_id, {
      ...r,
      on_leave_to: leave.on_leave_to || null,
      next_from: leave.next_from || null,
      next_to: leave.next_to || null,
      in_force: Boolean(leave.on_leave_to && r.delegate_active)
    }];
  }));
}

/** The alternate set for one user (or null). */
async function getDelegationForUser(pool, userId) {
  try {
    const result = await pool.request().input('userId', sql.Int, userId).query(`
      SELECT d.delegate_user_id, e.employee_name AS delegate_name, e.employee_code AS delegate_code,
             e.official_email AS delegate_email, e.is_active AS delegate_active
      FROM tbl_mapping_delegation d
      INNER JOIN tbl_employees e ON e.id = d.delegate_user_id
      WHERE d.user_id = @userId
    `);
    return result.recordset[0] || null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/** Sets (or replaces) a user's alternate. */
async function saveDelegation(pool, { userId, delegateUserId, updatedBy }) {
  await pool.request()
    .input('userId', sql.Int, userId)
    .input('delegateId', sql.Int, delegateUserId)
    .input('by', sql.Int, updatedBy || null)
    .query(`
      MERGE tbl_mapping_delegation AS t
      USING (SELECT @userId AS user_id) AS s ON t.user_id = s.user_id
      WHEN MATCHED THEN UPDATE SET delegate_user_id = @delegateId, updated_by = @by, updated_at = GETUTCDATE()
      WHEN NOT MATCHED THEN INSERT (user_id, delegate_user_id, updated_by)
                            VALUES (@userId, @delegateId, @by);
    `);
}

async function removeDelegation(pool, userId) {
  const result = await pool.request().input('userId', sql.Int, userId)
    .query('DELETE FROM tbl_mapping_delegation OUTPUT DELETED.delegation_id WHERE user_id = @userId');
  return result.recordset.length > 0;
}

module.exports = {
  TODAY_IST_SQL,
  onLeaveTodaySql,
  activeDelegationSql,
  mappedToMeSql,
  getActiveDelegations,
  getLeaveStatuses,
  listDelegations,
  getDelegationForUser,
  saveDelegation,
  removeDelegation
};
