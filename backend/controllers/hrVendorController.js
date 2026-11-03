const { sql, connectDB } = require('../config/db');
const { signVendorLinkToken } = require('../utils/jwt');
const { notify, notifyVendorEmail } = require('../utils/notificationService');
const { assertHRAdminHandlesRequest, assertCanViewQuotations } = require('../utils/hrAccess');
const { writeAuditLog } = require('../utils/auditLog');
const { buildEmailHtml } = require('../utils/emailTemplate');

const { buildFrontendLink } = require('../utils/appUrl');
const { computeQuoteCap, rupees } = require('../utils/policyCaps');
const { resolveHRAdminsForRequest } = require('../utils/hrRouting');
const { ROLES } = require('../utils/rbac');
const { roleLabel, startQuoteDeviation, advanceQuoteDeviation } = require('../utils/approvalWorkflow');
const { getHandledServices, handles, quoteServiceToServiceType } = require('../utils/hrAccess');
const { loadQuoteRequestDetails } = require('../utils/quoteRequestDetails');
const { formatDate } = require('../utils/dateFormat');

/**
 * Quotation services this user may work on: a hotel HR only gets the
 * Hotel quotations, a train HR only Train, etc. MainAdmin -> all.
 */
async function servicesUserMayQuote(user, travelRequest) {
  const all = quoteServicesFor(travelRequest);
  if (user.role !== ROLES.HR_ADMIN) return all;
  const handled = await getHandledServices(user, travelRequest.request_id);
  return all.filter((svc) => handles(handled, quoteServiceToServiceType(travelRequest, svc)));
}

/**
 * Which services a quotation can be for on this request: the request's
 * own mode (Car / Train / Flight), plus Hotel when a hotel is needed and
 * Car when cars were added to a Train / Flight trip. Stored on
 * tbl_quotations.service_type by HR (the vendor can't change it) and
 * used to (a) pick the policy cap and (b) scope "finalize one, reject
 * the rest" to quotes for the same service.
 */
function quoteServicesFor(travelRequest) {
  const services = [travelRequest.trip_mode];
  if (travelRequest.hotel_required) services.push('Hotel');
  if (travelRequest.car_required && travelRequest.trip_mode !== 'Car') services.push('Car');
  return services;
}

const quoteServiceOf = (quote, travelRequest) => quote.service_type || quote.travel_type || travelRequest.trip_mode;

// Per the BRD's Quotation Rules: mandatory for International flights,
// optional for Train/Domestic Flight, not required (no vendor step at
// all) for Car/Taxi. This module sends/lists/finalizes quotations but
// does not itself gate ticket upload — that guard (rejecting an
// International-flight upload with no Finalized quotation, while
// allowing Car/Train/Domestic Flight through with none) lives in
// uploadTicketByHR in ticketsController.js, via
// isQuotationMandatory() from utils/vendorTypes.js.
async function getTravelRequestOrFail(pool, requestId) {
  const request = pool.request();
  request.input('requestId', sql.Int, requestId);
  const result = await request.query(`
    SELECT request_id, trip_mode, flight_scope, from_city, to_city, profit_center, status,
           hotel_required, car_required, target_employee_code, requester_code
    FROM tbl_travel_requests WHERE request_id = @requestId
  `);
  return result.recordset[0] || null;
}

/**
 * GET /api/hr/requests/:id/eligible-vendors
 * Vendor_Master filtered by VendorType matching the request's trip
 * mode (Car/Train/Flight), for the "Send for Quotation" multi-select.
 */
const getEligibleVendors = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestOrFail(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }

    // Vendors for the request's mode, plus Hotel / Car vendors when the
    // request also needs those. Each row lists which of the request's
    // services it can quote for.
    const services = await servicesUserMayQuote(req.user, travelRequest);
    const vendorsResult = await pool.request().query(`
      SELECT id, vendor_code, vendor_name, vendor_type, email_id, contact_person
      FROM tbl_vendors
      WHERE is_active = 1
      ORDER BY vendor_name
    `);
    const rows = vendorsResult.recordset
      .map((v) => {
        const types = String(v.vendor_type || '').split(/[,;]/).map((t) => t.trim());
        return { ...v, services: services.filter((svc) => types.includes(svc)) };
      })
      .filter((v) => v.services.length > 0);

    return res.status(200).json({ rows, services, defaultService: services.includes(travelRequest.trip_mode) ? travelRequest.trip_mode : services[0] });
  } catch (error) {
    console.error('Failed to load eligible vendors:', error);
    return res.status(500).json({ message: 'Server error while loading eligible vendors.' });
  }
};

