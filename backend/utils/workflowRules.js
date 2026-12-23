// ==========================================================
// Special approval workflows (Main Admin > Approval Workflow >
// Special workflows; database/scripts/037).
//
// The normal workflow (tbl_approval_workflow, per request type) applies
// to everyone. A special rule replaces it for travelers who match:
//   User        - one named employee           (match_value = employee id)
//   Designation - everyone with this post      (match_value = designation)
//   Department  - everyone in this department  (match_value = department)
//   Role        - everyone with this role      (match_value = role code)
// for the request types the rule lists (none listed = all types).
//
// When several active rules match, the most specific wins:
//   User > Designation (post) > Department > Role
// (same type: the lowest rule id, i.e. the oldest). No match = normal
// workflow. A rule's step lists use the same tokens as the normal
// workflow, so a step can be a role or 'User:<id>' (a specific person).
// A rule may leave its Deviation list empty: then the normal Deviation
// steps are used.
// ==========================================================
const { sql } = require('../config/db');

const MATCH_TYPES = Object.freeze(['User', 'Designation', 'Department', 'Role']);
const MATCH_PRIORITY = Object.freeze({ User: 1, Designation: 2, Department: 3, Role: 4 });
const MATCH_LABELS = Object.freeze({
  User: 'Specific user',
  Designation: 'Post (designation)',
  Department: 'Department',
  Role: 'Role'
});
const STEP_STAGES = Object.freeze(['Approval', 'Deviation']);

const norm = (v) => String(v ?? '').trim().toLowerCase();
const splitTypes = (text) => String(text || '').split(',').map((t) => t.trim()).filter(Boolean);

const isMissingTable = (error) => error && (error.number === 208 || /Invalid object name 'tbl_approval_workflow_rule/i.test(error.message || ''));

/** Every rule with its steps (inactive ones too). [] when 037 isn't run. */
async function listRules(pool) {
  let rules;
  let steps;
  try {
    rules = (await pool.request().query(`
      SELECT r.rule_id, r.rule_name, r.match_type, r.match_value, r.request_types, r.is_active,
             r.updated_at, e.employee_name AS updated_by_name,
             CASE WHEN r.match_type = 'User' THEN u.employee_name + ' (' + u.employee_code + ')' END AS match_user_name
      FROM tbl_approval_workflow_rule r
      LEFT JOIN tbl_employees e ON e.id = r.updated_by
      LEFT JOIN tbl_employees u ON r.match_type = 'User' AND u.id = TRY_CONVERT(INT, r.match_value)
      ORDER BY r.rule_id
    `)).recordset;
    steps = (await pool.request().query(`
      SELECT rule_id, stage, step_order, approver_role, approver_user_id
      FROM tbl_approval_workflow_rule_step
      ORDER BY rule_id, stage, step_order
    `)).recordset;
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }

  return rules.map((r) => {
    const own = steps.filter((s) => s.rule_id === r.rule_id);
    const tokens = (stage) => own.filter((s) => s.stage === stage)
      .map((s) => (s.approver_role === 'SpecificUser' ? `User:${s.approver_user_id}` : s.approver_role));
    return {
      ruleId: r.rule_id,
      name: r.rule_name,
      matchType: r.match_type,
      matchValue: r.match_value,
      matchUserName: r.match_user_name || null,
      requestTypes: splitTypes(r.request_types),
      isActive: Boolean(r.is_active),
      approval: tokens('Approval'),
      deviation: tokens('Deviation'),
      updatedAt: r.updated_at,
      updatedByName: r.updated_by_name || null
    };
  });
}

/** Does `rule` apply to this traveler (employee row) and request type? */
function ruleMatches(rule, traveler, requestType) {
  if (!rule.isActive || !traveler) return false;
  if (rule.requestTypes.length > 0 && !rule.requestTypes.includes(requestType)) return false;
  switch (rule.matchType) {
    case 'User': return String(traveler.id) === String(rule.matchValue).trim();
    case 'Designation': return norm(traveler.designation) !== '' && norm(traveler.designation) === norm(rule.matchValue);
    case 'Department': return norm(traveler.department) !== '' && norm(traveler.department) === norm(rule.matchValue);
    case 'Role': return norm(traveler.role) === norm(rule.matchValue);
    default: return false;
  }
}

/**
 * The special rule for this traveler + request type (most specific wins),
 * or null = use the normal workflow.
 */
async function findMatchingRule(pool, travelerUserId, requestType) {
  if (!travelerUserId) return null;
  const rules = (await listRules(pool)).filter((r) => r.isActive);
  if (rules.length === 0) return null;
  const traveler = (await pool.request().input('id', sql.Int, travelerUserId).query(
    'SELECT id, designation, department, role FROM tbl_employees WHERE id = @id'
  )).recordset[0];
  const matching = rules.filter((r) => ruleMatches(r, traveler, requestType));
  matching.sort((a, b) => (MATCH_PRIORITY[a.matchType] - MATCH_PRIORITY[b.matchType]) || (a.ruleId - b.ruleId));
  return matching[0] || null;
}

/** Returns an error message, or null when the rule is valid. */
function validateRuleInput(input, { requestTypes, workflowRoles, maxSteps }) {
  const { name, matchType, matchValue, approval, deviation } = input;
  if (!String(name || '').trim()) return 'Give the special workflow a name.';
  if (String(name).length > 150) return 'The name can be at most 150 characters.';
  if (!MATCH_TYPES.includes(matchType)) return 'Choose who this workflow is for (user, post, department or role).';
  if (!String(matchValue ?? '').trim()) return `Choose the ${MATCH_LABELS[matchType].toLowerCase()} this workflow is for.`;
  if (matchType === 'User' && !(Number(matchValue) > 0)) return 'Pick the employee this workflow is for.';
  const badType = (input.requestTypes || []).find((t) => !requestTypes.includes(t));
  if (badType) return `Unknown request type "${badType}".`;
  if (!Array.isArray(approval) || approval.length === 0) return 'Add at least one approval step.';
  for (const [label, list] of [['Approval', approval], ['Policy Deviation', deviation || []]]) {
    if (list.length > maxSteps) return `${label} steps can be at most ${maxSteps}.`;
    const bad = list.find((token) => {
      const text = String(token || '');
      if (text.startsWith('User:')) return !(Number(text.slice(5)) > 0);
      return !workflowRoles.includes(text) || text === 'SpecificUser';
    });
    if (bad !== undefined) return `Unknown approver "${bad}" in the ${label} steps.`;
  }
  // Self Approval (the traveler approves their own trip): one named person only.
  if ([...approval, ...(deviation || [])].includes('Self') && matchType !== 'User') {
    return 'Self Approval can only be used when the special workflow is for a Specific user.';
  }
  return null;
}

/** Creates (ruleId null) or replaces a rule and its steps. Returns the rule id. */
async function saveRule(pool, ruleId, input, userId) {
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const head = new sql.Request(transaction)
      .input('name', sql.NVarChar(150), String(input.name).trim())
      .input('matchType', sql.VarChar(20), input.matchType)
      .input('matchValue', sql.NVarChar(200), String(input.matchValue).trim())
      .input('types', sql.VarChar(200), (input.requestTypes || []).join(',') || null)
      .input('active', sql.Bit, input.isActive !== false)
      .input('userId', sql.Int, userId || null);
    let id = ruleId;
    if (id) {
      head.input('id', sql.Int, id);
      const updated = await head.query(`
        UPDATE tbl_approval_workflow_rule
        SET rule_name = @name, match_type = @matchType, match_value = @matchValue, request_types = @types,
            is_active = @active, updated_by = @userId, updated_at = SYSUTCDATETIME()
        OUTPUT INSERTED.rule_id
        WHERE rule_id = @id
      `);
      if (updated.recordset.length === 0) {
        await transaction.rollback();
        return null;
      }
      await new sql.Request(transaction).input('id', sql.Int, id)
        .query('DELETE FROM tbl_approval_workflow_rule_step WHERE rule_id = @id');
    } else {
      id = (await head.query(`
        INSERT INTO tbl_approval_workflow_rule (rule_name, match_type, match_value, request_types, is_active, updated_by)
        OUTPUT INSERTED.rule_id
        VALUES (@name, @matchType, @matchValue, @types, @active, @userId)
      `)).recordset[0].rule_id;
    }

    for (const [stage, list] of [['Approval', input.approval], ['Deviation', input.deviation || []]]) {
      for (let i = 0; i < list.length; i += 1) {
        const token = String(list[i]);
        const isUser = token.startsWith('User:');
        // eslint-disable-next-line no-await-in-loop
        await new sql.Request(transaction)
          .input('id', sql.Int, id)
          .input('stage', sql.VarChar(20), stage)
          .input('order', sql.Int, i + 1)
          .input('role', sql.VarChar(30), isUser ? 'SpecificUser' : token)
          .input('approverId', sql.Int, isUser ? Number(token.slice(5)) : null)
          .query(`
            INSERT INTO tbl_approval_workflow_rule_step (rule_id, stage, step_order, approver_role, approver_user_id)
            VALUES (@id, @stage, @order, @role, @approverId)
          `);
      }
    }
    await transaction.commit();
    return id;
  } catch (error) {
    try { await transaction.rollback(); } catch (e) { /* already rolled back */ }
    throw error;
  }
}

