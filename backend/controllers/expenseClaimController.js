const { sql, connectDB } = require('../config/db');
const { writeAuditLog } = require('../utils/auditLog');
const { notify } = require('../utils/notificationService');
const { resolveApproverForEmployee } = require('../utils/employeeProfile');
const { validateBillFiles, persistBillFiles } = require('../utils/expenseBillFiles');
const { recalculateClaimTotal, buildExpenseSummary } = require('../utils/expenseClaims');
const { ROLES } = require('../utils/rbac');
const { resolveFinanceUsersForProfitCenter, canActAsFinance, financeMatchSql } = require('../utils/financeAccess');
const { getRequestTraveler, getRequestHotelStays, computeHotelCap, rupees } = require('../utils/policyCaps');
const { parsePagination, buildPaginatedResponse, hasListFilters } = require('../utils/pagination');
const { isExpenseModuleEnabled } = require('../utils/features');

const PAYMENT_MODES = Object.freeze(['NEFT', 'Payroll', 'Cash', 'Cheque', 'Other']);

async function getTravelRequestRow(pool, requestId) {
  const result = await pool.request().input('id', sql.Int, requestId).query(`
    SELECT request_id, requester_code, target_employee_code, status, budget_amount, advance_amount, profit_center
    FROM tbl_travel_requests WHERE request_id = @id
  `);
  return result.recordset[0] || null;
}

async function getClaimRow(pool, claimId) {
  const result = await pool.request().input('id', sql.Int, claimId).query(`
    SELECT claim_id, request_id, employee_id, total_claimed, status, submitted_at, created_at,
           policy_deviation, approved_amount, finance_user_id, finance_approved_at, settled_at
    FROM tbl_expense_claims WHERE claim_id = @id
  `);
  return result.recordset[0] || null;
}

function isTraveler(travelRequest, employeeId) {
  return travelRequest.requester_code === employeeId || travelRequest.target_employee_code === employeeId;
}

/**
 * POST /api/requests/:id/mark-completed
 * Employee (or the On Behalf Of target) marks their trip as completed.
 * Only allowed once travel dates have passed and a ticket exists.
 */
const markRequestCompleted = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestRow(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    if (!isTraveler(travelRequest, req.user.employeeId)) {
      return res.status(403).json({ message: 'Only the traveler on this request may mark it completed.' });
    }

    if (travelRequest.status !== 'Ticket Uploaded') {
      return res.status(409).json({ message: `This request must be in "Ticket Uploaded" status first (current: "${travelRequest.status}").` });
    }

    const ticketCheck = await pool.request().input('id', sql.Int, id).query('SELECT TOP 1 ticket_id FROM tbl_tickets WHERE request_id = @id');
    if (ticketCheck.recordset.length === 0) {
      return res.status(409).json({ message: 'No ticket has been uploaded for this request yet.' });
    }

    const travelDateCheck = await pool.request().input('id', sql.Int, id).query(`
      SELECT MAX(d) AS last_travel_datetime FROM (
        SELECT COALESCE(arrival_datetime, departure_datetime) AS d FROM tbl_travel_request_journey WHERE request_id = @id
        UNION ALL
        SELECT departure_datetime FROM tbl_travel_request_hotel WHERE request_id = @id  -- hotel check-out
      ) x
    `);
    const lastTravelDatetime = travelDateCheck.recordset[0]?.last_travel_datetime;

    if (lastTravelDatetime && new Date(lastTravelDatetime) > new Date()) {
      return res.status(409).json({ message: 'Travel dates for this request have not passed yet.' });
    }

    // Expense module off: the trip ends here ("Trip Completed" = 'Closed').
    const expenseOn = isExpenseModuleEnabled();
    const nextStatus = expenseOn ? 'Expense Pending' : 'Closed';

    await pool.request().input('id', sql.Int, id).input('status', sql.NVarChar(50), nextStatus).query(`
      UPDATE tbl_travel_requests SET status = @status WHERE request_id = @id
    `);

    await writeAuditLog({ requestId: Number(id), userId: req.user.userId, action: 'MarkedCompleted', newValue: `status=${nextStatus}` });

    return res.status(200).json({
      message: expenseOn ? 'Trip marked as completed. You can now file your expense claim.' : 'Trip marked as completed.'
    });
  } catch (error) {
    console.error('Failed to mark request completed:', error);
    return res.status(500).json({ message: 'Server error while marking the request completed.' });
  }
};

/**
 * POST /api/requests/:id/expense-claim
 * Creates the ExpenseClaim header (Draft). Idempotent — returns the
 * existing open claim if one already exists for this request.
 */
