const { sql } = require('../config/db');
const { ROLES } = require('./rbac');
const { getActiveDelegations, mappedToMeSql } = require('./mappingDelegation');

/**
 * Finance routing for expense claims, driven by the same mapping
 * master as HR Admins (tbl_hr_admin_service_mapping) with
 * service_type = 'Finance' — Main Admin maps each Finance user to one
 * or more profit centers (or ALL) from the "HR Admin / Finance
 * Mapping" screen.
 *
 * Who handles a claim, for the claim's travel-request profit center:
 *   1. Finance users mapped to that exact profit center, else
 *   2. Finance users mapped to ALL, else
 *   3. every active Finance user (nobody mapped yet — so a claim never
 *      gets stuck just because the mapping hasn't been set up).
 * MainAdmin can always act.
 * A mapped Finance user with an alternate in force (e.g. on leave —
 * utils/mappingDelegation.js) is replaced by that alternate.
 */
async function resolveFinanceUsersForProfitCenter(pool, profitCenter) {
  const mapped = (await pool.request()
    .input('profitCenter', sql.NVarChar, profitCenter || '')
    .query(`
      SELECT m.user_id, m.profit_center_or_location, e.employee_name, e.official_email
      FROM tbl_hr_admin_service_mapping m
      INNER JOIN tbl_employees e ON e.id = m.user_id
      WHERE m.service_type = 'Finance' AND m.is_active = 1 AND e.is_active = 1 AND e.role = 'Finance'
        AND (m.profit_center_or_location = @profitCenter OR m.profit_center_or_location = 'ALL')
    `)).recordset;

  const exact = mapped.filter((m) => m.profit_center_or_location === profitCenter);
  const chosen = exact.length > 0 ? exact : mapped;
  if (chosen.length > 0) {
    const delegations = await getActiveDelegations(pool);
    const users = [];
    chosen.forEach((m) => {
      const alternate = delegations.get(m.user_id);
      const user = alternate
        ? { userId: alternate.delegateUserId, name: alternate.delegateName, onBehalfOf: m.employee_name }
        : { userId: m.user_id, name: m.employee_name };
      if (!users.some((u) => u.userId === user.userId)) users.push(user);
    });
    return { users, matchedOn: exact.length > 0 ? 'exact' : 'wildcard' };
  }

  const everyone = (await pool.request().query(`
    SELECT id AS user_id, employee_name FROM tbl_employees WHERE role = 'Finance' AND is_active = 1
  `)).recordset;
  return { users: everyone.map((m) => ({ userId: m.user_id, name: m.employee_name })), matchedOn: 'fallback' };
}

async function canActAsFinance(pool, user, profitCenter) {
  if (!user) return false;
  if (user.role === ROLES.MAIN_ADMIN) return true;
  if (user.role !== ROLES.FINANCE) return false;
  const { users } = await resolveFinanceUsersForProfitCenter(pool, profitCenter);
  return users.some((u) => u.userId === user.userId);
}

/**
 * SQL fragment (uses @userId and a `pc` column expression) — true when
 * the Finance user handles that profit center under the rules above.
 */
function financeMatchSql(pcExpr) {
  return `(
    EXISTS (SELECT 1 FROM tbl_hr_admin_service_mapping fm
            WHERE fm.service_type = 'Finance' AND fm.is_active = 1 AND ${mappedToMeSql('fm.user_id')}
              AND fm.profit_center_or_location = ${pcExpr})
    OR (
      NOT EXISTS (SELECT 1 FROM tbl_hr_admin_service_mapping fx INNER JOIN tbl_employees fe ON fe.id = fx.user_id
                  WHERE fx.service_type = 'Finance' AND fx.is_active = 1 AND fe.is_active = 1 AND fx.profit_center_or_location = ${pcExpr})
      AND (
        EXISTS (SELECT 1 FROM tbl_hr_admin_service_mapping fa
                WHERE fa.service_type = 'Finance' AND fa.is_active = 1 AND ${mappedToMeSql('fa.user_id')} AND fa.profit_center_or_location = 'ALL')
        OR NOT EXISTS (SELECT 1 FROM tbl_hr_admin_service_mapping fy INNER JOIN tbl_employees fe2 ON fe2.id = fy.user_id
                       WHERE fy.service_type = 'Finance' AND fy.is_active = 1 AND fe2.is_active = 1 AND fy.profit_center_or_location = 'ALL')
      )
    )
  )`;
}

module.exports = { resolveFinanceUsersForProfitCenter, canActAsFinance, financeMatchSql };
