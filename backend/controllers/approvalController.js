const { sql, connectDB } = require('../config/db');
const { notify } = require('../utils/notificationService');
const { recordAudit } = require('../utils/auditLog');
const { assertHRAdminHandlesRequest, getHandledServices, handles } = require('../utils/hrAccess');
const { resolveStageOrInsert } = require('../models/approvalModel');
const {
  roleLabel, activateNextStep, applyDeviationRouting, notifyMappedHrAdmins, referHrStepToBusinessHead,
  escalateStepToBusinessHead, openStepStage, BH_REFERRAL_STAGES, applyServiceDecision, startApprovalWorkflow
} = require('../utils/approvalWorkflow');
const {
  getHrStepStatus, approveHrServices, markOverPolicyTickets
} = require('../utils/hrBookingStep');
const {
  loadTracks, loadTrack, coveredServicesSync, isTrackAtHrBooking, serviceLabel
} = require('../utils/serviceTracks');
const { rupees } = require('../utils/policyCaps');
const { ROLES } = require('../utils/rbac');
const { statusDisplayLabel } = require('../utils/requestStatus');

async function getTravelRequestRow(pool, requestId) {
  const result = await pool.request().input('id', sql.Int, requestId).query(`
    SELECT request_id, requester_code, target_employee_code, status, approver_user_id, policy_deviation,
           current_approval_level, booking_for, trip_mode, flight_scope, hotel_required, car_required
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
  // The requester too, when booking on behalf of someone else.
  if (travelRequest.target_employee_code && travelRequest.requester_code !== travelRequest.target_employee_code) {
    const requester = await pool.request().input('code', sql.VarChar, travelRequest.requester_code)
      .query('SELECT id FROM tbl_employees WHERE employee_code = @code');
    if (requester.recordset[0]) await notify(requester.recordset[0].id, travelRequest.request_id, message);
  }
}

/**
 * Picks the service whose workflow this decision is for (database/scripts/047:
 * one workflow per service). `candidates` are the tracks the user may act on
 * now; `service` is what the client sent (may be empty when only one fits).
 * @returns {{track?: object, error?: {status: number, message: string}}}
 */
function pickTrack(candidates, service, travelRequest, tracks) {
  if (service) {
    const track = candidates.find((t) => t.service_type === service)
      || candidates.find((t) => coveredServicesSync(travelRequest, t.service_type, tracks).includes(service));
    if (track) return { track };
    return { error: { status: 409, message: `The ${serviceLabel(service)} part of this request is not waiting on you (it may already have moved on — refresh the page).` } };
  }
  if (candidates.length === 1) return { track: candidates[0] };
  if (candidates.length > 1) {
    return {
      error: {
        status: 400,
        message: `More than one service of this request waits on you (${candidates.map((t) => serviceLabel(t.service_type)).join(', ')}) — decide each one in its own section.`
      }
    };
  }
  return { error: { status: 409, message: `This request is not awaiting your approval (current: "${statusDisplayLabel(travelRequest.status)}").` } };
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
 * After a step's decision on ONE service's workflow (utils/approvalWorkflow.js:
 * applyServiceDecision): Approved opens that service's next step; Rejected
 * stops only that service; Needs More Info sends only that service back.
 * @returns {Promise<{status: string, trackStatus: string, next: object|null}>}
 */
async function applyStepDecision(pool, requestId, action, service = null, comment = null) {
  return applyServiceDecision(pool, requestId, service, action, comment);
}

/** Message to the traveler after a decision on one service's step. */
function decisionMessage(requestId, service, stepLabel, action, result, comment) {
  const part = `The ${serviceLabel(service)} part of your request #${requestId}`;
  if (action === 'NeedsMoreInfo') {
    return `${part} was sent back by the ${stepLabel} for more information: ${comment || ''} — open the request, reply and resubmit it.`;
  }
  if (action === 'Rejected') {
    return `${part} was rejected by the ${stepLabel}${comment ? `: ${comment}` : ''}.${result.status === 'Rejected' ? '' : ' The other services of the request continue.'}`;
  }
  if (!result.next || result.next.done) {
    if (result.next && result.next.requestDone) {
      return result.next.booked
        ? `Your request #${requestId} was approved by the ${stepLabel} — it is fully approved and your tickets / booking details are now available.`
        : `Your request #${requestId} was approved by the ${stepLabel} — it is fully approved and Admin / HR will now book it.`;
    }
    return `${part} was approved by the ${stepLabel} — that service is fully approved.`;
  }
  return `${part} was approved by the ${stepLabel} — next: ${roleLabel(result.next.level)}${result.next.approverName ? ` (${result.next.approverName})` : ''}.`;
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
  const service = req.body?.service ? String(req.body.service) : null;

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

    // One workflow per service: the service whose open step waits on this user.
    const tracks = await loadTracks(pool, Number(id));
    const isMainAdmin = req.user.role === ROLES.MAIN_ADMIN;
    const candidates = tracks.filter((t) => t.track_status === 'Pending Manager' && (isMainAdmin || t.approver_user_id === req.user.userId));
    const picked = pickTrack(candidates, service, travelRequest, tracks);
    if (picked.error) {
      const waitingOnOthers = tracks.some((t) => t.track_status === 'Pending Manager' && (!service || t.service_type === service));
      if (waitingOnOthers && candidates.length === 0) {
        return res.status(403).json({ message: 'You are not the approver for the current step of this request.' });
      }
      return res.status(picked.error.status).json({ message: picked.error.message });
    }
    const { track } = picked;
    const svc = track.service_type;
    const svcName = serviceLabel(svc);

    const stepLevel = track.current_approval_level || 'Manager';
    const stepLabel = roleLabel(stepLevel);
    // Sent to the Business Head (escalation / Admin / HR referral): only Approve or Reject.
    const referral = BH_REFERRAL_STAGES.includes(await openStepStage(pool, Number(id), svc));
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
      // Escalation is allowed only ONCE per service: once it was escalated
      // to the Business Head, it cannot be escalated again.
      const escalatedBefore = (await pool.request().input('id', sql.Int, Number(id)).input('svc', sql.VarChar, svc).query(`
        SELECT TOP 1 1 AS x FROM tbl_approval_log
        WHERE request_id = @id AND claim_id IS NULL AND service_type = @svc AND workflow_stage = 'Escalation'
      `)).recordset.length > 0;
      if (escalatedBefore) {
        return res.status(409).json({ message: `${svcName} was already escalated to the Business Head once — it cannot be escalated again. Approve, reject or send it back.` });
      }
      // That service moves to the Business Head; every later step of it waits.
      const byName = (await pool.request().input('uid', sql.Int, req.user.userId)
        .query('SELECT employee_name FROM tbl_employees WHERE id = @uid')).recordset[0]?.employee_name || null;
      const result = await escalateStepToBusinessHead(pool, Number(id), { service: svc, fromLevel: stepLevel, byUserId: req.user.userId, byName, comment });
      if (result.error) return res.status(409).json({ message: result.error });
      await recordAudit(Number(id), req.user.userId, 'ManagerEscalated', `${svcName}: status=${track.track_status}`, `${svcName}: escalated to Business Head (${result.approverName}): ${comment}`);
      await notifyTraveler(pool, travelRequest, `The ${svcName} part of your request #${id} was escalated to the Business Head (${result.approverName}) — it waits for their decision.`);
      return res.status(200).json({ message: `${svcName} escalated to the Business Head (${result.approverName}). Nothing moves on for ${svcName} until they approve or reject it.` });
    }

    await resolveStageOrInsert(pool, {
      requestId: id, approvalLevel: stepLevel, approverUserId: req.user.userId, action, comment, service: svc
    });

    // Approved: that service's next step is opened (and its approver notified) here.
    const result = await applyStepDecision(pool, Number(id), action, svc, comment);
    const nextStatus = result.status;

    await recordAudit(Number(id), req.user.userId, `${stepLevel}${action}`, `${svcName}: status=${track.track_status}`, `${svcName}: status=${result.trackStatus}; request status=${nextStatus}`);

    await notifyTraveler(pool, travelRequest, decisionMessage(id, svc, stepLabel, action, result, comment));

    return res.status(200).json({
      message: `${svcName}: ${action === 'NeedsMoreInfo' ? 'sent back to the requester' : action.toLowerCase()}.`,
      status: nextStatus,
      service: svc,
      next: result.next
    });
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
/** The tracks at their Admin / HR - Booking step that cover a service this user books. */
async function hrBookingCandidates(user, requestId, travelRequest, tracks) {
  const handled = await getHandledServices(user, Number(requestId));
  return tracks.filter(isTrackAtHrBooking)
    .filter((t) => coveredServicesSync(travelRequest, t.service_type, tracks).some((svc) => handles(handled, svc)));
}

const hrDecision = async (req, res) => {
  const { id } = req.params;
  const { action } = req.body || {};
  const comment = String(req.body?.comment || '').trim();
  const service = req.body?.service ? String(req.body.service) : null;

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

    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }

    // One workflow per service: the service whose Admin / HR - Booking step is open.
    const tracks = await loadTracks(pool, Number(id));
    const picked = pickTrack(await hrBookingCandidates(req.user, id, travelRequest, tracks), service, travelRequest, tracks);
    if (picked.error) {
      return res.status(picked.error.status).json({
        message: picked.error.status === 409 && !service
          ? `This request is not awaiting your Admin / HR booking (current: "${statusDisplayLabel(travelRequest.status)}").`
          : picked.error.message
      });
    }
    const { track } = picked;
    const svc = track.service_type;
    const svcName = serviceLabel(svc);

    // ---- Reject / send back: only this service stops ---------------------
    if (action !== 'Approved') {
      await resolveStageOrInsert(pool, {
        requestId: id, approvalLevel: 'HRAdmin', approverUserId: req.user.userId, action, comment, service: svc
      });
      const result = await applyStepDecision(pool, Number(id), action, svc, comment);
      await recordAudit(Number(id), req.user.userId, `HR${action}`, `${svcName}: status=${track.track_status}`, `${svcName}: status=${result.trackStatus}; request status=${result.status}`);
      await notifyTraveler(pool, travelRequest, decisionMessage(id, svc, 'Admin / HR', action, result, comment));
      return res.status(200).json({
        message: `${svcName}: ${action === 'NeedsMoreInfo' ? 'sent back to the requester' : 'rejected'}.`,
        status: result.status,
        next: null
      });
    }

    // ---- Approve: only after this service's bookings are done ------------
    const step = await getHrStepStatus(pool, Number(id), req.user, { service: svc });
    if (step.services.length > 0) {
      if (step.myServices.length === 0) {
        return res.status(403).json({ message: `${svcName} on this request is not mapped to you.` });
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
      await recordAudit(Number(id), req.user.userId, 'HRBookingApproved', `${svcName}: status=Pending HR`, `Booked + approved: ${mine.map(serviceSummary).join('; ')}`);

      const after = await getHrStepStatus(pool, Number(id), req.user, { service: svc });
      if (!after.allApproved) {
        // A request from before 047: its main service's step also covers the hotel / car.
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
          message: `Your part (${mine.map((s) => s.serviceType).join(', ')}) is booked and approved. It moves on once Admin / HR approves: ${waiting.join(', ')}.`,
          status: 'Pending HR',
          waitingOn: waiting
        });
      }

      // This service's bookings are approved -> its Admin / HR step is done.
      const summary = `Booked: ${after.services.map(serviceSummary).join('; ')}${comment ? `\n${comment}` : ''}`;
      await resolveStageOrInsert(pool, {
        requestId: id, approvalLevel: 'HRAdmin', approverUserId: req.user.userId, action: 'Approved', comment: summary, service: svc
      });

      let deviationApprovers = null;
      // Amount already approved at this service's Travel Options step (incl.
      // any policy deviation there): booking it at or below that amount does
      // not need the deviation approval again.
      const optionsAmount = track.options_amount;
      const coveredByOptions = (s) => optionsAmount !== null && optionsAmount !== undefined
        && s.serviceType === svc && Number(s.total || 0) <= Number(optionsAmount);
      const overServices = after.services.filter((s) => s.overPolicy && !coveredByOptions(s));
      if (overServices.length > 0) {
        await markOverPolicyTickets(pool, Number(id), overServices);
        // Above policy -> this service's own Deviation workflow.
        deviationApprovers = await applyDeviationRouting(pool, Number(id), svc, overServices.map((s) => s.serviceType));
        await recordAudit(Number(id), req.user.userId, 'BookingPolicyDeviation', overServices.map(serviceSummary).join('; '),
          `${svcName} deviation workflow: ${deviationApprovers.join(' -> ') || 'none'}`);
      }

      const next = await activateNextStep(pool, Number(id), svc);
      const row = await getTravelRequestRow(pool, Number(id));
      await recordAudit(Number(id), req.user.userId, 'HRApproved', `${svcName}: status=Pending HR`, `request status=${row.status}`);

      const deviationText = deviationApprovers
        ? ` The booked amount is above your travel policy, so it now goes through the policy deviation approval (${deviationApprovers.join(' → ')}).`
        : '';
      await notifyTraveler(pool, travelRequest, `${decisionMessage(id, svc, 'Admin / HR', 'Approved', { next, status: row.status })}${deviationText}`);
      if (deviationApprovers) {
        await notifyMappedHrAdmins(Number(id), `Request #${id}: ${svcName} booking is above policy — sent to the deviation workflow (${deviationApprovers.join(' → ')}).`, [svc]);
      }

      return res.status(200).json({
        message: deviationApprovers
          ? `${svcName}: Admin / HR step complete. Booking is above policy — sent to the deviation workflow: ${deviationApprovers.join(' → ')}.`
          : `${svcName}: Admin / HR step complete — ${next.done
            ? (next.requestDone ? 'request fully approved; tickets are now visible to the traveler.' : `${svcName} is fully approved (tickets are shown once every service is approved).`)
            : `sent to ${roleLabel(next.level)}${next.approverName ? ` (${next.approverName})` : ''}.`}`,
        status: row.status,
        service: svc,
        next,
        deviation: Boolean(deviationApprovers)
      });
    }

    // No service could be resolved (nothing to book): plain approval of this step.
    await resolveStageOrInsert(pool, {
      requestId: id, approvalLevel: 'HRAdmin', approverUserId: req.user.userId, action, comment, service: svc
    });
    const result = await applyStepDecision(pool, Number(id), action, svc, comment);
    await recordAudit(Number(id), req.user.userId, `HR${action}`, `${svcName}: status=${track.track_status}`, `request status=${result.status}`);
    await notifyTraveler(pool, travelRequest, decisionMessage(id, svc, 'Admin / HR', action, result, comment));
    return res.status(200).json({ message: `${svcName}: ${action.toLowerCase()}.`, status: result.status, next: result.next });
  } catch (error) {
    console.error('Failed to record HR decision:', error);
    return res.status(500).json({ message: 'Server error while recording the Admin / HR decision.' });
  }
};