/**
 * POST /api/hr/requests/:id/send-to-vendors
 * Body: { vendorIds: [1, 2, 3] }
 * Creates a 'Sent' quotation row per vendor (if one doesn't already
 * exist) and emails each vendor a signed, single-purpose link to the
 * quotation submission page.
 */
const sendToVendors = async (req, res) => {
  const { id } = req.params;
  const { vendorIds, serviceType } = req.body || {};

  if (!Array.isArray(vendorIds) || vendorIds.length === 0) {
    return res.status(400).json({ message: 'vendorIds must be a non-empty array.' });
  }

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestOrFail(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    const service = serviceType || travelRequest.trip_mode;
    if (!quoteServicesFor(travelRequest).includes(service)) {
      return res.status(400).json({ message: `This request has no ${service} to quote for.` });
    }
    if (!(await servicesUserMayQuote(req.user, travelRequest)).includes(service)) {
      return res.status(403).json({ message: `You are not the Admin / HR mapped to ${service} for this request.` });
    }

    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }

    const results = [];
    // Travel date(s) come from the traveler's request, never the vendor.
    const details = await loadQuoteRequestDetails(pool, Number(id), service);
    const travelDate = details ? details.travelDate : null;
    const travelDateText = travelDate ? ` on ${formatDate(travelDate)}` : '';

    for (const vendorId of vendorIds) {
      // eslint-disable-next-line no-await-in-loop
      const vendorResult = await pool.request().input('vendorId', sql.Int, vendorId).query(`
        SELECT id, vendor_code, vendor_name, vendor_type, email_id, is_active FROM tbl_vendors WHERE id = @vendorId
      `);

      if (vendorResult.recordset.length === 0 || !vendorResult.recordset[0].is_active) {
        results.push({ vendorId, status: 'error', message: 'Vendor not found or inactive.' });
        continue;
      }

      const vendor = vendorResult.recordset[0];
      if (!String(vendor.vendor_type || '').split(/[,;]/).map((t) => t.trim()).includes(service)) {
        results.push({ vendorId, vendorName: vendor.vendor_name, status: 'error', message: `Vendor is not a ${service} vendor.` });
        continue;
      }

      // eslint-disable-next-line no-await-in-loop
      const existingQuote = await pool.request()
        .input('requestId', sql.Int, id)
        .input('vendorCode', sql.NVarChar, vendor.vendor_code)
        .query('SELECT quote_id FROM tbl_quotations WHERE request_id = @requestId AND vendor_code = @vendorCode');

      if (existingQuote.recordset.length === 0) {
        // eslint-disable-next-line no-await-in-loop
        await pool.request()
          .input('requestId', sql.Int, id)
          .input('vendorCode', sql.NVarChar, vendor.vendor_code)
          .input('quotationNumber', sql.NVarChar, `QT-${id}-${vendor.id}-${Date.now()}`)
          .input('fromLocation', sql.NVarChar, travelRequest.from_city)
          .input('toLocation', sql.NVarChar, travelRequest.to_city)
          .input('travelDate', sql.Date, travelDate)
          .input('travelType', sql.NVarChar, service)
          .input('serviceType', sql.VarChar, service)
          .query(`
            INSERT INTO tbl_quotations (request_id, vendor_code, quotation_number, from_location, to_location, travel_date, travel_type, service_type, quote_status)
            VALUES (@requestId, @vendorCode, @quotationNumber, @fromLocation, @toLocation, @travelDate, @travelType, @serviceType, 'Sent')
          `);
      }

      const linkToken = signVendorLinkToken({ requestId: Number(id), vendorId: vendor.id, vendorCode: vendor.vendor_code });
      const link = buildFrontendLink(`/vendor/quotation/${linkToken}`);

      // eslint-disable-next-line no-await-in-loop
      const quotationText =
        `Hello ${vendor.vendor_name},\n\n` +
        `Please submit your ${service === 'Hotel' ? 'hotel ' : ''}quotation for the trip from ${travelRequest.from_city} to ${travelRequest.to_city}${travelDateText}.\n` +
        `Quote the Total Amount (including GST + Services).\n` +
        `Use the secure link below (it expires in 48 hours):\n\n${link}\n\n` +
        `This link is single-use and tied only to this request.`;
      const mailResult = await notifyVendorEmail({
        to: vendor.email_id,
        subject: `Travel Desk — Quotation request for Request #${id}`,
        text: quotationText,
        html: buildEmailHtml({
          preheader: `Quotation requested for Request #${id}`,
          heading: 'Quotation Request',
          bodyHtml:
            `<p style="margin:0 0 12px;">Hello ${vendor.vendor_name},</p>` +
            `<p style="margin:0 0 12px;">Please submit your ${service === 'Hotel' ? 'hotel ' : ''}quotation for the trip from <strong>${travelRequest.from_city}</strong> to <strong>${travelRequest.to_city}</strong>${travelDateText}.</p>` +
            `<p style="margin:0 0 12px;">Quote the <strong>Total Amount (including GST + Services)</strong>.</p>` +
            `<p style="margin:0 0 12px;">Use the button below — this secure link expires in 48 hours and is single-use, tied only to this request.</p>`,
          cta: { label: 'Submit Quotation', url: link }
        })
      });

      results.push({ vendorId, vendorName: vendor.vendor_name, status: 'sent', emailed: mailResult.delivered, link });
    }

    // Move the request into the vendor-coordination stage if it isn't already there.
    await pool.request()
      .input('requestId', sql.Int, id)
      .query(`
        UPDATE tbl_travel_requests SET status = 'Vendor Quotation Pending'
        WHERE request_id = @requestId AND status IN ('Manager Approved', 'HR Approved')
      `);

    await writeAuditLog({
      requestId: Number(id),
      userId: req.user.userId,
      action: 'SentToVendors',
      newValue: `vendorIds=${vendorIds.join(',')} service=${service}`
    });

    return res.status(200).json({ message: 'Vendor link(s) processed.', results });
  } catch (error) {
    console.error('Failed to send request to vendors:', error);
    return res.status(500).json({ message: 'Server error while sending to vendors.' });
  }
};