const createExpenseClaim = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestRow(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    if (!isTraveler(travelRequest, req.user.employeeId)) {
      return res.status(403).json({ message: 'Only the traveler on this request may file an expense claim.' });
    }

    if (travelRequest.status !== 'Expense Pending') {
      return res.status(409).json({ message: `This request must be in "Expense Pending" status first (current: "${travelRequest.status}").` });
    }

    const existing = await pool.request().input('requestId', sql.Int, id).query(`
      SELECT TOP 1 claim_id FROM tbl_expense_claims WHERE request_id = @requestId AND status <> 'Rejected' ORDER BY claim_id DESC
    `);

    if (existing.recordset.length > 0) {
      return res.status(200).json({ message: 'An open expense claim already exists for this request.', claimId: existing.recordset[0].claim_id });
    }

    const insertResult = await pool.request()
      .input('requestId', sql.Int, id)
      .input('employeeId', sql.Int, req.user.userId)
      .query(`
        INSERT INTO tbl_expense_claims (request_id, employee_id)
        OUTPUT INSERTED.claim_id
        VALUES (@requestId, @employeeId)
      `);

    const claimId = insertResult.recordset[0].claim_id;
    await writeAuditLog({ requestId: Number(id), userId: req.user.userId, action: 'ExpenseClaimCreated', newValue: `claimId=${claimId}` });

    return res.status(201).json({ message: 'Expense claim created.', claimId });
  } catch (error) {
    console.error('Failed to create expense claim:', error);
    return res.status(500).json({ message: 'Server error while creating expense claim.' });
  }
};

/**
 * GET /api/requests/:id/expense-claim
 * Convenience lookup so the frontend doesn't need to know the claim id
 * up front.
 */
const getClaimForRequest = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();    const result = await pool.request().input('requestId', sql.Int, id).query(`
      SELECT TOP 1 claim_id FROM tbl_expense_claims WHERE request_id = @requestId ORDER BY claim_id DESC
    `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'No expense claim exists for this request yet.' });
    }

    return res.status(200).json({ claimId: result.recordset[0].claim_id });
  } catch (error) {
    console.error('Failed to look up expense claim:', error);
    return res.status(500).json({ message: 'Server error while looking up the expense claim.' });
  }
};

async function assertCanEditClaim(claim, user) {
  if (claim.employee_id !== user.userId) return 'Only the claimant may modify this expense claim.';
  if (claim.status !== 'Draft') return `This claim can no longer be edited (status: "${claim.status}").`;
  return null;
}

/**
 * Hotel entitlement check on a claim (Annexure-HRM/23/5-A).
 * Sum of every 'Hotel' line item vs. the claimant's entitlement for the
 * stays on the travel request (nights x per-night amount for the
 * grade + city class). Over the cap -> every Hotel item and the claim
 * itself are flagged as a policy deviation, which the Manager and
 * Finance see, and Finance must comment on before approving.
 * Re-run after every add / remove / submit so the flag is always current.
 */
async function refreshClaimHotelDeviation(pool, claim) {
  const items = (await pool.request().input('claimId', sql.Int, claim.claim_id).query(`
    SELECT item_id, amount FROM tbl_expense_claim_items WHERE claim_id = @claimId AND expense_type = 'Hotel'
  `)).recordset;

  let isDeviation = false;
  let cap = null;
  let reason = null;
  const hotelTotal = items.reduce((sum, i) => sum + Number(i.amount || 0), 0);

  if (items.length > 0) {
    const traveler = await getRequestTraveler(pool, claim.request_id);
    const claimant = (await pool.request().input('id', sql.Int, claim.employee_id)
      .query('SELECT grade, designation FROM tbl_employees WHERE id = @id')).recordset[0];
    if (traveler && claimant) {
      const stays = await getRequestHotelStays(pool, traveler);
      const result = await computeHotelCap(pool, { grade: claimant.grade, designation: claimant.designation }, stays);
      cap = result.cap;
      if (cap !== null && hotelTotal > cap) {
        isDeviation = true;
        reason = `Hotel claimed ${rupees(hotelTotal)} exceeds the entitlement of ${rupees(cap)} (${result.basis}).`;
      }
    }
  }

  await pool.request()
    .input('claimId', sql.Int, claim.claim_id)
    .input('isDeviation', sql.Bit, isDeviation ? 1 : 0)
    .input('cap', sql.Decimal(12, 2), cap)
    .input('reason', sql.NVarChar, reason)
    .query(`
      UPDATE tbl_expense_claim_items
      SET is_deviation = CASE WHEN expense_type = 'Hotel' THEN @isDeviation ELSE 0 END,
          policy_cap = CASE WHEN expense_type = 'Hotel' THEN @cap ELSE NULL END,
          deviation_reason = CASE WHEN expense_type = 'Hotel' THEN @reason ELSE NULL END
      WHERE claim_id = @claimId;
      UPDATE tbl_expense_claims SET policy_deviation = @isDeviation WHERE claim_id = @claimId;
    `);

  return { isDeviation, cap, hotelTotal, reason };
}

