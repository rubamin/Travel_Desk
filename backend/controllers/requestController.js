const fs = require('fs');
const path = require('path');
const { sql, connectDB } = require('../config/db');
const { columnFilterSql } = require('../utils/columnFilters');
const { canBookOnBehalf, GROUP_MAX_COMPANIONS, ROLES } = require('../utils/rbac');
const { isEditableStatus } = require('../utils/requestStatus');
const { writeAuditLog } = require('../utils/auditLog');
const { parsePagination, buildPaginatedResponse, hasListFilters } = require('../utils/pagination');
const { getEmployeeProfileById, resolveApproverForEmployee } = require('../utils/employeeProfile');
const { validatePolicy } = require('../utils/policyValidation');
const { pickHighestGrade } = require('../utils/gradePolicy');
const { validateAttachmentFiles, writeAttachmentFilesToDisk, insertAttachmentRows } = require('../utils/attachments');
const { getSavedDocumentForAttach } = require('../utils/savedDocuments');
const { findProfitCenter, notInOrgMasterMessage } = require('../utils/orgLookup');
const { startApprovalWorkflow, REQUEST_TYPES, roleLabel, resolveGroupApprovers } = require('../utils/approvalWorkflow');
const { financeMatchSql } = require('../utils/financeAccess');
const {
  getHandledServices, handles, journeyServiceOf, HR_ADMIN_MATCH_EXISTS, HR_SCOPE_COLUMNS, maskRowsForHr,
  HR_CC_MATCH_EXISTS, getViewableServices, HR_TRACK_PENDING_EXISTS,
} = require('../utils/hrAccess');
const { loadTracks, serviceLabel, coveredServicesSync, mainServiceOf } = require('../utils/serviceTracks');
const { describeHistoryEntry } = require('../utils/historyFormat');
const {
  canEditWholeRequest, loadParentForAddition, applyParentTravelers, listAddedRequests
} = require('../utils/requestEdit');

// A CTE that derives the ServiceType a request implies (Car/Train/
// Flight-Domestic/Flight-International) from trip_mode + flight_scope,
// mirroring the logic in backend/utils/hrRouting.js so HR Admin's
// "pending for me" / "visible to me" queries can reason about it in SQL.
const TRAVEL_REQUEST_CTE = `
;WITH tr_ext AS (
  SELECT tr.*,
    CASE tr.trip_mode
      WHEN 'Car' THEN 'Car'
      WHEN 'Train' THEN 'Train'
      WHEN 'Flight' THEN CASE WHEN tr.flight_scope = 'International' THEN 'Flight-International' ELSE 'Flight-Domestic' END
    END AS derived_service_type
  FROM tbl_travel_requests tr
)
`;

// "Pending Manager" is shown as "Pending CMD" while the request waits on
// the Chairman / CMD (designation in Employee Master: Chairman..., or CMD).
// Only the label changes — the stored status stays 'Pending Manager'.
// Otherwise the label follows the workflow STEP that is open now
// (current_approval_level), not the person's role: a Business Head who
// is also someone's Reporting Manager shows "Pending Manager" at the
// Manager step, and "Pending Business Head" at the Business Head step
// (including when Admin / HR sent the request to the Business Head).
const CMD_DESIGNATION_SQL = (alias) => `(${alias}.designation LIKE 'Chairman%' OR UPPER(LTRIM(RTRIM(${alias}.designation))) = 'CMD')`;
// One workflow per service (database/scripts/047): the label of one service's track.
const TRACK_LABEL_SQL = `
  CASE st.track_status
    WHEN 'Pending Manager' THEN CASE
      WHEN st.current_approval_level = 'CMD' OR EXISTS (
        SELECT 1 FROM tbl_employees cmd WHERE cmd.id = st.approver_user_id AND ${CMD_DESIGNATION_SQL('cmd')}) THEN 'Pending CMD'
      WHEN st.current_approval_level = 'BusinessHead' THEN 'Pending Business Head'
      WHEN st.current_approval_level = 'SpecificUser' THEN 'Pending Specific Approver'
      WHEN st.current_approval_level = 'MainAdmin' THEN 'Pending Main Admin'
      ELSE 'Pending Manager' END
    WHEN 'Pending HR' THEN CASE
      WHEN st.current_approval_level = 'HROptions' AND st.options_status = 'Shared' THEN 'Options Shared - Awaiting Selection'
      WHEN st.current_approval_level = 'HROptions' THEN 'Pending HR - Travel Options'
      ELSE 'Pending Admin / HR' END
    ELSE st.track_status END`;
const TRACK_SERVICE_LABEL_SQL = `
  CASE st.service_type WHEN 'Flight-Domestic' THEN 'Domestic Flight'
                       WHEN 'Flight-International' THEN 'International Flight' ELSE st.service_type END`;
const STATUS_DISPLAY_SQL = `
    CASE WHEN tr.status IN ('Pending Manager', 'Pending HR', 'Needs More Info')
      AND (SELECT COUNT(*) FROM tbl_request_service_tracks sc WHERE sc.request_id = tr.request_id) > 1
      THEN STUFF((SELECT ' | ' + ${TRACK_SERVICE_LABEL_SQL} + ': ' + ${TRACK_LABEL_SQL}
                  FROM tbl_request_service_tracks st WHERE st.request_id = tr.request_id
                  ORDER BY st.track_id FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 3, '')
    WHEN tr.status = 'Pending Manager' AND EXISTS (
      SELECT 1 FROM tbl_employees cmd WHERE cmd.id = tr.approver_user_id AND ${CMD_DESIGNATION_SQL('cmd')}
    ) THEN 'Pending CMD'
    WHEN tr.status = 'Pending Manager' AND tr.current_approval_level = 'CMD' THEN 'Pending CMD'
    WHEN tr.status = 'Pending Manager' AND tr.current_approval_level = 'BusinessHead' THEN 'Pending Business Head'
    WHEN tr.status = 'Pending HR' AND tr.current_approval_level = 'HROptions' AND tr.options_status = 'Shared' THEN 'Options Shared - Awaiting Selection'
    WHEN tr.status = 'Pending HR' AND tr.current_approval_level = 'HROptions' THEN 'Pending HR - Travel Options'
    WHEN tr.status = 'Pending Manager' AND tr.current_approval_level = 'SpecificUser' THEN 'Pending Specific Approver'
    -- Admin / HR only wrote remarks (no ticket file at all): everyone sees "Remarks Added".
    WHEN tr.status = 'Ticket Uploaded'
      AND EXISTS (SELECT 1 FROM tbl_tickets tk WHERE tk.request_id = tr.request_id AND tk.hr_remarks IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM tbl_tickets tk WHERE tk.request_id = tr.request_id AND (tk.file_path IS NOT NULL OR tk.original_name IS NOT NULL))
      THEN 'Remarks Added'
    END AS status_display`;

const BASE_SELECT = `
  SELECT
    tr.request_id, tr.booking_for, tr.requester_code, req.employee_name AS requester_name,
    tr.target_employee_code, tgt.employee_name AS target_employee_name,
    tr.visitor_name, tr.visitor_mobile, tr.trip_mode, tr.flight_scope, tr.trip_type,
    tr.from_city, tr.to_city, tr.departure_datetime, tr.arrival_datetime, tr.profit_center,
    tr.status, tr.hotel_required, tr.budget_amount, tr.business_justification, tr.travel_purpose,
    tr.attachment_path, tr.policy_deviation, tr.special_requirement,
    tr.special_requirement_amount, tr.trip_start_date, tr.trip_end_date, tr.car_required, tr.created_at,
    tr.approver_user_id, tr.current_approval_level,
    ${STATUS_DISPLAY_SQL},
    -- One workflow per service (047): the services whose open step waits on me.
    STUFF((SELECT ', ' + w.service_type FROM tbl_request_service_tracks w
           WHERE w.request_id = tr.request_id AND w.track_status = 'Pending Manager' AND w.approver_user_id = @userId
           ORDER BY w.track_id FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, '') AS my_waiting_services,
    -- A booking above the policy limit: a ticket Admin / HR entered without
    -- a quotation (database/scripts/027), or a quotation finalized above it.
    -- NULL = none; else Pending (any still open) / Rejected / Approved.
    (SELECT CASE WHEN COUNT(*) = 0 THEN NULL
                 WHEN SUM(CASE WHEN d.st = 'Pending' THEN 1 ELSE 0 END) > 0 THEN 'Pending'
                 WHEN SUM(CASE WHEN d.st = 'Rejected' THEN 1 ELSE 0 END) > 0 THEN 'Rejected'
                 ELSE 'Approved' END
     FROM (SELECT t.deviation_status AS st FROM tbl_tickets t
           WHERE t.request_id = tr.request_id AND t.deviation_status IS NOT NULL
           UNION ALL
           SELECT CASE WHEN q.quote_status = 'Pending BH Approval' THEN 'Pending'
                       WHEN q.bh_action = 'Rejected' THEN 'Rejected' ELSE 'Approved' END
           FROM tbl_quotations q
           WHERE q.request_id = tr.request_id AND q.policy_cap IS NOT NULL) d) AS booking_deviation_status
    /*EXTRA_COLUMNS*/
  FROM tr_ext tr
  LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
  LEFT JOIN tbl_employees tgt ON tgt.employee_code = tr.target_employee_code
`;

// BRD §7: "If the requested travel budget exceeds the configured
// threshold, the system displays a High Budget pop-up notification to
// alert the Reporting Manager before approval." request_type here must match
// tbl_travel_policy.request_type's values ('Car'/'Train'/
// 'Flight-Domestic'/'Flight-International'), same derivation as
// TRAVEL_REQUEST_CTE's derived_service_type and REQUEST_TYPE_MAP
// below.
function deriveRequestType(tripMode, flightScope) {
  if (tripMode !== 'Flight') return tripMode;
  return flightScope === 'International' ? 'Flight-International' : 'Flight-Domestic';
}

/**
 * Runs policyValidation.js's validatePolicy() (the same budget-check
 * function used at submission time to set policy_deviation) for a
 * single already-fetched request row, and returns just the piece the
 * approver-facing UI needs: the configured max_amount threshold and
 * whether this request's budget_amount exceeds it. Returns null when
 * there's nothing to check (no budget amount, no resolvable traveler
 * grade, or no policy row configured for this grade+type).
 */
async function getBudgetCheck(pool, { requestId, bookingFor, requesterCode, targetEmployeeCode, tripMode, flightScope, budgetAmount }) {
  if (budgetAmount === null || budgetAmount === undefined) return null;

  const travelerCode = targetEmployeeCode || requesterCode;
  if (!travelerCode) return null;

  let grade;
  let travelerCount = 1;
  if (bookingFor === 'Group' && requestId) {
    // HIGHEST GRADE RULE — same as at submission.
    const group = await getStoredGroupPolicyGrade(pool, requestId, requesterCode);
    grade = group.grade;
    travelerCount = group.travelerCount;
  } else {
    const gradeLookup = await pool.request().input('code', sql.VarChar, travelerCode).query(
      'SELECT grade FROM tbl_employees WHERE employee_code = @code'
    );
    grade = gradeLookup.recordset[0]?.grade;
  }
  if (!grade) return null;

  const requestType = deriveRequestType(tripMode, flightScope);
  const { policy, maxTotal } = await validatePolicy(pool, grade, requestType, budgetAmount, travelerCount);
  if (!policy || policy.max_amount === null) return null;

  return {
    maxAmount: maxTotal,
    isOverBudget: Number(budgetAmount) > maxTotal
  };
}

/**
 * Group Booking — HIGHEST GRADE RULE: the grade (smallest SAP grade
 * number) of the highest-grade employee among `employeeIds`. Visitors
 * have no grade and never decide. Returns null when nobody has a grade.
 */
async function getGroupPolicyGrade(pool, employeeIds) {
  const ids = [...new Set((employeeIds || []).map(Number).filter(Boolean))];
  if (ids.length === 0) return null;
  const rows = (await pool.request().query(
    `SELECT id, grade FROM tbl_employees WHERE id IN (${ids.join(',')})`
  )).recordset;
  // Keep the given order (lead traveler first) so a tie goes to them.
  const people = ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean);
  return pickHighestGrade(people)?.grade || null;
}

/** Same as getGroupPolicyGrade, for a saved group request. */
async function getStoredGroupPolicyGrade(pool, requestId, requesterCode) {
  const lead = (await pool.request().input('code', sql.VarChar, requesterCode)
    .query('SELECT id FROM tbl_employees WHERE employee_code = @code')).recordset[0]?.id;
  let members = [];
  try {
    members = (await pool.request().input('id', sql.Int, requestId)
      .query('SELECT employee_id FROM tbl_travel_request_members WHERE request_id = @id')).recordset;
  } catch (error) {
    if (error.number !== 208) throw error;
  }
  const grade = await getGroupPolicyGrade(pool, [lead, ...members.map((m) => m.employee_id)]);
  return { grade, travelerCount: 1 + members.length };
}

// HR Admin's slice-of-a-request match (HR_ADMIN_MATCH_EXISTS) lives in
// utils/hrAccess.js — same rules as resolveHRAdminsForRequest.

// HR should never see a request that's still sitting with the Reporting
// Manager (or that they sent back for more info — resubmitting always
// routes back through 'Pending Manager' first), nor one the Reporting
// Manager rejected outright.
const HR_VISIBLE_STATUS = `(tr.status NOT IN ('Draft', 'Pending Manager', 'Needs More Info')
  OR EXISTS (SELECT 1 FROM tbl_approval_log hrref WHERE hrref.request_id = tr.request_id
             AND hrref.claim_id IS NULL AND hrref.workflow_stage = 'HRReferral')
  -- One workflow per service (047): one service already at / past Admin / HR.
  OR EXISTS (SELECT 1 FROM tbl_request_service_tracks vt WHERE vt.request_id = tr.request_id
             AND vt.track_status IN ('Pending HR', 'Approved')))`;
const MANAGER_REJECTED_EXISTS = `
  tr.status = 'Rejected' AND EXISTS (
    SELECT 1 FROM tbl_approval_log al
    WHERE al.request_id = tr.request_id AND al.approval_level = 'Manager' AND al.action = 'Rejected'
      AND al.claim_id IS NULL
  )
`;

// No fixed ("static") Business Head rules: a Business Head sees a
// request only when they are on it — the traveler's / requester's own
// Business Head, or named on one of its Approval / Policy Deviation
// workflow steps (WORKFLOW_PARTICIPANT_EXISTS). They used to see EVERY
// international flight, every escalation and every policy deviation of
// every employee, whoever's Business Head they were.

// Who the Manager-stage request is waiting on. approver_user_id is
// snapshotted at submission (the traveler's Reporting Manager — or
// Business Head when none — for Self / On Behalf Of / Visitor; for
// Group the approver resolved from all travelers). The reporting_manager_id
// fallback keeps older rows with a NULL approver_user_id visible, but
// never applies to Group bookings — those go ONLY to the resolved approver.
const ASSIGNED_APPROVER_MATCH = `
  (tr.approver_user_id = @userId
    OR (tr.approver_user_id IS NULL AND tr.booking_for <> 'Group' AND req.reporting_manager_id = @userId))
`;
// Requests I approve as someone's Reporting Manager (any role).
// One workflow per service (047): any service's open step waiting on me.
const TRACK_WAITING_ON_ME = `EXISTS (SELECT 1 FROM tbl_request_service_tracks mt WHERE mt.request_id = tr.request_id
  AND mt.track_status = 'Pending Manager' AND mt.approver_user_id = @userId)`;
const MANAGER_PENDING = `(${TRACK_WAITING_ON_ME}
  OR (tr.status = 'Pending Manager' AND ${ASSIGNED_APPROVER_MATCH}
      AND NOT EXISTS (SELECT 1 FROM tbl_request_service_tracks nt WHERE nt.request_id = tr.request_id)))`;
// A service (or the whole request) sent back to me for more information.
const SENT_BACK_TO_ME = `(tr.requester_code = @me AND (tr.status = 'Needs More Info'
  OR EXISTS (SELECT 1 FROM tbl_request_service_tracks bt WHERE bt.request_id = tr.request_id AND bt.track_status = 'Needs More Info')))`;
// Travel options shared by Admin / HR: waiting on the traveler / requester to pick one.
const OPTIONS_WAITING_ME = `((tr.options_status = 'Shared' OR EXISTS (SELECT 1 FROM tbl_request_service_tracks ot
  WHERE ot.request_id = tr.request_id AND ot.track_status = 'Pending HR' AND ot.current_approval_level = 'HROptions' AND ot.options_status = 'Shared'))
  AND (tr.requester_code = @me OR tr.target_employee_code = @me))`;

