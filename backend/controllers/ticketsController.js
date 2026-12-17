const { sql, connectDB } = require('../config/db');
const {
  assertHRAdminHandlesRequest, getHandledServices, handles, itemServiceOf, quoteServiceToServiceType
} = require('../utils/hrAccess');
const { canUserViewRequest } = require('./requestController');
const { writeAuditLog } = require('../utils/auditLog');
const { writeTicketFileToDisk } = require('../utils/ticketFiles');
const { notify } = require('../utils/notificationService');
const { ROLES } = require('../utils/rbac');
const { rupees } = require('../utils/policyCaps');
const {
  roleLabel, startTicketDeviation, advanceTicketDeviation, notifyMappedHrAdmins, businessHeadForRequest
} = require('../utils/approvalWorkflow');
const { quoteServiceOf, getBookingItems, servicePolicyStatus } = require('../utils/bookingItems');
const {
  serviceBookingBlockedReason, isServiceHrStepOpen, getHrStepStatus, revokeHrServiceApproval, ticketViewerScope, isTicketVisible
} = require('../utils/hrBookingStep');
const { loadTracks, trackHandlingSync } = require('../utils/serviceTracks');

const ITEM_TYPES = ['Journey', 'Hotel', 'Car'];

const TICKET_SELECT = `
  SELECT
    t.ticket_id, t.request_id, t.vendor_id, v.vendor_name,
    t.uploaded_by_user_id, u.employee_name AS uploaded_by_name,
    t.file_path, t.original_name, t.pnr_booking_id, t.uploaded_at,
    t.hr_approved_by, a.employee_name AS hr_approved_by_name, t.hr_approved_at,
    t.item_type, t.item_id, t.service_type, t.hr_remarks,
    t.amount, t.policy_cap, t.deviation_reason, t.deviation_status, t.deviation_level,
    dev.employee_name AS deviation_approver_name, t.deviation_comment, t.deviation_action_at,
    dab.employee_name AS deviation_action_by_name
  FROM tbl_tickets t
  LEFT JOIN tbl_vendors v ON v.id = t.vendor_id
  LEFT JOIN tbl_employees u ON u.id = t.uploaded_by_user_id
  LEFT JOIN tbl_employees a ON a.id = t.hr_approved_by
  LEFT JOIN tbl_employees dev ON dev.id = t.deviation_approver_user_id
  LEFT JOIN tbl_employees dab ON dab.id = t.deviation_action_by
  WHERE t.request_id = @requestId
  ORDER BY t.uploaded_at DESC
`;

async function getTravelRequest(pool, requestId) {
  return (await pool.request().input('requestId', sql.Int, requestId).query(`
    SELECT request_id, trip_mode, flight_scope, requester_code, target_employee_code, approver_user_id, status, booking_for,
           current_approval_level, hotel_required, car_required
    FROM tbl_travel_requests WHERE request_id = @requestId
  `)).recordset[0] || null;
}

/** Who the open deviation step waits on, in words. */
function waitingOnText(level, approverName) {
  if (!level) return approverName ? `${approverName} (Business Head)` : 'Business Head';
  if (level === 'HRAdmin' || level === 'MainAdmin') return roleLabel(level);
  return approverName ? `${approverName} (${roleLabel(level)})` : roleLabel(level);
}

/**
 * Every booking on the request that went above the policy limit — a
 * ticket Admin / HR entered without a quotation, or a vendor quotation
 * finalized above it — with its status. Shown to the traveler and to
 * Admin / HR on the request (HR only for the services they handle;
 * `services` null = all).
 */