/**
 * POST /api/expense-claims/:id/items
 * multipart/form-data: expenseType, description, amount, bills (0+ files)
 */
const addClaimItem = async (req, res) => {
  const { id } = req.params;
  const { expenseType, description, amount } = req.body || {};

  if (!expenseType || !amount) {
    return res.status(400).json({ message: 'expenseType and amount are required.' });
  }
  if (!(Number(amount) > 0)) {
    return res.status(400).json({ message: 'Amount must be greater than zero.' });
  }

  const bills = req.files || [];
  try {
    validateBillFiles(bills);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }

  try {
    const pool = await connectDB();
    const claim = await getClaimRow(pool, id);
    if (!claim) return res.status(404).json({ message: 'Expense claim not found.' });

    const editError = await assertCanEditClaim(claim, req.user);
    if (editError) return res.status(403).json({ message: editError });

    const insertResult = await pool.request()
      .input('claimId', sql.Int, id)
      .input('expenseType', sql.VarChar, expenseType)
      .input('description', sql.NVarChar, description || null)
      .input('amount', sql.Decimal(10, 2), amount)
      .query(`
        INSERT INTO tbl_expense_claim_items (claim_id, expense_type, description, amount)
        OUTPUT INSERTED.item_id
        VALUES (@claimId, @expenseType, @description, @amount)
      `);

    const itemId = insertResult.recordset[0].item_id;

    if (bills.length > 0) {
      await persistBillFiles(itemId, bills, req.user.userId);
    }

    const total = await recalculateClaimTotal(id);
    const hotelCheck = await refreshClaimHotelDeviation(pool, claim);

    return res.status(201).json({
      message: hotelCheck.isDeviation ? `Line item added. Policy deviation: ${hotelCheck.reason}` : 'Line item added.',
      itemId,
      totalClaimed: total,
      hotelCheck
    });
  } catch (error) {
    console.error('Failed to add expense claim item:', error);
    return res.status(500).json({ message: 'Server error while adding the line item.' });
  }
};

/**
 * DELETE /api/expense-claims/:id/items/:itemId
 */
const removeClaimItem = async (req, res) => {
  const { id, itemId } = req.params;

  try {
    const pool = await connectDB();
    const claim = await getClaimRow(pool, id);
    if (!claim) return res.status(404).json({ message: 'Expense claim not found.' });

    const editError = await assertCanEditClaim(claim, req.user);
    if (editError) return res.status(403).json({ message: editError });

    await pool.request().input('itemId', sql.Int, itemId).query('DELETE FROM tbl_expense_claim_bills WHERE item_id = @itemId');
    const deleteResult = await pool.request().input('itemId', sql.Int, itemId).input('claimId', sql.Int, id).query(`
      DELETE FROM tbl_expense_claim_items OUTPUT DELETED.item_id WHERE item_id = @itemId AND claim_id = @claimId
    `);

    if (deleteResult.recordset.length === 0) {
      return res.status(404).json({ message: 'Line item not found on this claim.' });
    }

    const total = await recalculateClaimTotal(id);
    const hotelCheck = await refreshClaimHotelDeviation(pool, claim);

    return res.status(200).json({ message: 'Line item removed.', totalClaimed: total, hotelCheck });
  } catch (error) {
    console.error('Failed to remove expense claim item:', error);
    return res.status(500).json({ message: 'Server error while removing the line item.' });
  }
};

/**
 * GET /api/expense-claims/:id
 * Full detail: header + items + bills + Expense Summary + settlement,
 * plus what the current user may do with it (canManagerAct /
 * canFinanceAct / canSettle).
 * Visible to: the claimant, their approver (Reporting Manager / Business Head),
 * Finance users who handle the request's profit center, MainAdmin.
 */
