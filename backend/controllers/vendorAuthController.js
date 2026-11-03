const { sql, connectDB } = require('../config/db');
const {
  signVendorLinkToken,
  signVendorSessionToken,
  verifyVendorToken,
  SCOPE
} = require('../utils/jwt');
const { resolveHRAdminsForRequest } = require('../utils/hrRouting');
const { notify, notifyVendorEmail } = require('../utils/notificationService');
const { writeAuditLog } = require('../utils/auditLog');
const { writeTicketFileToDisk } = require('../utils/ticketFiles');
const { buildEmailHtml } = require('../utils/emailTemplate');

const { buildFrontendLink } = require('../utils/appUrl');
const { loadQuoteRequestDetails } = require('../utils/quoteRequestDetails');

/**
 * POST /api/vendor/generate-link
 * Protected: HRAdmin/MainAdmin only.
 * Body: { requestId, vendorCode }
 *
 * Creates (or reuses) a Sent quotation placeholder linking the vendor to
 * the request, signs a single-purpose vendor link token scoped to that
 * exact RequestID + VendorID, emails it to the vendor, and returns the
 * link so the admin can also see/copy it (useful in dev when SMTP isn't
 * configured).
 */
const generateVendorLink = async (req, res) => {
  const { requestId, vendorCode } = req.body || {};

  if (!requestId || !vendorCode) {
    return res.status(400).json({ message: 'requestId and vendorCode are required.' });
  }

  try {
    const pool = await connectDB();
    const vendorRequest = pool.request();
    vendorRequest.input('vendorCode', sql.NVarChar, vendorCode);
    const vendorResult = await vendorRequest.query(`
      SELECT TOP 1 id, vendor_code, vendor_name, email_id, is_active
      FROM tbl_vendors
      WHERE vendor_code = @vendorCode
    `);

    if (vendorResult.recordset.length === 0) {
      return res.status(404).json({ message: 'Vendor not found.' });
    }

    const vendor = vendorResult.recordset[0];

    if (!vendor.is_active) {
      return res.status(400).json({ message: 'This vendor is not currently active.' });
    }

    const travelRequestQuery = pool.request();
    travelRequestQuery.input('requestId', sql.Int, requestId);
    const travelRequestResult = await travelRequestQuery.query(`
      SELECT TOP 1 request_id, from_city, to_city, trip_mode, departure_datetime
      FROM tbl_travel_requests
      WHERE request_id = @requestId
    `);

    if (travelRequestResult.recordset.length === 0) {
      return res.status(404).json({ message: 'Travel request not found.' });
    }

    const travelRequest = travelRequestResult.recordset[0];

    // Make sure there is a quotation record linking this vendor to this
    // request — this is the row verify-link will check against later.
    const existingQuoteQuery = pool.request();
    existingQuoteQuery.input('requestId', sql.Int, requestId);
    existingQuoteQuery.input('vendorCode', sql.NVarChar, vendorCode);
    const existingQuote = await existingQuoteQuery.query(`
      SELECT TOP 1 quote_id FROM tbl_quotations
      WHERE request_id = @requestId AND vendor_code = @vendorCode
    `);

    if (existingQuote.recordset.length === 0) {
      const insertQuote = pool.request();
      insertQuote.input('requestId', sql.Int, requestId);
      insertQuote.input('vendorCode', sql.NVarChar, vendorCode);
      insertQuote.input('quotationNumber', sql.NVarChar, `QT-${requestId}-${vendor.id}-${Date.now()}`);
      insertQuote.input('fromLocation', sql.NVarChar, travelRequest.from_city);
      insertQuote.input('toLocation', sql.NVarChar, travelRequest.to_city);
      insertQuote.input('travelType', sql.NVarChar, travelRequest.trip_mode);
      insertQuote.input('amount', sql.Decimal(10, 2), 0);
      await insertQuote.query(`
        INSERT INTO tbl_quotations (
          request_id, vendor_code, quotation_number, from_location, to_location,
          travel_type, amount_gst_inclusive, quote_status
        )
        VALUES (
          @requestId, @vendorCode, @quotationNumber, @fromLocation, @toLocation,
          @travelType, @amount, 'Sent'
        )
      `);
    }

    const linkToken = signVendorLinkToken({
      requestId: travelRequest.request_id,
      vendorId: vendor.id,
      vendorCode: vendor.vendor_code
    });

    const link = buildFrontendLink(`/vendor/quotation/${linkToken}`);

    const quotationText =
      `Hello ${vendor.vendor_name},\n\n` +
      `Please submit your quotation for the trip from ${travelRequest.from_city} to ${travelRequest.to_city}.\n` +
      `Use the secure link below (it expires in 48 hours):\n\n${link}\n\n` +
      `This link is single-use and tied only to this request.`;
    const mailResult = await notifyVendorEmail({
      to: vendor.email_id,
      subject: `Travel Desk — Quotation request for Request #${travelRequest.request_id}`,
      text: quotationText,
      html: buildEmailHtml({
        preheader: `Quotation requested for Request #${travelRequest.request_id}`,
        heading: 'Quotation Request',
        bodyHtml:
          `<p style="margin:0 0 12px;">Hello ${vendor.vendor_name},</p>` +
          `<p style="margin:0 0 12px;">Please submit your quotation for the trip from <strong>${travelRequest.from_city}</strong> to <strong>${travelRequest.to_city}</strong>.</p>` +
          `<p style="margin:0 0 12px;">Use the button below — this secure link expires in 48 hours and is single-use, tied only to this request.</p>`,
        cta: { label: 'Submit Quotation', url: link }
      })
    });

    return res.status(200).json({
      message: 'Vendor link generated.',
      link,
      emailed: mailResult.delivered
    });
  } catch (error) {
    console.error('Failed to generate vendor link:', error);
    return res.status(500).json({ message: 'Server error while generating vendor link.' });
  }
};

