const { sql, connectDB } = require('../config/db');
const { notify } = require('../utils/notificationService');
const { recordAudit } = require('../utils/auditLog');
const { assertHRAdminHandlesRequest } = require('../utils/hrAccess');
const { resolveStageOrInsert } = require('../models/approvalModel');
const {
  roleLabel, activateNextStep, cancelPendingSteps, applyDeviationRouting, notifyMappedHrAdmins, referHrStepToBusinessHead,
  escalateStepToBusinessHead, openStepStage, BH_REFERRAL_STAGES
} = require('../utils/approvalWorkflow');
const {
  getHrStepStatus, approveHrServices, markOverPolicyTickets, clearHrStep, isHrStepOpen
} = require('../utils/hrBookingStep');
const { rupees } = require('../utils/policyCaps');
const { ROLES } = require('../utils/rbac');
const { statusDisplayLabel } = require('../utils/requestStatus');
const { requestTypeOfRow } = require('../utils/requestTypeSettings');

async function getTravelRequestRow(pool, requestId) {
  const result = await pool.request().input('id', sql.Int, requestId).query(`
    SELECT request_id, requester_code, target_employee_code, status, approver_user_id, policy_deviation,
           current_approval_level, booking_for
    FROM tbl_travel_requests WHERE request_id = @id
  `);
  return result.recordset[0] || null;
}

async function notifyTraveler(pool, travelRequest, message) {
  const travelerCode = travelRequest.target_employee_code || travelRequest.requester_code;
  const travelerLookup = await pool.request().input('code', sql.VarChar, travelerCode).query(
    'SELECT id, official_email FROM tbl_employees WHERE employee_code = @code'
  );
  if (travelerLookup.recordset.length > 0) {
    await notify(travelerLookup.recordset[0].id, travelRequest.request_id, message);
  }
}

/**
 * POST /api/requests/:id/bh-decision — RETIRED.
 *
 * There used to be a fixed ("static") rule: a request that broke the
 * travel policy at submission (e.g. a grade not eligible for Flight) had
 * to be approved by the traveler's Business Head FIRST, and the Reporting
 * Manager / Admin / HR could not act until then.
 *
 * Policy deviations now follow ONLY the dynamic workflow set by the Main
 * Admin (Admin > Approval Workflow, utils/approvalWorkflow.js): the
 * request type's Approval workflow runs in its configured order, and a
 * booking above / outside the policy goes through that type's Policy
 * Deviation workflow (e.g. Reporting Manager -> Business Head). Kept only
 * so an old browser tab gets a clear answer instead of a 404.
 */
const bhDecision = async (req, res) => res.status(410).json({
  message: 'Policy deviations now follow the Approval / Policy Deviation workflow set by the Main Admin. '
    + 'Open the request again — the approver for the current step can approve it there.'
});

/**
 * After a step's decision: Approved opens the next workflow step (or
 * marks the request 'HR Approved' when none is left); Rejected / Needs
 * More Info ends the workflow and drops the steps not yet reached.
 * @returns {Promise<{status: string, next: object|null}>}
 */
async function applyStepDecision(pool, requestId, action) {
  if (action === 'Approved') {
    const next = await activateNextStep(pool, requestId);
    const row = await getTravelRequestRow(pool, requestId);
    return { status: row.status, next };
  }
  const status = action === 'NeedsMoreInfo' ? 'Needs More Info' : 'Rejected';
  await cancelPendingSteps(pool, requestId);
  // Rejected: an above-policy booking is rejected with the request.
  // Sent back: HR approves their bookings again after re-submission.
  await clearHrStep(pool, requestId, action === 'Rejected' ? 'reject' : 'reset');
  await pool.request().input('id', sql.Int, requestId).input('status', sql.VarChar, status).query(`
    UPDATE tbl_travel_requests SET status = @status, approver_user_id = NULL, current_approval_level = NULL WHERE request_id = @id
  `);
  return { status, next: null };
}

