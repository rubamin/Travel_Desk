const { sql } = require('../config/db');
const { resolveHRAdminsForRequest, isResponsibleFor } = require('./hrRouting');
const { ROLES } = require('./rbac');
const { getBookingItems, servicePolicyStatus, quoteServiceOf } = require('./bookingItems');
const {
  loadTracks, coveredServicesSync, trackHandlingSync, isTrackAtHrBooking, serviceLabel
} = require('./serviceTracks');

/**
 * Admin / HR books INSIDE the approval workflow (database/scripts/028).
 *
 *   Employee submits -> Approval workflow (tbl_approval_workflow) runs.
 *   When the Admin / HR step opens ('Pending HR', current_approval_level
 *   = 'HRAdmin') every mapped HR — one per service (Train / Flight / Car /
 *   Hotel) — must first BOOK their part: a ticket / document / remark on
 *   every booking of that service + the booking amount (incl. GST), unless
 *   a vendor quotation was finalized for it. Only then can that HR press
 *   Approve (their part is recorded in tbl_hr_service_approvals).
 *
 *   The Admin / HR step closes when EVERY service on the request is
 *   approved by its HR. Then the booked amounts are checked against the
 *   traveler's policy:
 *     within policy -> the remaining Approval workflow steps continue
 *     above policy  -> the remaining steps are replaced by the request
 *                      type's Deviation workflow (approvalWorkflow.js:
 *                      applyDeviationRouting)
 *
 *   Tickets stay hidden from the traveler until the whole workflow is
 *   approved (ticket visibility below); then the request goes straight
 *   to 'Ticket Uploaded'.
 */

// Request statuses at which the workflow is over and booked tickets may
// be shown to the traveler.
const RELEASED_STATUSES = Object.freeze([
  'HR Approved', 'Vendor Quotation Pending', 'Ticket Uploaded', 'Expense Pending', 'Finance Approved', 'Settled', 'Closed'
]);

// Statuses at which Admin / HR may add / change bookings.
//   'Pending HR' only while the Admin / HR step is the open step (checked separately).
//   'HR Approved' / 'Vendor Quotation Pending' / 'Ticket Uploaded': a
//   workflow without an Admin / HR step (booking after approval), or a
//   correction after the workflow is over.
const BOOKING_STATUSES = Object.freeze(['Pending HR', 'HR Approved', 'Vendor Quotation Pending', 'Ticket Uploaded']);

const isHrStepOpen = (travelRequest) => Boolean(travelRequest)
  && travelRequest.status === 'Pending HR'
  && (!travelRequest.current_approval_level || travelRequest.current_approval_level === 'HRAdmin');

/**
 * One workflow per service (database/scripts/047): may Admin / HR book /
 * change `serviceType` now? Booking is open while that service's own
 * workflow is at its Admin / HR - Booking step, and once that service's
 * workflow is fully approved (a workflow with no Admin / HR step books
 * after approval; corrections). Requests with no tracks follow the old
 * request-level rule. Returns an error message, or null.
 */
async function serviceBookingBlockedReason(pool, travelRequest, serviceType) {
  if (!travelRequest) return 'Travel request not found.';
  const tracks = await loadTracks(pool, travelRequest.request_id);
  const track = tracks.length ? trackHandlingSync(travelRequest, serviceType, tracks) : null;
  if (!track) return bookingBlockedReason(travelRequest);
  const label = serviceLabel(serviceType);
  if (travelRequest.status === 'Rejected' || track.track_status === 'Rejected') return `The ${label} part of this request was rejected — it can't be booked.`;
  if (isTrackAtHrBooking(track) || track.track_status === 'Approved') return null;
  if (track.track_status === 'Needs More Info') return `The ${label} part was sent back to the requester — booking opens again after they resubmit it.`;
  return `The ${label} workflow is still with an approver. Booking opens when it reaches its Admin / HR - Booking step.`;
}

/** Is `serviceType` being booked inside its workflow right now (its Admin / HR - Booking step is open)? */
async function isServiceHrStepOpen(pool, travelRequest, serviceType) {
  const tracks = await loadTracks(pool, travelRequest.request_id);
  if (!tracks.length) return isHrStepOpen(travelRequest);
  return isTrackAtHrBooking(trackHandlingSync(travelRequest, serviceType, tracks));
}

/** Returns an error message when Admin / HR may not book now, else null. */
function bookingBlockedReason(travelRequest) {
  if (!travelRequest) return 'Travel request not found.';
  if (!BOOKING_STATUSES.includes(travelRequest.status)) {
    if (travelRequest.status === 'Pending Manager') {
      return 'This request is still with an approver. Booking opens when it reaches the Admin / HR step of the approval workflow.';
    }
    return `Bookings can't be changed while the request is "${travelRequest.status}".`;
  }
  if (travelRequest.status === 'Pending HR' && !isHrStepOpen(travelRequest)) {
    return 'The Admin / HR step of this request is not open.';
  }
  return null;
}