/**
 * POST /api/vendor/verify-link
 * Public (no auth header) — this IS the vendor's authentication step.
 * Body: { token }
 *
 * Validates the emailed link token, re-confirms the vendor+request
 * pairing still exists and is active, then issues a short-lived vendor
 * session token scoped to that one request.
 */
const verifyVendorLink = async (req, res) => {
  const { token } = req.body || {};

  if (!token) {
    return res.status(400).json({ message: 'Token is required.' });
  }

  let decoded;
  try {
    decoded = verifyVendorToken(token);
  } catch (error) {
    return res.status(401).json({ message: 'This link is invalid or has expired.' });
  }

  if (decoded.scope !== SCOPE.VENDOR_LINK) {
    return res.status(403).json({ message: 'This link is not a valid vendor access link.' });
  }

  try {
    const pool = await connectDB();
    const vendorLookup = pool.request();
    vendorLookup.input('vendorId', sql.Int, decoded.vendorId);
    const vendorResult = await vendorLookup.query(`
      SELECT TOP 1 id, vendor_code, vendor_name, is_active
      FROM tbl_vendors
      WHERE id = @vendorId
    `);

    if (vendorResult.recordset.length === 0 || !vendorResult.recordset[0].is_active) {
      return res.status(403).json({ message: 'This vendor account is no longer active.' });
    }

    const vendor = vendorResult.recordset[0];

    if (vendor.vendor_code !== decoded.vendorCode) {
      return res.status(403).json({ message: 'This link is no longer valid.' });
    }

    // Confirm the request + the quotation link between vendor and request
    // both still exist — this is what actually scopes the session.
    const linkLookup = pool.request();
    linkLookup.input('requestId', sql.Int, decoded.requestId);
    linkLookup.input('vendorCode', sql.NVarChar, decoded.vendorCode);
    const linkResult = await linkLookup.query(`
      SELECT TOP 1
        q.quote_id, q.quote_status, q.quotation_number, q.service_type, q.travel_type,
        q.flight_train_car_no, q.amount_gst_inclusive,
        r.request_id, r.from_city, r.to_city, r.trip_mode, r.departure_datetime, r.booking_status
      FROM tbl_quotations q
      INNER JOIN tbl_travel_requests r ON r.request_id = q.request_id
      WHERE q.request_id = @requestId AND q.vendor_code = @vendorCode
    `);

    if (linkResult.recordset.length === 0) {
      return res.status(404).json({ message: 'No matching quotation request was found for this link.' });
    }

    const linked = linkResult.recordset[0];
    const service = linked.service_type || linked.travel_type || linked.trip_mode;
    // Everything from the traveler's request — shown read-only to the vendor.
    const details = await loadQuoteRequestDetails(pool, decoded.requestId, service);

    const sessionToken = signVendorSessionToken({
      requestId: decoded.requestId,
      vendorId: decoded.vendorId,
      vendorCode: decoded.vendorCode
    });

    return res.status(200).json({
      message: 'Link verified.',
      sessionToken,
      request: {
        requestId: linked.request_id,
        fromCity: linked.from_city,
        toCity: linked.to_city,
        tripMode: linked.trip_mode,
        departureDatetime: linked.departure_datetime,
        bookingStatus: linked.booking_status
      },
      quotation: {
        quoteId: linked.quote_id,
        quotationNumber: linked.quotation_number,
        status: linked.quote_status,
        service,
        fromLocation: details ? details.fromLocation : linked.from_city,
        toLocation: details ? details.toLocation : linked.to_city,
        travelDate: details ? details.travelDate : null,
        flightTrainCarNo: linked.flight_train_car_no,
        // Total Amount (including GST + Services) — 0 on a just-sent placeholder.
        amount: Number(linked.amount_gst_inclusive) > 0 ? linked.amount_gst_inclusive : null
      },
      details,
      vendor: {
        vendorId: vendor.id,
        vendorCode: vendor.vendor_code,
        vendorName: vendor.vendor_name
      }
    });
  } catch (error) {
    console.error('Failed to verify vendor link:', error);
    return res.status(500).json({ message: 'Server error while verifying vendor link.' });
  }
};