async function getBookingDeviations(pool, travelRequest, items, services) {
  const labelOf = new Map(items.map((i) => [`${i.itemType}:${i.itemId}`, i.label]));
  const id = travelRequest.request_id;

  // Above-policy bookings made at the Admin / HR step are decided by their
  // service's own workflow (database/scripts/047) — who it waits on now.
  const tracks = await loadTracks(pool, id);
  const waitingCache = new Map();
  const workflowWaitingOn = async (serviceType) => {
    const track = tracks.length ? trackHandlingSync(travelRequest, serviceType, tracks) : null;
    const level = track ? track.current_approval_level : travelRequest.current_approval_level;
    const approverId = track ? (track.track_status === 'Pending Manager' ? track.approver_user_id : null)
      : (travelRequest.status === 'Pending Manager' ? travelRequest.approver_user_id : null);
    if (!approverId) return null;
    const key = `${level}:${approverId}`;
    if (!waitingCache.has(key)) {
      const who = (await pool.request().input('uid', sql.Int, approverId)
        .query('SELECT employee_name FROM tbl_employees WHERE id = @uid')).recordset[0];
      waitingCache.set(key, waitingOnText(level, who?.employee_name));
    }
    return waitingCache.get(key);
  };
  const waitingByService = new Map();
  for (const serviceType of new Set((await pool.request().input('id', sql.Int, id).query(
    "SELECT DISTINCT service_type FROM tbl_tickets WHERE request_id = @id AND deviation_status = 'InWorkflow'"
  )).recordset.map((r) => r.service_type))) {
    // eslint-disable-next-line no-await-in-loop
    waitingByService.set(serviceType, await workflowWaitingOn(serviceType));
  }

  const tickets = (await pool.request().input('id', sql.Int, id).query(`
    SELECT t.ticket_id, t.item_type, t.item_id, t.service_type, t.amount, t.policy_cap, t.deviation_reason,
           t.deviation_status, t.deviation_level, t.deviation_comment, t.deviation_action_at, t.uploaded_at,
           dev.employee_name AS approver_name, dab.employee_name AS action_by_name, up.employee_name AS entered_by_name
    FROM tbl_tickets t
    LEFT JOIN tbl_employees dev ON dev.id = t.deviation_approver_user_id
    LEFT JOIN tbl_employees dab ON dab.id = t.deviation_action_by
    LEFT JOIN tbl_employees up ON up.id = t.uploaded_by_user_id
    WHERE t.request_id = @id AND t.deviation_status IS NOT NULL
    ORDER BY t.ticket_id
  `)).recordset;

  const quotes = (await pool.request().input('id', sql.Int, id).query(`
    SELECT q.quote_id, COALESCE(q.service_type, q.travel_type, r.trip_mode) AS service, q.vendor_code, v.vendor_name,
           q.amount_gst_inclusive, q.policy_cap, q.deviation_reason, q.quote_status, q.bh_action, q.bh_comment, q.bh_action_at,
           q.deviation_level, q.submitted_at, dev.employee_name AS approver_name, bh.employee_name AS action_by_name
    FROM tbl_quotations q
    INNER JOIN tbl_travel_requests r ON r.request_id = q.request_id
    LEFT JOIN tbl_vendors v ON v.vendor_code = q.vendor_code
    LEFT JOIN tbl_employees dev ON dev.id = q.deviation_approver_user_id
    LEFT JOIN tbl_employees bh ON bh.id = q.bh_action_by
    WHERE q.request_id = @id AND q.policy_cap IS NOT NULL
    ORDER BY q.quote_id
  `)).recordset;

  const rows = [
    ...tickets
      .filter((t) => !services || !t.service_type || handles(services, t.service_type))
      .map((t) => ({
        key: `t${t.ticket_id}`,
        source: 'Booked by Admin / HR',
        service: quoteServiceOf(t.service_type),
        label: (t.item_type && labelOf.get(`${t.item_type}:${t.item_id}`)) || quoteServiceOf(t.service_type) || 'Booking',
        amount: t.amount === null ? null : Number(t.amount),
        cap: t.policy_cap === null ? null : Number(t.policy_cap),
        reason: t.deviation_reason,
        status: t.deviation_status,
        // eslint-disable-next-line no-nested-ternary
        waitingOn: t.deviation_status === 'Pending' ? waitingOnText(t.deviation_level, t.approver_name)
          : (t.deviation_status === 'InWorkflow' ? (waitingByService.get(t.service_type) || 'Approval workflow') : null),
        enteredBy: t.entered_by_name,
        enteredAt: t.uploaded_at,
        decisionBy: t.action_by_name,
        decisionComment: t.deviation_comment,
        decisionAt: t.deviation_action_at
      })),
    ...quotes
      .filter((q) => !services || handles(services, quoteServiceToServiceType(travelRequest, q.service)))
      .map((q) => {
        // eslint-disable-next-line no-nested-ternary
        const status = q.quote_status === 'Pending BH Approval' ? 'Pending' : (q.bh_action === 'Rejected' ? 'Rejected' : 'Approved');
        return {
          key: `q${q.quote_id}`,
          source: 'Vendor quotation',
          service: q.service,
          label: `${q.service} quotation — ${q.vendor_name || q.vendor_code}`,
          amount: q.amount_gst_inclusive === null ? null : Number(q.amount_gst_inclusive),
          cap: Number(q.policy_cap),
          reason: q.deviation_reason,
          status,
          waitingOn: status === 'Pending' ? waitingOnText(q.deviation_level, q.approver_name) : null,
          enteredBy: null,
          enteredAt: q.submitted_at,
          decisionBy: q.action_by_name,
          decisionComment: q.bh_comment,
          decisionAt: q.bh_action_at
        };
      })
  ];
  return rows;
}

/** HR acting on someone else's request sees only their own services' entries. */
async function scopeForViewer(user, travelRequest) {
  if (user.role !== ROLES.HR_ADMIN) return null;
  const ownTrip = travelRequest.requester_code === user.employeeId || travelRequest.target_employee_code === user.employeeId;
  if (ownTrip) return null;
  return getHandledServices(user, travelRequest.request_id);
}

/**
 * GET /api/requests/:id/tickets
 * Employee / Reporting Manager / Business Head only see entries HR has approved.
 * HR Admin sees everything for the services they handle (a hotel HR
 * never sees the train ticket, and vice versa). Main Admin sees all.
 * Also returns `items` (the bookings on the request, scoped the same
 * way) so the UI can group tickets / remarks per booking, and
 * `deviations` — every booking above the policy limit with its status,
 * for everyone who can view the request (HR: their services only).
 */