// CMD sees ONLY what is waiting on them right now: the request's open
// approval step is theirs, or a quotation / ticket policy deviation is
// currently with them. Once they act, it drops out of their view.
const CMD_AWAITING_ME = `(
  ${TRACK_WAITING_ON_ME}
  OR EXISTS (SELECT 1 FROM tbl_quotations cq WHERE cq.request_id = tr.request_id
             AND cq.quote_status = 'Pending BH Approval' AND cq.deviation_approver_user_id = @userId)
  OR EXISTS (SELECT 1 FROM tbl_tickets ct WHERE ct.request_id = tr.request_id
             AND ct.deviation_status = 'Pending' AND ct.deviation_approver_user_id = @userId)
)`;

// Anyone named on one of the request's approval workflow steps keeps
// seeing it after their step (approver_user_id moves on to the next one).
const WORKFLOW_PARTICIPANT_EXISTS = `
  EXISTS (
    SELECT 1 FROM tbl_approval_log al
    WHERE al.request_id = tr.request_id AND al.claim_id IS NULL AND al.approver_user_id = @userId
  )
`;


/**
 * Builds the WHERE clause (as a raw SQL fragment — role/scope are from
 * the JWT/validated query params, never concatenated user data; actual
 * values are always bound via @me/@userId/@search/@status parameters)
 * for a given role + scope combination.
 */
function buildWhereClause({ role, scope }) {
  if (scope === 'mine') {
    return '(tr.requester_code = @me OR tr.target_employee_code = @me)';
  }

  // Completed trips, within what this user may see:
  //   completed       - all of them (mine + my team's / mapped ones)
  //   completed-mine  - my own trips
  //   completed-team  - other users' trips I can see (e.g. my reportees')
  if (scope === 'completed' || scope === 'completed-mine' || scope === 'completed-team') {
    const done = "tr.status IN ('Closed', 'Settled')";
    const mine = '(tr.requester_code = @me OR tr.target_employee_code = @me)';
    if (scope === 'completed-mine') return `(${done} AND ${mine})`;
    const visible = buildWhereClause({ role, scope: undefined });
    // NULL-safe "not mine" (target_employee_code is NULL on most requests).
    const notMine = "(COALESCE(tr.requester_code, '') <> @me AND COALESCE(tr.target_employee_code, '') <> @me)";
    if (scope === 'completed-team') return `(${done} AND ${visible} AND ${notMine})`;
    return `(${done} AND ${visible})`;
  }

  if (scope === 'pending') {
    // Anyone can be a Reporting Manager, so every role also gets the
    // requests waiting on them as approver (MANAGER_PENDING).
    switch (role) {
      case 'HRAdmin':
        // Pending HR: not once this HR has booked + approved their part
        // (the step stays open until every service's HR has).
        // One workflow per service (047): a service at its Admin / HR step that I book.
        return `(${HR_TRACK_PENDING_EXISTS} OR ${MANAGER_PENDING} OR ${OPTIONS_WAITING_ME} OR ${SENT_BACK_TO_ME})`;
      case 'CMD':
        return `(${CMD_AWAITING_ME} OR ${SENT_BACK_TO_ME} OR ${OPTIONS_WAITING_ME})`;
      case 'BusinessHead':
        // Only what is waiting on THEM (their workflow step), like everyone else.
        return `(${MANAGER_PENDING} OR ${SENT_BACK_TO_ME} OR ${OPTIONS_WAITING_ME})`;
      case 'MainAdmin':
        return "tr.status NOT IN ('Rejected', 'Closed', 'Settled', 'Draft')";
      default: // Employee / Finance: requests waiting on THEM — as approver, or their own sent back
        return `(${MANAGER_PENDING} OR ${SENT_BACK_TO_ME} OR ${OPTIONS_WAITING_ME})`;
    }
  }

  // No scope = "all visible to me" for the general list page.
  // CC users of an Admin / HR mapping: view only (utils/hrAccess.js).
  const CC_VISIBLE = `(${HR_CC_MATCH_EXISTS} AND ${HR_VISIBLE_STATUS} AND NOT ${MANAGER_REJECTED_EXISTS})`;
  switch (role) {
    case 'MainAdmin':
      return '1 = 1';
    case 'HRAdmin':
      // HR only sees requests routed to them (HR_ADMIN_MATCH_EXISTS) once
      // the Reporting Manager has cleared their stage — still pending with
      // the manager, or rejected by them, must NOT show up here. Their own personal
      // requests (as requester/target) are unaffected by that rule.
      return `((${HR_ADMIN_MATCH_EXISTS} AND ${HR_VISIBLE_STATUS} AND NOT ${MANAGER_REJECTED_EXISTS}) OR tr.requester_code = @me OR tr.target_employee_code = @me OR tr.approver_user_id = @userId OR req.reporting_manager_id = @userId OR ${WORKFLOW_PARTICIPANT_EXISTS} OR ${CC_VISIBLE})`;
    case 'CMD':
      // Own trips + only what is waiting on the CMD right now (no team view).
      return `(tr.requester_code = @me OR tr.target_employee_code = @me OR ${CMD_AWAITING_ME})`;
    case 'BusinessHead':
      return `(tr.requester_code = @me OR tr.target_employee_code = @me OR req.business_head_id = @userId OR req.reporting_manager_id = @userId OR tr.approver_user_id = @userId OR ${WORKFLOW_PARTICIPANT_EXISTS} OR ${CC_VISIBLE})`;
    default:
      // Employee / Finance: own trips + trips of the people who report to them.
      return `(tr.requester_code = @me OR tr.target_employee_code = @me OR req.reporting_manager_id = @userId OR tr.approver_user_id = @userId OR ${WORKFLOW_PARTICIPANT_EXISTS} OR ${CC_VISIBLE})`;
  }
}

function bindCommonParams(request, { userId, employeeId, search, status }) {
  request.input('userId', sql.Int, userId);
  request.input('me', sql.NVarChar, employeeId);
  request.input('searchLike', sql.NVarChar, `%${(search || '').trim()}%`);
  request.input('status', sql.NVarChar, (status || '').trim());
}

const SEARCH_CLAUSE = `
  (@searchLike = '%%' OR
    CAST(tr.request_id AS VARCHAR(20)) LIKE @searchLike OR
    req.employee_name LIKE @searchLike OR
    tgt.employee_name LIKE @searchLike OR
    tr.visitor_name LIKE @searchLike OR
    tr.from_city LIKE @searchLike OR
    tr.to_city LIKE @searchLike)
`;
const STATUS_CLAUSE = "(@status = '' OR tr.status = @status)";

// Column filters of the requests table (utils/columnFilters.js).
const REQUEST_FILTER_COLUMNS = {
  request_id: 'tr.request_id',
  requester: "COALESCE(req.employee_name, '') + ' ' + tr.requester_code",
  booking_for: "tr.booking_for + ' ' + COALESCE(tgt.employee_name, '') + ' ' + COALESCE(tr.visitor_name, '')",
  route: "COALESCE(tr.from_city, '') + ' ' + COALESCE(tr.to_city, '')",
  mode: "COALESCE(tr.trip_mode, '') + ' ' + COALESCE(tr.flight_scope, '')",
  trip_dates: "CONVERT(VARCHAR(10), COALESCE(tr.trip_start_date, tr.departure_datetime), 105) + ' ' + CONVERT(VARCHAR(10), tr.trip_end_date, 105)",
  profit_center: 'tr.profit_center',
  // Created On: filtered on the India-time date (dd-mm-yyyy).
  created_on: 'CONVERT(VARCHAR(10), DATEADD(MINUTE, 330, tr.created_at), 105)',
  status: { sql: 'tr.status', exact: true }
};

/**
 * GET /api/requests
 * Query params: scope (mine|pending|completed|completed-mine|completed-team|omit for "all visible"),
 * search, status, page, pageSize.
 */
const listRequests = async (req, res) => {
  try {
    const pool = await connectDB();    const { page, pageSize, offset } = parsePagination(req.query);
    const scope = ['mine', 'pending', 'completed', 'completed-mine', 'completed-team'].includes(req.query.scope) ? req.query.scope : undefined;
    const { role, userId, employeeId } = req.user;

    const whereClause = buildWhereClause({ role, scope });

    const countRequest = pool.request();
    bindCommonParams(countRequest, { userId, employeeId, search: req.query.search, status: req.query.status });
    const countFilters = columnFilterSql(countRequest, req.query, REQUEST_FILTER_COLUMNS);
    const countResult = await countRequest.query(`
      ${TRAVEL_REQUEST_CTE}
      SELECT COUNT(*) AS totalCount
      FROM tr_ext tr
      LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
      LEFT JOIN tbl_employees tgt ON tgt.employee_code = tr.target_employee_code
      WHERE ${whereClause} AND ${SEARCH_CLAUSE} AND ${STATUS_CLAUSE}${countFilters}
    `);
    const totalCount = countResult.recordset[0].totalCount;

    // Footer "filtered from N total": same role/scope visibility, without
    // the search / status / column filters. Only queried when one is set.
    let unfilteredCount = totalCount;
    if (hasListFilters(req.query, REQUEST_FILTER_COLUMNS, ['search', 'status'])) {
      const allRequest = pool.request();
      bindCommonParams(allRequest, { userId, employeeId, search: '', status: '' });
      const allResult = await allRequest.query(`
        ${TRAVEL_REQUEST_CTE}
        SELECT COUNT(*) AS totalCount
        FROM tr_ext tr
        LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
        LEFT JOIN tbl_employees tgt ON tgt.employee_code = tr.target_employee_code
        WHERE ${whereClause}
      `);
      unfilteredCount = allResult.recordset[0].totalCount;
    }

    const listRequestSql = pool.request();
    bindCommonParams(listRequestSql, { userId, employeeId, search: req.query.search, status: req.query.status });
    listRequestSql.input('offset', sql.Int, offset);
    listRequestSql.input('pageSize', sql.Int, pageSize);
    const listFilters = columnFilterSql(listRequestSql, req.query, REQUEST_FILTER_COLUMNS);
    const listResult = await listRequestSql.query(`
      ${TRAVEL_REQUEST_CTE}
      ${BASE_SELECT.replace('/*EXTRA_COLUMNS*/', role === 'HRAdmin' ? `, ${HR_SCOPE_COLUMNS}` : '')}
      WHERE ${whereClause} AND ${SEARCH_CLAUSE} AND ${STATUS_CLAUSE}${listFilters}
      ORDER BY tr.request_id DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `);

    const rows = listResult.recordset;
    // eslint-disable-next-line no-restricted-syntax
    for (const row of rows) {
      // eslint-disable-next-line no-await-in-loop
      const budgetCheck = await getBudgetCheck(pool, {
        requestId: row.request_id,
        bookingFor: row.booking_for,
        requesterCode: row.requester_code,
        targetEmployeeCode: row.target_employee_code,
        tripMode: row.trip_mode,
        flightScope: row.flight_scope,
        budgetAmount: row.budget_amount
      });
      row.policy_max_amount = budgetCheck ? budgetCheck.maxAmount : null;
      row.is_over_budget = budgetCheck ? budgetCheck.isOverBudget : false;
    }
    // A hotel-only HR sees only the hotel part of each row, etc.
    await maskRowsForHr(pool, rows, req.user);

    return res.status(200).json(
      buildPaginatedResponse({ page, pageSize, totalCount, unfilteredCount, rows })
    );
  } catch (error) {
    console.error('Failed to list travel requests:', error);
    // Never break the requests table for the user: log server-side and
    // hand back a well-formed, empty result set instead of a hard 500 so
    // the frontend renders "No requests found" instead of an error page.
    return res.status(200).json(
      buildPaginatedResponse({ page: 1, pageSize: 20, totalCount: 0, rows: [] })
    );
  }
};

/**
 * GET /api/requests/summary
 * Counts for the dashboard cards of whoever is logged in, using the same
 * visibility rules as the request lists (buildWhereClause):
 *   mine        - my own requests (as requester or traveler), by status
 *   pendingForMe - waiting on my action (approver / Admin / HR step)
 *   visible     - everything I can see on the Requests page, by status
 *                 (Main Admin: whole org; HR: their mapped requests ...)
 *   byMode      - visible requests by travel mode (report)
 *   thisMonth   - visible requests created this calendar month
 *   deviations  - visible requests flagged as policy deviation, still open
 * Main Admin also gets active employee / vendor counts.
 */
const getDashboardSummary = async (req, res) => {
  try {
    const pool = await connectDB();
    const { role, userId, employeeId } = req.user;
    const run = async (scope, select, groupBy = '') => {
      const r = pool.request();
      bindCommonParams(r, { userId, employeeId, search: '', status: '' });
      const out = await r.query(`
        ${TRAVEL_REQUEST_CTE}
        SELECT ${select}
        FROM tr_ext tr
        LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
        LEFT JOIN tbl_employees tgt ON tgt.employee_code = tr.target_employee_code
        WHERE ${buildWhereClause({ role, scope })} AND ${SEARCH_CLAUSE} AND ${STATUS_CLAUSE}
        ${groupBy}
      `);
      return out.recordset;
    };
    const toMap = (rows, key) => Object.fromEntries(rows.map((r) => [r[key] || 'Other', r.c]));

    const [mine, pending, visible, byMode, extra, completedMine, completedTeam] = await Promise.all([
      run('mine', 'tr.status, COUNT(*) AS c', 'GROUP BY tr.status'),
      run('pending', 'COUNT(*) AS c'),
      run(undefined, 'tr.status, COUNT(*) AS c', 'GROUP BY tr.status'),
      run(undefined, "COALESCE(tr.derived_service_type, NULLIF(tr.trip_mode, '')) AS mode, COUNT(*) AS c", "AND tr.status <> 'Draft' GROUP BY COALESCE(tr.derived_service_type, NULLIF(tr.trip_mode, ''))"),
      run(undefined, `SUM(CASE WHEN tr.created_at >= DATEFROMPARTS(YEAR(GETDATE()), MONTH(GETDATE()), 1) AND tr.status <> 'Draft' THEN 1 ELSE 0 END) AS this_month,
        SUM(CASE WHEN tr.policy_deviation = 1 AND tr.status NOT IN ('Draft', 'Rejected', 'Closed', 'Settled') THEN 1 ELSE 0 END) AS deviations`),
      run('completed-mine', 'COUNT(*) AS c'),
      run('completed-team', 'COUNT(*) AS c')
    ]);

    let admin = null;
    if (role === 'MainAdmin') {
      const a = await pool.request().query(`
        SELECT (SELECT COUNT(*) FROM tbl_employees WHERE is_active = 1) AS employees,
               (SELECT COUNT(*) FROM tbl_vendors WHERE is_active = 1) AS vendors
      `);
      admin = a.recordset[0];
    }

    return res.status(200).json({
      mine: toMap(mine, 'status'),
      pendingForMe: pending[0]?.c || 0,
      visible: toMap(visible, 'status'),
      byMode: toMap(byMode, 'mode'),
      thisMonth: extra[0]?.this_month || 0,
      deviations: extra[0]?.deviations || 0,
      completedMine: completedMine[0]?.c || 0,
      completedTeam: completedTeam[0]?.c || 0,
      admin
    });
  } catch (error) {
    console.error('Failed to load dashboard summary:', error);
    return res.status(500).json({ message: 'Server error while loading the dashboard.' });
  }
};

/**
 * GET /api/requests/:id
 * Full detail, including the approval timeline and attachment.
 */
/**
 * Who may see a request (and its documents / tickets / bills):
 * MainAdmin sees everything; everyone else must be the creator or the
 * traveler, their Reporting Manager / Business Head, or an HR Admin mapped
 * to some slice of this request.
 *
 * @param {{request_id: number, requester_code: string, target_employee_code?: string}} travelRequest
 */