async function setRuleActive(pool, ruleId, active, userId) {
  const result = await pool.request()
    .input('id', sql.Int, ruleId).input('active', sql.Bit, Boolean(active)).input('userId', sql.Int, userId || null)
    .query(`
      UPDATE tbl_approval_workflow_rule SET is_active = @active, updated_by = @userId, updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.rule_id WHERE rule_id = @id
    `);
  return result.recordset.length > 0;
}

async function deleteRule(pool, ruleId) {
  const result = await pool.request().input('id', sql.Int, ruleId).query(`
    DELETE FROM tbl_approval_workflow_rule_step WHERE rule_id = @id;
    DELETE FROM tbl_approval_workflow_rule OUTPUT DELETED.rule_id WHERE rule_id = @id;
  `);
  return result.recordset.length > 0;
}

/** Values for the rule form: posts and departments in Employee Master. */
async function ruleOptions(pool) {
  const result = await pool.request().query(`
    SELECT DISTINCT 'Designation' AS kind, LTRIM(RTRIM(designation)) AS value FROM tbl_employees
      WHERE designation IS NOT NULL AND LTRIM(RTRIM(designation)) <> ''
    UNION
    SELECT DISTINCT 'Department', LTRIM(RTRIM(department)) FROM tbl_employees
      WHERE department IS NOT NULL AND LTRIM(RTRIM(department)) <> ''
  `);
  const of = (kind) => result.recordset.filter((r) => r.kind === kind).map((r) => r.value).sort((a, b) => a.localeCompare(b));
  return { designations: of('Designation'), departments: of('Department') };
}

module.exports = {
  MATCH_TYPES,
  MATCH_LABELS,
  STEP_STAGES,
  listRules,
  findMatchingRule,
  validateRuleInput,
  saveRule,
  setRuleActive,
  deleteRule,
  ruleOptions
};