const listTicketsForRequest = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequest(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });
    // Same rule as the request itself (amounts / deviations are on these rows).
    if (!(await canUserViewRequest(pool, req.user, travelRequest))) {
      return res.status(403).json({ message: 'You do not have permission to view this request.' });
    }

    const result = await pool.request().input('requestId', sql.Int, id).query(TICKET_SELECT);
    let rows = result.recordset;
    let items = await getBookingItems(pool, travelRequest);

    const canSeeUnapproved = req.user.role === ROLES.HR_ADMIN || req.user.role === ROLES.MAIN_ADMIN;
    // Traveler: nothing until the WHOLE approval workflow is complete.
    // Approvers on the workflow: what Admin / HR approved, so they can
    // see what they are approving. Admin / HR, Main Admin: everything.
    const viewScope = await ticketViewerScope(pool, req.user, travelRequest);
    rows = rows.filter((t) => isTicketVisible(viewScope, t));
    const ticketsHidden = viewScope.mode === 'released' && !viewScope.released;

    const services = await scopeForViewer(req.user, travelRequest);
    if (services) {
      items = items.filter((i) => handles(services, i.serviceType));
      // Old whole-request tickets (no service recorded) stay visible to every mapped HR.
      rows = rows.filter((t) => !t.service_type || handles(services, t.service_type));
    }

    const labelOf = new Map(items.map((i) => [`${i.itemType}:${i.itemId}`, i.label]));
    rows = rows.map((t) => ({ ...t, item_label: t.item_type ? (labelOf.get(`${t.item_type}:${t.item_id}`) || null) : null }));

    // Admin / HR booking without a quotation: policy limit + amounts so
    // far per service, so the upload page can check while they type.
    let policy;
    if (canSeeUnapproved) {
      policy = {};
      for (const svc of [...new Set(items.map((i) => quoteServiceOf(i.serviceType)))]) {
        // eslint-disable-next-line no-await-in-loop
        policy[svc] = await servicePolicyStatus(pool, Number(id), svc);
      }
      items = items.map((i) => ({ ...i, amount: policy[quoteServiceOf(i.serviceType)].amounts[`${i.itemType}:${i.itemId}`] ?? null }));
    }

    // Bookings above the policy limit — shown to the traveler and to Admin / HR.
    const deviations = await getBookingDeviations(pool, travelRequest, items, services);

    return res.status(200).json({ rows, items, policy, deviations, ticketsHidden, requestStatus: travelRequest.status });
  } catch (error) {
    console.error('Failed to list tickets:', error);
    return res.status(500).json({ message: 'Server error while listing tickets.' });
  }
};

/**
 * POST /api/hr/requests/:id/upload-ticket
 * multipart: ticketFile (optional), itemType + itemId (which booking),
 * hrRemarks (optional), vendorId (optional), pnrBookingId (optional),
 * amount (booking amount incl. GST), deviationReason.
 *
 * One entry per booking — each journey / car, each hotel, each add-on
 * car gets its own ticket or document. Either a file OR remarks is
 * required (both is fine). HR can only upload for the services they are
 * mapped to on this request.
 *
 * Booked WITHOUT a finalized vendor quotation for that service: the
 * amount is required (once per booking) and the service's total is
 * checked against the policy limit. Above it, a deviationReason is
 * required; the entry is saved (Admin / HR can still approve it) and the
 * request type's Deviation workflow is started for it.
 */
