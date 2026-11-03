const { sql } = require('../config/db');

/**
 * Employee Master stores the SAP grade (e.g. "901-901"); Travel Policy
 * and Hotel Policy rows are written per policy grade band (e.g.
 * "Grade-VI and below"). tbl_grade_policy_mapping (uploaded from the
 * "Grade Mapping" sheet) links the two.
 *
 * Returns the grade values to look policies up by, best match first:
 * the mapped policy grade (if any), then the raw employee grade, then
 * the designation — so a policy written directly against a grade or a
 * designation keeps working too.
 *
 * @param {import('mssql').ConnectionPool} pool
 * @param {string} employeeGrade
 * @param {string} [designation]
 * @returns {Promise<string[]>}
 */
async function resolvePolicyGrades(pool, employeeGrade, designation) {
  const candidates = [];
  const grade = String(employeeGrade || '').trim();
  if (grade) {
    try {
      const result = await pool.request()
        .input('grade', sql.NVarChar, grade)
        .query('SELECT TOP 1 policy_grade FROM tbl_grade_policy_mapping WHERE employee_grade = @grade AND is_active = 1');
      const mapped = result.recordset[0]?.policy_grade;
      if (mapped) candidates.push(String(mapped).trim());
    } catch (error) {
      // Table missing (migration 021 not run yet) -> just use the raw grade.
      if (error.number !== 208) throw error;
    }
    candidates.push(grade);
  }
  const desig = String(designation || '').trim();
  if (desig) candidates.push(desig);
  return [...new Set(candidates)];
}

module.exports = { resolvePolicyGrades };