/**
 * POST /api/requests/:id/hr-refer-bh   { comment, service }
 * At the Admin / HR step of one service, BEFORE booking: Admin / HR asks
 * the traveler's Business Head to approve first. (Route currently retired
 * — see routes/requestRoutes.js.)
 */
const hrReferToBusinessHead = async (req, res) => {
  const { id } = req.params;
  const comment = String(req.body?.comment || '').trim();
  const service = req.body?.service ? String(req.body.service) : null;
  if (comment.length < 3) {
    return res.status(400).json({ message: 'Write a comment for the Business Head — what should they check / approve?' });
  }
  if (comment.length > 400) return res.status(400).json({ message: 'The comment can be at most 400 characters.' });

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestRow(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });
    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }
    const tracks = await loadTracks(pool, Number(id));
    const picked = pickTrack(await hrBookingCandidates(req.user, id, travelRequest, tracks), service, travelRequest, tracks);
    if (picked.error) return res.status(picked.error.status).json({ message: picked.error.message });
    const svc = picked.track.service_type;
    const me = await pool.request().input('uid', sql.Int, req.user.userId).query('SELECT employee_name FROM tbl_employees WHERE id = @uid');
    const hrName = me.recordset[0]?.employee_name || null;

    const result = await referHrStepToBusinessHead(pool, Number(id), { service: svc, hrUserId: req.user.userId, hrName, comment });
    if (result.error) return res.status(409).json({ message: result.error });

    await recordAudit(Number(id), req.user.userId, 'HRReferredToBusinessHead', `${serviceLabel(svc)}: status=Pending HR`, `Sent to Business Head (${result.approverName}): ${comment}`);
    await notifyTraveler(pool, travelRequest, `The ${serviceLabel(svc)} part of your request #${id} was sent by Admin / HR to the Business Head (${result.approverName}) for approval before booking.`);
    await notifyMappedHrAdmins(Number(id), `Request #${id} (${serviceLabel(svc)}) was sent to the Business Head (${result.approverName}) for approval before booking. It comes back to Admin / HR once approved.`, [svc]);

    return res.status(200).json({ message: `Sent to the Business Head (${result.approverName}) for approval. It comes back to you to book once they approve.` });
  } catch (error) {
    console.error('Failed to send the request to the Business Head:', error);
    return res.status(500).json({ message: 'Server error while sending the request to the Business Head.' });
  }
};