async function loadRequest(pool, requestId) {
  return (await pool.request().input('id', sql.Int, requestId).query(`
    SELECT request_id, trip_mode, flight_scope, requester_code, target_employee_code, approver_user_id,
           status, booking_for, current_approval_level, hotel_required, car_required
    FROM tbl_travel_requests WHERE request_id = @id
  `)).recordset[0] || null;
}

async function loadServiceApprovals(pool, requestId) {
  try {
    return (await pool.request().input('id', sql.Int, requestId).query(`
      SELECT h.service_type, h.approved_by, h.approved_at, h.over_policy, h.booked_total, h.policy_cap, h.comment,
             e.employee_name AS approved_by_name
      FROM tbl_hr_service_approvals h
      LEFT JOIN tbl_employees e ON e.id = h.approved_by
      WHERE h.request_id = @id
    `)).recordset;
  } catch (error) {
    if (error.number === 208) return []; // 028 not applied yet
    throw error;
  }
}

/**
 * Where the Admin / HR step stands, service by service.
 * `user` (optional) marks which services are this user's ("mine").
 * `service` (optional): the Admin / HR - Booking step of THAT service's
 * workflow (database/scripts/047) — only the services it covers.
 */
async function getHrStepStatus(pool, requestId, user = null, { service = null } = {}) {
  const travelRequest = await loadRequest(pool, requestId);
  if (!travelRequest) return null;
  const tracks = await loadTracks(pool, requestId);
  let onlyServices = null;
  let stepOpen = isHrStepOpen(travelRequest);
  if (tracks.length) {
    const track = service ? trackHandlingSync(travelRequest, service, tracks) : null;
    if (track) {
      onlyServices = coveredServicesSync(travelRequest, track.service_type, tracks);
      stepOpen = isTrackAtHrBooking(track);
    } else {
      // No service named: every service whose own workflow is at its Admin / HR - Booking step.
      const open = tracks.filter(isTrackAtHrBooking);
      onlyServices = open.flatMap((t) => coveredServicesSync(travelRequest, t.service_type, tracks));
      stepOpen = open.length > 0;
    }
  }

  const items = await getBookingItems(pool, travelRequest);
  const resolution = await resolveHRAdminsForRequest(Number(requestId));
  const tickets = (await pool.request().input('id', sql.Int, requestId).query(`
    SELECT ticket_id, item_type, item_id, service_type, amount, deviation_reason, vendor_id, hr_approved_at
    FROM tbl_tickets WHERE request_id = @id
  `)).recordset;
  const approvals = await loadServiceApprovals(pool, requestId);
  const pendingQuotes = (await pool.request().input('id', sql.Int, requestId).query(`
    SELECT COALESCE(q.service_type, q.travel_type, r.trip_mode) AS service
    FROM tbl_quotations q
    INNER JOIN tbl_travel_requests r ON r.request_id = q.request_id
    WHERE q.request_id = @id AND q.quote_status = 'Pending BH Approval'
  `)).recordset.map((r) => r.service);

  const isMainAdmin = user && user.role === ROLES.MAIN_ADMIN;
  const services = [];

  for (const svc of resolution.services) {
    const serviceType = svc.serviceType;
    if (onlyServices && !onlyServices.includes(serviceType)) continue;
    const quoteService = quoteServiceOf(serviceType);
    const svcItems = items.filter((i) => i.serviceType === serviceType);
    // eslint-disable-next-line no-await-in-loop
    const policy = await servicePolicyStatus(pool, Number(requestId), quoteService);
    const svcTickets = tickets.filter((t) => t.service_type === serviceType);
    const vendorTicket = svcTickets.some((t) => t.vendor_id && !t.item_type);

    const itemRows = svcItems.map((item) => {
      const key = `${item.itemType}:${item.itemId}`;
      const hasEntry = svcTickets.some((t) => t.item_type === item.itemType && t.item_id === item.itemId)
        || (policy.quoteFinalized && vendorTicket);
      const amount = policy.quoteFinalized ? null : (policy.amounts[key] ?? null);
      const booked = hasEntry && (policy.quoteFinalized || amount !== null);
      return { itemType: item.itemType, itemId: item.itemId, label: item.label, hasEntry, amount, booked };
    });

    const overPolicy = !policy.quoteFinalized && policy.cap !== null && policy.total > policy.cap;
    const deviationReasonGiven = svcTickets.some((t) => t.deviation_reason);
    const missing = [];
    if (!svc.assignedHRAdminUserId) missing.push(`No Admin / HR is mapped to ${serviceType} — only the Main Admin can book it.`);
    if (pendingQuotes.includes(quoteService)) missing.push(`The ${quoteService} quotation is waiting for its policy deviation decision.`);
    if (itemRows.length === 0 && svcTickets.length === 0) {
      missing.push(`${serviceType}: add the booking details (ticket / document / remark).`);
    }
    itemRows.forEach((r) => {
      if (!r.hasEntry) missing.push(`${r.label}: add the ticket / document / remark.`);
      else if (!r.booked) missing.push(`${r.label}: enter the booking amount (incl. GST).`);
    });

    const approval = approvals.find((a) => a.service_type === serviceType) || null;
    services.push({
      serviceType,
      quoteService,
      hrUserId: svc.assignedHRAdminUserId,
      hrName: svc.assignedHRAdminName,
      // Every Responsible Person of the mapping (primary first) may book / approve it.
      hrNames: svc.responsibleNames && svc.responsibleNames.length ? svc.responsibleNames : (svc.assignedHRAdminName ? [svc.assignedHRAdminName] : []),
      mine: Boolean(user) && (isMainAdmin || isResponsibleFor(svc, user.userId)),
      items: itemRows,
      quoteFinalized: policy.quoteFinalized,
      quoteAmount: policy.quoteFinalized ? policy.quoteAmount : null,
      cap: policy.cap,
      basis: policy.basis || null,
      total: policy.quoteFinalized ? policy.quoteAmount : policy.total,
      overPolicy,
      deviationReasonGiven,
      ready: missing.length === 0,
      missing,
      approved: Boolean(approval),
      approvedAt: approval ? approval.approved_at : null,
      approvedByName: approval ? approval.approved_by_name : null
    });
  }

  const mine = services.filter((s) => s.mine);
  return {
    requestId: Number(requestId),
    status: travelRequest.status,
    service: service || null,
    stepOpen,
    services,
    myServices: mine.map((s) => s.serviceType),
    myReady: mine.length > 0 && mine.every((s) => s.ready || s.approved),
    myApproved: mine.length > 0 && mine.every((s) => s.approved),
    allApproved: services.length > 0 && services.every((s) => s.approved),
    anyOverPolicy: services.some((s) => s.overPolicy)
  };
}