const getClaimDetail = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const claim = await getClaimRow(pool, id);
    if (!claim) return res.status(404).json({ message: 'Expense claim not found.' });

    const travelRequest = await getTravelRequestRow(pool, claim.request_id);

    const isOwner = claim.employee_id === req.user.userId;
    const isAdmin = req.user.role === ROLES.MAIN_ADMIN;
    const approver = await resolveApproverForEmployee(pool, claim.employee_id);
    const isApprover = approver?.userId === req.user.userId;
    const isFinance = req.user.role === ROLES.FINANCE && (await canActAsFinance(pool, req.user, travelRequest?.profit_center));

    if (!isOwner && !isAdmin && !isApprover && !isFinance) {
      return res.status(403).json({ message: 'You do not have permission to view this expense claim.' });
    }

    const itemsResult = await pool.request().input('claimId', sql.Int, id).query(`
      SELECT item_id, expense_type, description, amount, is_deviation, policy_cap, deviation_reason, created_at
      FROM tbl_expense_claim_items WHERE claim_id = @claimId ORDER BY item_id
    `);

    const items = itemsResult.recordset;
    for (const item of items) {
      // eslint-disable-next-line no-await-in-loop
      const billsResult = await pool.request().input('itemId', sql.Int, item.item_id).query(`
        SELECT bill_id, file_path, original_name, is_paste_screenshot, uploaded_at
        FROM tbl_expense_claim_bills WHERE item_id = @itemId ORDER BY bill_id
      `);
      item.bills = billsResult.recordset;
    }

    // Claim decisions are keyed by claim_id (migration 022); request_id
    // on those rows is the travel request, so they also show on its timeline.
    const approvalLogResult = await pool.request().input('claimId', sql.Int, id).query(`
      SELECT al.log_id, al.approval_level, al.action, al.comment, al.acted_at,
             e.employee_name AS approver_name
      FROM tbl_approval_log al
      LEFT JOIN tbl_employees e ON e.id = al.approver_user_id
      WHERE al.claim_id = @claimId
      ORDER BY al.acted_at ASC
    `);

    const settlement = (await pool.request().input('claimId', sql.Int, id).query(`
      SELECT s.settlement_id, s.approved_amount, s.reimbursement_amount, s.advance_adjusted, s.status,
             s.payment_mode, s.payment_reference, s.payment_date, s.remarks, s.settled_at,
             fa.employee_name AS finance_approved_by_name, st.employee_name AS settled_by_name
      FROM tbl_settlements s
      LEFT JOIN tbl_employees fa ON fa.id = s.finance_approved_by_user_id
      LEFT JOIN tbl_employees st ON st.id = s.settled_by_user_id
      WHERE s.claim_id = @claimId
    `)).recordset[0] || null;

    const summary = buildExpenseSummary({
      tripCost: travelRequest?.budget_amount,
      advanceGiven: travelRequest?.advance_amount,
      totalClaimed: claim.approved_amount !== null && claim.approved_amount !== undefined ? claim.approved_amount : claim.total_claimed
    });

    const canFinance = isAdmin || isFinance;
    return res.status(200).json({
      claim,
      items,
      approvalLog: approvalLogResult.recordset,
      summary,
      settlement,
      profitCenter: travelRequest?.profit_center || null,
      paymentModes: PAYMENT_MODES,
      permissions: {
        canManagerAct: claim.status === 'Pending Manager' && (isApprover || isAdmin),
        canFinanceAct: claim.status === 'Pending Finance' && canFinance,
        canSettle: claim.status === 'Finance Approved' && canFinance
      }
    });
  } catch (error) {
    console.error('Failed to load expense claim:', error);
    return res.status(500).json({ message: 'Server error while loading the expense claim.' });
  }
};

/**
 * POST /api/expense-claims/:id/submit
 */
const submitClaim = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const claim = await getClaimRow(pool, id);
    if (!claim) return res.status(404).json({ message: 'Expense claim not found.' });

    if (claim.employee_id !== req.user.userId) {
      return res.status(403).json({ message: 'Only the claimant may submit this expense claim.' });
    }
    if (claim.status !== 'Draft') {
      return res.status(409).json({ message: `Only a Draft claim can be submitted (current: "${claim.status}").` });
    }

    const itemCountResult = await pool.request().input('claimId', sql.Int, id).query('SELECT COUNT(*) AS c FROM tbl_expense_claim_items WHERE claim_id = @claimId');
    if (itemCountResult.recordset[0].c === 0) {
      return res.status(400).json({ message: 'Add at least one expense line item before submitting.' });
    }

    const approver = await resolveApproverForEmployee(pool, claim.employee_id);
    if (!approver) {
      return res.status(400).json({ message: 'Could not determine an approver (no Reporting Manager or Business Head set) for this claimant.' });
    }

    const hotelCheck = await refreshClaimHotelDeviation(pool, claim);

    await pool.request().input('id', sql.Int, id).query(`
      UPDATE tbl_expense_claims SET status = 'Pending Manager', submitted_at = GETUTCDATE() WHERE claim_id = @id
    `);

    const deviationNote = hotelCheck.isDeviation ? ' It has a hotel policy deviation.' : '';
    const message = `Expense claim #${id} (Rs. ${claim.total_claimed}) is awaiting your approval.${deviationNote}`;
    await notify(approver.userId, claim.request_id, message);

    await writeAuditLog({ requestId: claim.request_id, userId: req.user.userId, action: 'ExpenseClaimSubmitted', newValue: `claimId=${id}` });

    return res.status(200).json({
      message: 'Expense claim submitted for approval.',
      approver: { name: approver.name, level: approver.level },
      hotelCheck
    });
  } catch (error) {
    console.error('Failed to submit expense claim:', error);
    return res.status(500).json({ message: 'Server error while submitting the expense claim.' });
  }
};