/**
 * POST /api/requests/:id/services/:service/resubmit   { comment }
 * One service was sent back for more information (Needs More Info on its
 * own workflow — database/scripts/047): the requester replies and that
 * service's workflow starts again from its first step. The other services
 * are not touched. (When EVERY open service is sent back, the request
 * itself is 'Needs More Info' and the requester can also Edit it.)
 */
const resubmitService = async (req, res) => {
  const { id } = req.params;
  const service = String(req.params.service || '');
  const comment = String(req.body?.comment || '').trim();
  if (comment.length < 2) return res.status(400).json({ message: 'Write your reply to the approver first.' });
  if (comment.length > 1000) return res.status(400).json({ message: 'The reply can be at most 1000 characters.' });

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestRow(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });
    if (travelRequest.requester_code !== req.user.employeeId) {
      return res.status(403).json({ message: 'Only the requester can reply and resubmit.' });
    }
    const track = await loadTrack(pool, Number(id), service);
    if (!track || track.track_status !== 'Needs More Info') {
      return res.status(409).json({ message: `The ${serviceLabel(service)} part of this request is not waiting for your reply.` });
    }
    const svcName = serviceLabel(service);
    await recordAudit(Number(id), req.user.userId, 'ServiceResubmitted',
      `${svcName} sent back: ${track.sent_back_comment || '—'}`.slice(0, 1000), `${svcName} reply: ${comment}`.slice(0, 1000));

    const first = await startApprovalWorkflow(pool, Number(id), { services: [service] });
    const fresh = await loadTrack(pool, Number(id), service);
    const replyText = `Request #${id} (${svcName}) was resubmitted by the requester. Reply: ${comment}`;
    if (fresh && fresh.track_status === 'Pending Manager' && fresh.approver_user_id) {
      await notify(fresh.approver_user_id, Number(id), replyText);
    } else if (fresh && fresh.track_status === 'Pending HR') {
      await notifyMappedHrAdmins(Number(id), replyText, [service]);
    }
    const sentTo = first && !first.done ? `${roleLabel(first.level)}${first.approverName && !['HRAdmin', 'HROptions'].includes(first.level) ? ` (${first.approverName})` : ''}` : null;
    return res.status(200).json({
      message: sentTo ? `${svcName} resubmitted — sent to ${sentTo}.` : `${svcName} resubmitted.`,
      status: first ? first.status : null
    });
  } catch (error) {
    console.error('Failed to resubmit the service:', error);
    return res.status(500).json({ message: 'Server error while resubmitting.' });
  }
};

module.exports = {
  managerDecision, hrDecision, bhDecision, hrReferToBusinessHead, applyStepDecision, resubmitService
};
