const { sql, connectDB } = require('../config/db');
const { notify } = require('../utils/notificationService');
const { recordAudit } = require('../utils/auditLog');
const { assertHRAdminHandlesRequest } = require('../utils/hrAccess');
const { resolveStageOrInsert } = require('../models/approvalModel');
const {
  activateNextStep, applyOptionsDeviation, notifyMappedHrAdmins, roleLabel
} = require('../utils/approvalWorkflow');
const { computeQuoteCap, rupees } = require('../utils/policyCaps');
const { quotationsEnabledForRequest } = require('../utils/requestTypeSettings');
const {
  loadTracks, setTrack, mainServiceOf, servicesOfRequest, isTrackAtOptions, serviceLabel
} = require('../utils/serviceTracks');
const { quoteServiceOf } = require('../utils/bookingItems');
const { getHandledServices, handles } = require('../utils/hrAccess');
const { canUserViewRequest } = require('./requestController');
const { sanitizeRichHtml, richTextHasContent, MAX_HTML_BYTES } = require('../utils/richText');
const { applyStepDecision } = require('./approvalController');

/**
 * Admin / HR "Travel Options" step (workflow step HROptions — see
 * utils/approvalWorkflow.js and database/scripts/043).
 *
 * ONE PER SERVICE (database/scripts/047): every service of a request runs
 * its own workflow, so each service (Train / Flight / Car / Hotel) whose
 * workflow has this step gets its own options, reply and amount. Every
 * endpoint takes `service` (query for GET, body for POST); without it the
 * request's main service is used.
 *
 *   1. (optional) Admin / HR shares the travel options with the traveler as
 *      rich text — images / PDFs pasted right inside the text.  POST /options/share
 *   2. The traveler replies (rich text too) with the option they
 *      choose and sends it back.                                 POST /options/select
 *   3. Admin / HR confirms the amount (the picked option's fare, or a
 *      tentative amount when no options were shared) and completes the
 *      step. The amount is checked against the traveler's policy
 *      (each traveler's own grade on a Group Booking):           POST /options/complete
 *        within policy  -> next workflow step
 *        above policy / not eligible -> the type's Policy Deviation steps
 *                          come next; every approver sees the policy alert.
 *   Admin / HR can also reject / send back here.                 POST /options/decision
 */

const MAX_OPTIONS = 10;

/**
 * The request + the Travel Options state of ONE service's workflow
 * (`row.service`, `row.track`; the options_* / status fields are that
 * service's). null when the request does not exist.
 */
async function loadRow(pool, id, service = null) {
  const req = (await pool.request().input('id', sql.Int, id).query(`
    SELECT request_id, requester_code, target_employee_code, status, current_approval_level, approver_user_id,
           trip_mode, flight_scope, booking_for, budget_amount, hotel_required, car_required
    FROM tbl_travel_requests WHERE request_id = @id
  `)).recordset[0] || null;
  if (!req) return null;
  const all = servicesOfRequest(req);
  const svc = service && all.includes(service) ? service : mainServiceOf(req);
  const track = (await loadTracks(pool, id)).find((t) => t.service_type === svc) || null;
  return {
    ...req,
    request_status: req.status,
    service: svc,
    track,
    serviceValid: !service || all.includes(service),
    status: track ? track.track_status : null,
    current_approval_level: track ? track.current_approval_level : null,
    approver_user_id: track ? track.approver_user_id : null,
    options_status: track ? track.options_status : null,
    options_amount: track ? track.options_amount : null,
    options_policy_cap: track ? track.options_policy_cap : null,
    options_policy_basis: track ? track.options_policy_basis : null,
    options_deviation: track ? track.options_deviation : null,
    options_not_eligible: track ? track.options_not_eligible : null
  };
}

const isOptionsStepOpen = (row) => Boolean(row) && isTrackAtOptions(row.track);

/** Admin / HR of THIS service (Main Admin: any). */
async function handlesService(user, id, service) {
  if (!(await assertHRAdminHandlesRequest(user, id))) return false;
  return handles(await getHandledServices(user, id), service);
}

const serviceOfReq = (req) => {
  const v = req.body?.service || req.query?.service;
  return v ? String(v) : null;
};

// Option messages of one service (messages from before 047 have none: the main service's).
const MESSAGE_SERVICE_SQL = '(m.service_type = @svc OR (m.service_type IS NULL AND @svc = @main))';