// Claim decisions: request_id = the TRAVEL request (so they appear on
// its timeline), claim_id = the claim (migration 022).
async function writeApprovalLogForClaim(pool, claim, { approvalLevel, approverUserId, action, comment }) {
  await pool.request()
    .input('requestId', sql.Int, claim.request_id)
    .input('claimId', sql.Int, claim.claim_id)
    .input('approvalLevel', sql.VarChar, approvalLevel)
    .input('approverUserId', sql.Int, approverUserId)
    .input('action', sql.VarChar, action)
    .input('comment', sql.NVarChar, comment || null)
    .query(`
      INSERT INTO tbl_approval_log (request_id, claim_id, approval_level, approver_user_id, action, comment)
      VALUES (@requestId, @claimId, @approvalLevel, @approverUserId, @action, @comment)
    `);
}

/**
 * POST /api/expense-claims/:id/manager-decision
 * Body: { action: 'Approved'|'Rejected'|'NeedsMoreInfo', comment }
 */
const managerDecision = async (req, res) => {
  const { id } = req.params;
  const { action, comment } = req.body || {};

  if (!['Approved', 'Rejected', 'NeedsMoreInfo'].includes(action)) {
    return res.status(400).json({ message: 'action must be Approved, Rejected, or NeedsMoreInfo.' });
  }
  if (action !== 'Approved' && !comment) {
    return res.status(400).json({ message: 'A comment is required when rejecting or requesting more info.' });
  }

  try {
    const pool = await connectDB();
    const claim = await getClaimRow(pool, id);
    if (!claim) return res.status(404).json({ message: 'Expense claim not found.' });

    if (claim.status !== 'Pending Manager') {
      return res.status(409).json({ message: `This claim is not awaiting Manager approval (current: "${claim.status}").` });
    }

    const approver = await resolveApproverForEmployee(pool, claim.employee_id);
    if (!approver || (approver.userId !== req.user.userId && req.user.role !== ROLES.MAIN_ADMIN)) {
      return res.status(403).json({ message: 'You are not the approver for this claim.' });
    }

    await writeApprovalLogForClaim(pool, claim, { approvalLevel: 'Manager', approverUserId: req.user.userId, action, comment });

    const nextStatus = action === 'Approved' ? 'Pending Finance' : action === 'NeedsMoreInfo' ? 'Draft' : 'Rejected';
    await pool.request().input('id', sql.Int, id).input('status', sql.VarChar, nextStatus).query(`
      UPDATE tbl_expense_claims SET status = @status WHERE claim_id = @id
    `);

    const message = `Your expense claim #${id} was ${action === 'Approved' ? 'approved by your manager and moved to Finance' : action === 'NeedsMoreInfo' ? 'sent back for more information' : 'rejected'}.`;
    await notify(claim.employee_id, claim.request_id, message);

    // Finance users who handle this request's profit center pick it up next.
    if (action === 'Approved') {
      const travelRequest = await getTravelRequestRow(pool, claim.request_id);
      const { users } = await resolveFinanceUsersForProfitCenter(pool, travelRequest?.profit_center);
      const deviationNote = claim.policy_deviation ? ' (hotel policy deviation)' : '';
      for (const financeUser of users) {
        // eslint-disable-next-line no-await-in-loop
        await notify(financeUser.userId, claim.request_id, `Expense claim #${id} (Rs. ${claim.total_claimed})${deviationNote} was approved by the manager and is awaiting Finance verification.`);
      }
    }

    await writeAuditLog({ requestId: claim.request_id, userId: req.user.userId, action: `ExpenseClaimManager${action}`, newValue: `claimId=${id}` });

    return res.status(200).json({ message: `Claim ${action.toLowerCase()}.`, status: nextStatus });
  } catch (error) {
    console.error('Failed to record manager decision:', error);
    return res.status(500).json({ message: 'Server error while recording the manager decision.' });
  }
};