const uploadTicketByHR = async (req, res) => {
  const { id } = req.params;
  const { vendorId, pnrBookingId, itemType, itemId } = req.body || {};
  const hrRemarks = String(req.body?.hrRemarks || '').trim();
  // Replace: the booking's existing entry is swapped for this one.
  // keepFile = keep its file when no new file is picked.
  const replaceTicketId = Number(req.body?.replaceTicketId) || null;
  const keepFile = Boolean(replaceTicketId) && String(req.body?.keepFile || '') === '1';

  if (!req.file && !hrRemarks && !keepFile) {
    return res.status(400).json({ message: 'Upload a ticket / document or write a remark — at least one of the two is required.' });
  }
  if (hrRemarks.length > 1000) {
    return res.status(400).json({ message: 'Remarks can be at most 1000 characters.' });
  }
  if (itemType && !ITEM_TYPES.includes(itemType)) {
    return res.status(400).json({ message: 'itemType must be Journey, Hotel or Car.' });
  }

  try {
    const pool = await connectDB();
    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }

    const travelRequest = await getTravelRequest(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    // Which booking this entry is for (old clients may send none).
    let item = null;
    if (itemType) {
      const items = await getBookingItems(pool, travelRequest);
      item = items.find((i) => i.itemType === itemType && i.itemId === Number(itemId));
      if (!item) return res.status(404).json({ message: 'That booking was not found on this request.' });
      const services = await getHandledServices(req.user, Number(id));
      if (!handles(services, item.serviceType)) {
        return res.status(403).json({ message: `You are not the Admin / HR mapped to ${item.serviceType} for this request.` });
      }
    } else if (!req.file) {
      return res.status(400).json({ message: 'Pick the booking (journey / hotel / car) this remark is for.' });
    }
    const serviceType = item ? item.serviceType : itemServiceOf(travelRequest, 'Journey');

    // Admin / HR books at the Admin / HR step of THIS service's workflow
    // (or after that service is approved when its workflow has no Admin /
    // HR step) — database/scripts/047.
    const blocked = await serviceBookingBlockedReason(pool, travelRequest, serviceType);
    if (blocked) return res.status(409).json({ message: blocked });
    const inWorkflow = await isServiceHrStepOpen(pool, travelRequest, serviceType);
    if (inWorkflow && !itemType) {
      return res.status(400).json({ message: 'Pick the booking (journey / hotel / car) this entry is for.' });
    }

    // One entry per booking: a second upload must Replace (or Delete) the first.
    let replaced = null;
    if (item) {
      const existing = (await pool.request()
        .input('requestId', sql.Int, id).input('itemType', sql.VarChar, item.itemType).input('itemId', sql.Int, item.itemId)
        .query(`SELECT ticket_id, file_path, original_name FROM tbl_tickets
                WHERE request_id = @requestId AND item_type = @itemType AND item_id = @itemId`)).recordset;
      if (replaceTicketId) {
        replaced = existing.find((t) => t.ticket_id === replaceTicketId) || null;
        if (!replaced) return res.status(404).json({ message: 'The entry to replace was not found on this booking.' });
      } else if (existing.length > 0) {
        return res.status(409).json({ message: `${item.label} already has a ticket / remark. Use Replace to change it, or Delete it first.` });
      }
    } else if (replaceTicketId) {
      return res.status(400).json({ message: 'Pick the booking (journey / hotel / car) of the entry to replace.' });
    }

    // Quotation above the policy limit for THIS service still waiting on
    // the Business Head -> nothing may be booked for it yet.
    const quoteService = serviceType.startsWith('Flight') ? 'Flight' : serviceType;
    const pendingBhCheck = await pool.request()
      .input('requestId', sql.Int, id)
      .input('service', sql.VarChar, quoteService)
      .query(`
        SELECT TOP 1 q.quote_id FROM tbl_quotations q
        INNER JOIN tbl_travel_requests r ON r.request_id = q.request_id
        WHERE q.request_id = @requestId AND q.quote_status = 'Pending BH Approval'
          AND COALESCE(q.service_type, q.travel_type, r.trip_mode) = @service
      `);
    if (pendingBhCheck.recordset.length > 0) {
      return res.status(409).json({
        message: `A ${quoteService} quotation on this request is above the policy limit and is waiting for Business Head approval. Upload after it is decided.`
      });
    }

    // A vendor quotation is NOT required to upload a ticket (any service,
    // International flights included) — same as a remark-only entry.
    // Without a finalized quotation the booking amount is required below
    // and checked against the policy limit (deviation reason if above).

    const amountText = String(req.body?.amount ?? '').trim();
    const amount = amountText === '' ? null : Number(amountText);
    const deviationReason = String(req.body?.deviationReason || '').trim();
    if (amount !== null && (!Number.isFinite(amount) || amount <= 0)) {
      return res.status(400).json({ message: 'Amount must be a number above 0.' });
    }
    if (deviationReason.length > 1000) {
      return res.status(400).json({ message: 'Deviation reason can be at most 1000 characters.' });
    }

    let policy = null;
    let newTotal = null;
    let overPolicy = false;
    if (item) {
      policy = await servicePolicyStatus(pool, Number(id), quoteService);
      const key = `${item.itemType}:${item.itemId}`;
      if (!policy.quoteFinalized) {
        if (amount === null && !(key in policy.amounts)) {
          return res.status(400).json({
            message: `Enter the booking amount (incl. GST) for ${item.label} — no ${quoteService} vendor quotation was finalized, so it is checked against the policy limit.`
          });
        }
        if (amount !== null) {
          newTotal = policy.total - (policy.amounts[key] || 0) + amount;
          overPolicy = policy.cap !== null && newTotal > policy.cap;
          if (overPolicy && !deviationReason) {
            return res.status(422).json({
              needsReason: true,
              cap: policy.cap,
              total: newTotal,
              basis: policy.basis,
              message: `${quoteService} total ${rupees(newTotal)} is above the policy limit of ${rupees(policy.cap)} (${policy.basis}). Write the reason for the deviation to save it.`
            });
          }
        }
      }
    }

    let filePath = req.file ? await writeTicketFileToDisk(id, req.file) : null;
    let originalName = req.file ? (req.file.originalname || null) : null;
    if (replaced) {
      if (!req.file && keepFile) {
        filePath = replaced.file_path;
        originalName = replaced.original_name;
      }
      await pool.request().input('ticketId', sql.Int, replaced.ticket_id).query('DELETE FROM tbl_tickets WHERE ticket_id = @ticketId');
    }

    const insertResult = await pool.request()
      .input('requestId', sql.Int, id)
      .input('vendorId', sql.Int, vendorId || null)
      .input('uploadedByUserId', sql.Int, req.user.userId)
      .input('filePath', sql.VarChar, filePath)
      .input('originalName', sql.VarChar, originalName)
      .input('pnrBookingId', sql.VarChar, pnrBookingId || null)
      .input('itemType', sql.VarChar, item ? item.itemType : null)
      .input('itemId', sql.Int, item ? item.itemId : null)
      .input('serviceType', sql.VarChar, serviceType)
      .input('hrRemarks', sql.NVarChar, hrRemarks || null)
      .input('amount', sql.Decimal(12, 2), amount)
      .input('policyCap', sql.Decimal(12, 2), overPolicy ? policy.cap : null)
      .input('deviationReason', sql.NVarChar, overPolicy ? deviationReason : null)
      // At the Admin / HR step the deviation is decided by the request's
      // own workflow once every HR has approved (hrBookingStep.js).
      .input('deviationStatus', sql.VarChar, overPolicy && !inWorkflow ? 'Pending' : null)
      .query(`
        INSERT INTO tbl_tickets (request_id, vendor_id, uploaded_by_user_id, file_path, original_name, pnr_booking_id,
                                 item_type, item_id, service_type, hr_remarks,
                                 amount, policy_cap, deviation_reason, deviation_status)
        OUTPUT INSERTED.ticket_id
        VALUES (@requestId, @vendorId, @uploadedByUserId, @filePath, @originalName, @pnrBookingId,
                @itemType, @itemId, @serviceType, @hrRemarks,
                @amount, @policyCap, @deviationReason, @deviationStatus)
      `);
    const ticketId = insertResult.recordset[0].ticket_id;

    let deviationNote = '';
    if (inWorkflow) {
      // A changed booking needs this HR's approval again.
      await revokeHrServiceApproval(pool, Number(id), serviceType);
      if (overPolicy) {
        await writeAuditLog({ requestId: Number(id), userId: req.user.userId, action: 'TicketPolicyDeviation',
          newValue: `${item.label} — ${quoteService} total ${rupees(newTotal)} above limit ${rupees(policy.cap)}. Reason: ${deviationReason}` });
        deviationNote = ' Above policy — when you approve, the request will go through the policy deviation workflow.';
      }
    } else if (overPolicy) {
      const summary = `${quoteService} total ${rupees(newTotal)} is above the policy limit of ${rupees(policy.cap)} (${policy.basis}). Reason: ${deviationReason}`;
      await writeAuditLog({ requestId: Number(id), userId: req.user.userId, action: 'TicketPolicyDeviation', newValue: `${item.label} — ${summary}` });
      const firstStep = await startTicketDeviation(pool, Number(id), ticketId,
        `Request #${id}: ${item.label} booked by Admin / HR without a quotation — ${summary}`);
      deviationNote = ` Above policy — sent to ${firstStep.label} for deviation approval (you can still approve the ticket).`;
    }

    // The request moves to "Ticket Uploaded" once EVERY booking on it
    // has at least one ticket / document / remark (each HR does their own).
    const allItems = await getBookingItems(pool, travelRequest);
    const covered = (await pool.request().input('requestId', sql.Int, id).query(`
      SELECT DISTINCT item_type, item_id FROM tbl_tickets WHERE request_id = @requestId AND item_type IS NOT NULL
    `)).recordset.map((r) => `${r.item_type}:${r.item_id}`);
    const pending = allItems.filter((i) => !covered.includes(`${i.itemType}:${i.itemId}`));
    const allDone = !item || pending.length === 0;
    // Only AFTER the approval workflow (no Admin / HR step in it): every
    // booking done -> 'Ticket Uploaded'. During the workflow the status is
    // never touched here — that used to overwrite 'Pending HR' /
    // 'Pending Manager' and the request stopped moving to the next approver.
    if (allDone && !inWorkflow) {
      await pool.request().input('requestId', sql.Int, id).query(`
        UPDATE tbl_travel_requests SET status = 'Ticket Uploaded'
        WHERE request_id = @requestId AND status IN ('HR Approved', 'Vendor Quotation Pending')
      `);
    }

    const what = [req.file ? 'document' : null, hrRemarks ? 'remarks' : null].filter(Boolean).join(' + ');
    await writeAuditLog({
      requestId: Number(id),
      userId: req.user.userId,
      action: replaced ? 'TicketReplaced' : 'TicketUploaded',
      newValue: `${item ? item.label : 'Whole request'} (${what || 'document kept'})`
    });

    const travelerLookup = await pool.request().input('requestId', sql.Int, id).query(`
      SELECT e.id FROM tbl_travel_requests tr
      INNER JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
      WHERE tr.request_id = @requestId
    `);
    // During the workflow the traveler is told once, when it is fully approved.
    if (travelerLookup.recordset.length > 0 && !inWorkflow) {
      const deviationText = overPolicy ? ` The amount (${rupees(amount)}) is above your policy limit — it has gone for deviation approval.` : '';
      const whatText = req.file && hrRemarks ? 'ticket and remarks' : (req.file ? 'ticket / document' : 'remarks');
      await notify(travelerLookup.recordset[0].id, Number(id), `Admin / HR added ${whatText} for ${item ? item.label : 'your trip'} on request #${id}. It will be visible once Admin / HR approves it.${deviationText}`);
    }

    const doneText = inWorkflow
      ? 'Saved. Every booking on this request now has an entry — approve your part on the request to move it on.'
      : 'Saved. Every booking on this request now has a ticket / document / remark.';
    return res.status(201).json({
      message: (allDone ? doneText : `Saved. Still pending: ${pending.map((p) => p.label).join('; ')}.`) + deviationNote,
      ticketId,
      deviation: overPolicy,
      pending: pending.map((p) => p.label)
    });
  } catch (error) {
    console.error('Failed to upload ticket:', error);
    return res.status(500).json({ message: 'Server error while uploading ticket.' });
  }
};

