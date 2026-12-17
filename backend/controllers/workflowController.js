const { connectDB } = require('../config/db');
const { writeAuditLog } = require('../utils/auditLog');
const workflowRules = require('../utils/workflowRules');
const {
  REQUEST_TYPES,
  WORKFLOW_ROLES,
  WORKFLOW_ROLE_LABELS,
  getAllWorkflows,
  validateWorkflowInput,
  validateSpecificUsers,
  workflowUserNames,
  saveWorkflow,
  previewWorkflow,
  listBusinessHeads,
  MAX_STEPS
} = require('../utils/approvalWorkflow');
const { assignableRoles, ROLE_LABELS } = require('../utils/rbac');
const { getRequestTypeSettings, saveRequestTypeSetting } = require('../utils/requestTypeSettings');

const idList = (value, max = 20) => String(value || '')
  .split(',')
  .map((v) => Number(v))
  .filter((v) => Number.isInteger(v) && v > 0)
  .slice(0, max);

/**
 * GET /api/workflows
 * Every request type's Approval + Policy Deviation workflow (Main Admin screen).
 * A Specific User step is 'User:<id>'; `users` gives their names.
 */
const listWorkflows = async (req, res) => {
  try {
    const pool = await connectDB();
    const workflows = await getAllWorkflows(pool);
    return res.status(200).json({
      workflows,
      users: await workflowUserNames(pool, workflows),
      requestTypes: REQUEST_TYPES,
      roles: WORKFLOW_ROLES.map((code) => ({ code, label: WORKFLOW_ROLE_LABELS[code] })),
      settings: await getRequestTypeSettings(pool)
    });
  } catch (error) {
    console.error('Failed to load approval workflows:', error);
    return res.status(500).json({ message: 'Server error while loading approval workflows.' });
  }
};

/**
 * PUT /api/workflows
 * Body: { requestTypes: ['Car', 'Train'], approval: ['Manager', 'User:42', 'HRAdmin'], deviation: ['BusinessHead'] }
 * ('User:<id>' = a Specific User step: that one person approves.)
 * Saves the same workflow for every listed request type (one or many).
 * Requests already in progress keep the steps they started with; the
 * new workflow applies to requests submitted from now on.
 */
const updateWorkflows = async (req, res) => {
  const { requestTypes, approval, deviation } = req.body || {};
  const error = validateWorkflowInput({ requestTypes, approval, deviation });
  if (error) return res.status(400).json({ message: error });

  try {
    const pool = await connectDB();
    const userError = await validateSpecificUsers(pool, { approval, deviation });
    if (userError) return res.status(400).json({ message: userError });
    await saveWorkflow(pool, { requestTypes, approval, deviation }, req.user.userId);
    await writeAuditLog({
      requestId: null,
      userId: req.user.userId,
      action: 'ApprovalWorkflowUpdated',
      newValue: `${requestTypes.join(', ')}: approval=${approval.join(' > ')}; deviation=${deviation.join(' > ')}`
    }).catch(() => {});
    const workflows = await getAllWorkflows(pool);
    return res.status(200).json({
      message: `Workflow saved for ${requestTypes.join(', ')}.`,
      workflows,
      users: await workflowUserNames(pool, workflows)
    });
  } catch (err) {
    if (err.number === 547 || err.number === 207) {
      return res.status(500).json({ message: 'Run database/scripts/030_bh_pick_specific_approver_mapping_alternate.sql to use Specific User steps.' });
    }
    console.error('Failed to save approval workflow:', err);
    return res.status(500).json({ message: 'Server error while saving the approval workflow.' });
  }
};

/**
 * GET /api/workflows/preview?requestType=Car&travelerId=12&bookingFor=Self&memberIds=5,9&businessHeadId=7
 * Who will approve this booking, step by step (Book Travel review step).
 * Group: memberIds = employee ids of the other travelers — the approvers
 * are resolved automatically from everyone travelling. When a Business
 * Head travels (businessHeadTravelling in the reply), businessHeadId is
 * the Business Head the requester picked.
 */