/**
 * GET /api/hr/requests/:id/quotations
 * Side-by-side comparison list for HR Admin.
 */
const listQuotations = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    if (!(await assertCanViewQuotations(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not permitted to view quotations for this request.' });
    }

    const travelRequest = await getTravelRequestOrFail(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    const result = await pool.request().input('requestId', sql.Int, id).query(`
      SELECT
        q.quote_id, q.vendor_code, v.vendor_name, v.email_id AS vendor_email,
        q.quotation_number, q.from_location, q.to_location, q.travel_date, q.travel_type, q.service_type,
        q.flight_train_car_no, q.amount_gst_inclusive, q.quote_status,
        q.is_hr_entered, q.submitted_at, q.finalized_at,
        q.policy_cap, q.deviation_reason, q.bh_action, q.bh_action_at, q.bh_comment,
        q.deviation_step_no, q.deviation_level, q.deviation_approver_user_id,
        bh.employee_name AS bh_action_by_name, dev.employee_name AS deviation_approver_name
      FROM tbl_quotations q
      LEFT JOIN tbl_employees dev ON dev.id = q.deviation_approver_user_id
      LEFT JOIN tbl_vendors v ON v.vendor_code = q.vendor_code
      LEFT JOIN tbl_employees bh ON bh.id = q.bh_action_by
      WHERE q.request_id = @requestId
      ORDER BY q.quote_id
    `);

    // The policy limit per service, so HR sees it BEFORE finalizing.
    const services = quoteServicesFor(travelRequest);
    const caps = {};
    // Request-derived details per service (cities, travel date(s)) —
    // shown read-only on the "Enter on behalf of vendor" form.
    const details = {};
    for (const svc of services) {
      // eslint-disable-next-line no-await-in-loop
      caps[svc] = await computeQuoteCap(pool, Number(id), svc);
      // eslint-disable-next-line no-await-in-loop
      details[svc] = await loadQuoteRequestDetails(pool, Number(id), svc);
    }
    let rows = result.recordset.map((q) => ({ ...q, service: quoteServiceOf(q, travelRequest) }));
    for (const q of rows) {
      // eslint-disable-next-line no-await-in-loop
      q.can_decide = q.quote_status === 'Pending BH Approval' && (await mayDecideQuoteDeviation(pool, req.user, Number(id), q));
      q.deviation_level_label = q.deviation_level ? roleLabel(q.deviation_level) : null;
    }
    // HR sees only the quotations of the services they handle.
    if (req.user.role === ROLES.HR_ADMIN) {
      const mine = await servicesUserMayQuote(req.user, travelRequest);
      rows = rows.filter((q) => mine.includes(q.service));
      Object.keys(caps).forEach((svc) => { if (!mine.includes(svc)) { delete caps[svc]; delete details[svc]; } });
    }

    return res.status(200).json({
      rows,
      services: req.user.role === ROLES.HR_ADMIN ? services.filter((svc) => caps[svc] !== undefined) : services,
      caps,
      details,
      canBhDecide: rows.some((q) => q.can_decide)
    });
  } catch (error) {
    console.error('Failed to list quotations:', error);
    return res.status(500).json({ message: 'Server error while listing quotations.' });
  }
};

/**
 * POST /api/hr/requests/:id/quotations/:quoteId/finalize
 * Marks one quotation Finalized, all sibling quotations for the same
 * request Rejected, and emails the winning vendor a confirmation.
 */
const finalizeQuotation = async (req, res) => {
  const { id, quoteId } = req.params;

  try {
    const pool = await connectDB();
    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }

    const quoteLookup = await pool.request()
      .input('quoteId', sql.Int, quoteId)
      .input('requestId', sql.Int, id)
      .query(`
        SELECT q.quote_id, q.vendor_code, q.quote_status, q.amount_gst_inclusive, q.quotation_number,
               q.service_type, q.travel_type, v.vendor_name, v.email_id
        FROM tbl_quotations q
        LEFT JOIN tbl_vendors v ON v.vendor_code = q.vendor_code
        WHERE q.quote_id = @quoteId AND q.request_id = @requestId
      `);

    if (quoteLookup.recordset.length === 0) {
      return res.status(404).json({ message: 'Quotation not found for this request.' });
    }

    const quote = quoteLookup.recordset[0];

    if (quote.quote_status !== 'Submitted') {
      return res.status(409).json({ message: `Only a Submitted quotation can be finalized (current status: "${quote.quote_status}").` });
    }

    const travelRequest = await getTravelRequestOrFail(pool, id);
    const service = quoteServiceOf(quote, travelRequest);
    if (!(await servicesUserMayQuote(req.user, travelRequest)).includes(service)) {
      return res.status(403).json({ message: `You are not the Admin / HR mapped to ${service} for this request.` });
    }

    // Policy check at the moment money is committed: quote amount vs.
    // the grade's travel-policy max (Car / Train / Flight) or the hotel
    // entitlement (Hotel). Above the cap -> not finalized; it waits for
    // the traveler's Business Head (quotationBhDecision below).
    const capCheck = await computeQuoteCap(pool, Number(id), service);
    const amount = Number(quote.amount_gst_inclusive || 0);
    if (capCheck.cap !== null && amount > capCheck.cap) {
      const reason = capCheck.notEligible
        ? `${capCheck.basis} Quote amount ${rupees(amount)}.`
        : `Quote ${rupees(amount)} is above the policy limit of ${rupees(capCheck.cap)} (${capCheck.basis}).`;

      await pool.request()
        .input('quoteId', sql.Int, quoteId)
        .input('cap', sql.Decimal(12, 2), capCheck.cap)
        .input('reason', sql.NVarChar, reason)
        .query(`
          UPDATE tbl_quotations
          SET quote_status = 'Pending BH Approval', policy_cap = @cap, deviation_reason = @reason,
              bh_action = NULL, bh_action_by = NULL, bh_action_at = NULL, bh_comment = NULL
          WHERE quote_id = @quoteId
        `);

      await writeAuditLog({
        requestId: Number(id),
        userId: req.user.userId,
        action: 'QuotationPolicyDeviation',
        newValue: `quoteId=${quoteId} ${reason}`
      });

      const firstStep = await startQuoteDeviation(pool, Number(id), Number(quoteId),
        `Request #${id}: ${service} quotation from ${quote.vendor_name || quote.vendor_code} is above policy (${reason})`);

      return res.status(202).json({
        message: `Policy deviation — ${reason} Sent to ${firstStep.label} for approval; it will be finalized once every deviation approver approves.`,
        deviation: true,
        policyCap: capCheck.cap,
        reason
      });
    }

    await completeFinalization(pool, Number(id), quote, service, req.user.userId);

    return res.status(200).json({ message: `Quotation finalized. Other ${service} quotations for this request were rejected.` });
  } catch (error) {
    console.error('Failed to finalize quotation:', error);
    return res.status(500).json({ message: 'Server error while finalizing quotation.' });
  }
};