/**
 * DELETE /api/hr/requests/:id/tickets/:ticketId
 * Admin / HR removes an entry (e.g. uploaded twice by mistake). Only the
 * HR of that entry's service (or Main Admin), and only while bookings may
 * still be changed (never on a Rejected request). At the Admin / HR step
 * their approval of that service is withdrawn — they approve again.
 */
const deleteTicketByHR = async (req, res) => {
  const { id, ticketId } = req.params;
  try {
    const pool = await connectDB();
    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }
    const travelRequest = await getTravelRequest(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });
    const ticket = (await pool.request().input('ticketId', sql.Int, ticketId).input('requestId', sql.Int, id)
      .query('SELECT ticket_id, item_type, item_id, service_type, original_name, hr_remarks FROM tbl_tickets WHERE ticket_id = @ticketId AND request_id = @requestId')).recordset[0];
    if (!ticket) return res.status(404).json({ message: 'Entry not found on this request.' });
    const ticketService = ticket.service_type || itemServiceOf(travelRequest, 'Journey');
    const blocked = await serviceBookingBlockedReason(pool, travelRequest, ticketService);
    if (blocked) return res.status(409).json({ message: blocked });
    if (ticket.service_type) {
      const services = await getHandledServices(req.user, Number(id));
      if (!handles(services, ticket.service_type)) {
        return res.status(403).json({ message: `You are not the Admin / HR mapped to ${ticket.service_type} for this request.` });
      }
    }

    await pool.request().input('ticketId', sql.Int, ticket.ticket_id).query('DELETE FROM tbl_tickets WHERE ticket_id = @ticketId');
    if (ticket.service_type && await isServiceHrStepOpen(pool, travelRequest, ticket.service_type)) {
      await revokeHrServiceApproval(pool, Number(id), ticket.service_type);
    }
    await writeAuditLog({
      requestId: Number(id),
      userId: req.user.userId,
      action: 'TicketDeleted',
      oldValue: `${ticket.item_type ? `${ticket.item_type} #${ticket.item_id}` : 'Whole request'}: ${ticket.original_name || ''}${ticket.hr_remarks ? ` — ${ticket.hr_remarks}` : ''}`.slice(0, 1000)
    });
    return res.status(200).json({ message: 'Entry deleted.' });
  } catch (error) {
    console.error('Failed to delete ticket:', error);
    return res.status(500).json({ message: 'Server error while deleting the entry.' });
  }
};