/**
 * POST /api/vendor/:requestId/quotation
 * Protected by authenticateVendorSession + requireVendorSessionMatchesRequestId.
 * The vendor session's own requestId/vendorCode are used — never trusted
 * from the request body — so a vendor can only ever update the one
 * quotation their signed session is scoped to.
 */
const submitQuotation = async (req, res) => {
  const { vendorCode, requestId } = req.vendorSession;
  // Only the vendor's own quote fields are read from the body. From / To /
  // Travel Date / Travel Type always come from the traveler's request —
  // anything posted for them is ignored. (Distance is no longer asked for.)
  const {
    quotationNumber,
    flightTrainCarNo,
    amountInclGST
  } = req.body || {};

  if (!amountInclGST || Number(amountInclGST) <= 0) {
    return res.status(400).json({ message: 'Total Amount (including GST + Services) is required.' });
  }

  try {
    const pool = await connectDB();
    const quoteRow = await pool.request()
      .input('requestId', sql.Int, requestId)
      .input('vendorCode', sql.NVarChar, vendorCode)
      .query(`
        SELECT TOP 1 COALESCE(q.service_type, q.travel_type, r.trip_mode) AS service
        FROM tbl_quotations q
        INNER JOIN tbl_travel_requests r ON r.request_id = q.request_id
        WHERE q.request_id = @requestId AND q.vendor_code = @vendorCode
      `);
    const service = quoteRow.recordset[0]?.service || null;
    const details = await loadQuoteRequestDetails(pool, requestId, service);

    const request = pool.request();
    request.input('requestId', sql.Int, requestId);
    request.input('vendorCode', sql.NVarChar, vendorCode);
    request.input('quotationNumber', sql.NVarChar, quotationNumber || null);
    request.input('fromLocation', sql.NVarChar, details ? details.fromLocation : null);
    request.input('toLocation', sql.NVarChar, details ? details.toLocation : null);
    request.input('travelDate', sql.Date, details ? details.travelDate : null);
    request.input('travelType', sql.NVarChar, service);
    request.input('flightTrainCarNo', sql.NVarChar, flightTrainCarNo || null);
    request.input('amount', sql.Decimal(10, 2), amountInclGST);

    const result = await request.query(`
      UPDATE tbl_quotations
      SET
        quotation_number = COALESCE(@quotationNumber, quotation_number),
        from_location = COALESCE(@fromLocation, from_location),
        to_location = COALESCE(@toLocation, to_location),
        travel_date = COALESCE(@travelDate, travel_date),
        travel_type = COALESCE(@travelType, travel_type),
        flight_train_car_no = COALESCE(@flightTrainCarNo, flight_train_car_no),
        amount_gst_inclusive = @amount,
        quote_status = 'Submitted',
        submitted_at = GETUTCDATE()
      OUTPUT INSERTED.quote_id
      WHERE request_id = @requestId AND vendor_code = @vendorCode
        AND quote_status IN ('Sent', 'Submitted')
    `);

    if (result.recordset.length === 0) {
      // Once HR has finalized it (or it's waiting on the Business Head
      // for a policy deviation, or was rejected) the vendor can no
      // longer change the amount through their link.
      const current = await pool.request()
        .input('requestId', sql.Int, requestId)
        .input('vendorCode', sql.NVarChar, vendorCode)
        .query('SELECT TOP 1 quote_status FROM tbl_quotations WHERE request_id = @requestId AND vendor_code = @vendorCode');
      if (current.recordset.length === 0) {
        return res.status(404).json({ message: 'No quotation record found for this vendor session.' });
      }
      return res.status(409).json({ message: `This quotation can no longer be changed (status: "${current.recordset[0].quote_status}").` });
    }

    await writeAuditLog({ requestId: Number(requestId), action: 'QuotationSubmitted', newValue: `quoteId=${result.recordset[0].quote_id} vendor=${vendorCode}` });

    // Notify whichever HR Admin(s) are actually mapped to this request's
    // service slice(s) — a vendor submission is exactly the kind of
    // event they need to act on next.
    try {
      const resolution = await resolveHRAdminsForRequest(requestId);
      const notifiedUserIds = new Set();
      for (const service of resolution.services) {
        if (!service.assignedHRAdminUserId || notifiedUserIds.has(service.assignedHRAdminUserId)) continue;
        notifiedUserIds.add(service.assignedHRAdminUserId);
        const message = `Vendor ${vendorCode} submitted a quotation for Request #${requestId}.`;
        // eslint-disable-next-line no-await-in-loop
        await notify(service.assignedHRAdminUserId, requestId, message);
      }
    } catch (notifyError) {
      console.error('Failed to notify HR Admin of vendor submission (non-fatal):', notifyError);
    }

    return res.status(200).json({
      message: 'Quotation submitted successfully.',
      quoteId: result.recordset[0].quote_id
    });
  } catch (error) {
    console.error('Failed to submit vendor quotation:', error);
    return res.status(500).json({ message: 'Server error while submitting quotation.' });
  }
};