/**
 * Whether `user` acts on the open policy-deviation step of quotation `q`
 * (deviation_level / deviation_approver_user_id, set by the request
 * type's Deviation workflow — utils/approvalWorkflow.js). Quotes sent
 * before that (no deviation_level) still go to the Business Head.
 */
async function mayDecideQuoteDeviation(pool, user, requestId, q) {
  if (user.role === ROLES.MAIN_ADMIN) return true;
  if (!q.deviation_level) return (await getQuoteDeviationApprovers(pool, requestId)).includes(user.userId);
  if (q.deviation_level === 'HRAdmin') return assertHRAdminHandlesRequest(user, requestId);
  return q.deviation_approver_user_id === user.userId;
}

/** Traveler's Business Head; if none is set, every active MainAdmin. */
async function getQuoteDeviationApprovers(pool, requestId) {
  const bh = await pool.request().input('requestId', sql.Int, requestId).query(`
    SELECT e.business_head_id FROM tbl_travel_requests tr
    INNER JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
    WHERE tr.request_id = @requestId
  `);
  const bhId = bh.recordset[0]?.business_head_id;
  if (bhId) return [bhId];
  const admins = await pool.request().query("SELECT id FROM tbl_employees WHERE role = 'MainAdmin' AND is_active = 1");
  return admins.recordset.map((r) => r.id);
}