async function travelerIds(pool, row) {
  const r = await pool.request()
    .input('a', sql.NVarChar, row.requester_code)
    .input('b', sql.NVarChar, row.target_employee_code || row.requester_code)
    .query('SELECT id, employee_code FROM tbl_employees WHERE employee_code IN (@a, @b)');
  return r.recordset;
}

/** The traveler (on-behalf target) or the requester. */
async function isTravelerOrRequester(pool, user, row) {
  return [row.requester_code, row.target_employee_code].filter(Boolean).includes(user.employeeId);
}

async function notifyTravelerAndRequester(pool, row, message) {
  const people = await travelerIds(pool, row);
  const seen = new Set();
  for (const p of people) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    // eslint-disable-next-line no-await-in-loop
    await notify(p.id, row.request_id, message);
  }
}

const serviceOfRow = (row) => quoteServiceOf(row.service);

function migrationError(res, error) {
  if (error.number === 207 || error.number === 208) {
    res.status(500).json({ message: 'Run database/scripts/043_dedicated_workflows_travel_options.sql first.' });
    return true;
  }
  return false;
}

/** GET /api/requests/:id/options */
const getOptions = async (req, res) => {
  const id = Number(req.params.id);
  try {
    const pool = await connectDB();
    const row = await loadRow(pool, id, serviceOfReq(req));
    if (!row) return res.status(404).json({ message: 'Travel request not found.' });
    const isHr = await handlesService(req.user, id, row.service);
    if (!isHr && !(await assertHRAdminHandlesRequest(req.user, id)) && !(await canUserViewRequest(pool, req.user, { ...row, status: row.request_status }))) {
      return res.status(403).json({ message: 'You do not have access to this request.' });
    }
    // Rich-text conversation of the current approval round (046), this service only (047).
    let messages = [];
    try {
      messages = (await pool.request().input('id', sql.Int, id).input('svc', sql.VarChar, row.service)
        .input('main', sql.VarChar, mainServiceOf(row)).query(`
        SELECT m.message_id, m.round_no, m.author_kind, m.body_html, m.created_at, e.employee_name AS author_name
        FROM tbl_travel_option_messages m
        LEFT JOIN tbl_employees e ON e.id = m.author_user_id
        WHERE m.request_id = @id AND m.is_active = 1 AND ${MESSAGE_SERVICE_SQL}
        ORDER BY m.message_id
      `)).recordset;
    } catch (error) {
      if (error.number !== 208 && error.number !== 207) throw error;
    }
    const options = [];
    const stepOpen = isOptionsStepOpen(row);
    const traveler = await isTravelerOrRequester(pool, req.user, row);
    return res.status(200).json({
      service: row.service,
      serviceLabel: serviceLabel(row.service),
      requestType: row.service,
      quotationsEnabled: await quotationsEnabledForRequest(pool, id),
      stepOpen,
      status: row.options_status,
      amount: row.options_amount === null ? null : Number(row.options_amount),
      policyCap: row.options_policy_cap === null ? null : Number(row.options_policy_cap),
      policyBasis: row.options_policy_basis,
      deviation: Boolean(row.options_deviation),
      notEligible: Boolean(row.options_not_eligible),
      budgetAmount: row.budget_amount === null ? null : Number(row.budget_amount),
      currentLevel: row.current_approval_level,
      currentLevelLabel: row.current_approval_level ? roleLabel(row.current_approval_level) : null,
      isCurrentApprover: row.status === 'Pending Manager' && row.approver_user_id === req.user.userId,
      trackStatus: row.status,
      canManage: stepOpen && isHr,
      canSelect: stepOpen && traveler && row.options_status === 'Shared',
      messages,
      options
    });
  } catch (error) {
    if (migrationError(res, error)) return undefined;
    console.error('Failed to load travel options:', error);
    return res.status(500).json({ message: 'Server error while loading travel options.' });
  }
};