/**
 * POST /api/expense-claims/:id/finance-decision
 * Body: { action: 'Approved'|'Rejected'|'NeedsMoreInfo', comment, approvedAmount? }
 * Finance (mapped to the request's profit center) or MainAdmin.
 *   Approved      -> claim 'Finance Approved', settlement row created
 *                    (status 'Approved', not paid yet); request 'Finance Approved'.
 *                    approvedAmount may be lower than claimed (comment required).
 *                    A claim with a hotel policy deviation needs a comment too.
 *   NeedsMoreInfo -> back to the employee as Draft.
 *   Rejected      -> claim 'Rejected'.
 */
const financeDecision = async (req, res) => {
  const { id } = req.params;
  const { action, comment, approvedAmount } = req.body || {};

  if (!['Approved', 'Rejected', 'NeedsMoreInfo'].includes(action)) {
    return res.status(400).json({ message: 'action must be Approved, Rejected, or NeedsMoreInfo.' });
  }
  if (action !== 'Approved' && !comment) {
    return res.status(400).json({ message: 'A comment is required when rejecting or requesting more info.' });
  }

  try {
    const pool = await connectDB();
    const claim = await getClaimRow(pool, id);
    if (!claim) return res.status(404).json({ message: 'Expense claim not found.' });

    if (claim.status !== 'Pending Finance') {
      return res.status(409).json({ message: `This claim is not awaiting Finance approval (current: "${claim.status}").` });
    }

    const travelRequest = await getTravelRequestRow(pool, claim.request_id);
    if (!(await canActAsFinance(pool, req.user, travelRequest?.profit_center))) {
      return res.status(403).json({ message: `You are not the Finance user mapped to profit center "${travelRequest?.profit_center || '—'}".` });
    }

    const claimed = Number(claim.total_claimed || 0);
    let approved = claimed;
    if (action === 'Approved') {
      if (approvedAmount !== undefined && approvedAmount !== null && approvedAmount !== '') {
        approved = Number(approvedAmount);
        if (!Number.isFinite(approved) || approved <= 0) return res.status(400).json({ message: 'Approved amount must be greater than zero.' });
        if (approved > claimed) return res.status(400).json({ message: `Approved amount cannot be more than the claimed Rs. ${claimed}.` });
      }
      if (approved < claimed && !comment) {
        return res.status(400).json({ message: 'A comment is required when approving less than the claimed amount.' });
      }
      if (claim.policy_deviation && !comment) {
        return res.status(400).json({ message: 'This claim has a hotel policy deviation — add a comment to approve it.' });
      }
    }

    await writeApprovalLogForClaim(pool, claim, { approvalLevel: 'Finance', approverUserId: req.user.userId, action, comment });

    if (action === 'Approved') {
      const summary = buildExpenseSummary({
        tripCost: travelRequest?.budget_amount,
        advanceGiven: travelRequest?.advance_amount,
        totalClaimed: approved
      });

      const transaction = new sql.Transaction(pool);
      await transaction.begin();
      try {
        await new sql.Request(transaction)
          .input('id', sql.Int, id)
          .input('approved', sql.Decimal(10, 2), approved)
          .input('financeUser', sql.Int, req.user.userId)
          .query(`
            UPDATE tbl_expense_claims
            SET status = 'Finance Approved', approved_amount = @approved,
                finance_user_id = @financeUser, finance_approved_at = GETUTCDATE()
            WHERE claim_id = @id
          `);

        await new sql.Request(transaction)
          .input('claimId', sql.Int, id)
          .input('approvedAmount', sql.Decimal(10, 2), approved)
          .input('reimbursementAmount', sql.Decimal(10, 2), summary.reimbursementDue)
          .input('advanceAdjusted', sql.Decimal(10, 2), summary.advanceUsed)
          .input('financeApprovedBy', sql.Int, req.user.userId)
          .input('remarks', sql.NVarChar, comment || null)
          .query(`
            IF EXISTS (SELECT 1 FROM tbl_settlements WHERE claim_id = @claimId)
              UPDATE tbl_settlements
              SET approved_amount = @approvedAmount, reimbursement_amount = @reimbursementAmount,
                  advance_adjusted = @advanceAdjusted, finance_approved_by_user_id = @financeApprovedBy,
                  status = 'Approved', remarks = @remarks
              WHERE claim_id = @claimId
            ELSE
              INSERT INTO tbl_settlements (claim_id, approved_amount, reimbursement_amount, advance_adjusted, finance_approved_by_user_id, status, remarks)
              VALUES (@claimId, @approvedAmount, @reimbursementAmount, @advanceAdjusted, @financeApprovedBy, 'Approved', @remarks)
          `);

        await new sql.Request(transaction).input('requestId', sql.Int, claim.request_id).query(`
          UPDATE tbl_travel_requests SET status = 'Finance Approved' WHERE request_id = @requestId
        `);
        await transaction.commit();
      } catch (txError) {
        await transaction.rollback();
        throw txError;
      }
    } else {
      const nextStatus = action === 'NeedsMoreInfo' ? 'Draft' : 'Rejected';
      await pool.request().input('id', sql.Int, id).input('status', sql.VarChar, nextStatus).query(`
        UPDATE tbl_expense_claims SET status = @status WHERE claim_id = @id
      `);
    }

    const nextStatus = action === 'Approved' ? 'Finance Approved' : action === 'NeedsMoreInfo' ? 'Draft' : 'Rejected';
    const employeeMessage = action === 'Approved'
      ? `Your expense claim #${id} was verified by Finance${approved < claimed ? ` for Rs. ${approved} (claimed Rs. ${claimed})` : ''}. Payment is next.`
      : action === 'NeedsMoreInfo'
        ? `Finance sent your expense claim #${id} back for more information.`
        : `Your expense claim #${id} was rejected by Finance.`;
    await notify(claim.employee_id, claim.request_id, employeeMessage);

    await writeAuditLog({ requestId: claim.request_id, userId: req.user.userId, action: `ExpenseClaimFinance${action}`, newValue: `claimId=${id} status=${nextStatus}${action === 'Approved' ? ` approved=${approved}` : ''}` });

    return res.status(200).json({ message: `Claim ${action === 'NeedsMoreInfo' ? 'sent back for more info' : action.toLowerCase()} by Finance.`, status: nextStatus });
  } catch (error) {
    console.error('Failed to record finance decision:', error);
    return res.status(500).json({ message: 'Server error while recording the finance decision.' });
  }
};