async function canUserViewRequest(pool, user, travelRequest) {
  if (!user || !travelRequest) return false;
  if (user.role === 'MainAdmin') return true;
  if (travelRequest.requester_code === user.employeeId || travelRequest.target_employee_code === user.employeeId) {
    return true;
  }

  // CMD: only a request that is waiting on them right now.
  if (user.role === ROLES.CMD) {
    const cmdResult = await pool.request()
      .input('id', sql.Int, travelRequest.request_id)
      .input('userId', sql.Int, user.userId)
      .query(`SELECT TOP 1 1 AS ok FROM tbl_travel_requests tr WHERE tr.request_id = @id AND ${CMD_AWAITING_ME}`);
    return cmdResult.recordset.length > 0;
  }

  const visibilityResult = await pool.request()
    .input('id', sql.Int, travelRequest.request_id)
    .input('userId', sql.Int, user.userId)
    .query(`
      ${TRAVEL_REQUEST_CTE}
      SELECT
        CASE WHEN req.reporting_manager_id = @userId OR req.business_head_id = @userId OR tr.approver_user_id = @userId
                  OR tgt.reporting_manager_id = @userId OR ${WORKFLOW_PARTICIPANT_EXISTS} THEN 1 ELSE 0 END AS is_manager,
        CASE WHEN ${HR_ADMIN_MATCH_EXISTS} THEN 1 ELSE 0 END AS is_hr_admin_match,
        CASE WHEN ${HR_CC_MATCH_EXISTS} THEN 1 ELSE 0 END AS is_mapping_cc
      FROM tr_ext tr
      LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
      LEFT JOIN tbl_employees tgt ON tgt.employee_code = tr.target_employee_code
      WHERE tr.request_id = @id
    `);
  const row = visibilityResult.recordset[0];
  if (row && (row.is_manager || row.is_hr_admin_match || row.is_mapping_cc)) return true;

  // Finance: any request with a submitted expense claim for a profit
  // center they handle (same rule as the Finance queue).
  if (user.role === 'Finance') {
    const financeResult = await pool.request()
      .input('id', sql.Int, travelRequest.request_id)
      .input('userId', sql.Int, user.userId)
      .query(`
        SELECT TOP 1 1 AS ok
        FROM tbl_travel_requests tr
        WHERE tr.request_id = @id
          AND EXISTS (SELECT 1 FROM tbl_expense_claims c WHERE c.request_id = tr.request_id AND c.status <> 'Draft')
          AND ${financeMatchSql('tr.profit_center')}
      `);
    return financeResult.recordset.length > 0;
  }
  return false;
}

/**
 * The request's service workflows for the request page (database/scripts/047):
 * one entry per service, with what this user may do on it. An HR who only
 * books part of the request sees only their services.
 */
async function describeTracks(pool, travelRequest, approvalLog, user, hrScope) {
  const tracks = await loadTracks(pool, travelRequest.request_id);
  if (!tracks.length) return [];
  const ids = [...new Set(tracks.map((t) => t.approver_user_id).filter(Boolean))];
  const names = new Map();
  if (ids.length) {
    (await pool.request().query(`SELECT id, employee_name FROM tbl_employees WHERE id IN (${ids.map(Number).join(',')})`))
      .recordset.forEach((r) => names.set(r.id, r.employee_name));
  }
  const openStage = new Map();
  [...approvalLog].filter((a) => !a.claim_id && a.action === 'Pending')
    .sort((a, b) => a.log_id - b.log_id)
    .forEach((a) => { if (a.service_type && !openStage.has(a.service_type)) openStage.set(a.service_type, a.workflow_stage); });
  const isMainAdmin = user.role === ROLES.MAIN_ADMIN;
  const isRequester = travelRequest.requester_code === user.employeeId;
  const viewable = hrScope && Array.isArray(hrScope.services) ? hrScope.services : null;
  return tracks
    .map((t) => {
      const covers = coveredServicesSync(travelRequest, t.service_type, tracks);
      return {
        service: t.service_type,
        label: serviceLabel(t.service_type),
        covers,
        isMain: t.service_type === mainServiceOf(travelRequest),
        status: t.track_status,
        level: t.current_approval_level,
        levelLabel: t.current_approval_level ? roleLabel(t.current_approval_level) : null,
        approverUserId: t.approver_user_id,
        approverName: t.approver_user_id ? names.get(t.approver_user_id) || null : null,
        optionsStatus: t.options_status,
        optionsAmount: t.options_amount === null ? null : Number(t.options_amount),
        optionsDeviation: Boolean(t.options_deviation || t.options_not_eligible),
        sentBackComment: t.sent_back_comment,
        since: t.current_step_since,
        openStepStage: openStage.get(t.service_type) || null,
        canDecide: t.track_status === 'Pending Manager' && (isMainAdmin || t.approver_user_id === user.userId),
        canResubmit: t.track_status === 'Needs More Info' && isRequester,
        // Escalation to the Business Head is offered only once per service.
        escalatedOnce: approvalLog.some((a) => !a.claim_id && a.service_type === t.service_type && a.workflow_stage === 'Escalation')
      };
    })
    .filter((t) => !viewable || t.covers.some((svc) => viewable.includes(svc)));
}

const getRequestById = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const detailRequest = pool.request();
    detailRequest.input('id', sql.Int, id);
    const detailResult = await detailRequest.query(`
      SELECT
        tr.*,
        req.employee_name AS requester_name, req.official_email AS requester_email,
        tgt.employee_name AS target_employee_name, tgt.id AS target_employee_id,
        appr.employee_name AS approver_name, appr.role AS approver_role,
        (SELECT TOP 1 ol.workflow_stage FROM tbl_approval_log ol
          WHERE ol.request_id = tr.request_id AND ol.claim_id IS NULL AND ol.action = 'Pending'
          ORDER BY ol.log_id ASC) AS open_step_stage,
        ${STATUS_DISPLAY_SQL}
      FROM tbl_travel_requests tr
      LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
      LEFT JOIN tbl_employees tgt ON tgt.employee_code = tr.target_employee_code
      LEFT JOIN tbl_employees appr ON appr.id = tr.approver_user_id
      WHERE tr.request_id = @id
    `);

    if (detailResult.recordset.length === 0) {
      return res.status(404).json({ message: 'Travel request not found.' });
    }

    const travelRequest = detailResult.recordset[0];

    if (!(await canUserViewRequest(pool, req.user, travelRequest))) {
      return res.status(403).json({ message: 'You do not have permission to view this request.' });
    }

    const approvalLogRequest = pool.request();
    approvalLogRequest.input('id', sql.Int, id);
    const approvalLogResult = await approvalLogRequest.query(`
      SELECT al.log_id, al.approval_level, al.action, al.comment, al.acted_at, al.claim_id, al.workflow_stage, al.service_type,
             e.employee_name AS approver_name, e.employee_code AS approver_code
      FROM tbl_approval_log al
      LEFT JOIN tbl_employees e ON e.id = al.approver_user_id
      WHERE al.request_id = @id
      ORDER BY al.acted_at ASC
    `);

    const budgetCheck = await getBudgetCheck(pool, {
      requestId: travelRequest.request_id,
      bookingFor: travelRequest.booking_for,
      requesterCode: travelRequest.requester_code,
      targetEmployeeCode: travelRequest.target_employee_code,
      tripMode: travelRequest.trip_mode,
      flightScope: travelRequest.flight_scope,
      budgetAmount: travelRequest.budget_amount
    });

    // Group Booking companions (the requester is always the first
    // traveler and is not stored in this table).
    let members = [];
    if (travelRequest.booking_for === 'Group') {
      const membersResult = await pool.request().input('id', sql.Int, id).query(`
        SELECT member_id, member_number, member_type, employee_id, employee_code, member_name,
               mobile_number, age_years, booking_name_aadhaar, frequent_flyer_number, passport_number, remarks
        FROM tbl_travel_request_members
        WHERE request_id = @id
        ORDER BY member_number
      `);
      members = membersResult.recordset;
    }

    // Journeys (one row per car for Car bookings), hotels and add-on cars.
    const legsResult = await pool.request().input('id', sql.Int, id).query(`
      SELECT journey_id, leg_number, from_city, to_city, pickup_address, drop_address, car_type,
             departure_datetime, arrival_datetime, frequent_flyer_number, age_years, booking_name_aadhaar, remarks
      FROM tbl_travel_request_journey WHERE request_id = @id ORDER BY leg_number
    `);
    let hotels = [];
    let cars = [];
    try {
      hotels = (await pool.request().input('id', sql.Int, id).query(`
        SELECT hotel_id, hotel_number, city, arrival_datetime, departure_datetime, stay_days, stay_nights, remarks
        FROM tbl_travel_request_hotel WHERE request_id = @id ORDER BY hotel_number, hotel_id
      `)).recordset;
      cars = (await pool.request().input('id', sql.Int, id).query(`
        SELECT car_id, car_number, car_type, city, pickup_address, drop_address, pickup_datetime, drop_datetime, remarks
        FROM tbl_travel_request_cars WHERE request_id = @id ORDER BY car_number
      `)).recordset;
    } catch (lookupError) {
      // database/scripts/021 not applied yet — old single-hotel shape.
      if (lookupError.number !== 207 && lookupError.number !== 208) throw lookupError;
      hotels = (await pool.request().input('id', sql.Int, id).query(`
        SELECT hotel_id, 1 AS hotel_number, NULL AS city, arrival_datetime, departure_datetime, stay_days, stay_nights, remarks
        FROM tbl_travel_request_hotel WHERE request_id = @id
      `)).recordset;
    }

    // HR sees only the part of the request they book: a hotel HR gets
    // the hotel(s) only, a train / flight HR the journeys only, a car HR
    // the cars only. (Their own trip, or Main Admin: everything.)
    let legs = legsResult.recordset;
    const journeyService = journeyServiceOf(travelRequest);
    let hrScope = null;
    // (Same rule as the list pages — utils/hrAccess.js: maskRowsForHr.)
    const isOwnTrip = travelRequest.requester_code === req.user.employeeId
      || travelRequest.target_employee_code === req.user.employeeId
      || travelRequest.approver_user_id === req.user.userId
      || approvalLogResult.recordset.some((a) => !a.claim_id && a.approver_code === req.user.employeeId);
    if (req.user.role === 'HRAdmin' && !isOwnTrip) {
      const services = await getViewableServices(req.user, Number(id));
      if (!handles(services, journeyService)) legs = [];
      if (!handles(services, 'Hotel')) hotels = [];
      if (!handles(services, 'Car')) {
        cars = [];
        if (journeyService === 'Car') legs = [];
      }
      hrScope = { services, journeyService };
    } else if (req.user.role === 'MainAdmin') {
      hrScope = { services: null, journeyService };
    }

    const formDraftFlag = await pool.request().input('id', sql.Int, id)
      .query('SELECT CASE WHEN draft_form IS NULL THEN 0 ELSE 1 END AS f FROM tbl_travel_requests WHERE request_id = @id');
    const isFormDraft = Boolean(formDraftFlag.recordset[0]?.f) && travelRequest.status === 'Draft';
    // Edit (Book Travel form): an Aadhaar copy already attached need not be uploaded again.
    const aadhaarOnFile = (await pool.request().input('id', sql.Int, id)
      .query("SELECT COUNT(*) AS c FROM tbl_attachments WHERE request_id = @id AND file_type = 'Aadhaar'")).recordset[0]?.c > 0;

    // One workflow per service (database/scripts/047): where each stands.
    const tracks = await describeTracks(pool, travelRequest, approvalLogResult.recordset, req.user, hrScope);

    // Edit: the whole request until the first approval; after that only
    // travel can be added to it (utils/requestEdit.js).
    const isRequester = travelRequest.requester_code === req.user.employeeId;
    const canEdit = isRequester && !isFormDraft
      && await canEditWholeRequest(() => pool.request(), Number(id), travelRequest.status);
    const addedRequests = [];
    for (const added of await listAddedRequests(pool, Number(id), STATUS_DISPLAY_SQL)) {
      const visible = added.requester_code === req.user.employeeId
        // eslint-disable-next-line no-await-in-loop
        || (added.status !== 'Draft' && await canUserViewRequest(pool, req.user, added));
      if (visible) {
        addedRequests.push({
          request_id: added.request_id,
          trip_mode: added.trip_mode,
          flight_scope: added.flight_scope,
          from_city: added.from_city,
          to_city: added.to_city,
          trip_start_date: added.trip_start_date,
          trip_end_date: added.trip_end_date,
          status: added.status,
          status_display: added.status_display
        });
      }
    }

    return res.status(200).json({
      request: travelRequest,
      addedRequests,
      tracks,
      isFormDraft,
      aadhaarOnFile,
      members,
      legs,
      hotels,
      cars,
      hrScope,
      approvalLog: approvalLogResult.recordset,
      budgetCheck,
      canEdit,
      canAddTravel: isRequester && !canEdit && !isEditableStatus(travelRequest.status) && travelRequest.parent_request_id !== undefined,
      canContinueDraft: isFormDraft && travelRequest.requester_code === req.user.employeeId,
      canDelete: isEditableStatus(travelRequest.status) && travelRequest.requester_code === req.user.employeeId,
      canSubmit: !isFormDraft && travelRequest.status === 'Draft' && travelRequest.requester_code === req.user.employeeId
    });
  } catch (error) {
    console.error('Failed to load travel request:', error);
    return res.status(500).json({ message: 'Server error while loading travel request.' });
  }
};

/**
 * GET /api/requests/:id/history
 * Combined Approval Log + Audit Log timeline, oldest first.
 */
const getRequestHistory = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('id', sql.Int, id);
    const result = await request.query(`
      SELECT
        'approval' AS source, al.log_id AS entry_id, al.acted_at AS occurred_at,
        CASE WHEN al.workflow_stage = 'Deviation' THEN al.approval_level + ':Deviation' ELSE al.approval_level END AS label,
        al.action, al.comment AS detail,
        CAST(NULL AS NVARCHAR(4000)) AS old_value, CAST(NULL AS NVARCHAR(4000)) AS new_value,
        CASE WHEN al.claim_id IS NULL THEN 0 ELSE 1 END AS is_claim,
        e.employee_name AS actor_name, e.employee_code AS actor_code
      FROM tbl_approval_log al
      LEFT JOIN tbl_employees e ON e.id = al.approver_user_id
      WHERE al.request_id = @id

      UNION ALL

      SELECT
        'audit' AS source, au.audit_id AS entry_id, au.created_at AS occurred_at,
        NULL AS label, au.action, NULL AS detail,
        au.old_value, au.new_value, 0 AS is_claim,
        e.employee_name AS actor_name, e.employee_code AS actor_code
      FROM tbl_audit_log au
      LEFT JOIN tbl_employees e ON e.id = au.user_id
      WHERE au.request_id = @id

      ORDER BY occurred_at ASC
    `);

    // Plain-language entries — internal ids (claim / ticket / quotation /
    // vendor ids, status=… tokens) are never shown.
    const timeline = result.recordset.map(describeHistoryEntry).filter(Boolean);
    return res.status(200).json({ requestId: Number(id), timeline });
  } catch (error) {
    console.error('Failed to load travel request history:', error);
    // Fallback to an empty timeline rather than a hard 500 — the history
    // panel can render "No history yet" instead of an error banner.
    return res.status(200).json({ requestId: Number(id), timeline: [] });
  }
};

function validateRequestBody(body, role) {
  const { booking_for, target_employee_code, visitor_name, visitor_mobile, trip_mode, flight_scope, trip_type, from_city, to_city, departure_datetime, arrival_datetime, profit_center, business_justification } = body;

  // Business Justification is optional.
  if (!booking_for || !trip_mode || !trip_type || !from_city || !to_city || !departure_datetime || !arrival_datetime) {
    return 'Missing required travel request fields.';
  }
  // Profit Center is picked from the Org Master dropdown for every
  // booking type — HR approval is routed by it.
  if (!profit_center) {
    return 'Profit Center is required.';
  }
  if (String(arrival_datetime) < String(departure_datetime)) {
    return 'Arrival cannot be before departure.';
  }
  if (booking_for === 'On Behalf Of' && !canBookOnBehalf(role)) {
    return 'You are not permitted to book a request on behalf of another employee.';
  }
  if (booking_for === 'On Behalf Of' && !target_employee_code) {
    return 'Target employee code is required for On Behalf Of requests.';
  }
  if (booking_for === 'Visitor' && (!visitor_name || !visitor_mobile)) {
    return 'Visitor name and mobile are required for Visitor requests.';
  }
  if (trip_mode === 'Flight' && flight_scope && !['Domestic', 'International'].includes(flight_scope)) {
    return 'flight_scope must be Domestic or International.';
  }
  return null;
}

