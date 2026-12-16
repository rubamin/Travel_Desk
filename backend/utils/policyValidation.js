const { sql } = require('../config/db');
const { resolvePolicyGrades } = require('./gradePolicy');

/**
 * Checks a request against tbl_travel_policy for the employee's grade
 * + the chosen request_type. Called at submission time, before the
 * request goes to the Reporting Manager (see requestController.js: createTravelRequest),
 * and again on-demand by requestController.js's getBudgetCheck helper
 * (used by GET /requests and GET /requests/:id to power the BRD §7
 * "High Budget" warning in ApprovalInbox.jsx / ApprovalDecisionPanel.jsx)
 * — this is "the existing budget-check function" both reuse; policy.max_amount
 * is the configured threshold.
 *
 * Takes an explicit `pool` (from connectDB()) rather than the bare
 * `new sql.Request()` this used previously — see the fix note in
 * backend/config/db.js explaining why the implicit-global-pool
 * pattern is unreliable; callers now do `validatePolicy(pool, ...)`.
 *
 * @param {import('mssql').ConnectionPool} pool
 * @param {string} employeeGrade - tbl_employees.grade
 * @param {string} requestType - 'Car'|'Train'|'Flight-Domestic'|'Flight-International'
 * @param {number} budgetAmount
 * @param {number} [travelerCount=1] - Group Booking: the budget covers every
 *   traveler, so the per-person cap is multiplied by this.
 * @returns {Promise<{isDeviation: boolean, reason: string|null, policy: object|null, maxTotal: number|null}>}
 */
async function validatePolicy(pool, employeeGrade, requestType, budgetAmount, travelerCount = 1) {
  const count = Math.max(1, Number(travelerCount) || 1);
  // Employee grade -> policy grade via tbl_grade_policy_mapping (see
  // utils/gradePolicy.js); falls back to the raw grade.
  const gradeCandidates = await resolvePolicyGrades(pool, employeeGrade);
  let result = { recordset: [] };
  for (const candidate of gradeCandidates) {
    const request = pool.request();
    request.input('grade', sql.NVarChar, candidate);
    request.input('requestType', sql.VarChar, requestType);
    // eslint-disable-next-line no-await-in-loop
    result = await request.query(`
      SELECT TOP 1 policy_id, grade_or_designation, is_eligible, max_amount, remarks
      FROM tbl_travel_policy
      WHERE grade_or_designation = @grade AND request_type = @requestType AND is_active = 1
    `);
    if (result.recordset.length > 0) break;
  }

  // No policy row at all for this grade+type combination — treat as
  // "no explicit rule", i.e. not a deviation. A MainAdmin who wants
  // stricter defaults should add a row rather than rely on an absence
  // being interpreted as ineligible, which would silently block
  // requests for grades nobody has configured yet.
  if (result.recordset.length === 0) {
    return { isDeviation: false, reason: null, policy: null };
  }

  const policy = result.recordset[0];

  if (!policy.is_eligible) {
    return {
      isDeviation: true,
      reason: `Grade "${employeeGrade}"${policy.grade_or_designation !== employeeGrade ? ` (${policy.grade_or_designation})` : ''} is not eligible for ${requestType} per travel policy.${policy.remarks ? ` (${policy.remarks})` : ''}`,
      policy
    };
  }

  const maxTotal = policy.max_amount === null ? null : Number(policy.max_amount) * count;
  if (maxTotal !== null && Number(budgetAmount) > maxTotal) {
    return {
      isDeviation: true,
      reason: `Budget amount (${budgetAmount}) exceeds the policy cap of ${maxTotal}${count > 1 ? ` (${policy.max_amount} x ${count} travelers)` : ''} for grade "${employeeGrade}" on ${requestType}.`,
      policy,
      maxTotal
    };
  }

  return { isDeviation: false, reason: null, policy, maxTotal };
}

module.exports = { validatePolicy };