/**
 * POST /api/expense-claims/:id/settle
 * Body: { paymentMode, paymentReference, paymentDate (YYYY-MM-DD), remarks }
 * Finance records the payment on a 'Finance Approved' claim -> claim
 * and travel request 'Settled'.
 */
const settleClaim = async (req, res) => {
  const { id } = req.params;
  const { paymentMode, paymentReference, paymentDate, remarks } = req.body || {};

  if (!PAYMENT_MODES.includes(paymentMode)) {
    return res.status(400).json({ message: `paymentMode must be one of: ${PAYMENT_MODES.join(', ')}.` });
  }
  if (paymentMode !== 'Payroll' && paymentMode !== 'Cash' && !paymentReference) {
    return res.status(400).json({ message: 'Payment reference (UTR / cheque no.) is required.' });
  }
  if (!paymentDate || !/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) {
    return res.status(400).json({ message: 'Payment date is required.' });
  }

  try {
    const pool = await connectDB();
    const claim = await getClaimRow(pool, id);
    if (!claim) return res.status(404).json({ message: 'Expense claim not found.' });

    if (claim.status !== 'Finance Approved') {
      return res.status(409).json({ message: `Only a Finance Approved claim can be settled (current: "${claim.status}").` });
    }

    const travelRequest = await getTravelRequestRow(pool, claim.request_id);
    if (!(await canActAsFinance(pool, req.user, travelRequest?.profit_center))) {
      return res.status(403).json({ message: 'You are not the Finance user mapped to this profit center.' });
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      await new sql.Request(transaction)
        .input('claimId', sql.Int, id)
        .input('paymentMode', sql.VarChar, paymentMode)
        .input('paymentReference', sql.NVarChar, paymentReference || null)
        .input('paymentDate', sql.Date, paymentDate)
        .input('settledBy', sql.Int, req.user.userId)
        .input('remarks', sql.NVarChar, remarks || null)
        .query(`
          UPDATE tbl_settlements
          SET status = 'Settled', payment_mode = @paymentMode, payment_reference = @paymentReference,
              payment_date = @paymentDate, settled_by_user_id = @settledBy, settled_at = GETUTCDATE(),
              remarks = COALESCE(@remarks, remarks)
          WHERE claim_id = @claimId;
          UPDATE tbl_expense_claims SET status = 'Settled', settled_at = GETUTCDATE() WHERE claim_id = @claimId;
        `);
      await new sql.Request(transaction).input('requestId', sql.Int, claim.request_id).query(`
        UPDATE tbl_travel_requests SET status = 'Settled' WHERE request_id = @requestId
      `);
      await transaction.commit();
    } catch (txError) {
      await transaction.rollback();
      throw txError;
    }

    await notify(claim.employee_id, claim.request_id, `Your expense claim #${id} has been settled (${paymentMode}${paymentReference ? `, ref ${paymentReference}` : ''}).`);
    await writeAuditLog({ requestId: claim.request_id, userId: req.user.userId, action: 'ExpenseClaimSettled', newValue: `claimId=${id} mode=${paymentMode}` });

    return res.status(200).json({ message: 'Claim settled.', status: 'Settled' });
  } catch (error) {
    console.error('Failed to settle claim:', error);
    return res.status(500).json({ message: 'Server error while settling the claim.' });
  }
};