/** Policy cap preview for an amount (Admin / HR, before completing). GET /options/policy-check?amount= */
const policyCheck = async (req, res) => {
  const id = Number(req.params.id);
  try {
    const pool = await connectDB();
    const row = await loadRow(pool, id, serviceOfReq(req));
    if (!row) return res.status(404).json({ message: 'Travel request not found.' });
    if (!(await handlesService(req.user, id, row.service))) return res.status(403).json({ message: `You are not the Admin / HR mapped to ${serviceLabel(row.service)} on this request.` });
    const cap = await computeQuoteCap(pool, id, serviceOfRow(row));
    const amount = Number(req.query.amount);
    return res.status(200).json({
      cap: cap.cap,
      basis: cap.basis,
      notEligible: Boolean(cap.notEligible),
      overPolicy: Boolean(cap.notEligible) || (cap.cap !== null && Number.isFinite(amount) && amount > cap.cap)
    });
  } catch (error) {
    console.error('Failed policy check:', error);
    return res.status(500).json({ message: 'Server error while checking the policy.' });
  }
};

/** POST /api/requests/:id/options/share  { html } — Admin / HR, rich text (pasted images / PDFs inside) */
const shareOptions = async (req, res) => {
  const id = Number(req.params.id);
  const raw = String(req.body?.html || '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_HTML_BYTES) return res.status(413).json({ message: 'The message is too large (max 25 MB incl. pasted files).' });
  const html = sanitizeRichHtml(raw);
  if (!richTextHasContent(html)) return res.status(400).json({ message: 'Write or paste the travel options first.' });

  try {
    const pool = await connectDB();
    const row = await loadRow(pool, id, serviceOfReq(req));
    if (!row) return res.status(404).json({ message: 'Travel request not found.' });
    if (!isOptionsStepOpen(row)) return res.status(409).json({ message: `${serviceLabel(row.service)} of this request is not at the Admin / HR Travel Options step.` });
    if (!(await handlesService(req.user, id, row.service))) return res.status(403).json({ message: `You are not the Admin / HR mapped to ${serviceLabel(row.service)} on this request.` });

    const round = (await pool.request().input('id', sql.Int, id)
      .query('SELECT ISNULL(MAX(round_no), 0) + 1 AS r FROM tbl_travel_option_messages WHERE request_id = @id')).recordset[0].r;
    await pool.request()
      .input('id', sql.Int, id)
      .input('round', sql.Int, round)
      .input('uid', sql.Int, req.user.userId)
      .input('html', sql.NVarChar(sql.MAX), html)
      .input('svc', sql.VarChar, row.service)
      .query(`
        INSERT INTO tbl_travel_option_messages (request_id, round_no, author_user_id, author_kind, body_html, service_type)
        VALUES (@id, @round, @uid, 'HR', @html, @svc);
      `);
    await setTrack(pool, id, row.service, { options_status: 'Shared' }, { touch: true });
    await pool.request().input('id', sql.Int, id)
      .query("UPDATE tbl_travel_requests SET options_status = 'Shared' WHERE request_id = @id");

    await recordAudit(id, req.user.userId, 'TravelOptionsShared', null, `${serviceLabel(row.service)} travel options shared with the traveler`);
    await notifyTravelerAndRequester(pool, row, `Request #${id}: Admin / HR shared ${serviceLabel(row.service)} options with you — open the request, reply with the option you choose and send it back.`);
    return res.status(200).json({ message: 'Options shared with the traveler. The request waits for their reply.' });
  } catch (error) {
    if (migrationError(res, error)) return undefined;
    console.error('Failed to share travel options:', error);
    return res.status(500).json({ message: 'Server error while sharing travel options.' });
  }
};

/** POST /api/requests/:id/options/select  { html } — traveler / requester replies (rich text) */
const selectOption = async (req, res) => {
  const id = Number(req.params.id);
  const raw = String(req.body?.html || '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_HTML_BYTES) return res.status(413).json({ message: 'The reply is too large (max 25 MB incl. pasted files).' });
  const html = sanitizeRichHtml(raw);
  if (!richTextHasContent(html)) return res.status(400).json({ message: 'Write which option you choose (you can paste a screenshot / PDF too).' });
  try {
    const pool = await connectDB();
    const row = await loadRow(pool, id, serviceOfReq(req));
    if (!row) return res.status(404).json({ message: 'Travel request not found.' });
    if (!(await isTravelerOrRequester(pool, req.user, row))) return res.status(403).json({ message: 'Only the traveler / requester can reply.' });
    if (!isOptionsStepOpen(row) || row.options_status !== 'Shared') {
      return res.status(409).json({ message: 'There are no options waiting for your reply on this request.' });
    }
    const round = (await pool.request().input('id', sql.Int, id).input('svc', sql.VarChar, row.service)
      .input('main', sql.VarChar, mainServiceOf(row))
      .query(`SELECT ISNULL(MAX(m.round_no), 1) AS r FROM tbl_travel_option_messages m
              WHERE m.request_id = @id AND m.is_active = 1 AND ${MESSAGE_SERVICE_SQL}`)).recordset[0].r;
    await pool.request()
      .input('id', sql.Int, id)
      .input('round', sql.Int, round)
      .input('uid', sql.Int, req.user.userId)
      .input('html', sql.NVarChar(sql.MAX), html)
      .input('svc', sql.VarChar, row.service)
      .query(`
        INSERT INTO tbl_travel_option_messages (request_id, round_no, author_user_id, author_kind, body_html, service_type)
        VALUES (@id, @round, @uid, 'Traveler', @html, @svc);
      `);
    await setTrack(pool, id, row.service, { options_status: 'Selected' }, { touch: true });
    const stillShared = (await loadTracks(pool, id)).some((t) => t.options_status === 'Shared' && isTrackAtOptions(t));
    await pool.request().input('id', sql.Int, id).input('opt', sql.VarChar, stillShared ? 'Shared' : null)
      .query('UPDATE tbl_travel_requests SET options_status = @opt WHERE request_id = @id');
    await recordAudit(id, req.user.userId, 'TravelOptionSelected', null, `Traveler replied with the chosen ${serviceLabel(row.service)} option`);
    await notifyMappedHrAdmins(id, `Request #${id}: the traveler replied with the ${serviceLabel(row.service)} option they choose. Confirm the amount and complete the Travel Options step.`, [row.service]);
    return res.status(200).json({ message: 'Your reply was sent to Admin / HR.' });
  } catch (error) {
    if (migrationError(res, error)) return undefined;
    console.error('Failed to save the traveler reply:', error);
    return res.status(500).json({ message: 'Server error while sending your reply.' });
  }
};

/** POST /api/requests/:id/options/complete  { amount, comment } — Admin / HR */
const completeOptions = async (req, res) => {
  const id = Number(req.params.id);
  const comment = String(req.body?.comment || '').trim().slice(0, 500);
  try {
    const pool = await connectDB();
    const row = await loadRow(pool, id, serviceOfReq(req));
    if (!row) return res.status(404).json({ message: 'Travel request not found.' });
    if (!isOptionsStepOpen(row)) return res.status(409).json({ message: `${serviceLabel(row.service)} of this request is not at the Admin / HR Travel Options step.` });
    if (!(await handlesService(req.user, id, row.service))) return res.status(403).json({ message: `You are not the Admin / HR mapped to ${serviceLabel(row.service)} on this request.` });
    if (row.options_status === 'Shared') {
      return res.status(409).json({ message: 'Options were shared with the traveler — wait for their selection (or share new options).' });
    }

    const selected = null; // options are rich-text messages now (046)
    const raw = req.body?.amount === '' || req.body?.amount === undefined || req.body?.amount === null
      ? null
      : Number(req.body.amount);
    const amount = raw === null ? null : Number(raw);
    if (amount === null || !Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ message: 'Enter the (tentative) amount incl. GST for all travelers.' });
    }

    const cap = await computeQuoteCap(pool, id, serviceOfRow(row));
    const notEligible = Boolean(cap.notEligible);
    const over = notEligible || (cap.cap !== null && amount > cap.cap);
    if (over && !comment) {
      return res.status(400).json({
        message: notEligible
          ? `The traveler is not eligible for this travel mode as per policy (${cap.basis}). Write the reason in the comment.`
          : `${rupees(amount)} is above the policy max of ${rupees(cap.cap)} (${cap.basis}). Write the reason for the deviation in the comment.`,
        needsReason: true
      });
    }

    await setTrack(pool, id, row.service, {
      options_amount: amount,
      options_policy_cap: cap.cap,
      options_policy_basis: String(cap.basis || '').slice(0, 500),
      options_deviation: over ? 1 : 0,
      options_not_eligible: notEligible ? 1 : 0
    });
    if (over) {
      await pool.request().input('id', sql.Int, id)
        .query('UPDATE tbl_travel_requests SET policy_deviation = 1 WHERE request_id = @id');
    }

    const chosen = selected ? '' : (row.options_status === 'Selected' ? 'Traveler chose an option (see Travel Options). ' : '');
    const policyText = cap.cap === null && !notEligible
      ? `No policy limit to check (${cap.basis}).`
      : (over ? (notEligible ? `NOT ELIGIBLE as per policy (${cap.basis}).` : `ABOVE POLICY — max ${rupees(cap.cap)}.`) : `Within policy (max ${rupees(cap.cap)}).`);
    const summary = `${chosen}Amount ${rupees(amount)}. ${policyText}${comment ? `\n${comment}` : ''}`;
    await resolveStageOrInsert(pool, {
      requestId: id, approvalLevel: 'HROptions', approverUserId: req.user.userId, action: 'Approved', comment: summary, service: row.service
    });

    let deviationApprovers = [];
    if (over) deviationApprovers = await applyOptionsDeviation(pool, id, row.service);
    const next = await activateNextStep(pool, id, row.service);
    await recordAudit(id, req.user.userId, 'TravelOptionsCompleted', null, summary);

    const svcName = serviceLabel(row.service);
    const nextText = next.done ? `${svcName} is fully approved` : `next: ${roleLabel(next.level)}${next.approverName ? ` (${next.approverName})` : ''}`;
    await notifyTravelerAndRequester(pool, row, `Your request #${id} (${svcName}): Admin / HR confirmed ${rupees(amount)} — ${nextText}.${over ? ' The amount is outside your travel policy, so it needs policy deviation approval.' : ''}`);
    return res.status(200).json({
      message: `${svcName}: Travel Options step complete (${rupees(amount)}). ${over ? `Above policy — ${deviationApprovers.length ? `deviation approval: ${deviationApprovers.join(' → ')}; ` : ''}approvers will see the policy alert. ` : ''}${next.done ? `${svcName} fully approved.` : `Sent to ${roleLabel(next.level)}${next.approverName ? ` (${next.approverName})` : ''}.`}`,
      next,
      deviation: over
    });
  } catch (error) {
    if (migrationError(res, error)) return undefined;
    console.error('Failed to complete travel options:', error);
    return res.status(500).json({ message: 'Server error while completing the Travel Options step.' });
  }
};