function bindRequestFields(request, body) {
  const {
    booking_for, target_employee_code, visitor_name, visitor_mobile, trip_mode, flight_scope, trip_type,
    from_city, to_city, departure_datetime, arrival_datetime, profit_center, frequent_flyer_number, train_age, booking_name_aadhaar, budget_amount, visa_required,
    advance_required, passport_required, hotel_required, gift_required, business_justification, attachment_path,
    admin_routing_location, assigned_admin
  } = body;

  request.input('booking_for', sql.NVarChar, booking_for);
  request.input('target_employee_code', sql.NVarChar, target_employee_code || null);
  request.input('visitor_name', sql.NVarChar, visitor_name || null);
  request.input('visitor_mobile', sql.NVarChar, visitor_mobile || null);
  request.input('trip_mode', sql.NVarChar, trip_mode);
  request.input('flight_scope', sql.NVarChar, trip_mode === 'Flight' ? (flight_scope || 'Domestic') : null);
  request.input('trip_type', sql.NVarChar, trip_type);
  request.input('from_city', sql.NVarChar, from_city);
  request.input('to_city', sql.NVarChar, to_city);
  request.input('departure_datetime', sql.DateTime, departure_datetime);
  request.input('arrival_datetime', sql.DateTime, arrival_datetime);
  request.input('profit_center', sql.NVarChar, profit_center);
  // Seat / Meal / Class preferences are no longer collected for any
  // booking type — always stored as NULL (columns kept for old rows).
  request.input('seat_preference', sql.NVarChar, null);
  request.input('meal_preference', sql.NVarChar, null);
  request.input('class_preference', sql.NVarChar, null);
  request.input('frequent_flyer_number', sql.NVarChar, frequent_flyer_number || null);
  request.input('train_age', sql.Int, train_age || null);
  request.input('booking_name_aadhaar', sql.NVarChar, booking_name_aadhaar || null);
  request.input('budget_amount', sql.Decimal(10, 2), budget_amount || null);
  request.input('visa_required', sql.Bit, visa_required ? 1 : 0);
  request.input('advance_required', sql.Bit, advance_required ? 1 : 0);
  request.input('passport_required', sql.Bit, passport_required ? 1 : 0);
  request.input('hotel_required', sql.Bit, hotel_required ? 1 : 0);
  request.input('gift_required', sql.Bit, gift_required ? 1 : 0);
  request.input('business_justification', sql.NVarChar(sql.MAX), business_justification || null);
  request.input('travel_purpose', sql.NVarChar(1000), String(body.travel_purpose || '').trim().slice(0, 1000) || null);
  request.input('trip_start_date', sql.Date, body.trip_start_date ? toDateOnly(body.trip_start_date) : null);
  request.input('trip_end_date', sql.Date, body.trip_end_date ? toDateOnly(body.trip_end_date) : null);
  request.input('attachment_path', sql.NVarChar, attachment_path || null);
  request.input('admin_routing_location', sql.NVarChar, admin_routing_location || null);
  request.input('assigned_admin', sql.NVarChar, assigned_admin || null);
}

// ---- Booking flow validation (Car / Train / Flight-Domestic / --------
// ---- Flight-International) ----
// International flights route through the exact same booking flow as
// everything else; the only special-case is that BusinessHead always
// gets visibility on international requests (see buildWhereClause's
// `tr.flight_scope = 'International'` clause), on top of the normal
// Reporting Manager → HR approval chain.

// ---- Trip date helpers ------------------------------------------------
// The booking form sends 'YYYY-MM-DD' (trip dates) and
// 'YYYY-MM-DDTHH:mm' (journeys / hotels / cars), in the user's local
// time. Comparisons work on the date text itself so the server's time
// zone can never shift a day.
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const MAX_HOTELS = 10;
const MAX_CARS = 10;
// "Select Car" (Sedan / SUV) on every car: Car booking journeys and extra
// cars on Train / Flight bookings (database/scripts/048).
const CAR_TYPES = Object.freeze(['Sedan', 'SUV']);
const MAX_JOURNEYS = 10;

function toDateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const m = String(value).match(DATE_RE);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function daysBetween(fromDate, toDate) {
  const a = toDateOnly(fromDate);
  const b = toDateOnly(toDate);
  if (!a || !b) return null;
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

function displayDate(value) {
  const d = toDateOnly(value);
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
}

/**
 * Trip Start / End Date are no longer typed in — every service carries
 * its own start and end (journeys: departure / arrival, hotels:
 * check-in / check-out, add-on cars: pickup / drop), and the request's
 * trip_start_date / trip_end_date are the earliest start and latest
 * end across all of them. Lists, reports and hotel-entitlement checks
 * keep using the two stored columns.
 * @returns {{ trip_start_date: string|null, trip_end_date: string|null }}
 */
function deriveTripDates(payload) {
  const values = [];
  (payload.legs || []).forEach((leg) => { values.push(leg.departure_datetime, leg.arrival_datetime); });
  if (payload.hotel_required) (payload.hotels || []).forEach((h) => { values.push(h.arrival_datetime, h.departure_datetime); });
  if (payload.car_required) (payload.cars || []).forEach((c) => { values.push(c.pickup_datetime, c.drop_datetime); });
  const dates = values.map(toDateOnly).filter(Boolean).sort();
  return {
    trip_start_date: dates[0] || null,
    trip_end_date: dates[dates.length - 1] || null
  };
}

/**
 * Same rule for a saved request (edit form): recomputes
 * trip_start_date / trip_end_date from the request header, its
 * journeys, hotels and add-on cars.
 */
async function recomputeTripDates(pool, requestId) {
  await pool.request().input('id', sql.Int, requestId).query(`
    ;WITH d AS (
      SELECT departure_datetime AS v FROM tbl_travel_requests WHERE request_id = @id
      UNION ALL SELECT arrival_datetime FROM tbl_travel_requests WHERE request_id = @id
      UNION ALL SELECT departure_datetime FROM tbl_travel_request_journey WHERE request_id = @id
      UNION ALL SELECT arrival_datetime FROM tbl_travel_request_journey WHERE request_id = @id
      UNION ALL SELECT arrival_datetime FROM tbl_travel_request_hotel WHERE request_id = @id
      UNION ALL SELECT departure_datetime FROM tbl_travel_request_hotel WHERE request_id = @id
      UNION ALL SELECT pickup_datetime FROM tbl_travel_request_cars WHERE request_id = @id
      UNION ALL SELECT drop_datetime FROM tbl_travel_request_cars WHERE request_id = @id
    )
    UPDATE tbl_travel_requests
    -- Stored as UTC; the trip DATE is the India (UTC+05:30) calendar day.
    SET trip_start_date = (SELECT CAST(DATEADD(MINUTE, 330, MIN(v)) AS DATE) FROM d),
        trip_end_date = (SELECT CAST(DATEADD(MINUTE, 330, MAX(v)) AS DATE) FROM d)
    WHERE request_id = @id
  `);
}

/**
 * Hotels: one or more stays. Each stay has its own start (check-in)
 * and end (check-out); check-out must be after check-in, and Stay Nights / Stay Days
 * can't be more than the selected dates allow (e.g. 10 Oct -> 13 Oct is
 * at most 3 nights / 4 days). Blank stay numbers are filled in.
 * Returns an error string, or null (and normalizes `hotels` in place).
 */
function validateHotels(hotels, payload) {
  const label = (i) => (hotels.length > 1 ? `Hotel ${i + 1}` : 'Hotel');
  const hotelOnly = payload.request_type === 'Hotel';
  const multiAllowed = hotelOnly || (payload.request_type !== 'Car' && ['Round-trip', 'Multi-city'].includes(payload.trip_type));
  if (hotels.length === 0) {
    return hotelOnly ? 'Add at least one hotel (city, check-in and check-out).' : 'Add the hotel check-in and check-out details, or untick Hotel Required.';
  }
  if (hotels.length > 1 && !multiAllowed) return 'More than one hotel can only be added for Round Trip or Multi-city trips.';
  if (hotels.length > MAX_HOTELS) return `At most ${MAX_HOTELS} hotels can be added to one request.`;

  for (let i = 0; i < hotels.length; i += 1) {
    const hotel = hotels[i] || {};
    if (hotelOnly && !String(hotel.city || '').trim()) return `${label(i)}: select the city.`;
    if (!hotel.arrival_datetime || !hotel.departure_datetime) {
      return `${label(i)}: check-in and check-out date/time are required.`;
    }
    if (!toDateOnly(hotel.arrival_datetime) || !toDateOnly(hotel.departure_datetime)) {
      return `${label(i)}: check-in / check-out must be valid dates.`;
    }
    if (String(hotel.departure_datetime) <= String(hotel.arrival_datetime)) {
      return `${label(i)}: check-out must be after check-in.`;
    }

    const maxNights = daysBetween(hotel.arrival_datetime, hotel.departure_datetime);
    const maxDays = maxNights + 1;
    const nightsGiven = hotel.stay_nights !== undefined && hotel.stay_nights !== null && hotel.stay_nights !== '';
    const daysGiven = hotel.stay_days !== undefined && hotel.stay_days !== null && hotel.stay_days !== '';
    const nights = nightsGiven ? Number(hotel.stay_nights) : maxNights;
    const days = daysGiven ? Number(hotel.stay_days) : maxDays;
    if (!Number.isInteger(nights) || nights < 0) return `${label(i)}: Stay Nights must be a whole number.`;
    if (!Number.isInteger(days) || days < 0) return `${label(i)}: Stay Days must be a whole number.`;
    const range = `${displayDate(hotel.arrival_datetime)} to ${displayDate(hotel.departure_datetime)}`;
    if (nights > maxNights) return `${label(i)}: Stay Nights cannot be more than ${maxNights} for ${range}.`;
    if (days > maxDays) return `${label(i)}: Stay Days cannot be more than ${maxDays} for ${range}.`;
    hotel.stay_nights = nights;
    hotel.stay_days = days;
  }

  // One traveler can't be checked into two hotels at the same time.
  const sorted = [...hotels].sort((a, b) => String(a.arrival_datetime).localeCompare(String(b.arrival_datetime)));
  for (let i = 1; i < sorted.length; i += 1) {
    if (String(sorted[i].arrival_datetime) < String(sorted[i - 1].departure_datetime)) {
      return 'Hotel stays overlap — each check-in must be on or after the previous hotel\'s check-out.';
    }
  }
  return null;
}

/** Cars added on top of a Train / Flight booking. */
function validateCars(cars, payload) {
  if (cars.length === 0) return 'Add at least one car, or untick Car Required.';
  if (cars.length > MAX_CARS) return `At most ${MAX_CARS} cars can be added to one request.`;
  for (let i = 0; i < cars.length; i += 1) {
    const car = cars[i] || {};
    const label = `Car ${i + 1}`;
    if (!car.pickup_address || !car.drop_address || !car.pickup_datetime || !car.drop_datetime) {
      return `${label}: pickup address, drop address, pickup (start) and drop (end) date/time are required.`;
    }
    if (!CAR_TYPES.includes(car.car_type)) {
      return `${label}: select the car (${CAR_TYPES.join(' / ')}).`;
    }
    if (String(car.drop_datetime) < String(car.pickup_datetime)) {
      return `${label}: drop (end) cannot be before pickup (start).`;
    }
  }
  return null;
}

// Request types that need an Aadhaar copy attached.
const AADHAAR_REQUIRED_TYPES = Object.freeze(['Flight-Domestic', 'Flight-International']);

const REQUEST_TYPE_MAP = {
  Car: { trip_mode: 'Car', flight_scope: null },
  Train: { trip_mode: 'Train', flight_scope: null },
  'Flight-Domestic': { trip_mode: 'Flight', flight_scope: 'Domestic' },
  'Flight-International': { trip_mode: 'Flight', flight_scope: 'International' },
  // Hotel only (no journeys): its hotel(s) follow the Hotel workflow tab.
  Hotel: { trip_mode: 'Hotel', flight_scope: null }
};

/**
 * Hotel-only request: no journeys; the hotels ARE the booking. The
 * request header's from / to city and start / end come from the hotels
 * (first check-in city -> last hotel's city), like a journey's would.
 */
function normalizeHotelOnlyPayload(payload) {
  if (payload.request_type !== 'Hotel') return;
  payload.hotel_required = true;
  payload.legs = [];
  payload.car_required = false;
  payload.cars = [];
  payload.trip_type = 'One-way';
}

/** The first "journey" of a request, for the request header columns. */
function headerLegOf(payload) {
  if (payload.request_type !== 'Hotel') return payload.legs[0];
  const hotels = payload.hotels || [];
  const first = hotels[0] || {};
  const last = hotels[hotels.length - 1] || first;
  return {
    from_city: first.city || '',
    to_city: last.city || first.city || '',
    departure_datetime: first.arrival_datetime || null,
    arrival_datetime: last.departure_datetime || first.departure_datetime || null
  };
}

function validateLeg(leg, requestType, index) {
  const label = requestType === 'Car' ? `Car ${index + 1}` : `Journey ${index + 1}`;
  if (!leg.from_city || !leg.to_city || !leg.departure_datetime) {
    return `${label}: from_city, to_city, and departure_datetime are required.`;
  }

  // Every service has its own start AND end.
  if (!leg.arrival_datetime) {
    return requestType === 'Car' ? `${label}: drop (end) date/time is required.` : `${label}: arrival (end) date/time is required.`;
  }
  if (String(leg.arrival_datetime) < String(leg.departure_datetime)) {
    return requestType === 'Car' ? `${label}: drop (end) cannot be before pickup (start).` : `${label}: arrival cannot be before departure.`;
  }

  if (requestType === 'Car') {
    if (!leg.pickup_address || !leg.drop_address) {
      return `${label}: pickup_address and drop_address are required for Car requests.`;
    }
    if (!CAR_TYPES.includes(leg.car_type)) {
      return `${label}: select the car (${CAR_TYPES.join(' / ')}).`;
    }
  } else {
    if (requestType === 'Flight-Domestic' || requestType === 'Flight-International') {
      if (!leg.frequent_flyer_number) {
        return `${label}: Frequent Flyer Number is mandatory for flights.`;
      }
    }
    if (requestType === 'Train') {
      if (!leg.age_years) return `${label}: Age is mandatory for train journeys.`;
      if (!leg.booking_name_aadhaar) return `${label}: Booking Name (as per Aadhaar) is mandatory for train journeys.`;
    }
  }
  return null;
}

/**
 * Group Booking — shape checks on the companion list (the requester is
 * always the first traveler and is never in this list). DB-backed
 * checks (employee exists / is active) happen in
 * resolveGroupMembersAndApprover at create time.
 */
function validateGroupMembers(members, requestType) {
  if (!Array.isArray(members) || members.length === 0) {
    return 'Add at least one more traveler for a group booking.';
  }
  if (members.length > GROUP_MAX_COMPANIONS) {
    return `A group booking can include at most ${GROUP_MAX_COMPANIONS} travelers besides you.`;
  }

  const seenEmployeeIds = new Set();
  for (let i = 0; i < members.length; i += 1) {
    const member = members[i] || {};
    const label = `Traveler ${i + 2}`; // Traveler 1 is the requester
    if (member.member_type === 'Employee') {
      if (!member.employee_id) return `${label}: select an employee.`;
      if (seenEmployeeIds.has(Number(member.employee_id))) return `${label}: this employee is already in the group.`;
      seenEmployeeIds.add(Number(member.employee_id));
    } else if (member.member_type === 'Visitor') {
      if (!member.member_name || !member.member_name.trim()) return `${label}: visitor name is required.`;
      if (!member.mobile_number || !/^\d{10}$/.test(member.mobile_number)) return `${label}: visitor mobile number must be exactly 10 digits.`;
    } else {
      return `${label}: traveler type must be Employee or Visitor.`;
    }
    // Employee travelers: Age comes from their Date of Birth and the
    // passport from their profile when not typed — checked after that
    // fill-in, in resolveGroupMembersAndApprover.
    const isEmployee = member.member_type === 'Employee';
    if (requestType === 'Train') {
      if (!isEmployee && !member.age_years) return `${label}: Age is mandatory for train bookings.`;
      if (!member.booking_name_aadhaar) return `${label}: Booking Name (as per Aadhaar) is mandatory for train bookings.`;
    }
    if (requestType === 'Flight-International' && !isEmployee && !member.passport_number) {
      return `${label}: Passport number is mandatory for international flight bookings.`;
    }
    if ((requestType === 'Flight-Domestic' || requestType === 'Flight-International')
      && !isEmployee && !String(member.frequent_flyer_number || '').trim()) {
      return `${label}: Frequent Flyer Number is mandatory for flight bookings.`;
    }
  }
  return null;
}

/**
 * Group Booking — DB-backed checks:
 *   - every Employee companion exists, is active, and isn't the requester
 *   - the approver is resolved automatically from all travelers (the
 *     senior-most upper person, up to the Business Head) — never one of
 *     the travelers (nobody approves their own trip)
 *   - a Business Head travelling: the requester must pick the approving
 *     Business Head (payload.selected_business_head_id)
 * Returns { members, approver, selectedBusinessHeadId } with employee
 * names/codes snapshotted from Employee Master, or { error }.
 */
async function resolveGroupMembersAndApprover(pool, payload, requesterUserId) {
  const resolvedMembers = [];
  const travelerIds = new Set([Number(requesterUserId)]);

  for (let i = 0; i < payload.members.length; i += 1) {
    const member = payload.members[i];
    const label = `Traveler ${i + 2}`;
    if (member.member_type === 'Employee') {
      // eslint-disable-next-line no-await-in-loop
      const profile = await getEmployeeProfileById(pool, member.employee_id);
      if (!profile || !profile.is_active) return { error: `${label}: employee not found or inactive.` };
      if (profile.id === Number(requesterUserId)) return { error: `${label}: you are already in the group as the requester.` };
      if (profile.role === ROLES.MAIN_ADMIN) return { error: `${label}: the Main Admin account cannot travel — pick another employee.` };
      travelerIds.add(profile.id);
      resolvedMembers.push({
        member_type: 'Employee',
        employee_id: profile.id,
        employee_code: profile.employee_code,
        member_name: profile.employee_name,
        mobile_number: /^\d{10}$/.test(profile.mobile_number || '') ? profile.mobile_number : null,
        // Age from the employee's Date of Birth (admin-maintained) wins.
        age_years: profile.age_years ?? (member.age_years || null),
        booking_name_aadhaar: member.booking_name_aadhaar || profile.name_as_per_aadhaar || null,
        frequent_flyer_number: member.frequent_flyer_number || profile.frequent_flyer_number || null,
        passport_number: member.passport_number || profile.passport_number || null,
        remarks: member.remarks || null
      });
      const added = resolvedMembers[resolvedMembers.length - 1];
      if (payload.request_type === 'Train' && !added.age_years) {
        return { error: `${label}: Age is mandatory for train bookings (no Date of Birth on file for ${profile.employee_name} — type the age).` };
      }
      if ((payload.request_type === 'Flight-Domestic' || payload.request_type === 'Flight-International') && !added.frequent_flyer_number) {
        return { error: `${label}: Frequent Flyer Number is mandatory for flight bookings — type it for ${profile.employee_name}.` };
      }
      if (payload.request_type === 'Flight-International' && !added.passport_number) {
        return { error: `${label}: Passport number is mandatory — ${profile.employee_name} has none in their profile, type it.` };
      }
    } else {
      resolvedMembers.push({
        member_type: 'Visitor',
        employee_id: null,
        employee_code: null,
        member_name: member.member_name.trim(),
        mobile_number: member.mobile_number,
        age_years: member.age_years || null,
        booking_name_aadhaar: member.booking_name_aadhaar || null,
        frequent_flyer_number: member.frequent_flyer_number || null,
        passport_number: member.passport_number || null,
        remarks: member.remarks || null
      });
    }
  }

  // The approver is NOT picked by the requester: it is resolved from
  // every employee traveler — the senior-most Reporting Manager among
  // them (capped at the Business Head), see approvalWorkflow.js:
  // resolveGroupApprovers. The workflow re-resolves it when it starts.
  const group = await resolveGroupApprovers(pool, [...travelerIds], {
    leadTravelerId: Number(requesterUserId),
    selectedBusinessHeadId: Number(payload.selected_business_head_id) || null
  });
  if (group.businessHeadTravelling && !group.businessHeadPicked) {
    return {
      error: payload.selected_business_head_id
        ? 'The selected Business Head cannot approve this group — pick an active Business Head who is not travelling.'
        : 'A Business Head is travelling in this group — select the Business Head who will approve it.'
    };
  }
  const approverId = group.managerId || group.businessHeadId;
  if (!approverId) {
    return { error: 'Could not determine an approver for this group — no Reporting Manager or Business Head is set for the travelers in Employee Master.' };
  }
  const isManager = Boolean(group.managerId);
  return {
    members: resolvedMembers,
    selectedBusinessHeadId: group.businessHeadPicked ? Number(payload.selected_business_head_id) : null,
    approver: {
      userId: approverId,
      name: isManager ? group.managerName : group.businessHeadName,
      level: isManager ? 'Reporting Manager' : 'Business Head'
    }
  };
}

/**
 * Validates the full nested booking payload (Step 1-4 combined). Returns
 * an error message string, or null if everything checks out.
 */
function validateBookingPayload(payload, role) {
  const { booking_for, target_employee_id, visitor_name, visitor_mobile, remarks, profit_center, request_type, trip_type, legs, hotel_required } = payload;

  if (!booking_for || !['Self', 'On Behalf Of', 'Visitor', 'Group'].includes(booking_for)) {
    return 'booking_for must be Self, On Behalf Of, Visitor, or Group.';
  }
  if (booking_for === 'Group') {
    const groupError = validateGroupMembers(payload.members, request_type);
    if (groupError) return groupError;
  }
  if (booking_for === 'On Behalf Of') {
    if (!canBookOnBehalf(role)) return 'You are not permitted to book a request on behalf of another employee.';
    if (!target_employee_id) return 'target_employee_id is required for On Behalf Of requests.';
  }
  if (booking_for === 'Visitor') {
    if (!visitor_name) return 'Visitor name is required.';
    if (!visitor_mobile || !/^\d{10}$/.test(visitor_mobile)) return 'Visitor mobile number must be exactly 10 digits.';
  }
  // Step 1: Remarks are mandatory for On Behalf Of / Visitor bookings.
  if ((booking_for === 'On Behalf Of' || booking_for === 'Visitor') && !remarks) {
    return 'Remarks are mandatory for On Behalf Of and Visitor bookings.';
  }
  // Profit Center: selected from the Org Master dropdown for EVERY
  // booking type (pre-filled with the traveler's own); HR approval is
  // routed by it (see resolveRequestProfitCenter + hrRouting.js).
  if (!profit_center) return 'Select a Profit Center.';
  if (!request_type || !REQUEST_TYPE_MAP[request_type]) {
    return 'request_type must be Car, Train, Flight-Domestic, Flight-International or Hotel.';
  }
  // Business Justification is optional.
  // Reason & Purpose of Travel is mandatory on every real submission
  // (a draft may be saved without it; an edit always submits).
  if ((!payload.isDraft || payload.edit_id) && !String(payload.travel_purpose || '').trim()) {
    return 'Reason & Purpose of Travel is required.';
  }
  if (String(payload.travel_purpose || '').trim().length > 1000) {
    return 'Reason & Purpose of Travel must be at most 1000 characters.';
  }

  // International flights collect passport/visa details on their own
  // dedicated "International Flight Details" step in the UI — re-checked
  // here so the requirement can't be bypassed by calling the API directly.
  if (request_type === 'Flight-International' && !payload.passport_remarks) {
    return 'Passport number is mandatory for international flight bookings.';
  }

  if (request_type === 'Hotel') {
    // Hotel only: no journeys, at least one hotel.
    if (payload.car_required) return 'Car Required is not available on a Hotel booking — book the car as its own Car request.';
    return validateHotels(payload.hotels || [], payload);
  }

  if (!Array.isArray(legs) || legs.length === 0) {
    return 'At least one journey is required.';
  }
  // Car bookings: one journey row per car — any number of cars.
  if (request_type === 'Car' && legs.length > MAX_CARS) {
    return `At most ${MAX_CARS} cars can be added to one request.`;
  }
  // Round Trip: onward + return, plus any journeys added in between.
  if (trip_type === 'Round-trip' && legs.length < 2 && request_type !== 'Car') {
    return 'Round-trip requires at least 2 journeys (onward and return).';
  }
  if (request_type !== 'Car' && legs.length > MAX_JOURNEYS) {
    return `At most ${MAX_JOURNEYS} journeys can be added to one request.`;
  }
  if (trip_type === 'Multi-city' && legs.length < 2) {
    return 'Multi-city requires at least 2 journeys.';
  }

  for (let i = 0; i < legs.length; i += 1) {
    const legError = validateLeg(legs[i], request_type, i);
    if (legError) return legError;
  }

  if (hotel_required) {
    const hotelError = validateHotels(payload.hotels, payload);
    if (hotelError) return hotelError;
  }

  if (payload.car_required) {
    if (request_type === 'Car') return 'Car Required is only for Train / Flight bookings — add more cars in Journey Details instead.';
    const carError = validateCars(payload.cars, payload);
    if (carError) return carError;
  }

  return null;
}

/**
 * Decides the Profit Center a request is saved with:
 *   Self         -> requester's own Employee Master profit center
 *   On Behalf Of -> the target employee's profit center
 *   Visitor      -> the value picked in the form, which must exist in
 *                   Org Master (tbl_organization)
 * The value the browser sent for Self / On Behalf Of is ignored, so it
 * can't be changed by editing the request in devtools.
 *
 * @returns {Promise<{profitCenter?: string, error?: string}>}
 */
async function resolveRequestProfitCenter(pool, { bookingFor, requestedValue, selfUserId, targetUserId, targetEmployeeCode }) {
  // A Profit Center picked in the form (any booking type) wins, as long
  // as it exists in Org Master.
  if (requestedValue && String(requestedValue).trim()) {
    const picked = await findProfitCenter(pool, requestedValue);
    return picked ? { profitCenter: picked } : { error: notInOrgMasterMessage(requestedValue) };
  }
  if (bookingFor === 'Visitor') {
    const match = await findProfitCenter(pool, requestedValue);
    return match ? { profitCenter: match } : { error: notInOrgMasterMessage(requestedValue || '') };
  }

  let row = null;
  if (bookingFor === 'On Behalf Of' && targetEmployeeCode && !targetUserId) {
    const lookup = await pool.request()
      .input('code', sql.VarChar, targetEmployeeCode)
      .query('SELECT employee_name, profit_center FROM tbl_employees WHERE employee_code = @code');
    row = lookup.recordset[0] || null;
  } else {
    row = await getEmployeeProfileById(pool, bookingFor === 'On Behalf Of' ? targetUserId : selfUserId);
  }

  if (!row) return { error: 'Traveler not found in Employee Master.' };
  const profitCenter = (row.profit_center || '').trim();
  if (!profitCenter) {
    return { error: `No Profit Center is set for ${row.employee_name || 'this employee'} in Employee Master. Ask the Main Admin to update it.` };
  }
  return { profitCenter };
}

// Seat / Meal / Class preferences are no longer collected — always NULL.
function bindLeg(request, leg, legNumber) {
  request.input(`leg${legNumber}_from_city`, sql.NVarChar, leg.from_city);
  request.input(`leg${legNumber}_to_city`, sql.NVarChar, leg.to_city);
  request.input(`leg${legNumber}_pickup_address`, sql.NVarChar, leg.pickup_address || null);
  request.input(`leg${legNumber}_drop_address`, sql.NVarChar, leg.drop_address || null);
  request.input(`leg${legNumber}_car_type`, sql.VarChar(20), CAR_TYPES.includes(leg.car_type) ? leg.car_type : null);
  request.input(`leg${legNumber}_departure_datetime`, sql.DateTime, leg.departure_datetime);
  request.input(`leg${legNumber}_arrival_datetime`, sql.DateTime, leg.arrival_datetime || null);
  request.input(`leg${legNumber}_seat_preference`, sql.NVarChar, null);
  request.input(`leg${legNumber}_meal_preference`, sql.NVarChar, null);
  request.input(`leg${legNumber}_class_preference`, sql.NVarChar, null);
  request.input(`leg${legNumber}_frequent_flyer_number`, sql.NVarChar, leg.frequent_flyer_number || null);
  request.input(`leg${legNumber}_age_years`, sql.Int, leg.age_years || null);
  request.input(`leg${legNumber}_booking_name_aadhaar`, sql.NVarChar, leg.booking_name_aadhaar || null);
  request.input(`leg${legNumber}_remarks`, sql.NVarChar, leg.remarks || null);
}

/**
 * POST /api/requests
 * multipart/form-data: a `requestData` field (JSON string of the
 * Step 1-4 payload below) plus files `aadhaar` (mandatory, exactly
 * one) and `attachments` (optional, 0+, includes clipboard-pasted
 * screenshots — the frontend flags each with isPasteScreenshot).
 *
 * payload shape:
 * {
 *   booking_for: 'Self'|'On Behalf Of'|'Visitor',
 *   target_employee_id, visitor_name, visitor_mobile, remarks,
 *   profit_center, request_type: 'Car'|'Train'|'Flight-Domestic',
 *   trip_type: 'One-way'|'Round-trip'|'Multi-city',
 *   legs: [{ from_city, to_city, pickup_address, drop_address,
 *            departure_datetime, arrival_datetime, frequent_flyer_number,
 *            age_years, booking_name_aadhaar, remarks }, ...],
 *   hotel_required, hotel: { arrival_datetime, departure_datetime,
 *            stay_days, stay_nights, remarks },
 *   budget_amount, visa_required, visa_remarks, advance_required,
 *   advance_remarks, passport_required, passport_remarks,
 *   gift_required, gift_remarks, business_justification, isDraft
 * }
 *
 * Note: the conditional per-checkbox remarks (visa/advance/passport/
 * gift) don't have their own DB columns — they're appended to
 * business_justification with labels, to avoid another schema change
 * for what's ultimately free-text context alongside the justification.
 */
const createTravelRequest = async (req, res) => {
  let payload;
  try {
    payload = JSON.parse(req.body?.requestData || '{}');
  } catch (error) {
    return res.status(400).json({ message: 'requestData must be valid JSON.' });
  }

  const aadhaarFile = req.files?.aadhaar?.[0];
  const passportFiles = req.files?.passport || [];
  // The passport copy is stored like any other attachment.
  const extraFiles = [...(req.files?.attachments || []), ...passportFiles];

  try {
    validateAttachmentFiles([...(aadhaarFile ? [aadhaarFile] : []), ...extraFiles]);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }

  const requester_code = req.user?.employeeId;
  if (!requester_code) {
    return res.status(401).json({ message: 'Authenticated user has no linked employee record.' });
  }

  // Travel added to an already approved request: a new request of its own,
  // for the same traveler(s), linked to the original one.
  let addToRootId = null;
  if (payload.add_to_id && !payload.edit_id) {
    try {
      const pool = await connectDB();
      const found = await loadParentForAddition(pool, Number(payload.add_to_id) || 0, requester_code);
      if (found.error) return res.status(found.error.status).json({ message: found.error.message });
      const travelerError = await applyParentTravelers(pool, payload, found.parent);
      if (travelerError) return res.status(400).json({ message: travelerError });
      addToRootId = found.rootId;
    } catch (error) {
      console.error('Failed to load the request travel is added to:', error);
      return res.status(500).json({ message: 'Server error while adding travel to the request.' });
    }
  }

  // Older clients send a single `hotel` object — treat it as a list of one.
  if (!Array.isArray(payload.hotels)) payload.hotels = payload.hotel ? [payload.hotel] : [];
  normalizeHotelOnlyPayload(payload);
  if (!payload.hotel_required) payload.hotels = [];
  payload.car_required = Boolean(payload.car_required) && payload.request_type !== 'Car' && payload.request_type !== 'Hotel';
  payload.cars = payload.car_required && Array.isArray(payload.cars) ? payload.cars : [];

  const validationError = validateBookingPayload(payload, req.user.role);
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }
  // Trip Start / End Date = earliest start / latest end of all services
  // (whatever the browser sent for them is ignored).
  Object.assign(payload, deriveTripDates(payload));

  const { trip_mode, flight_scope } = REQUEST_TYPE_MAP[payload.request_type];

  try {
    const pool = await connectDB();
    // Continuing a draft saved from Book Travel: the same request (same
    // ID) is filled in and submitted / re-saved instead of a new one.
    const draftId = Number(payload.draft_id) || null;
    if (draftId) {
      const owned = await loadOwnedFormDraft(pool, draftId, requester_code);
      if (owned.error) return res.status(owned.error.status).json({ message: owned.error.message });
    }
    // Edit (until the first approval) from the Book Travel form: the same
    // request (same ID) is replaced with what was submitted and goes into
    // the approval workflow again from step 1.
    const editId = draftId ? null : (Number(payload.edit_id) || null);
    let editedFrom = null;
    let editedWasInternational = false;
    if (editId) {
      const owned = await loadOwnedEditableRequest(pool, editId, requester_code, { untilFirstApproval: true });
      if (owned.error) return res.status(owned.error.status).json({ message: owned.error.message });
      editedFrom = owned.travelRequest.status;
      editedWasInternational = owned.travelRequest.flight_scope === 'International';
      payload.isDraft = false;
    }
    const fillId = draftId || editId;
    // Resolve target_employee_code (On Behalf Of) and the approver
    // (the acted-upon employee's Reporting Manager, falling back to Business Head).
    let target_employee_code = null;
    let approverEmployeeId = req.user.userId; // Self / Visitor: approver comes from the creator's own chain

    if (payload.booking_for === 'On Behalf Of') {
      const targetProfile = await getEmployeeProfileById(pool, payload.target_employee_id);
      if (!targetProfile || !targetProfile.is_active) {
        return res.status(400).json({ message: 'Selected employee not found or inactive.' });
      }
      if (targetProfile.role === ROLES.MAIN_ADMIN) {
        return res.status(400).json({ message: 'The Main Admin account cannot travel — pick another employee.' });
      }
      target_employee_code = targetProfile.employee_code;
      approverEmployeeId = targetProfile.id;
    }

    // Group Booking: never routed to the requester's manager alone — the
    // approver is resolved from ALL travelers (senior-most upper person). Everything after
    // this (status, approval chain, HR, vendors) is the same as any
    // other booking; only who sits in approver_user_id differs.
    let approver;
    let groupMembers = [];
    let selectedBusinessHeadId = null;
    if (payload.booking_for === 'Group') {
      const groupResult = await resolveGroupMembersAndApprover(pool, payload, req.user.userId);
      if (groupResult.error) {
        return res.status(400).json({ message: groupResult.error });
      }
      approver = groupResult.approver;
      groupMembers = groupResult.members;
      selectedBusinessHeadId = groupResult.selectedBusinessHeadId;
    } else {
      approver = await resolveApproverForEmployee(pool, approverEmployeeId);
      if (!approver) {
        return res.status(400).json({ message: 'Could not determine an approver (no Reporting Manager or Business Head set) for this employee.' });
      }
    }

    const profitCenterResult = await resolveRequestProfitCenter(pool, {
      bookingFor: payload.booking_for,
      requestedValue: payload.profit_center,
      selfUserId: req.user.userId,
      targetUserId: payload.target_employee_id
    });
    if (profitCenterResult.error) {
      return res.status(400).json({ message: profitCenterResult.error });
    }
    payload.profit_center = profitCenterResult.profitCenter;

    // Train: the traveler's Age comes from their Date of Birth (kept by
    // Main Admin) — it overrides whatever the form sent.
    if (payload.request_type === 'Train' && payload.booking_for !== 'Visitor') {
      const travelerId = payload.booking_for === 'On Behalf Of' ? payload.target_employee_id : req.user.userId;
      const travelerProfile = await getEmployeeProfileById(pool, travelerId);
      if (travelerProfile && travelerProfile.age_years !== null && travelerProfile.age_years !== undefined) {
        payload.legs = (payload.legs || []).map((leg) => ({ ...leg, age_years: travelerProfile.age_years }));
      }
    }

    // Aadhaar is mandatory, but doesn't have to be a fresh upload every
    // time: if none was attached to this submission, fall back to the
    // traveler's saved "Aadhaar" document from My Profile > Saved
    // Travel Preferences (see utils/savedDocuments.js) — auto-fetched
    // instead of requiring re-upload. Only actually used when the
    // frontend explicitly signals `use_saved_aadhaar` (it only does
    // that once it's confirmed a saved copy exists).
    // Aadhaar copy is mandatory ONLY for Flight bookings (Domestic and
    // International) — Car / Train don't need it. Drafts may be saved
    // without it; it's enforced when the request is actually submitted.
    const aadhaarRequired = AADHAAR_REQUIRED_TYPES.includes(payload.request_type);
    let savedAadhaar = null;
    if (!aadhaarFile && payload.use_saved_aadhaar && aadhaarRequired) {
      savedAadhaar = await getSavedDocumentForAttach(pool, approverEmployeeId, 'Aadhaar');
    }
    let aadhaarOnFile = false;
    // Edited request, or a draft whose Aadhaar was saved with it.
    if (fillId && aadhaarRequired && !aadhaarFile && !savedAadhaar) {
      aadhaarOnFile = (await pool.request().input('id', sql.Int, fillId)
        .query("SELECT COUNT(*) AS c FROM tbl_attachments WHERE request_id = @id AND file_type = 'Aadhaar'")).recordset[0]?.c > 0;
    }
    // International flight: a passport copy is mandatory on submission
    // (a request that already was international carries the one sent then).
    // A draft may already carry the passport copy (saved with the draft).
    const draftHasPassport = draftId && passportFiles.length === 0
      ? (await listDraftFiles(pool, draftId)).some((f) => f.kind === 'passport')
      : false;
    if (payload.request_type === 'Flight-International' && !payload.isDraft && !editedWasInternational && passportFiles.length === 0 && !draftHasPassport) {
      return res.status(400).json({ message: 'Passport Copy is mandatory for international flight bookings — attach it.' });
    }
    if (aadhaarRequired && !payload.isDraft && !aadhaarFile && !savedAadhaar && !aadhaarOnFile) {
      return res.status(400).json({
        message: 'Aadhaar Card copy is mandatory for flight bookings — upload one, or save one to your profile first.'
      });
    }

    // Policy check: skipped for Visitor bookings (no employee grade to
    // check against). policy_deviation only FLAGS the request (badge /
    // warning for the approvers). It does not change who approves: the
    // request follows its type's dynamic Approval workflow, and the
    // booking above / outside policy goes through the Policy Deviation
    // workflow set by the Main Admin (utils/approvalWorkflow.js).
    let policyDeviation = false;
    if (payload.booking_for === 'Group') {
      // HIGHEST GRADE RULE: the highest-grade traveler's policy applies to
      // the whole group; the budget is for everyone, so the cap is that
      // grade's per-person cap x travelers.
      const grade = await getGroupPolicyGrade(pool, [approverEmployeeId, ...groupMembers.map((m) => m.employee_id)]);
      const { isDeviation } = await validatePolicy(pool, grade, payload.request_type, payload.budget_amount || 0, 1 + groupMembers.length);
      policyDeviation = isDeviation;
    } else if (payload.booking_for !== 'Visitor') {
      const travelerProfile = await getEmployeeProfileById(pool, approverEmployeeId);
      const { isDeviation } = await validatePolicy(pool, travelerProfile?.grade, payload.request_type, payload.budget_amount || 0);
      policyDeviation = isDeviation;
    }

    const isDraft = Boolean(payload.isDraft);
    const initialStatus = isDraft ? 'Draft' : 'Pending Manager';

    // Fold the conditional per-checkbox remarks into the justification
    // text (see note in the function doc comment above).
    const extraNotes = [
      payload.visa_required && payload.visa_remarks ? `Visa: ${payload.visa_remarks}` : null,
      payload.advance_required && payload.advance_remarks ? `Advance: ${payload.advance_remarks}` : null,
      payload.passport_required && payload.passport_remarks ? `Passport: ${payload.passport_remarks}` : null,
      payload.gift_required && payload.gift_remarks ? `Gift: ${payload.gift_remarks}` : null
    ].filter(Boolean);
    const justificationText = (payload.business_justification || '').trim();
    const businessJustification = [justificationText, extraNotes.join('\n')].filter(Boolean).join('\n\n') || null;

    const firstLeg = headerLegOf(payload);
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      // Checked again, now locked: an approver may have decided while the
      // requester was still typing.
      if (editId) {
        const now = (await new sql.Request(transaction).input('id', sql.Int, editId)
          .query('SELECT status FROM tbl_travel_requests WITH (UPDLOCK, HOLDLOCK) WHERE request_id = @id')).recordset[0];
        if (!now || !(await canEditWholeRequest(() => new sql.Request(transaction), editId, now.status, { lock: true }))) {
          const locked = new Error(EDIT_LOCKED_MESSAGE);
          locked.statusCode = 409;
          throw locked;
        }
        editedFrom = now.status;
      }

      const insertRequest = new sql.Request(transaction);
      insertRequest.input('booking_for', sql.NVarChar, payload.booking_for);
      insertRequest.input('requester_code', sql.NVarChar, requester_code);
      insertRequest.input('target_employee_code', sql.NVarChar, target_employee_code);
      insertRequest.input('visitor_name', sql.NVarChar, payload.visitor_name || null);
      insertRequest.input('visitor_mobile', sql.NVarChar, payload.visitor_mobile || null);
      insertRequest.input('trip_mode', sql.NVarChar, trip_mode);
      insertRequest.input('flight_scope', sql.NVarChar, flight_scope);
      // Car bookings: 1 car = One-way, several cars = Multi-city.
      insertRequest.input('trip_type', sql.NVarChar, payload.request_type === 'Car' ? (payload.legs.length > 1 ? 'Multi-city' : 'One-way') : payload.trip_type);
      insertRequest.input('from_city', sql.NVarChar, firstLeg.from_city);
      insertRequest.input('to_city', sql.NVarChar, firstLeg.to_city);
      insertRequest.input('departure_datetime', sql.DateTime, firstLeg.departure_datetime);
      insertRequest.input('arrival_datetime', sql.DateTime, firstLeg.arrival_datetime || firstLeg.departure_datetime);
      insertRequest.input('trip_start_date', sql.Date, toDateOnly(payload.trip_start_date));
      insertRequest.input('trip_end_date', sql.Date, toDateOnly(payload.trip_end_date));
      insertRequest.input('car_required', sql.Bit, payload.car_required ? 1 : 0);
      insertRequest.input('profit_center', sql.NVarChar, payload.profit_center);
      // Seat / Meal / Class preferences are no longer collected.
      insertRequest.input('seat_preference', sql.NVarChar, null);
      insertRequest.input('meal_preference', sql.NVarChar, null);
      insertRequest.input('class_preference', sql.NVarChar, null);
      insertRequest.input('frequent_flyer_number', sql.NVarChar, firstLeg.frequent_flyer_number || null);
      insertRequest.input('train_age', sql.Int, firstLeg.age_years || null);
      insertRequest.input('booking_name_aadhaar', sql.NVarChar, firstLeg.booking_name_aadhaar || null);
      insertRequest.input('budget_amount', sql.Decimal(10, 2), payload.budget_amount || null);
      insertRequest.input('visa_required', sql.Bit, payload.visa_required ? 1 : 0);
      insertRequest.input('advance_required', sql.Bit, payload.advance_required ? 1 : 0);
      insertRequest.input('passport_required', sql.Bit, payload.passport_required ? 1 : 0);
      insertRequest.input('hotel_required', sql.Bit, payload.hotel_required ? 1 : 0);
      insertRequest.input('gift_required', sql.Bit, payload.gift_required ? 1 : 0);
      insertRequest.input('business_justification', sql.NVarChar(sql.MAX), businessJustification);
      insertRequest.input('remarks', sql.NVarChar, payload.remarks || null);
      insertRequest.input('travel_purpose', sql.NVarChar(1000), String(payload.travel_purpose || '').trim().slice(0, 1000) || null);
      insertRequest.input('approver_user_id', sql.Int, approver.userId);
      insertRequest.input('group_approver_user_id', sql.Int, payload.booking_for === 'Group' ? approver.userId : null);
      insertRequest.input('selected_business_head_id', sql.Int, selectedBusinessHeadId);
      insertRequest.input('policy_deviation', sql.Bit, policyDeviation ? 1 : 0);
      insertRequest.input('special_requirement', sql.NVarChar, payload.special_requirement || null);
      // Special Requirement Amount only applies to international flights.
      insertRequest.input('special_requirement_amount', sql.Decimal(10, 2),
        payload.request_type === 'Flight-International' ? (payload.special_requirement_amount || null) : null);
      insertRequest.input('status', sql.NVarChar, initialStatus);

      let requestId;
      if (fillId) {
        // The draft's / edited request's old rows are replaced by what was submitted.
        insertRequest.input('draftId', sql.Int, fillId);
        await insertRequest.query(`
          DELETE FROM tbl_travel_request_journey WHERE request_id = @draftId;
          DELETE FROM tbl_travel_request_hotel WHERE request_id = @draftId;
          DELETE FROM tbl_travel_request_cars WHERE request_id = @draftId;
          DELETE FROM tbl_travel_request_members WHERE request_id = @draftId;
          UPDATE tbl_travel_requests SET
            booking_for = @booking_for, target_employee_code = @target_employee_code, visitor_name = @visitor_name, visitor_mobile = @visitor_mobile,
            trip_mode = @trip_mode, flight_scope = @flight_scope, trip_type = @trip_type, from_city = @from_city, to_city = @to_city,
            departure_datetime = @departure_datetime, arrival_datetime = @arrival_datetime,
            profit_center = @profit_center, seat_preference = @seat_preference, meal_preference = @meal_preference, class_preference = @class_preference,
            frequent_flyer_number = @frequent_flyer_number, train_age = @train_age, booking_name_aadhaar = @booking_name_aadhaar, budget_amount = @budget_amount,
            visa_required = @visa_required, advance_required = @advance_required, passport_required = @passport_required,
            hotel_required = @hotel_required, gift_required = @gift_required,
            business_justification = @business_justification, remarks = @remarks, travel_purpose = @travel_purpose, approver_user_id = @approver_user_id,
            group_approver_user_id = @group_approver_user_id, selected_business_head_id = @selected_business_head_id, policy_deviation = @policy_deviation,
            special_requirement = @special_requirement, special_requirement_amount = @special_requirement_amount, status = @status,
            trip_start_date = @trip_start_date, trip_end_date = @trip_end_date, car_required = @car_required,
            draft_form = NULL
          WHERE request_id = @draftId AND status IN ('Draft', 'Needs More Info'${editId ? ", 'Pending Manager', 'Pending HR'" : ''})
        `);
        requestId = fillId;
      } else {
        const insertResult = await insertRequest.query(`
          INSERT INTO tbl_travel_requests (
            booking_for, requester_code, target_employee_code, visitor_name, visitor_mobile,
            trip_mode, flight_scope, trip_type, from_city, to_city, departure_datetime, arrival_datetime,
            profit_center, seat_preference, meal_preference, class_preference,
            frequent_flyer_number, train_age, booking_name_aadhaar, budget_amount,
            visa_required, advance_required, passport_required, hotel_required, gift_required,
            business_justification, remarks, travel_purpose, approver_user_id, group_approver_user_id, selected_business_head_id, policy_deviation,
            special_requirement, special_requirement_amount, status,
            trip_start_date, trip_end_date, car_required
          )
          OUTPUT INSERTED.request_id
          VALUES (
            @booking_for, @requester_code, @target_employee_code, @visitor_name, @visitor_mobile,
            @trip_mode, @flight_scope, @trip_type, @from_city, @to_city, @departure_datetime, @arrival_datetime,
            @profit_center, @seat_preference, @meal_preference, @class_preference,
            @frequent_flyer_number, @train_age, @booking_name_aadhaar, @budget_amount,
            @visa_required, @advance_required, @passport_required, @hotel_required, @gift_required,
            @business_justification, @remarks, @travel_purpose, @approver_user_id, @group_approver_user_id, @selected_business_head_id, @policy_deviation,
            @special_requirement, @special_requirement_amount, @status,
            @trip_start_date, @trip_end_date, @car_required
          )
        `);
        requestId = insertResult.recordset[0].request_id;
      }

      if (addToRootId) {
        await new sql.Request(transaction).input('id', sql.Int, requestId).input('parentId', sql.Int, addToRootId)
          .query('UPDATE tbl_travel_requests SET parent_request_id = @parentId WHERE request_id = @id');
      }

      // Journey legs.
      for (let i = 0; i < payload.legs.length; i += 1) {
        const legRequest = new sql.Request(transaction);
        legRequest.input('requestId', sql.Int, requestId);
        legRequest.input('legNumber', sql.Int, i + 1);
        bindLeg(legRequest, payload.legs[i], i + 1);

        // eslint-disable-next-line no-await-in-loop
        await legRequest.query(`
          INSERT INTO tbl_travel_request_journey (
            request_id, leg_number, from_city, to_city, pickup_address, drop_address, car_type,
            departure_datetime, arrival_datetime, seat_preference, meal_preference,
            class_preference, frequent_flyer_number, age_years, booking_name_aadhaar, remarks
          )
          VALUES (
            @requestId, @legNumber,
            @leg${i + 1}_from_city, @leg${i + 1}_to_city, @leg${i + 1}_pickup_address, @leg${i + 1}_drop_address, @leg${i + 1}_car_type,
            @leg${i + 1}_departure_datetime, @leg${i + 1}_arrival_datetime, @leg${i + 1}_seat_preference,
            @leg${i + 1}_meal_preference, @leg${i + 1}_class_preference, @leg${i + 1}_frequent_flyer_number,
            @leg${i + 1}_age_years, @leg${i + 1}_booking_name_aadhaar, @leg${i + 1}_remarks
          )
        `);
      }

      // Group Booking companions.
      for (let i = 0; i < groupMembers.length; i += 1) {
        const member = groupMembers[i];
        const memberRequest = new sql.Request(transaction);
        memberRequest.input('requestId', sql.Int, requestId);
        memberRequest.input('memberNumber', sql.Int, i + 1);
        memberRequest.input('memberType', sql.VarChar, member.member_type);
        memberRequest.input('employeeId', sql.Int, member.employee_id);
        memberRequest.input('employeeCode', sql.VarChar, member.employee_code);
        memberRequest.input('memberName', sql.NVarChar, member.member_name);
        memberRequest.input('mobileNumber', sql.VarChar, member.mobile_number);
        memberRequest.input('ageYears', sql.Int, member.age_years);
        memberRequest.input('bookingNameAadhaar', sql.NVarChar, member.booking_name_aadhaar);
        memberRequest.input('frequentFlyerNumber', sql.VarChar, member.frequent_flyer_number);
        memberRequest.input('passportNumber', sql.VarChar, member.passport_number);
        memberRequest.input('remarks', sql.NVarChar, member.remarks);
        // eslint-disable-next-line no-await-in-loop
        await memberRequest.query(`
          INSERT INTO tbl_travel_request_members (
            request_id, member_number, member_type, employee_id, employee_code, member_name,
            mobile_number, age_years, booking_name_aadhaar, frequent_flyer_number, passport_number, remarks
          )
          VALUES (
            @requestId, @memberNumber, @memberType, @employeeId, @employeeCode, @memberName,
            @mobileNumber, @ageYears, @bookingNameAadhaar, @frequentFlyerNumber, @passportNumber, @remarks
          )
        `);
      }

      // Hotels (one or more — several are allowed on Round Trip /
      // Multi-city trips).
      for (let i = 0; i < payload.hotels.length; i += 1) {
        const hotel = payload.hotels[i];
        const hotelRequest = new sql.Request(transaction);
        hotelRequest.input('requestId', sql.Int, requestId);
        hotelRequest.input('hotelNumber', sql.Int, i + 1);
        hotelRequest.input('city', sql.NVarChar, hotel.city || null);
        hotelRequest.input('arrival_datetime', sql.DateTime, hotel.arrival_datetime);
        hotelRequest.input('departure_datetime', sql.DateTime, hotel.departure_datetime);
        hotelRequest.input('stay_days', sql.Int, hotel.stay_days ?? null);
        hotelRequest.input('stay_nights', sql.Int, hotel.stay_nights ?? null);
        hotelRequest.input('remarks', sql.NVarChar, hotel.remarks || null);
        // eslint-disable-next-line no-await-in-loop
        await hotelRequest.query(`
          INSERT INTO tbl_travel_request_hotel (request_id, hotel_number, city, arrival_datetime, departure_datetime, stay_days, stay_nights, remarks)
          VALUES (@requestId, @hotelNumber, @city, @arrival_datetime, @departure_datetime, @stay_days, @stay_nights, @remarks)
        `);
      }

      // Cars added on top of a Train / Flight booking.
      for (let i = 0; i < payload.cars.length; i += 1) {
        const car = payload.cars[i];
        const carRequest = new sql.Request(transaction);
        carRequest.input('requestId', sql.Int, requestId);
        carRequest.input('carNumber', sql.Int, i + 1);
        carRequest.input('city', sql.NVarChar, car.city || null);
        carRequest.input('pickupAddress', sql.NVarChar, car.pickup_address);
        carRequest.input('dropAddress', sql.NVarChar, car.drop_address);
        carRequest.input('pickupDatetime', sql.DateTime, car.pickup_datetime);
        carRequest.input('dropDatetime', sql.DateTime, car.drop_datetime || null);
        carRequest.input('remarks', sql.NVarChar, car.remarks || null);
        carRequest.input('carType', sql.VarChar(20), CAR_TYPES.includes(car.car_type) ? car.car_type : null);
        // eslint-disable-next-line no-await-in-loop
        await carRequest.query(`
          INSERT INTO tbl_travel_request_cars (request_id, car_number, car_type, city, pickup_address, drop_address, pickup_datetime, drop_datetime, remarks)
          VALUES (@requestId, @carNumber, @carType, @city, @pickupAddress, @dropAddress, @pickupDatetime, @dropDatetime, @remarks)
        `);
      }

      // Only an actual submission (isDraft === false) notifies anyone: the
      // approver of the first dynamic workflow step, after commit
      // (startApprovalWorkflow, below). No separate Business Head message.

      // Attachments: written to disk BEFORE commit so a disk failure
      // still rolls back the DB rows (keeps the two in sync).
      const fileEntries = [
        ...(aadhaarFile ? [{ file: aadhaarFile, fileType: 'Aadhaar', isPasteScreenshot: false }] : []),
        ...extraFiles.map((file) => ({ file, fileType: 'Other', isPasteScreenshot: file.originalname?.startsWith('pasted-') }))
      ];
      const writtenFiles = await writeAttachmentFilesToDisk(requestId, fileEntries);
      // Saved Aadhaar (no fresh upload this time): reference the
      // existing file already on disk under uploads/employee-documents
      // rather than copying its bytes — same tbl_attachments row shape
      // as a freshly-uploaded one, just pointing at the saved path.
      if (savedAadhaar) {
        writtenFiles.push({
          filePath: savedAadhaar.file_path,
          originalName: savedAadhaar.original_name,
          mimeType: savedAadhaar.mime_type,
          fileSizeBytes: savedAadhaar.file_size_bytes,
          fileType: 'Aadhaar',
          isPasteScreenshot: false
        });
      }
      // A new Aadhaar replaces the one saved with the draft.
      if (draftId && (aadhaarFile || savedAadhaar)) {
        await new sql.Request(transaction).input('id', sql.Int, requestId)
          .query("DELETE FROM tbl_attachments WHERE request_id = @id AND file_type = 'Aadhaar'");
      }
      await insertAttachmentRows(transaction, requestId, req.user.userId, writtenFiles);

      await transaction.commit();

      // Audit log + the actual email send both happen AFTER commit —
      // no point emailing about, or permanently logging, a request
      // that might have been rolled back.
      await writeAuditLog({
        requestId,
        userId: req.user.userId,
        action: editId ? 'Updated' : draftId && isDraft ? 'DraftSaved' : policyDeviation ? 'CreatedWithPolicyDeviation' : 'Created',
        oldValue: editId ? `status=${editedFrom}` : undefined,
        newValue: `status=${initialStatus}`
      });

      if (addToRootId && !isDraft) {
        await writeAuditLog({
          requestId: addToRootId,
          userId: req.user.userId,
          action: 'TravelAdded',
          newValue: `${serviceLabel(payload.request_type)} — request #${requestId}`
        });
      }

      let firstStep = null;
      if (!isDraft) {
        // Edited before anyone approved: every service starts again (what
        // the approvers were asked to approve has changed).
        const restartAll = editId && !isEditableStatus(editedFrom);
        firstStep = await startWorkflowSafely(pool, requestId, restartAll ? { services: REQUEST_TYPES } : {});
      }

      return res.status(201).json({
        message: isDraft
          ? 'Saved as draft.'
          : editId
            ? 'Travel request updated and submitted for approval again.'
          : addToRootId
            ? `Travel added to request #${addToRootId}. It goes through its own approval.${policyDeviation ? ' It is outside your travel policy, so it follows the policy deviation approval set for this request type.' : ''}`
          : policyDeviation
            ? 'Travel request submitted successfully. It is outside your travel policy, so it follows the policy deviation approval set for this request type.'
            : 'Travel request submitted successfully.',
        requestId,
        policyDeviation,
        approver: firstStep && !firstStep.done
          ? { name: firstStep.approverName, level: firstStep.level }
          : { name: approver.name, level: approver.level }
      });
    } catch (transactionError) {
      await transaction.rollback();
      throw transactionError;
    }
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ message: error.message });
    console.error('Travel request creation failed:', error);
    return res.status(500).json({ message: error.message || 'Server error while creating travel request.' });
  }
};