/**
 * Finalizes one quotation: Finalized, other open quotes for the SAME
 * service rejected (a hotel quote and a flight quote on one request no
 * longer cancel each other), vendor emailed, traveler notified.
 */
async function completeFinalization(pool, requestId, quote, service, actingUserId) {
  await pool.request().input('quoteId', sql.Int, quote.quote_id).query(`
    UPDATE tbl_quotations SET quote_status = 'Finalized', finalized_at = GETUTCDATE() WHERE quote_id = @quoteId
  `);

  await pool.request()
    .input('requestId', sql.Int, requestId)
    .input('quoteId', sql.Int, quote.quote_id)
    .input('service', sql.VarChar, service)
    .query(`
      UPDATE q SET q.quote_status = 'Rejected'
      FROM tbl_quotations q
      INNER JOIN tbl_travel_requests r ON r.request_id = q.request_id
      WHERE q.request_id = @requestId AND q.quote_id <> @quoteId
        AND q.quote_status IN ('Sent', 'Submitted', 'Pending BH Approval')
        AND COALESCE(q.service_type, q.travel_type, r.trip_mode) = @service
    `);

  await writeAuditLog({ requestId, userId: actingUserId, action: 'QuotationFinalized', newValue: `quoteId=${quote.quote_id} service=${service}` });

  if (quote.email_id) {
    // BRD §10: notify the winning vendor once their quotation is
    // finalized — vendor emails always go through
    // notificationService.js's notifyVendorEmail.
    const finalizedText =
      `Hello ${quote.vendor_name},\n\n` +
      `Your quotation (${quote.quotation_number || quote.quote_id}) for Request #${requestId} has been finalized ` +
      `at an amount of Rs. ${quote.amount_gst_inclusive}.\n\n` +
      `Please proceed with the booking and upload the ticket/confirmation using the same link sent earlier.`;
    await notifyVendorEmail({
      to: quote.email_id,
      subject: `Travel Desk — Your quotation for Request #${requestId} has been confirmed`,
      text: finalizedText,
      html: buildEmailHtml({
        preheader: `Your quotation for Request #${requestId} has been finalized`,
        heading: 'Quotation Confirmed',
        bodyHtml:
          `<p style="margin:0 0 12px;">Hello ${quote.vendor_name},</p>` +
          `<p style="margin:0 0 12px;">Your quotation (<strong>${quote.quotation_number || quote.quote_id}</strong>) for Request #${requestId} has been finalized ` +
          `at an amount of <strong>Rs. ${quote.amount_gst_inclusive}</strong>.</p>` +
          `<p style="margin:0 0 12px;">Please proceed with the booking and upload the ticket/confirmation using the same link sent earlier.</p>`
      })
    });
  }

  const travelerLookup = await pool.request().input('requestId', sql.Int, requestId).query(`
    SELECT e.id FROM tbl_travel_requests tr
    INNER JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
    WHERE tr.request_id = @requestId
  `);
  if (travelerLookup.recordset.length > 0) {
    await notify(travelerLookup.recordset[0].id, requestId, `A vendor quotation (${service}) for your request #${requestId} has been finalized. Ticket upload is next.`);
  }
}

