const { sql } = require('../config/db');
const { ageSql } = require('./age');

/**
 * Fetches one employee's full profile by id, including their
 * Reporting Manager / Business Head names — this is what powers the
 * Step 1 auto-fill (Self / On Behalf Of) on the booking form, and
 * approver resolution when a request is submitted.
 *
 * Takes an explicit `pool` (from connectDB()) rather than the bare
 * `new sql.Request()` this used previously — see the fix note in
 * backend/config/db.js explaining why the implicit-global-pool pattern
 * causes ENOCONN/"No connection is specified for that request" errors.
 * Every caller must now do `getEmployeeProfileById(pool, employeeId)`.
 */
async function getEmployeeProfileById(pool, employeeId) {
  const request = pool.request();
  request.input('id', sql.Int, employeeId);

  const result = await request.query(`
    SELECT
      e.id, e.employee_code, e.employee_name, e.official_email, e.mobile_number,
      e.designation, e.grade, e.department, e.profit_center, e.company_code,
      e.plant_location, e.role, e.is_active,
      e.reporting_manager_id, rm.employee_name AS reporting_manager_name, rm.official_email AS reporting_manager_email,
      rm.is_active AS reporting_manager_active,
      e.business_head_id, bh.employee_name AS business_head_name,
      e.frequent_flyer_number, e.passport_number, e.aadhaar_number, e.name_as_per_aadhaar,
      e.other_govt_id_type, e.other_govt_id_number,
      e.preferred_seat, e.preferred_meal, e.preferred_class,
      -- Age only — the Date of Birth itself is never returned outside
      -- the Main Admin's Employee Master screen.
      ${ageSql('e.date_of_birth')} AS age_years
    FROM tbl_employees e
    LEFT JOIN tbl_employees rm ON rm.id = e.reporting_manager_id
    LEFT JOIN tbl_employees bh ON bh.id = e.business_head_id
    WHERE e.id = @id
  `);

  return result.recordset[0] || null;
}

/**
 * Resolves the approver for a new request / expense claim: the given
 * employee's REPORTING MANAGER, falling back to their Business Head if no
 * (active) reporting manager is set. There is no HOD step. Returns
 * null if neither exists (caller should treat this as a validation error
 * — a request can't be submitted with nobody to approve it).
 *
 * Same `pool`-first signature as getEmployeeProfileById above, for the
 * same reason.
 */
async function resolveApproverForEmployee(pool, employeeId) {
  const profile = await getEmployeeProfileById(pool, employeeId);
  if (!profile) return null;

  if (profile.reporting_manager_id && profile.reporting_manager_active && profile.reporting_manager_id !== profile.id) {
    return { userId: profile.reporting_manager_id, name: profile.reporting_manager_name, level: 'Manager' };
  }
  if (profile.business_head_id) {
    return { userId: profile.business_head_id, name: profile.business_head_name, level: 'BusinessHead' };
  }
  return null;
}

module.exports = { getEmployeeProfileById, resolveApproverForEmployee };