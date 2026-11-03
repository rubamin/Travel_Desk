const { connectDB } = require('../config/db');
const { writeAuditLog } = require('../utils/auditLog');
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
  listBusinessHeads
} = require('../utils/approvalWorkflow');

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
      roles: WORKFLOW_ROLES.map((code) => ({ code, label: WORKFLOW_ROLE_LABELS[code] }))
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
      selectedBusinessHeadId: Number(req.query.businessHeadId) || null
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

module.exports = { listWorkflows, updateWorkflows, previewForBooking, businessHeadsForGroup };