function decisionMessage(stepLabel, action, result) {
  if (action === 'NeedsMoreInfo') return `sent back by the ${stepLabel} for more information`;
  if (action === 'Rejected') return `rejected by the ${stepLabel}`;
  if (!result.next || result.next.done) {
    return result.next && result.next.booked
      ? `approved by the ${stepLabel} — it is fully approved and your tickets / booking details are now available`
      : `approved by the ${stepLabel} — it is fully approved and Admin / HR will now book it`;
  }
  return `approved by the ${stepLabel} — next: ${roleLabel(result.next.level)}${result.next.approverName ? ` (${result.next.approverName})` : ''}`;
}

/**
 * POST /api/requests/:id/manager-decision   (old path /hod-decision still works)
 * Whoever the open (non Admin / HR) workflow step is waiting on —
 * approver_user_id: the traveler's Reporting Manager, their Business
 * Head, or the approver picked on a Group Booking — approves, rejects,
 * sends back, or escalates to the Business Head.
 */
const managerDecision = async (req, res) => {
  const { id } = req.params;
  const { action, comment } = req.body || {};

  if (!['Approved', 'Rejected', 'NeedsMoreInfo', 'Escalated'].includes(action)) {
    return res.status(400).json({ message: 'action must be Approved, Rejected, NeedsMoreInfo, or Escalated.' });
  }
  if ((action === 'Rejected' || action === 'NeedsMoreInfo' || action === 'Escalated') && !comment) {
    return res.status(400).json({ message: 'A comment is required when rejecting, requesting more info or escalating.' });
  }

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestRow(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    if (travelRequest.status !== 'Pending Manager') {
      return res.status(409).json({ message: `This request is not awaiting approval (current: "${statusDisplayLabel(travelRequest.status)}").` });
    }

    if (travelRequest.approver_user_id !== req.user.userId && req.user.role !== ROLES.MAIN_ADMIN) {
      return res.status(403).json({ message: 'You are not the approver for the current step of this request.' });
    }

    const stepLevel = travelRequest.current_approval_level || 'Manager';
    const stepLabel = roleLabel(stepLevel);
    // Sent to the Business Head (escalation / Admin / HR referral): only Approve or Reject.
    const referral = BH_REFERRAL_STAGES.includes(await openStepStage(pool, Number(id)));
    if (referral && (action === 'NeedsMoreInfo' || action === 'Escalated')) {
      return res.status(400).json({ message: 'This request was escalated to you — Approve the escalation or Reject it.' });
    }

    if (action === 'Escalated') {
      // The Business Head / CMD never escalates (to the Business Head).
      if (stepLevel === 'CMD' || req.user.role === ROLES.CMD) {
        return res.status(400).json({ message: 'The CMD cannot escalate — approve or reject the request.' });
      }
      if (stepLevel === 'BusinessHead' || req.user.role === ROLES.BUSINESS_HEAD) {
        return res.status(400).json({ message: 'A Business Head cannot escalate to the Business Head — approve or reject the request.' });
      }
      // The request moves to the Business Head; every later step waits.
      const byName = (await pool.request().input('uid', sql.Int, req.user.userId)
        .query('SELECT employee_name FROM tbl_employees WHERE id = @uid')).recordset[0]?.employee_name || null;
      const result = await escalateStepToBusinessHead(pool, Number(id), { fromLevel: stepLevel, byUserId: req.user.userId, byName, comment });
      if (result.error) return res.status(409).json({ message: result.error });
      await recordAudit(Number(id), req.user.userId, 'ManagerEscalated', `status=${travelRequest.status}`, `Escalated to Business Head (${result.approverName}): ${comment}`);
      await notifyTraveler(pool, travelRequest, `Your request #${id} was escalated to the Business Head (${result.approverName}) — it waits for their decision.`);
      return res.status(200).json({ message: `Request escalated to the Business Head (${result.approverName}). Nothing moves on until they approve or reject it.` });
    }

    await resolveStageOrInsert(pool, { requestId: id, approvalLevel: stepLevel, approverUserId: req.user.userId, action, comment });

    // Approved: the next step is opened (and its approver notified) here.
    const result = await applyStepDecision(pool, Number(id), action);
    const nextStatus = result.status;

    await recordAudit(Number(id), req.user.userId, `${stepLevel}${action}`, `status=${travelRequest.status}`, `status=${nextStatus}`);

    await notifyTraveler(pool, travelRequest, `Your request #${id} was ${decisionMessage(stepLabel, action, result)}.`);

    return res.status(200).json({ message: `Request ${action.toLowerCase()}.`, status: nextStatus, next: result.next });
  } catch (error) {
    console.error('Failed to record approval decision:', error);
    return res.status(500).json({ message: 'Server error while recording the decision.' });
  }
};