/**
 * POST /api/hr/requests/:id/tickets/:ticketId/approve
 * Makes the entry (file and/or remarks) visible to the traveler / their Reporting Manager.
 * Only the HR of that entry's service (or Main Admin).
 */
const approveTicket = async (req, res) => {
  const { id, ticketId } = req.params;

  try {
    const pool = await connectDB();
    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }

    const ticket = (await pool.request().input('ticketId', sql.Int, ticketId).input('requestId', sql.Int, id).query(`
      SELECT ticket_id, service_type, item_type, item_id FROM tbl_tickets WHERE ticket_id = @ticketId AND request_id = @requestId
    `)).recordset[0];
    if (!ticket) return res.status(404).json({ message: 'Ticket not found for this request.' });

    if (ticket.service_type) {
      const services = await getHandledServices(req.user, Number(id));
      if (!handles(services, ticket.service_type)) {
        return res.status(403).json({ message: `Only the ${ticket.service_type} Admin / HR can approve this entry.` });
      }
    }

    await pool.request()
      .input('ticketId', sql.Int, ticketId)
      .input('approvedBy', sql.Int, req.user.userId)
      .query('UPDATE tbl_tickets SET hr_approved_by = @approvedBy, hr_approved_at = GETUTCDATE() WHERE ticket_id = @ticketId');

    const travelRequest = await getTravelRequest(pool, id);
    const items = await getBookingItems(pool, travelRequest);
    const label = ticket.item_type ? items.find((i) => i.itemType === ticket.item_type && i.itemId === ticket.item_id)?.label : null;
    await writeAuditLog({ requestId: Number(id), userId: req.user.userId, action: 'TicketApproved', newValue: label || 'Whole request' });

    const travelerLookup = await pool.request().input('requestId', sql.Int, id).query(`
      SELECT e.id FROM tbl_travel_requests tr
      INNER JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
      WHERE tr.request_id = @requestId
    `);
    const workflowOpen = ['Pending Manager', 'Pending HR'].includes(travelRequest.status);
    if (travelerLookup.recordset.length > 0 && !workflowOpen) {
      await notify(travelerLookup.recordset[0].id, Number(id), `Admin / HR approved the ticket / document${label ? ` for ${label}` : ''} on request #${id} — it is now visible.`);
    }

    const released = !['Draft', 'Pending Manager', 'Pending HR', 'Needs More Info', 'Rejected'].includes(travelRequest.status);
    return res.status(200).json({
      message: released
        ? 'Approved — now visible to the traveler.'
        : 'Approved — it becomes visible to the traveler once the whole approval workflow is complete.'
    });
  } catch (error) {
    console.error('Failed to approve ticket:', error);
    return res.status(500).json({ message: 'Server error while approving ticket.' });
  }
};

/**
 * Whether `user` acts on the open deviation step of ticket `t` (same
 * rule as a quotation's — hrVendorController.mayDecideQuoteDeviation).
 */