/**
 * POST /api/hr/requests/:id/quotations/:quoteId/bh-decision
 * Body: { action: 'Approved' | 'Rejected', comment }
 * The traveler's Business Head (or MainAdmin) decides on a quotation
 * that was above the policy cap. Approved -> finalized exactly as HR's
 * finalize would have. Rejected -> that quote is rejected; HR picks or
 * requests another one.
 */
const quotationBhDecision = async (req, res) => {
  const { id, quoteId } = req.params;
  const { action, comment } = req.body || {};

  if (!['Approved', 'Rejected'].includes(action)) {
    return res.status(400).json({ message: 'action must be Approved or Rejected.' });
  }
  if (!comment || !String(comment).trim()) {
    return res.status(400).json({ message: 'A comment is required for a policy deviation decision.' });
  }

  try {
    const pool = await connectDB();
    const quoteLookup = await pool.request()
      .input('quoteId', sql.Int, quoteId)
      .input('requestId', sql.Int, id)
      .query(`
        SELECT q.quote_id, q.vendor_code, q.quote_status, q.amount_gst_inclusive, q.quotation_number,
               q.service_type, q.travel_type, q.deviation_reason, v.vendor_name, v.email_id,
               q.deviation_step_no, q.deviation_level, q.deviation_approver_user_id
        FROM tbl_quotations q
        LEFT JOIN tbl_vendors v ON v.vendor_code = q.vendor_code
        WHERE q.quote_id = @quoteId AND q.request_id = @requestId
      `);
    const quote = quoteLookup.recordset[0];
    if (!quote) return res.status(404).json({ message: 'Quotation not found for this request.' });
    if (quote.quote_status !== 'Pending BH Approval') {
      return res.status(409).json({ message: `This quotation is not awaiting policy deviation approval (current: "${quote.quote_status}").` });
    }

    if (!(await mayDecideQuoteDeviation(pool, req.user, Number(id), quote))) {
      const who = quote.deviation_level ? roleLabel(quote.deviation_level) : 'Business Head';
      return res.status(403).json({ message: `This deviation is waiting on the ${who} — you can't decide on it.` });
    }
    const stepLabel = quote.deviation_level ? roleLabel(quote.deviation_level) : 'Business Head';

    await pool.request()
      .input('quoteId', sql.Int, quoteId)
      .input('action', sql.VarChar, action)
      .input('by', sql.Int, req.user.userId)
      .input('comment', sql.NVarChar, String(comment).trim())
      .query(`
        UPDATE tbl_quotations
        SET bh_action = @action, bh_action_by = @by, bh_action_at = GETUTCDATE(), bh_comment = @comment,
            quote_status = CASE WHEN @action = 'Rejected' THEN 'Rejected' ELSE quote_status END
        WHERE quote_id = @quoteId
      `);

    await writeAuditLog({
      requestId: Number(id),
      userId: req.user.userId,
      action: `QuotationDeviation${action}`,
      oldValue: quote.deviation_reason,
      newValue: `quoteId=${quoteId} comment=${String(comment).trim()}`
    });

    const travelRequest = await getTravelRequestOrFail(pool, id);
    const service = quoteServiceOf(quote, travelRequest);
    // Approved: the next Deviation workflow step, or — after the last
    // one — the quotation is finalized.
    let nextStep = { done: true };
    if (action === 'Approved') {
      nextStep = await advanceQuoteDeviation(pool, Number(id), quote,
        `Request #${id}: ${service} quotation from ${quote.vendor_name || quote.vendor_code} is above policy (${quote.deviation_reason || 'policy deviation'})`);
      if (nextStep.done) await completeFinalization(pool, Number(id), quote, service, req.user.userId);
    }

    // Tell the HR Admin(s) on this request.
    try {
      const resolution = await resolveHRAdminsForRequest(Number(id));
      const notified = new Set();
      for (const s of resolution.services) {
        if (!s.assignedHRAdminUserId || notified.has(s.assignedHRAdminUserId)) continue;
        notified.add(s.assignedHRAdminUserId);
        // eslint-disable-next-line no-await-in-loop
        // eslint-disable-next-line no-nested-ternary
        await notify(s.assignedHRAdminUserId, Number(id), action === 'Approved'
          ? (nextStep.done
            ? `${stepLabel} approved the above-policy ${service} quotation on request #${id} — it is now finalized.`
            : `${stepLabel} approved the above-policy ${service} quotation on request #${id} — now waiting on ${nextStep.label}.`)
          : `${stepLabel} rejected the above-policy ${service} quotation on request #${id}. Pick another quotation.`);
      }
    } catch (notifyError) {
      console.error('Failed to notify HR of BH quotation decision (non-fatal):', notifyError);
    }

    // eslint-disable-next-line no-nested-ternary
    return res.status(200).json({ message: action === 'Approved'
      ? (nextStep.done ? 'Deviation approved — quotation finalized.' : `Deviation approved — sent on to ${nextStep.label}.`)
      : 'Deviation rejected — quotation rejected.' });
  } catch (error) {
    console.error('Failed to record BH quotation decision:', error);
    return res.status(500).json({ message: 'Server error while recording the decision.' });
  }
};