/**
 * POST /api/vendor/requests/:requestId/upload-ticket
 * Vendor-session-scoped (same pattern as submitQuotation). Only usable
 * once a quotation for this vendor+request has been Finalized.
 */
const uploadTicketByVendor = async (req, res) => {
  const { vendorId, requestId } = req.vendorSession;
  const { pnrBookingId } = req.body || {};

  if (!req.file) {
    return res.status(400).json({ message: 'A ticket file is required.' });
  }

  try {
    const pool = await connectDB();
    const quoteCheck = await pool.request()
      .input('requestId', sql.Int, requestId)
      .input('vendorId', sql.Int, vendorId)
      .query(`
        SELECT q.quote_id, q.quote_status
        FROM tbl_quotations q
        INNER JOIN tbl_vendors v ON v.vendor_code = q.vendor_code
        WHERE q.request_id = @requestId AND v.id = @vendorId
      `);

    if (quoteCheck.recordset.length === 0 || quoteCheck.recordset[0].quote_status !== 'Finalized') {
      return res.status(409).json({ message: 'Your quotation for this request has not been finalized yet.' });
    }

    const filePath = await writeTicketFileToDisk(requestId, req.file);

    const insertResult = await pool.request()
      .input('requestId', sql.Int, requestId)
      .input('vendorId', sql.Int, vendorId)
      .input('filePath', sql.VarChar, filePath)
      .input('originalName', sql.VarChar, req.file.originalname || null)
      .input('pnrBookingId', sql.VarChar, pnrBookingId || null)
      .query(`
        INSERT INTO tbl_tickets (request_id, vendor_id, file_path, original_name, pnr_booking_id, service_type)
        OUTPUT INSERTED.ticket_id
        VALUES (@requestId, @vendorId, @filePath, @originalName, @pnrBookingId,
          -- The service this vendor quoted for, so only that service's HR sees it.
          (SELECT TOP 1 CASE WHEN COALESCE(q.service_type, tr.trip_mode) = 'Flight'
                             THEN CASE WHEN tr.flight_scope = 'International' THEN 'Flight-International' ELSE 'Flight-Domestic' END
                             ELSE COALESCE(q.service_type, tr.trip_mode) END
           FROM tbl_quotations q
           INNER JOIN tbl_vendors v ON v.vendor_code = q.vendor_code
           INNER JOIN tbl_travel_requests tr ON tr.request_id = q.request_id
           WHERE q.request_id = @requestId AND v.id = @vendorId))
      `);

    await pool.request().input('requestId', sql.Int, requestId).query(`
      UPDATE tbl_travel_requests SET status = 'Ticket Uploaded'
      -- Only after the approval workflow: during it ('Pending HR' /
      -- 'Pending Manager') the workflow decides the status.
      WHERE request_id = @requestId AND status IN ('HR Approved', 'Vendor Quotation Pending')
    `);

    await writeAuditLog({ requestId: Number(requestId), action: 'TicketUploaded', newValue: `ticketId=${insertResult.recordset[0].ticket_id} (by vendor)` });

    try {
      const resolution = await resolveHRAdminsForRequest(requestId);
      const notified = new Set();
      for (const service of resolution.services) {
        if (!service.assignedHRAdminUserId || notified.has(service.assignedHRAdminUserId)) continue;
        notified.add(service.assignedHRAdminUserId);
        // eslint-disable-next-line no-await-in-loop
        await notify(service.assignedHRAdminUserId, requestId, `Vendor uploaded a ticket for request #${requestId} — review and approve it.`);
      }
    } catch (notifyError) {
      console.error('Failed to notify HR Admin of vendor ticket upload (non-fatal):', notifyError);
    }

    // Same "a ticket was uploaded" notice the HR-direct-upload path
    // sends (see ticketsController.js: uploadTicketByHR) — the
    // traveler should hear about it regardless of who uploaded it,
    // even though it isn't visible to them until HR approves it.
    try {
      const travelerLookup = await pool.request().input('requestId', sql.Int, requestId).query(`
        SELECT e.id FROM tbl_travel_requests tr
        INNER JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
        WHERE tr.request_id = @requestId
      `);
      if (travelerLookup.recordset.length > 0) {
        await notify(travelerLookup.recordset[0].id, requestId, `A ticket was uploaded for your request #${requestId}. It will be visible once Admin / HR approves it.`);
      }
    } catch (notifyError) {
      console.error('Failed to notify traveler of vendor ticket upload (non-fatal):', notifyError);
    }

    return res.status(201).json({ message: 'Ticket uploaded. Awaiting Admin / HR approval before it becomes visible to the employee.' });
  } catch (error) {
    console.error('Failed to upload ticket (vendor):', error);
    return res.status(500).json({ message: 'Server error while uploading ticket.' });
  }
};

module.exports = { generateVendorLink, verifyVendorLink, submitQuotation, uploadTicketByVendor };