async function mayDecideTicketDeviation(user, requestId, t) {
  if (user.role === ROLES.MAIN_ADMIN) return true;
  if (t.deviation_level === 'HRAdmin') return assertHRAdminHandlesRequest(user, requestId);
  return Boolean(t.deviation_approver_user_id) && t.deviation_approver_user_id === user.userId;
}

/**
 * GET /api/hr/ticket-deviations
 * Bookings Admin / HR entered above the policy limit (no quotation),
 * waiting on THIS user's deviation step (MainAdmin sees all). Shown and
 * decided in the Approval Inbox.
 */
const listTicketDeviations = async (req, res) => {
  try {
    const pool = await connectDB();
    const isAdmin = req.user.role === ROLES.MAIN_ADMIN;
    const isHr = req.user.role === ROLES.HR_ADMIN;
    const result = await pool.request().input('userId', sql.Int, req.user.userId).query(`
      SELECT t.ticket_id, t.request_id, t.item_type, t.item_id, t.service_type, t.amount, t.policy_cap,
             t.deviation_reason, t.deviation_level, t.deviation_approver_user_id,
             t.hr_remarks, t.pnr_booking_id, t.uploaded_at, up.employee_name AS uploaded_by_name,
             tr.from_city, tr.to_city, tr.trip_start_date, tr.trip_end_date, tr.created_at AS request_created_at,
             e.employee_name AS traveler_name, e.employee_code AS traveler_code
      FROM tbl_tickets t
      INNER JOIN tbl_travel_requests tr ON tr.request_id = t.request_id
      LEFT JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
      LEFT JOIN tbl_employees up ON up.id = t.uploaded_by_user_id
      WHERE t.deviation_status = 'Pending'
        ${isAdmin ? '' : `AND (t.deviation_approver_user_id = @userId ${isHr ? "OR t.deviation_level = 'HRAdmin'" : ''})`}
      ORDER BY t.ticket_id
    `);

    const labels = new Map();
    const rows = [];
    for (const row of result.recordset) {
      // eslint-disable-next-line no-await-in-loop
      if (!isAdmin && row.deviation_level === 'HRAdmin' && !(await assertHRAdminHandlesRequest(req.user, row.request_id))) continue;
      if (!labels.has(row.request_id)) {
        // eslint-disable-next-line no-await-in-loop
        const travelRequest = await getTravelRequest(pool, row.request_id);
        // eslint-disable-next-line no-await-in-loop
        const items = travelRequest ? await getBookingItems(pool, travelRequest) : [];
        labels.set(row.request_id, new Map(items.map((i) => [`${i.itemType}:${i.itemId}`, i.label])));
      }
      rows.push({
        ...row,
        item_label: labels.get(row.request_id).get(`${row.item_type}:${row.item_id}`) || null,
        deviation_level_label: roleLabel(row.deviation_level)
      });
    }
    return res.status(200).json({ rows });
  } catch (error) {
    console.error('Failed to list ticket deviations:', error);
    return res.status(500).json({ message: 'Server error while listing ticket deviations.' });
  }
};

/**
 * POST /api/hr/requests/:id/tickets/:ticketId/deviation-decision
 * Body: { action: 'Approved' | 'Rejected', comment }
 * The approver of the open deviation step decides. Approved -> next
 * step, or 'Approved' after the last one. Rejected -> 'Rejected' and
 * Admin / HR is told (the ticket itself stays; they decide what to do).
 */