/**
 * GET /api/hr/quotation-deviations
 * Quotations waiting for a Business Head decision: the BH's own
 * travelers (MainAdmin sees all). Shown in the Approval Inbox.
 */
const listQuotationDeviations = async (req, res) => {
  try {
    const pool = await connectDB();
    const isAdmin = req.user.role === ROLES.MAIN_ADMIN;
    const isHr = req.user.role === ROLES.HR_ADMIN;
    const result = await pool.request().input('userId', sql.Int, req.user.userId).query(`
      SELECT q.quote_id, q.request_id, q.vendor_code, v.vendor_name, q.amount_gst_inclusive, q.policy_cap,
             q.deviation_reason, COALESCE(q.service_type, q.travel_type, tr.trip_mode) AS service,
             tr.from_city, tr.to_city, tr.trip_start_date, tr.trip_end_date, tr.profit_center,
             e.employee_name AS traveler_name, e.employee_code AS traveler_code,
             q.deviation_level, q.deviation_approver_user_id
      FROM tbl_quotations q
      INNER JOIN tbl_travel_requests tr ON tr.request_id = q.request_id
      LEFT JOIN tbl_vendors v ON v.vendor_code = q.vendor_code
      LEFT JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
      WHERE q.quote_status = 'Pending BH Approval'
        ${isAdmin ? '' : `AND (q.deviation_approver_user_id = @userId
          OR (q.deviation_level IS NULL AND e.business_head_id = @userId)
          ${isHr ? "OR q.deviation_level = 'HRAdmin'" : ''})`}
      ORDER BY q.quote_id
    `);
    // Admin / HR steps: only the HR mapped to that request.
    const rows = [];
    for (const row of result.recordset) {
      // eslint-disable-next-line no-await-in-loop
      if (isAdmin || row.deviation_level !== 'HRAdmin' || (await assertHRAdminHandlesRequest(req.user, row.request_id))) {
        rows.push({ ...row, deviation_level_label: row.deviation_level ? roleLabel(row.deviation_level) : 'Business Head' });
      }
    }
    return res.status(200).json({ rows });
  } catch (error) {
    console.error('Failed to list quotation deviations:', error);
    return res.status(500).json({ message: 'Server error while listing quotation deviations.' });
  }
};

/**
 * POST /api/hr/requests/:id/quotations/manual
 * Body: { vendorId, serviceType, quotationNumber, flightTrainCarNo, amountInclGST }
 * (From / To / Travel Date / Travel Type are taken from the request —
 * anything posted for them is ignored. Distance is no longer used.)
 * HR fills/edits a quotation on behalf of a vendor who hasn't
 * responded — updates the existing 'Sent' row for that vendor if one
 * exists, otherwise inserts a fresh HR-entered row.
 */