/**
 * Puts a just-submitted request on its type's Approval workflow (see
 * utils/approvalWorkflow.js). The request is already saved, so a failure
 * here is logged rather than failing the submission — it then simply
 * stays with the approver_user_id it was created with.
 */
async function startWorkflowSafely(pool, requestId, options = {}) {
  try {
    return await startApprovalWorkflow(pool, Number(requestId), options);
  } catch (error) {
    console.error(`Failed to start the approval workflow for request #${requestId}:`, error);
    return null;
  }
}

/** A Draft of this employee (any Draft: form-draft or older full draft). */
async function loadOwnedFormDraft(pool, id, employeeId) {
  const r = await pool.request().input('id', sql.Int, id)
    .query('SELECT request_id, requester_code, status, draft_form FROM tbl_travel_requests WHERE request_id = @id');
  const row = r.recordset[0];
  if (!row) return { error: { status: 404, message: 'Draft not found — it may have been deleted.' } };
  if (row.requester_code !== employeeId) return { error: { status: 403, message: 'Only the creator of this draft may change it.' } };
  if (row.status !== 'Draft') return { error: { status: 409, message: `This request is no longer a draft (status: "${row.status}").` } };
  return { row };
}

const MAX_DRAFT_FORM_CHARS = 500000;
const cutText = (v, max) => {
  const t = v === undefined || v === null ? '' : String(v).trim();
  return t ? t.slice(0, max) : null;
};
const validDateOrNull = (v) => {
  if (!v) return null;
  // Passed on as text, exactly like a submitted journey (bindLeg).
  return Number.isNaN(new Date(v).getTime()) ? null : String(v);
};