/** "Train ₹4,500 (limit ₹5,000)" — one service's booked total, for messages. */
function serviceSummary(s) {
  const amount = s.quoteFinalized ? `quotation ${rupees(s.total)}` : rupees(s.total);
  if (s.cap === null || s.cap === undefined) return `${s.serviceType} ${amount}`;
  return `${s.serviceType} ${amount} (limit ${rupees(s.cap)}${s.overPolicy ? ' — ABOVE POLICY' : ''})`;
}

/**
 * POST /api/requests/:id/hr-decision
 * Body: { action: 'Approved' | 'Rejected' | 'NeedsMoreInfo', comment }
 *
 * Approved — Admin / HR approves THEIR part of the request (the services
 * they are mapped to: Train / Flight / Car / Hotel). Allowed only after
 * every booking of those services is filled in: a ticket / document /
 * remark AND the booking amount (incl. GST), or a finalized vendor
 * quotation. The Admin / HR step closes once EVERY service's HR has
 * approved; then the booked amounts are checked against policy:
 *   all within policy -> the next step of the Approval workflow
 *   any above policy  -> the request type's Deviation workflow takes over
 * Rejected / NeedsMoreInfo — any mapped Admin / HR can stop the request.
 */
const hrDecision = async (req, res) => {
  const { id } = req.params;
  const { action } = req.body || {};
  const comment = String(req.body?.comment || '').trim();

  if (!['Approved', 'Rejected', 'NeedsMoreInfo'].includes(action)) {
    return res.status(400).json({ message: 'action must be Approved, Rejected, or NeedsMoreInfo.' });
  }
  if (action !== 'Approved' && !comment) {
    return res.status(400).json({ message: 'A comment is required when rejecting or requesting more info.' });
  }

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestRow(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    if (!isHrStepOpen(travelRequest)) {
      return res.status(409).json({ message: `This request is not awaiting Admin / HR approval (current: "${statusDisplayLabel(travelRequest.status)}").` });
    }

    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }

    // ---- Reject / send back: the whole request stops --------------------
    if (action !== 'Approved') {
      await resolveStageOrInsert(pool, { requestId: id, approvalLevel: 'HRAdmin', approverUserId: req.user.userId, action, comment });
      const result = await applyStepDecision(pool, Number(id), action);
      await recordAudit(Number(id), req.user.userId, `HR${action}`, `status=${travelRequest.status}`, `status=${result.status}`);
      await notifyTraveler(pool, travelRequest, `Your request #${id} was ${decisionMessage('Admin / HR', action, result)}.`);
      return res.status(200).json({ message: `Request ${action.toLowerCase()}.`, status: result.status, next: null });
    }

    // ---- Approve: only after this HR's bookings are done ----------------
    const step = await getHrStepStatus(pool, Number(id), req.user);
    if (step.services.length > 0) {
      if (step.myServices.length === 0) {
        return res.status(403).json({ message: 'None of the services on this request are mapped to you.' });
      }
      const mine = step.services.filter((s) => s.mine && !s.approved);
      if (mine.length === 0) {
        const waiting = step.services.filter((s) => !s.approved).map((s) => `${s.serviceType}${s.hrName ? ` (${s.hrName})` : ''}`);
        return res.status(409).json({ message: `You have already booked and approved your part. Waiting on Admin / HR for: ${waiting.join(', ')}.` });
      }
      const missing = mine.flatMap((s) => s.missing);
      if (missing.length > 0) {
        return res.status(409).json({
          message: 'Book first, then approve. Still missing: ' + missing.join(' '),
          missing,
          bookingRequired: true
        });
      }
      const needsReason = mine.filter((s) => s.overPolicy && !s.deviationReasonGiven);
      if (needsReason.length > 0 && !comment) {
        return res.status(400).json({
          message: `${needsReason.map(serviceSummary).join('; ')}. Write the reason for the policy deviation in the comment before approving.`,
          needsReason: true
        });
      }

      await approveHrServices(pool, Number(id), req.user.userId, mine, comment);
      await recordAudit(Number(id), req.user.userId, 'HRBookingApproved', 'status=Pending HR', `Booked + approved: ${mine.map(serviceSummary).join('; ')}`);

      const after = await getHrStepStatus(pool, Number(id), req.user);
      if (!after.allApproved) {
        const waitingServices = after.services.filter((s) => !s.approved);
        const notified = new Set([req.user.userId]);
        for (const s of waitingServices) {
          if (!s.hrUserId || notified.has(s.hrUserId)) continue;
          notified.add(s.hrUserId);
          // eslint-disable-next-line no-await-in-loop
          await notify(s.hrUserId, Number(id), `Request #${id}: the other Admin / HR has booked and approved their part — book your ${s.serviceType} part and approve to move the request on.`);
        }
        const waiting = waitingServices.map((s) => `${s.serviceType}${s.hrName ? ` (${s.hrName})` : ''}`);
        return res.status(200).json({
          message: `Your part (${mine.map((s) => s.serviceType).join(', ')}) is booked and approved. The request moves on once Admin / HR approves: ${waiting.join(', ')}.`,
          status: 'Pending HR',
          waitingOn: waiting
        });
      }

      // Every service booked + approved -> the Admin / HR step is done.
      const summary = `Booked: ${after.services.map(serviceSummary).join('; ')}${comment ? `\n${comment}` : ''}`;
      await resolveStageOrInsert(pool, { requestId: id, approvalLevel: 'HRAdmin', approverUserId: req.user.userId, action: 'Approved', comment: summary });

      let deviationApprovers = null;
      // Amount already approved at the Admin / HR Travel Options step
      // (incl. any policy deviation there): booking the main service at or
      // below it does not need the deviation approval again.
      const optionsRow = (await pool.request().input('id', sql.Int, Number(id)).query(
        'SELECT trip_mode, flight_scope, options_amount FROM tbl_travel_requests WHERE request_id = @id'
      ).catch(() => ({ recordset: [] }))).recordset[0];
      const mainService = requestTypeOfRow(optionsRow);
      const coveredByOptions = (s) => optionsRow && optionsRow.options_amount !== null && optionsRow.options_amount !== undefined
        && s.serviceType === mainService && Number(s.total || 0) <= Number(optionsRow.options_amount);
      const overServices = after.services.filter((s) => s.overPolicy && !coveredByOptions(s));
      if (overServices.length > 0) {
        const over = overServices;
        await markOverPolicyTickets(pool, Number(id), over);
        // Hotel above hotel policy -> the Hotel workflow's deviation approvers.
        deviationApprovers = await applyDeviationRouting(pool, Number(id), {
          main: over.some((s) => s.serviceType !== 'Hotel'),
          hotel: over.some((s) => s.serviceType === 'Hotel')
        });
        await recordAudit(Number(id), req.user.userId, 'BookingPolicyDeviation', over.map(serviceSummary).join('; '),
          `Deviation workflow: ${deviationApprovers.join(' -> ') || 'none'}`);
      }

      const next = await activateNextStep(pool, Number(id));
      const row = await getTravelRequestRow(pool, Number(id));
      await recordAudit(Number(id), req.user.userId, 'HRApproved', 'status=Pending HR', `status=${row.status}`);

      const deviationText = deviationApprovers
        ? ` The booked amount is above your travel policy, so it now goes through the policy deviation approval (${deviationApprovers.join(' → ')}).`
        : '';
      await notifyTraveler(pool, travelRequest, `Your request #${id} was ${decisionMessage('Admin / HR', 'Approved', { next })}.${deviationText}`);
      if (deviationApprovers) {
        await notifyMappedHrAdmins(Number(id), `Request #${id}: booking is above policy — sent to the deviation workflow (${deviationApprovers.join(' → ')}).`);
      }

      return res.status(200).json({
        message: deviationApprovers
          ? `Admin / HR step complete. Booking is above policy — sent to the deviation workflow: ${deviationApprovers.join(' → ')}.`
          : `Admin / HR step complete — ${next.done ? 'request fully approved; tickets are now visible to the traveler.' : `sent to ${roleLabel(next.level)}${next.approverName ? ` (${next.approverName})` : ''}.`}`,
        status: row.status,
        next,
        deviation: Boolean(deviationApprovers)
      });
    }

    // No service on the request could be resolved (nothing to book): plain approval.
    await resolveStageOrInsert(pool, { requestId: id, approvalLevel: 'HRAdmin', approverUserId: req.user.userId, action, comment });
    const result = await applyStepDecision(pool, Number(id), action);
    await recordAudit(Number(id), req.user.userId, `HR${action}`, `status=${travelRequest.status}`, `status=${result.status}`);
    await notifyTraveler(pool, travelRequest, `Your request #${id} was ${decisionMessage('Admin / HR', action, result)}.`);
    return res.status(200).json({ message: `Request ${action.toLowerCase()}.`, status: result.status, next: result.next });
  } catch (error) {
    console.error('Failed to record HR decision:', error);
    return res.status(500).json({ message: 'Server error while recording the Admin / HR decision.' });
  }
};