/**
 * GET /api/expense-claims/finance/queue?status=Pending Finance|Finance Approved|Settled|all&search=&page=
 * Finance worklist: claims for the profit centers this Finance user
 * handles (mapping rules in utils/financeAccess.js). MainAdmin sees all.
 */
const FINANCE_QUEUE_STATUSES = ['Pending Finance', 'Finance Approved', 'Settled', 'Rejected'];
const financeQueue = async (req, res) => {
  try {
    const pool = await connectDB();
    const { page, pageSize, offset } = parsePagination(req.query);
    const status = FINANCE_QUEUE_STATUSES.includes(req.query.status) ? req.query.status : (req.query.status === 'all' ? null : 'Pending Finance');
    const isAdmin = req.user.role === ROLES.MAIN_ADMIN;

    const where = `
      c.status <> 'Draft'
      AND (@status IS NULL OR c.status = @status)
      AND (@search = '' OR CAST(c.claim_id AS VARCHAR(20)) LIKE @searchLike OR CAST(c.request_id AS VARCHAR(20)) LIKE @searchLike
           OR e.employee_name LIKE @searchLike OR e.employee_code LIKE @searchLike OR tr.profit_center LIKE @searchLike)
      ${isAdmin ? '' : `AND ${financeMatchSql('tr.profit_center')}`}
    `;
    const bind = (r, searchText = (req.query.search || '').trim()) => {
      r.input('status', sql.VarChar, status);
      r.input('userId', sql.Int, req.user.userId);
      r.input('search', sql.NVarChar, searchText);
      r.input('searchLike', sql.NVarChar, `%${searchText}%`);
      return r;
    };

    const countResult = await bind(pool.request()).query(`
      SELECT COUNT(*) AS totalCount
      FROM tbl_expense_claims c
      INNER JOIN tbl_travel_requests tr ON tr.request_id = c.request_id
      LEFT JOIN tbl_employees e ON e.id = c.employee_id
      WHERE ${where}
    `);

    // The status tab is a normal view, not a filter: "filtered from" is the
    // same tab without the search box.
    let unfilteredCount = countResult.recordset[0].totalCount;
    if (hasListFilters(req.query, {}, ['search'])) {
      const allResult = await bind(pool.request(), '').query(`
        SELECT COUNT(*) AS totalCount
        FROM tbl_expense_claims c
        INNER JOIN tbl_travel_requests tr ON tr.request_id = c.request_id
        LEFT JOIN tbl_employees e ON e.id = c.employee_id
        WHERE ${where}
      `);
      unfilteredCount = allResult.recordset[0].totalCount;
    }

    const listRequest = bind(pool.request());
    listRequest.input('offset', sql.Int, offset);
    listRequest.input('pageSize', sql.Int, pageSize);
    const listResult = await listRequest.query(`
      SELECT c.claim_id, c.request_id, c.status, c.total_claimed, c.approved_amount, c.policy_deviation,
             c.submitted_at, c.finance_approved_at, c.settled_at,
             e.employee_name, e.employee_code, tr.profit_center, tr.from_city, tr.to_city,
             tr.trip_start_date, tr.trip_end_date, tr.advance_amount,
             s.payment_mode, s.payment_reference, s.payment_date, s.reimbursement_amount
      FROM tbl_expense_claims c
      INNER JOIN tbl_travel_requests tr ON tr.request_id = c.request_id
      LEFT JOIN tbl_employees e ON e.id = c.employee_id
      LEFT JOIN tbl_settlements s ON s.claim_id = c.claim_id
      WHERE ${where}
      ORDER BY COALESCE(c.submitted_at, c.created_at) DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `);

    return res.status(200).json(buildPaginatedResponse({
      page, pageSize, totalCount: countResult.recordset[0].totalCount, unfilteredCount, rows: listResult.recordset
    }));
  } catch (error) {
    console.error('Failed to load finance queue:', error);
    return res.status(500).json({ message: 'Server error while loading the finance queue.' });
  }
};

module.exports = {
  markRequestCompleted,
  createExpenseClaim,
  getClaimForRequest,
  addClaimItem,
  removeClaimItem,
  getClaimDetail,
  submitClaim,
  managerDecision,
  financeDecision,
  settleClaim,
  financeQueue
};