const previewForBooking = async (req, res) => {
  try {
    const pool = await connectDB();
    const travelerId = Number(req.query.travelerId) || req.user.userId;
    const preview = await previewWorkflow(pool, {
      requestType: req.query.requestType,
      travelerUserId: travelerId,
      requesterUserId: req.user.userId,
      bookingFor: req.query.bookingFor || 'Self',
      memberEmployeeIds: idList(req.query.memberIds),
      selectedBusinessHeadId: Number(req.query.businessHeadId) || null,
      hotelRequired: req.query.hotelRequired === 'true' || req.query.hotelRequired === '1',
      carRequired: req.query.carRequired === 'true' || req.query.carRequired === '1'
    });
    return res.status(200).json(preview);
  } catch (error) {
    console.error('Failed to preview approval workflow:', error);
    return res.status(500).json({ message: 'Server error while loading the approval route.' });
  }
};

/**
 * GET /api/workflows/business-heads?exclude=5,9
 * Group Booking with a Business Head travelling: the Business Heads the
 * requester can pick as approver (travelers in `exclude` left out).
 */
const businessHeadsForGroup = async (req, res) => {
  try {
    const pool = await connectDB();
    const rows = await listBusinessHeads(pool, [req.user.userId, ...idList(req.query.exclude)]);
    return res.status(200).json({ rows });
  } catch (error) {
    console.error('Failed to list Business Heads:', error);
    return res.status(500).json({ message: 'Server error while loading Business Heads.' });
  }
};

// ---------------------------------------------------------------------------
// Special workflows (utils/workflowRules.js)
// ---------------------------------------------------------------------------

const RULES_NOT_SET_UP = 'Special workflows are not set up in the database yet: run database/scripts/037_workflow_rules_email_status.sql.';

function ruleInput(body) {
  return {
    name: body?.name,
    matchType: body?.matchType,
    matchValue: body?.matchValue,
    requestTypes: Array.isArray(body?.requestTypes) ? body.requestTypes : [],
    approval: Array.isArray(body?.approval) ? body.approval : [],
    deviation: Array.isArray(body?.deviation) ? body.deviation : [],
    isActive: body?.isActive !== false
  };
}

async function rulesResponse(pool) {
  const rules = await workflowRules.listRules(pool);
  const asWorkflows = Object.fromEntries(rules.map((r) => [r.ruleId, { Approval: r.approval, Deviation: r.deviation }]));
  return { rules, users: await workflowUserNames(pool, asWorkflows) };
}

/** GET /api/workflows/rules — every Special workflow + the form's options. */
const listRules = async (req, res) => {
  try {
    const pool = await connectDB();
    return res.json({
      ...(await rulesResponse(pool)),
      options: {
        ...(await workflowRules.ruleOptions(pool)),
        roles: assignableRoles().map((code) => ({ code, label: ROLE_LABELS[code] })),
        matchTypes: workflowRules.MATCH_TYPES.map((code) => ({ code, label: workflowRules.MATCH_LABELS[code] })),
        requestTypes: REQUEST_TYPES
      }
    });
  } catch (error) {
    console.error('Failed to load special workflows:', error);
    return res.status(500).json({ message: 'Server error while loading the special workflows.' });
  }
};