const ticketDeviationDecision = async (req, res) => {
  const { id, ticketId } = req.params;
  const { action, comment } = req.body || {};

  if (!['Approved', 'Rejected'].includes(action)) {
    return res.status(400).json({ message: 'action must be Approved or Rejected.' });
  }
  if (!comment || !String(comment).trim()) {
    return res.status(400).json({ message: 'A comment is required for a policy deviation decision.' });
  }

  try {
    const pool = await connectDB();
    const ticket = (await pool.request().input('ticketId', sql.Int, ticketId).input('requestId', sql.Int, id).query(`
      SELECT ticket_id, item_type, item_id, service_type, amount, policy_cap, deviation_reason, deviation_status,
             deviation_step_no, deviation_level, deviation_approver_user_id
      FROM tbl_tickets WHERE ticket_id = @ticketId AND request_id = @requestId
    `)).recordset[0];
    if (!ticket) return res.status(404).json({ message: 'Ticket not found for this request.' });
    if (ticket.deviation_status !== 'Pending') {
      return res.status(409).json({ message: `This booking is not awaiting policy deviation approval (current: "${ticket.deviation_status || 'within policy'}").` });
    }
    if (!(await mayDecideTicketDeviation(req.user, Number(id), ticket))) {
      return res.status(403).json({ message: `This deviation is waiting on the ${roleLabel(ticket.deviation_level)} — you can't decide on it.` });
    }
    const stepLabel = roleLabel(ticket.deviation_level);
    const trimmed = String(comment).trim();

    await pool.request()
      .input('ticketId', sql.Int, ticketId)
      .input('action', sql.VarChar, action)
      .input('by', sql.Int, req.user.userId)
      .input('comment', sql.NVarChar, trimmed)
      .query(`
        UPDATE tbl_tickets
        SET deviation_action_by = @by, deviation_action_at = GETUTCDATE(), deviation_comment = @comment,
            deviation_status = CASE WHEN @action = 'Rejected' THEN 'Rejected' ELSE deviation_status END
        WHERE ticket_id = @ticketId
      `);

    const travelRequest = await getTravelRequest(pool, id);
    const items = await getBookingItems(pool, travelRequest);
    const label = items.find((i) => i.itemType === ticket.item_type && i.itemId === ticket.item_id)?.label || 'Booking';

    await writeAuditLog({
      requestId: Number(id),
      userId: req.user.userId,
      action: `TicketDeviation${action}`,
      oldValue: ticket.deviation_reason,
      newValue: `${label} — ${stepLabel}: ${trimmed}`
    });

    let nextStep = { done: true };
    if (action === 'Approved') {
      nextStep = await advanceTicketDeviation(pool, Number(id), ticket,
        `Request #${id}: ${label} booked by Admin / HR at ${rupees(ticket.amount)} is above policy (${ticket.deviation_reason || 'policy deviation'})`);
      if (nextStep.done) {
        await pool.request().input('ticketId', sql.Int, ticketId)
          .query("UPDATE tbl_tickets SET deviation_status = 'Approved' WHERE ticket_id = @ticketId");
      }
    }

    // eslint-disable-next-line no-nested-ternary
    const hrMessage = action === 'Approved'
      ? (nextStep.done
        ? `${stepLabel} approved the above-policy booking ${label} on request #${id} — deviation fully approved.`
        : `${stepLabel} approved the above-policy booking ${label} on request #${id} — now waiting on ${nextStep.label}.`)
      : `${stepLabel} rejected the above-policy booking ${label} on request #${id}: ${trimmed}`;
    await notifyMappedHrAdmins(Number(id), hrMessage);

    // The traveler sees the deviation on their request — tell them the outcome too.
    if (nextStep.done || action === 'Rejected') {
      const traveler = (await pool.request().input('requestId', sql.Int, id).query(`
        SELECT e.id FROM tbl_travel_requests tr
        INNER JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
        WHERE tr.request_id = @requestId
      `)).recordset[0];
      if (traveler) {
        await notify(traveler.id, Number(id), `The above-policy amount for ${label} on your request #${id} was ${action === 'Approved' ? 'approved' : 'rejected'} by the ${stepLabel}.`);
      }
    }

    // eslint-disable-next-line no-nested-ternary
    return res.status(200).json({ message: action === 'Approved'
      ? (nextStep.done ? 'Deviation approved.' : `Deviation approved — sent on to ${nextStep.label}.`)
      : 'Deviation rejected — Admin / HR has been told.' });
  } catch (error) {
    console.error('Failed to record ticket deviation decision:', error);
    return res.status(500).json({ message: 'Server error while recording the decision.' });
  }
};

/**
 * GET /api/requests/:id/hr-step
 * Where the Admin / HR step stands, per service: what is booked, the
 * amounts vs. policy, who still has to approve. Admin / HR see only
 * their own services' details; everyone else who can view the request
 * sees the summary (no amounts per booking).
 */
const getHrStep = async (req, res) => {
  const { id } = req.params;
  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequest(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });
    if (!(await canUserViewRequest(pool, req.user, travelRequest))) {
      return res.status(403).json({ message: 'You do not have permission to view this request.' });
    }
    // ?service= : the Admin / HR - Booking step of that service's own workflow (047).
    const status = await getHrStepStatus(pool, Number(id), req.user, { service: req.query.service ? String(req.query.service) : null });
    const isHrSide = req.user.role === ROLES.HR_ADMIN || req.user.role === ROLES.MAIN_ADMIN;
    status.services = status.services.map((s) => {
      if (isHrSide && s.mine) return s;
      // Other services: who / whether approved only.
      return {
        serviceType: s.serviceType,
        hrName: s.hrName,
        mine: false,
        ready: s.ready,
        approved: s.approved,
        approvedAt: s.approvedAt,
        approvedByName: s.approvedByName,
        items: [],
        missing: []
      };
    });
    // "Send to Business Head before booking": who that is, and earlier rounds.
    if (isHrSide && status.stepOpen) {
      const bh = await businessHeadForRequest(pool, Number(id));
      status.businessHead = { name: bh.name, available: !bh.error, reason: bh.error };
    }
    status.referrals = (await pool.request().input('id', sql.Int, id).query(`
      SELECT al.action, al.comment, al.acted_at, al.service_type, e.employee_name AS approver_name
      FROM tbl_approval_log al LEFT JOIN tbl_employees e ON e.id = al.approver_user_id
      WHERE al.request_id = @id AND al.claim_id IS NULL AND al.workflow_stage = 'HRReferral'
      ORDER BY al.log_id
    `)).recordset;
    return res.status(200).json(status);
  } catch (error) {
    console.error('Failed to load the Admin / HR step:', error);
    return res.status(500).json({ message: 'Server error while loading the Admin / HR step.' });
  }
};

module.exports = {
  listTicketsForRequest, uploadTicketByHR, deleteTicketByHR, approveTicket, listTicketDeviations, ticketDeviationDecision, getHrStep
};