/**
 * POST /api/requests/:id/hr-refer-bh   { comment }
 * At the Admin / HR step, BEFORE booking: Admin / HR asks the traveler's
 * Business Head to approve first. The request goes to the Business Head
 * (status Pending, Business Head step); once they approve it comes back
 * to the Admin / HR step to book and approve as usual. A rejection by the
 * Business Head rejects the request.
 */
const hrReferToBusinessHead = async (req, res) => {
  const { id } = req.params;
  const comment = String(req.body?.comment || '').trim();
  if (comment.length < 3) {
    return res.status(400).json({ message: 'Write a comment for the Business Head — what should they check / approve?' });
  }
  if (comment.length > 400) return res.status(400).json({ message: 'The comment can be at most 400 characters.' });

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestRow(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });
    if (!isHrStepOpen(travelRequest)) {
      return res.status(409).json({ message: `This request is not at the Admin / HR step (current: "${statusDisplayLabel(travelRequest.status)}").` });
    }
    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }
    const me = await pool.request().input('uid', sql.Int, req.user.userId).query('SELECT employee_name FROM tbl_employees WHERE id = @uid');
    const hrName = me.recordset[0]?.employee_name || null;

    const result = await referHrStepToBusinessHead(pool, Number(id), { hrUserId: req.user.userId, hrName, comment });
    if (result.error) return res.status(409).json({ message: result.error });

    await recordAudit(Number(id), req.user.userId, 'HRReferredToBusinessHead', 'status=Pending HR', `Sent to Business Head (${result.approverName}): ${comment}`);
    await notifyTraveler(pool, travelRequest, `Your request #${id} was sent by Admin / HR to the Business Head (${result.approverName}) for approval before booking.`);
    await notifyMappedHrAdmins(Number(id), `Request #${id} was sent to the Business Head (${result.approverName}) for approval before booking. It comes back to Admin / HR once approved.`);

    return res.status(200).json({ message: `Sent to the Business Head (${result.approverName}) for approval. It comes back to you to book once they approve.` });
  } catch (error) {
    console.error('Failed to send the request to the Business Head:', error);
    return res.status(500).json({ message: 'Server error while sending the request to the Business Head.' });
  }
};

module.exports = { managerDecision, hrDecision, bhDecision, hrReferToBusinessHead, applyStepDecision };