async function saveRuleHandler(req, res, ruleId) {
  const input = ruleInput(req.body);
  const error = workflowRules.validateRuleInput(input, { requestTypes: REQUEST_TYPES, workflowRoles: WORKFLOW_ROLES, maxSteps: MAX_STEPS });
  if (error) return res.status(400).json({ message: error });
  try {
    const pool = await connectDB();
    const userError = await validateSpecificUsers(pool, { approval: input.approval, deviation: input.deviation });
    if (userError) return res.status(400).json({ message: userError });
    const id = await workflowRules.saveRule(pool, ruleId, input, req.user.userId);
    if (!id) return res.status(404).json({ message: 'Special workflow not found.' });
    await writeAuditLog({
      userId: req.user.userId,
      action: ruleId ? 'SpecialWorkflowUpdated' : 'SpecialWorkflowCreated',
      newValue: `#${id} ${input.name}: ${input.matchType}=${input.matchValue}; types=${input.requestTypes.join(',') || 'all'}; `
        + `approval=${input.approval.join(' > ')}; deviation=${input.deviation.join(' > ') || '(normal)'}`
    }).catch(() => {});
    return res.json({ message: `Special workflow "${String(input.name).trim()}" saved.`, ...(await rulesResponse(pool)) });
  } catch (err) {
    if (err.number === 208) return res.status(500).json({ message: RULES_NOT_SET_UP });
    console.error('Failed to save special workflow:', err);
    return res.status(500).json({ message: 'Server error while saving the special workflow.' });
  }
}

/** POST /api/workflows/rules */
const createRule = (req, res) => saveRuleHandler(req, res, null);
/** PUT /api/workflows/rules/:id */
const updateRule = (req, res) => saveRuleHandler(req, res, Number(req.params.id));

/** PUT /api/workflows/rules/:id/active  Body: { isActive } */
const setRuleActive = async (req, res) => {
  try {
    const pool = await connectDB();
    const isActive = req.body?.isActive !== false;
    const found = await workflowRules.setRuleActive(pool, Number(req.params.id), isActive, req.user.userId);
    if (!found) return res.status(404).json({ message: 'Special workflow not found.' });
    return res.json({ message: isActive ? 'Special workflow switched ON.' : 'Special workflow switched OFF: the normal workflow is used.', ...(await rulesResponse(pool)) });
  } catch (error) {
    console.error('Failed to switch special workflow:', error);
    return res.status(500).json({ message: 'Server error while switching the special workflow.' });
  }
};

/** DELETE /api/workflows/rules/:id */
const deleteRule = async (req, res) => {
  try {
    const pool = await connectDB();
    const found = await workflowRules.deleteRule(pool, Number(req.params.id));
    if (!found) return res.status(404).json({ message: 'Special workflow not found.' });
    await writeAuditLog({ userId: req.user.userId, action: 'SpecialWorkflowDeleted', newValue: `#${req.params.id}` }).catch(() => {});
    return res.json({ message: 'Special workflow deleted. Those travelers follow the normal workflow again.', ...(await rulesResponse(pool)) });
  } catch (error) {
    console.error('Failed to delete special workflow:', error);
    return res.status(500).json({ message: 'Server error while deleting the special workflow.' });
  }
};

/**
 * PUT /api/workflows/settings  Body: { requestType, quotationsEnabled }
 * Per request type: is the vendor quotation option used at all?
 */
const updateSettings = async (req, res) => {
  const { requestType, quotationsEnabled } = req.body || {};
  if (!REQUEST_TYPES.includes(requestType)) return res.status(400).json({ message: 'Unknown request type.' });
  try {
    const pool = await connectDB();
    await saveRequestTypeSetting(pool, requestType, { quotationsEnabled: Boolean(quotationsEnabled) }, req.user.userId);
    await writeAuditLog({
      userId: req.user.userId, action: 'RequestTypeSettingUpdated', newValue: `${requestType}: quotations=${Boolean(quotationsEnabled)}`
    }).catch(() => {});
    return res.json({
      message: `Vendor quotations ${quotationsEnabled ? 'switched ON' : 'switched OFF'} for ${requestType}.`,
      settings: await getRequestTypeSettings(pool)
    });
  } catch (error) {
    if (error.number === 208) return res.status(500).json({ message: 'Run database/scripts/043_dedicated_workflows_travel_options.sql first.' });
    console.error('Failed to save request type setting:', error);
    return res.status(500).json({ message: 'Server error while saving the setting.' });
  }
};

module.exports = {
  updateSettings,
  listWorkflows, updateWorkflows, previewForBooking, businessHeadsForGroup,
  listRules, createRule, updateRule, setRuleActive, deleteRule
};