/** Records Admin / HR's approval of their booked services and approves those tickets. */
async function approveHrServices(pool, requestId, userId, services, comment) {
  for (const s of services) {
    // eslint-disable-next-line no-await-in-loop
    await pool.request()
      .input('id', sql.Int, requestId)
      .input('service', sql.VarChar, s.serviceType)
      .input('by', sql.Int, userId)
      .input('over', sql.Bit, s.overPolicy ? 1 : 0)
      .input('total', sql.Decimal(12, 2), s.total ?? null)
      .input('cap', sql.Decimal(12, 2), s.cap ?? null)
      .input('comment', sql.NVarChar, comment || null)
      .query(`
        DELETE FROM tbl_hr_service_approvals WHERE request_id = @id AND service_type = @service;
        INSERT INTO tbl_hr_service_approvals (request_id, service_type, approved_by, over_policy, booked_total, policy_cap, comment)
        VALUES (@id, @service, @by, @over, @total, @cap, @comment);
        UPDATE tbl_tickets SET hr_approved_by = @by, hr_approved_at = GETUTCDATE()
        WHERE request_id = @id AND service_type = @service AND hr_approved_at IS NULL;
      `);
  }
}

/** A new / changed booking after HR approved its service: that approval no longer holds. */
async function revokeHrServiceApproval(pool, requestId, serviceType) {
  try {
    await pool.request().input('id', sql.Int, requestId).input('service', sql.VarChar, serviceType).query(`
      DELETE FROM tbl_hr_service_approvals WHERE request_id = @id AND service_type = @service
    `);
  } catch (error) {
    if (error.number !== 208) throw error;
  }
}

/**
 * Above-policy services: their latest booking entries are marked
 * 'InWorkflow' — decided by the request's own (Deviation) workflow.
 */