/**
 * PUT /api/requests/draft-form   (JSON)
 * Body: { draftId?, step, form }  — `form` is the Book Travel form state.
 * Saves a Draft at ANY step, even with details missing: the whole form
 * goes into draft_form (restored as-is when the draft is opened again);
 * the header columns get whatever is already filled in, so the draft
 * shows sensibly in My Requests. Nothing is validated and nobody is
 * notified — everything is checked when the draft is submitted.
 * Also used by the page's auto-save when the user leaves / refreshes.
 */
const saveFormDraft = async (req, res) => {
  const requesterCode = req.user?.employeeId;
  if (!requesterCode) return res.status(401).json({ message: 'Authenticated user has no linked employee record.' });
  const { draftId, step, form } = req.body || {};
  if (!form || typeof form !== 'object') return res.status(400).json({ message: 'Nothing to save.' });
  const json = JSON.stringify({ step: Number(step) || 1, form, savedAt: new Date().toISOString() });
  if (json.length > MAX_DRAFT_FORM_CHARS) return res.status(400).json({ message: 'This draft is too large to save.' });

  try {
    const pool = await connectDB();
    if (draftId) {
      const owned = await loadOwnedFormDraft(pool, Number(draftId), requesterCode);
      if (owned.error) return res.status(owned.error.status).json({ message: owned.error.message });
    }

    const bookingFor = ['Self', 'On Behalf Of', 'Visitor', 'Group'].includes(form.booking_for) ? form.booking_for : 'Self';
    const type = REQUEST_TYPE_MAP[form.request_type] ? form.request_type : 'Car';
    const { trip_mode, flight_scope } = REQUEST_TYPE_MAP[type];
    const legs = type === 'Hotel' ? [] : (Array.isArray(form.legs) ? form.legs : []);
    let first = type === 'Hotel'
      ? headerLegOf({ request_type: 'Hotel', hotels: Array.isArray(form.hotels) ? form.hotels : [] })
      : (legs[0] || {});
    // The route is kept on the draft only once the first journey / car
    // has a start date & time — until then My Requests shows no cities
    // (a car also starts pre-filled as Vadodara -> Halol, which the user
    // may never have chosen). The full form stays in draft_form.
    if (!validDateOrNull(first.departure_datetime)) {
      first = { ...first, from_city: null, to_city: null };
    }
    const tripType = type === 'Car'
      ? (legs.length > 1 ? 'Multi-city' : 'One-way')
      : (['One-way', 'Round-trip', 'Multi-city'].includes(form.trip_type) ? form.trip_type : 'One-way');
    let targetCode = null;
    if (bookingFor === 'On Behalf Of' && form.target_employee_id) {
      const t = await getEmployeeProfileById(pool, form.target_employee_id);
      targetCode = t?.employee_code || null;
    }
    let dates = {};
    try {
      dates = deriveTripDates({
        ...form,
        legs,
        hotel_required: form.hotel_required || type === 'Hotel',
        hotels: (form.hotel_required || type === 'Hotel') && Array.isArray(form.hotels) ? form.hotels : [],
        cars: form.car_required && type !== 'Hotel' && Array.isArray(form.cars) ? form.cars : []
      }) || {};
    } catch (e) { dates = {}; }

    // One transaction + an app lock per (employee, client_key): two saves
    // arriving at the same moment (e.g. both sent while the page reloads)
    // queue up, so the second one finds the draft the first one made.
    const tx = new sql.Transaction(pool);
    await tx.begin();
    let id = Number(draftId) || null;
    try {
    const r = new sql.Request(tx)
      .input('id', sql.Int, Number(draftId) || null)
      .input('booking_for', sql.NVarChar, bookingFor)
      .input('requester_code', sql.NVarChar, requesterCode)
      .input('target_employee_code', sql.NVarChar, targetCode)
      .input('visitor_name', sql.NVarChar, bookingFor === 'Visitor' ? cutText(form.visitor_name, 150) : null)
      .input('visitor_mobile', sql.NVarChar, bookingFor === 'Visitor' ? cutText(form.visitor_mobile, 20) : null)
      .input('trip_mode', sql.NVarChar, trip_mode)
      .input('flight_scope', sql.NVarChar, flight_scope)
      .input('trip_type', sql.NVarChar, tripType)
      .input('from_city', sql.VarChar, cutText(first.from_city, 100))
      .input('to_city', sql.VarChar, cutText(first.to_city, 100))
      .input('departure_datetime', sql.DateTime, validDateOrNull(first.departure_datetime))
      .input('arrival_datetime', sql.DateTime, validDateOrNull(first.arrival_datetime))
      .input('trip_start_date', sql.Date, toDateOnly(dates.trip_start_date))
      .input('trip_end_date', sql.Date, toDateOnly(dates.trip_end_date))
      .input('profit_center', sql.VarChar, cutText(form.profit_center, 100))
      .input('hotel_required', sql.Bit, form.hotel_required || type === 'Hotel' ? 1 : 0)
      .input('car_required', sql.Bit, form.car_required && type !== 'Car' && type !== 'Hotel' ? 1 : 0)
      .input('remarks', sql.NVarChar, cutText(form.remarks, 500))
      .input('business_justification', sql.NVarChar(sql.MAX), cutText(form.business_justification, 4000))
      .input('travel_purpose', sql.NVarChar(1000), cutText(form.travel_purpose, 1000))
      .input('draft_form', sql.NVarChar(sql.MAX), json);

    // A save sent while the page was closing never got its ID back; the
    // form's client_key finds that draft again instead of making a copy.
    const clientKey = /^[A-Za-z0-9-]{8,64}$/.test(String(form.client_key || '')) ? form.client_key : null;
    if (!id && clientKey) {
      await new sql.Request(tx).input('res', sql.NVarChar, `td-draft:${requesterCode}:${clientKey}`)
        .query("EXEC sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 15000");
      const again = await new sql.Request(tx).input('code', sql.NVarChar, requesterCode)
        .input('key', sql.NVarChar, `%"client_key":"${clientKey}"%`)
        .query("SELECT TOP 1 request_id FROM tbl_travel_requests WHERE requester_code = @code AND status = 'Draft' AND draft_form LIKE @key ORDER BY request_id DESC");
      id = again.recordset[0]?.request_id || null;
    }
    if (id) {
      await r.input('existingId', sql.Int, id).query(`
        UPDATE tbl_travel_requests SET booking_for = @booking_for, target_employee_code = @target_employee_code,
          visitor_name = @visitor_name, visitor_mobile = @visitor_mobile, trip_mode = @trip_mode, flight_scope = @flight_scope,
          trip_type = @trip_type, from_city = @from_city, to_city = @to_city, departure_datetime = @departure_datetime,
          arrival_datetime = @arrival_datetime, trip_start_date = @trip_start_date, trip_end_date = @trip_end_date,
          profit_center = @profit_center, hotel_required = @hotel_required, car_required = @car_required,
          remarks = @remarks, business_justification = @business_justification, travel_purpose = @travel_purpose, draft_form = @draft_form
        WHERE request_id = @existingId AND status = 'Draft' AND requester_code = @requester_code
      `);
    } else {
      const ins = await r.query(`
        INSERT INTO tbl_travel_requests (booking_for, requester_code, target_employee_code, visitor_name, visitor_mobile,
          trip_mode, flight_scope, trip_type, from_city, to_city, departure_datetime, arrival_datetime, trip_start_date, trip_end_date,
          profit_center, hotel_required, car_required, remarks, business_justification, travel_purpose, status, draft_form)
        OUTPUT INSERTED.request_id
        VALUES (@booking_for, @requester_code, @target_employee_code, @visitor_name, @visitor_mobile,
          @trip_mode, @flight_scope, @trip_type, @from_city, @to_city, @departure_datetime, @arrival_datetime, @trip_start_date, @trip_end_date,
          @profit_center, @hotel_required, @car_required, @remarks, @business_justification, @travel_purpose, 'Draft', @draft_form)
      `);
      id = ins.recordset[0].request_id;
      await writeAuditLog({ requestId: id, userId: req.user.userId, action: 'Created', newValue: 'status=Draft (saved from Book Travel)' }, tx);
    }
    await tx.commit();
    } catch (txError) {
      await tx.rollback().catch(() => {});
      throw txError;
    }
    return res.status(200).json({ message: `Saved as draft #${id}.`, requestId: id, savedAt: new Date().toISOString() });
  } catch (error) {
    console.error('Failed to save draft:', error);
    return res.status(500).json({ message: 'Server error while saving the draft.' });
  }
};