const manualQuotationEntry = async (req, res) => {
  const { id } = req.params;
  const { vendorId, quotationNumber, flightTrainCarNo, amountInclGST, serviceType } = req.body || {};

  if (!vendorId || !amountInclGST || Number(amountInclGST) <= 0) {
    return res.status(400).json({ message: 'Vendor and Total Amount (including GST + Services) are required.' });
  }

  try {
    const pool = await connectDB();
    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }

    const travelRequest = await getTravelRequestOrFail(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });
    const mayQuote = await servicesUserMayQuote(req.user, travelRequest);
    const service = serviceType || (mayQuote.includes(travelRequest.trip_mode) ? travelRequest.trip_mode : mayQuote[0]);
    if (!quoteServicesFor(travelRequest).includes(service)) {
      return res.status(400).json({ message: `This request has no ${service} to quote for.` });
    }
    if (!mayQuote.includes(service)) {
      return res.status(403).json({ message: `You are not the Admin / HR mapped to ${service} for this request.` });
    }

    const vendorLookup = await pool.request().input('vendorId', sql.Int, vendorId).query(`
      SELECT id, vendor_code FROM tbl_vendors WHERE id = @vendorId
    `);
    if (vendorLookup.recordset.length === 0) {
      return res.status(404).json({ message: 'Vendor not found.' });
    }
    const vendorCode = vendorLookup.recordset[0].vendor_code;

    const existing = await pool.request()
      .input('requestId', sql.Int, id)
      .input('vendorCode', sql.NVarChar, vendorCode)
      .query('SELECT quote_id, quote_status FROM tbl_quotations WHERE request_id = @requestId AND vendor_code = @vendorCode');

    if (existing.recordset.length > 0 && ['Finalized', 'Pending BH Approval'].includes(existing.recordset[0].quote_status)) {
      return res.status(409).json({ message: `This vendor's quotation is already ${existing.recordset[0].quote_status} and can't be edited.` });
    }

    // Cities / travel date / type always come from the request itself.
    const details = await loadQuoteRequestDetails(pool, Number(id), service);

    const bindFields = (request) => {
      request.input('quotationNumber', sql.NVarChar, quotationNumber || null);
      request.input('fromLocation', sql.NVarChar, details ? details.fromLocation : travelRequest.from_city);
      request.input('toLocation', sql.NVarChar, details ? details.toLocation : travelRequest.to_city);
      request.input('travelDate', sql.Date, details ? details.travelDate : null);
      request.input('travelType', sql.NVarChar, service);
      request.input('serviceType', sql.VarChar, service);
      request.input('flightTrainCarNo', sql.NVarChar, flightTrainCarNo || null);
      request.input('amount', sql.Decimal(10, 2), amountInclGST);
      request.input('enteredBy', sql.Int, req.user.userId);
    };

    let quoteId;
    if (existing.recordset.length > 0) {
      quoteId = existing.recordset[0].quote_id;
      const updateRequest = pool.request();
      updateRequest.input('quoteId', sql.Int, quoteId);
      bindFields(updateRequest);
      await updateRequest.query(`
        UPDATE tbl_quotations SET
          quotation_number = COALESCE(@quotationNumber, quotation_number),
          from_location = COALESCE(@fromLocation, from_location),
          to_location = COALESCE(@toLocation, to_location),
          travel_date = COALESCE(@travelDate, travel_date),
          travel_type = COALESCE(@travelType, travel_type),
          flight_train_car_no = COALESCE(@flightTrainCarNo, flight_train_car_no),
          amount_gst_inclusive = @amount,
          service_type = @serviceType,
          quote_status = 'Submitted',
          policy_cap = NULL, deviation_reason = NULL,
          bh_action = NULL, bh_action_by = NULL, bh_action_at = NULL, bh_comment = NULL,
          is_hr_entered = 1,
          entered_by_user_id = @enteredBy,
          submitted_at = GETUTCDATE()
        WHERE quote_id = @quoteId
      `);
    } else {
      const insertRequest = pool.request();
      insertRequest.input('requestId', sql.Int, id);
      insertRequest.input('vendorCode', sql.NVarChar, vendorCode);
      bindFields(insertRequest);
      const insertResult = await insertRequest.query(`
        INSERT INTO tbl_quotations (
          request_id, vendor_code, quotation_number, from_location, to_location, travel_date,
          travel_type, service_type, flight_train_car_no, amount_gst_inclusive, quote_status,
          is_hr_entered, entered_by_user_id, submitted_at
        )
        OUTPUT INSERTED.quote_id
        VALUES (
          @requestId, @vendorCode, @quotationNumber, @fromLocation, @toLocation, @travelDate,
          @travelType, @serviceType, @flightTrainCarNo, @amount, 'Submitted',
          1, @enteredBy, GETUTCDATE()
        )
      `);
      quoteId = insertResult.recordset[0].quote_id;
    }

    await writeAuditLog({ requestId: Number(id), userId: req.user.userId, action: 'QuotationEnteredByHR', newValue: `quoteId=${quoteId}` });

    return res.status(200).json({ message: 'Quotation recorded on behalf of the vendor.', quoteId });
  } catch (error) {
    console.error('Failed to record manual quotation entry:', error);
    return res.status(500).json({ message: 'Server error while recording the quotation.' });
  }
};

module.exports = {
  getEligibleVendors,
  sendToVendors,
  listQuotations,
  finalizeQuotation,
  manualQuotationEntry,
  quotationBhDecision,
  listQuotationDeviations
};