async function markOverPolicyTickets(pool, requestId, services) {
  for (const s of services.filter((x) => x.overPolicy)) {
    // eslint-disable-next-line no-await-in-loop
    await pool.request()
      .input('id', sql.Int, requestId)
      .input('service', sql.VarChar, s.serviceType)
      .input('cap', sql.Decimal(12, 2), s.cap)
      .query(`
        UPDATE t SET t.deviation_status = 'InWorkflow', t.policy_cap = @cap,
                     t.deviation_step_no = NULL, t.deviation_level = NULL, t.deviation_approver_user_id = NULL
        FROM tbl_tickets t
        WHERE t.request_id = @id AND t.service_type = @service AND t.amount IS NOT NULL
          AND t.ticket_id = (SELECT MAX(t2.ticket_id) FROM tbl_tickets t2
                             WHERE t2.request_id = t.request_id AND t2.item_type = t.item_type
                               AND t2.item_id = t.item_id AND t2.amount IS NOT NULL)
      `);
  }
}

/** True when this round's bookings were made inside the workflow (Admin / HR step). */
async function hasBookingInWorkflow(pool, requestId) {
  return (await loadServiceApprovals(pool, requestId)).length > 0;
}

/** Workflow fully approved: the in-workflow deviation is approved too. */
async function releaseBookedTickets(pool, requestId) {
  await pool.request().input('id', sql.Int, requestId).query(`
    UPDATE tbl_tickets SET deviation_status = 'Approved', deviation_action_at = GETUTCDATE()
    WHERE request_id = @id AND deviation_status = 'InWorkflow'
  `);
}

/**
 * Workflow stopped or restarted. outcome:
 *   'reset'  — re-submitted / sent back: HR must approve again next round
 *   'reject' — rejected: the above-policy bookings are rejected too
 */
async function clearHrStep(pool, requestId, outcome = 'reset', services = null) {
  // `services`: only these services (one service's own workflow — 047); null = all.
  const list = Array.isArray(services) ? services.filter((x) => /^[A-Za-z-]{1,30}$/.test(String(x))) : null;
  if (list && list.length === 0) return;
  const only = list ? ` AND service_type IN (${list.map((x) => `'${x}'`).join(', ')})` : '';
  try {
    await pool.request().input('id', sql.Int, requestId).query(`DELETE FROM tbl_hr_service_approvals WHERE request_id = @id${only}`);
  } catch (error) {
    if (error.number !== 208) throw error;
    return;
  }
  await pool.request().input('id', sql.Int, requestId).query(
    outcome === 'reject'
      ? `UPDATE tbl_tickets SET deviation_status = 'Rejected', deviation_action_at = GETUTCDATE() WHERE request_id = @id AND deviation_status = 'InWorkflow'${only}`
      : `UPDATE tbl_tickets SET deviation_status = NULL WHERE request_id = @id AND deviation_status = 'InWorkflow'${only}`
  );
}

// ---------------------------------------------------------------------------
// Who may see the booked tickets
// ---------------------------------------------------------------------------

/**
 * How much of a request's tickets `user` may see:
 *   'all'      — Admin / HR, Main Admin (service scoping is done by the caller)
 *   'approved' — an approver on the request's workflow (not the traveler):
 *                HR-approved entries, so they can see what they approve
 *   'released' — traveler / requester / others: only after the whole
 *                workflow is approved, and never an entry whose
 *                above-policy amount is still open or was rejected
 */
async function ticketViewerScope(pool, user, travelRequest) {
  if (user.role === ROLES.HR_ADMIN || user.role === ROLES.MAIN_ADMIN) return { mode: 'all', released: true };
  const released = RELEASED_STATUSES.includes(travelRequest.status);
  const isTraveler = travelRequest.requester_code === user.employeeId || travelRequest.target_employee_code === user.employeeId;
  if (!isTraveler) {
    if (travelRequest.approver_user_id === user.userId) return { mode: 'approved', released };
    const participant = (await pool.request()
      .input('id', sql.Int, travelRequest.request_id)
      .input('userId', sql.Int, user.userId)
      .query('SELECT TOP 1 1 AS ok FROM tbl_approval_log WHERE request_id = @id AND claim_id IS NULL AND approver_user_id = @userId')).recordset.length > 0;
    if (participant) return { mode: 'approved', released };
  }
  return { mode: 'released', released };
}

function isTicketVisible(scope, ticket) {
  if (scope.mode === 'all') return true;
  if (!ticket.hr_approved_at) return false;
  if (scope.mode === 'approved') return true;
  if (!scope.released) return false;
  return !['Pending', 'Rejected', 'InWorkflow'].includes(ticket.deviation_status);
}

module.exports = {
  RELEASED_STATUSES,
  BOOKING_STATUSES,
  isHrStepOpen,
  bookingBlockedReason,
  serviceBookingBlockedReason,
  isServiceHrStepOpen,
  getHrStepStatus,
  approveHrServices,
  revokeHrServiceApproval,
  markOverPolicyTickets,
  hasBookingInWorkflow,
  releaseBookedTickets,
  clearHrStep,
  ticketViewerScope,
  isTicketVisible
};