/** POST /api/requests/:id/options/decision  { action: 'Rejected' | 'NeedsMoreInfo', comment } — Admin / HR */
const optionsDecision = async (req, res) => {
  const id = Number(req.params.id);
  const { action } = req.body || {};
  const comment = String(req.body?.comment || '').trim();
  if (!['Rejected', 'NeedsMoreInfo'].includes(action)) return res.status(400).json({ message: 'action must be Rejected or NeedsMoreInfo.' });
  if (!comment) return res.status(400).json({ message: 'A comment is required.' });
  try {
    const pool = await connectDB();
    const row = await loadRow(pool, id, serviceOfReq(req));
    if (!row) return res.status(404).json({ message: 'Travel request not found.' });
    if (!isOptionsStepOpen(row)) return res.status(409).json({ message: `${serviceLabel(row.service)} of this request is not at the Admin / HR Travel Options step.` });
    if (!(await handlesService(req.user, id, row.service))) return res.status(403).json({ message: `You are not the Admin / HR mapped to ${serviceLabel(row.service)} on this request.` });
    await resolveStageOrInsert(pool, {
      requestId: id, approvalLevel: 'HROptions', approverUserId: req.user.userId, action, comment, service: row.service
    });
    const result = await applyStepDecision(pool, id, action, row.service, comment);
    const svcName = serviceLabel(row.service);
    await recordAudit(id, req.user.userId, `HROptions${action}`, `${svcName}: status=${row.status}`, `${svcName}: status=${result.trackStatus}; request status=${result.status}`);
    await notifyTravelerAndRequester(pool, row, action === 'Rejected'
      ? `The ${svcName} part of your request #${id} was rejected by Admin / HR: ${comment}`
      : `The ${svcName} part of your request #${id} was sent back by Admin / HR for more information: ${comment} — open the request, reply and resubmit it.`);
    return res.status(200).json({ message: `${svcName} ${action === 'Rejected' ? 'rejected' : 'sent back to the requester'}.`, status: result.status });
  } catch (error) {
    console.error('Failed to record Travel Options decision:', error);
    return res.status(500).json({ message: 'Server error while recording the decision.' });
  }
};

module.exports = { getOptions, policyCheck, shareOptions, selectOption, completeOptions, optionsDecision };