/**
 * GET /api/requests/:id/draft-form
 * The Book Travel form saved with a draft, to continue where it was left.
 */
/**
 * Files attached to a Book Travel draft (tbl_attachments rows on the
 * draft request). kind: 'aadhaar' | 'passport' | 'extra' — a passport
 * copy is an 'Other' attachment whose stored name carries "-passport__".
 */
const draftFileKind = (row) => {
  if (row.file_type === 'Aadhaar') return 'aadhaar';
  return /[\/]\d+-passport__[^\/]*$/.test(row.file_path || '') ? 'passport' : 'extra';
};

async function listDraftFiles(pool, requestId) {
  const rows = (await pool.request().input('id', sql.Int, requestId).query(`
    SELECT attachment_id, file_type, file_path, original_name, mime_type, file_size_bytes, uploaded_at
    FROM tbl_attachments WHERE request_id = @id AND visa_req_id IS NULL ORDER BY attachment_id
  `)).recordset;
  return rows.map((r) => ({
    attachment_id: r.attachment_id,
    kind: draftFileKind(r),
    original_name: r.original_name,
    mime_type: r.mime_type,
    file_size_bytes: r.file_size_bytes,
    uploaded_at: r.uploaded_at
  }));
}

async function removeAttachmentRows(pool, requestId, whereSql, inputs = {}) {
  const q = pool.request().input('id', sql.Int, requestId);
  Object.entries(inputs).forEach(([k, v]) => q.input(k, sql.Int, v));
  const rows = (await q.query(`
    DELETE FROM tbl_attachments OUTPUT deleted.file_path
    WHERE request_id = @id AND ${whereSql}
  `)).recordset;
  // Saved-document Aadhaar rows point at uploads/employee-documents —
  // only files under this request's own folder are removed from disk.
  const own = path.join('uploads', 'requests', String(requestId)) + path.sep;
  await Promise.all(rows
    .filter((r) => r.file_path && path.normalize(r.file_path).startsWith(own))
    .map((r) => fs.promises.unlink(path.join(__dirname, '..', r.file_path)).catch(() => {})));
}

/**
 * POST /api/requests/:id/draft-files   (multipart: aadhaar, attachments, passport)
 * Keeps the files picked on Book Travel with the draft, so they are
 * still there when the draft is continued and are part of the request
 * when it is submitted. A new Aadhaar replaces the draft's old one.
 */
const uploadDraftFiles = async (req, res) => {
  const aadhaarFile = req.files?.aadhaar?.[0];
  const extraFiles = req.files?.attachments || [];
  const passportFiles = req.files?.passport || [];
  const all = [...(aadhaarFile ? [aadhaarFile] : []), ...extraFiles, ...passportFiles];
  if (all.length === 0) return res.status(400).json({ message: 'No file to save.' });
  try {
    validateAttachmentFiles(all);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
  try {
    const pool = await connectDB();
    const id = Number(req.params.id);
    const owned = await loadOwnedFormDraft(pool, id, req.user.employeeId);
    if (owned.error) return res.status(owned.error.status).json({ message: owned.error.message });

    const written = await writeAttachmentFilesToDisk(id, [
      ...(aadhaarFile ? [{ file: aadhaarFile, fileType: 'Aadhaar', isPasteScreenshot: false }] : []),
      ...extraFiles.map((file) => ({ file, fileType: 'Other', isPasteScreenshot: file.originalname?.startsWith('pasted-') })),
      ...passportFiles.map((file) => ({ file, fileType: 'Other', isPasteScreenshot: false, tag: 'passport' }))
    ]);
    if (aadhaarFile) await removeAttachmentRows(pool, id, "file_type = 'Aadhaar'");
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await insertAttachmentRows(tx, id, req.user.userId, written);
      await tx.commit();
    } catch (error) {
      await tx.rollback();
      throw error;
    }
    return res.status(200).json({ files: await listDraftFiles(pool, id) });
  } catch (error) {
    console.error('Failed to save draft files:', error);
    return res.status(500).json({ message: 'Server error while saving the files.' });
  }
};

/** DELETE /api/requests/:id/draft-files/:attachmentId — remove one file from a draft. */
const deleteDraftFile = async (req, res) => {
  try {
    const pool = await connectDB();
    const id = Number(req.params.id);
    const owned = await loadOwnedFormDraft(pool, id, req.user.employeeId);
    if (owned.error) return res.status(owned.error.status).json({ message: owned.error.message });
    await removeAttachmentRows(pool, id, 'attachment_id = @attachmentId', { attachmentId: Number(req.params.attachmentId) || 0 });
    return res.status(200).json({ files: await listDraftFiles(pool, id) });
  } catch (error) {
    console.error('Failed to remove draft file:', error);
    return res.status(500).json({ message: 'Server error while removing the file.' });
  }
};

const getFormDraft = async (req, res) => {
  try {
    const pool = await connectDB();
    const owned = await loadOwnedFormDraft(pool, Number(req.params.id), req.user.employeeId);
    if (owned.error) return res.status(owned.error.status).json({ message: owned.error.message });
    if (!owned.row.draft_form) {
      return res.status(404).json({ message: 'This draft was not saved from Book Travel — open it with Edit instead.' });
    }
    const saved = JSON.parse(owned.row.draft_form);
    const files = await listDraftFiles(pool, owned.row.request_id);
    return res.status(200).json({ requestId: owned.row.request_id, step: saved.step || 1, form: saved.form || {}, savedAt: saved.savedAt || null, files });
  } catch (error) {
    console.error('Failed to load draft:', error);
    return res.status(500).json({ message: 'Server error while loading the draft.' });
  }
};

const EDIT_LOCKED_MESSAGE = 'This request has already been approved (or is being booked), so its details can no longer be changed. Open Edit again to add new travel to it.';

/**
 * Draft / Needs More Info only; `untilFirstApproval` (Book Travel edit)
 * also allows a submitted request nobody has decided on yet.
 */
async function loadOwnedEditableRequest(pool, id, employeeId, { untilFirstApproval = false } = {}) {
  const request = pool.request();
  request.input('id', sql.Int, id);
  const result = await request.query('SELECT request_id, requester_code, status, flight_scope FROM tbl_travel_requests WHERE request_id = @id');

  if (result.recordset.length === 0) {
    return { error: { status: 404, message: 'Travel request not found.' } };
  }

  const travelRequest = result.recordset[0];

  if (travelRequest.requester_code !== employeeId) {
    return { error: { status: 403, message: 'Only the creator of this request may modify it.' } };
  }

  if (untilFirstApproval) {
    if (!(await canEditWholeRequest(() => pool.request(), Number(id), travelRequest.status))) {
      return { error: { status: 409, message: EDIT_LOCKED_MESSAGE } };
    }
  } else if (!isEditableStatus(travelRequest.status)) {
    return { error: { status: 409, message: `This request cannot be edited or deleted while in "${travelRequest.status}" status.` } };
  }

  return { travelRequest };
}

/**
 * PUT /api/requests/:id
 * Only the creator, and only while Draft or Needs More Info.
 */
const updateTravelRequest = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const { error, travelRequest } = await loadOwnedEditableRequest(pool, id, req.user.employeeId);
    if (error) return res.status(error.status).json({ message: error.message });
    const formDraft = await pool.request().input('id', sql.Int, id).query('SELECT draft_form FROM tbl_travel_requests WHERE request_id = @id');
    if (formDraft.recordset[0]?.draft_form) {
      return res.status(409).json({ message: 'Open this draft with "Continue Booking" to change it.' });
    }

    const validationError = validateRequestBody(req.body || {}, req.user.role);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    const profitCenterResult = await resolveRequestProfitCenter(pool, {
      bookingFor: req.body.booking_for,
      requestedValue: req.body.profit_center,
      selfUserId: req.user.userId,
      targetEmployeeCode: req.body.target_employee_code
    });
    if (profitCenterResult.error) {
      return res.status(400).json({ message: profitCenterResult.error });
    }
    req.body.profit_center = profitCenterResult.profitCenter;

    // Resubmitting from "Needs More Info" moves it back into the
    // approval queue; editing a Draft just stays a Draft.
    const nextStatus = travelRequest.status === 'Needs More Info' ? 'Pending Manager' : 'Draft';

    const request = pool.request();
    request.input('id', sql.Int, id);
    bindRequestFields(request, req.body);
    request.input('status', sql.NVarChar, nextStatus);

    await request.query(`
      UPDATE tbl_travel_requests SET
        booking_for = @booking_for, target_employee_code = @target_employee_code,
        visitor_name = @visitor_name, visitor_mobile = @visitor_mobile,
        trip_mode = @trip_mode, flight_scope = @flight_scope, trip_type = @trip_type,
        from_city = @from_city, to_city = @to_city, departure_datetime = @departure_datetime,
        arrival_datetime = @arrival_datetime, profit_center = @profit_center,
        seat_preference = @seat_preference, meal_preference = @meal_preference,
        class_preference = @class_preference, frequent_flyer_number = @frequent_flyer_number,
        train_age = @train_age, booking_name_aadhaar = @booking_name_aadhaar,
        budget_amount = @budget_amount, visa_required = @visa_required,
        advance_required = @advance_required, passport_required = @passport_required,
        hotel_required = @hotel_required, gift_required = @gift_required,
        business_justification = @business_justification, attachment_path = @attachment_path,
        travel_purpose = COALESCE(@travel_purpose, travel_purpose),
        trip_start_date = COALESCE(@trip_start_date, trip_start_date), trip_end_date = COALESCE(@trip_end_date, trip_end_date),
        admin_routing_location = @admin_routing_location, assigned_admin = @assigned_admin,
        status = @status
      WHERE request_id = @id
    `);

    // Trip dates follow the services' own start / end dates.
    await recomputeTripDates(pool, id);

    // Resubmitted: the approval workflow starts again from step 1.
    if (nextStatus === 'Pending Manager') {
      await startWorkflowSafely(pool, id);
    }

    await writeAuditLog({
      requestId: Number(id),
      userId: req.user.userId,
      action: 'Updated',
      oldValue: `status=${travelRequest.status}`,
      newValue: `status=${nextStatus}`
    });

    return res.status(200).json({ message: 'Travel request updated.', status: nextStatus });
  } catch (error) {
    console.error('Failed to update travel request:', error);
    return res.status(500).json({ message: 'Server error while updating travel request.' });
  }
};

/**
 * DELETE /api/requests/:id
 * Only the creator, and only while Draft or Needs More Info.
 */
const deleteTravelRequest = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const { error, travelRequest } = await loadOwnedEditableRequest(pool, id, req.user.employeeId);
    if (error) return res.status(error.status).json({ message: error.message });

    // Bookings already made (possible on a request sent back for more info)
    // are not thrown away silently.
    const booked = await pool.request().input('id', sql.Int, id).query(`
      SELECT (SELECT COUNT(*) FROM tbl_tickets WHERE request_id = @id) AS tickets,
             (SELECT COUNT(*) FROM tbl_quotations WHERE request_id = @id) AS quotations,
             (SELECT COUNT(*) FROM tbl_expense_claims WHERE request_id = @id) AS claims
    `);
    const b = booked.recordset[0];
    if (b.tickets || b.quotations || b.claims) {
      return res.status(409).json({
        message: 'This request already has a ticket, quotation or expense claim, so it cannot be deleted. Ask Admin / HR to reject it instead.'
      });
    }

    // Every child row first (most have no ON DELETE CASCADE), all or nothing.
    // The audit history is kept, unlinked from the deleted request.
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx).input('id', sql.Int, id).query(`
        DELETE FROM tbl_hr_service_approvals WHERE request_id = @id;
        DELETE FROM tbl_approval_log WHERE request_id = @id;
        IF OBJECT_ID('tbl_request_service_tracks', 'U') IS NOT NULL
          DELETE FROM tbl_request_service_tracks WHERE request_id = @id;
        DELETE FROM tbl_attachments WHERE request_id = @id;
        DELETE FROM tbl_visa_document_requests WHERE request_id = @id;
        DELETE FROM tbl_notifications WHERE request_id = @id;
        UPDATE tbl_audit_log SET request_id = NULL WHERE request_id = @id;
        DELETE FROM tbl_travel_request_journey WHERE request_id = @id;
        DELETE FROM tbl_travel_request_hotel WHERE request_id = @id;
        DELETE FROM tbl_travel_request_cars WHERE request_id = @id;
        DELETE FROM tbl_travel_request_members WHERE request_id = @id;
        -- Travel added to it later stays, as requests of their own (049).
        IF COL_LENGTH('tbl_travel_requests', 'parent_request_id') IS NOT NULL
          EXEC sp_executesql N'UPDATE tbl_travel_requests SET parent_request_id = NULL WHERE parent_request_id = @p', N'@p INT', @p = @id;
        DELETE FROM tbl_travel_requests WHERE request_id = @id;
      `);
      await writeAuditLog({
        requestId: null,
        userId: req.user.userId,
        action: 'Deleted',
        oldValue: `request #${id} status=${travelRequest.status}`
      }, tx);
      await tx.commit();
    } catch (txError) {
      await tx.rollback();
      throw txError;
    }

    return res.status(200).json({ message: 'Travel request deleted.' });
  } catch (error) {
    console.error('Failed to delete travel request:', error);
    return res.status(500).json({ message: 'Server error while deleting travel request.' });
  }
};

/**
 * POST /api/requests/:id/submit
 * Moves a Draft into the approval queue (Pending Manager). Creator only.
 */
const submitTravelRequest = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const lookup = pool.request();
    lookup.input('id', sql.Int, id);
    const result = await lookup.query('SELECT request_id, requester_code, target_employee_code, status, trip_mode, flight_scope, policy_deviation, approver_user_id, CASE WHEN draft_form IS NULL THEN 0 ELSE 1 END AS is_form_draft FROM tbl_travel_requests WHERE request_id = @id');

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Travel request not found.' });
    }

    const travelRequest = result.recordset[0];

    if (travelRequest.requester_code !== req.user.employeeId) {
      return res.status(403).json({ message: 'Only the creator of this request may submit it.' });
    }

    if (travelRequest.status !== 'Draft') {
      return res.status(409).json({ message: `Only Draft requests can be submitted (current status: "${travelRequest.status}").` });
    }
    if (travelRequest.is_form_draft) {
      return res.status(409).json({ message: 'Open this draft with "Continue Booking" to complete the details and submit it.' });
    }

    const update = pool.request();
    update.input('id', sql.Int, id);
    await update.query("UPDATE tbl_travel_requests SET status = 'Pending Manager' WHERE request_id = @id");

    // The request type's Approval workflow: writes every step into
    // tbl_approval_log, opens the first one and notifies its approver.
    // (A policy deviation follows the same dynamic workflow — no fixed
    // Business Head step.)
    const firstStep = await startWorkflowSafely(pool, id);

    const statusRow = await pool.request().input('id', sql.Int, id).query('SELECT status FROM tbl_travel_requests WHERE request_id = @id');
    const newStatus = statusRow.recordset[0]?.status || 'Pending Manager';

    await writeAuditLog({
      requestId: Number(id),
      userId: req.user.userId,
      action: 'Submitted',
      oldValue: 'status=Draft',
      newValue: `status=${newStatus}`
    });

    const sentTo = firstStep && !firstStep.done
      ? `${roleLabel(firstStep.level)}${firstStep.approverName && firstStep.level !== 'HRAdmin' ? ` (${firstStep.approverName})` : ''}`
      : null;
    return res.status(200).json({
      message: sentTo ? `Travel request submitted — sent to ${sentTo} for approval.` : 'Travel request submitted.',
      status: newStatus
    });
  } catch (error) {
    console.error('Failed to submit travel request:', error);
    return res.status(500).json({ message: 'Server error while submitting travel request.' });
  }
};

module.exports = {
  canUserViewRequest,
  // The request list's SQL, shared with the dashboard reports (dashboardReportController.js).
  requestListSql: {
    TRAVEL_REQUEST_CTE, BASE_SELECT, SEARCH_CLAUSE, STATUS_CLAUSE, REQUEST_FILTER_COLUMNS, bindCommonParams
  },
  listRequests,
  getRequestById,
  getRequestHistory,
  createTravelRequest,
  updateTravelRequest,
  deleteTravelRequest,
  saveFormDraft,
  getFormDraft,
  uploadDraftFiles,
  deleteDraftFile,
  getDashboardSummary,
  submitTravelRequest
};