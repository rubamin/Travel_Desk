const { sql } = require('../config/db');
const { isEditableStatus } = require('./requestStatus');

/**
 * What the requester may do with "Edit" on their own request:
 *   whole request -> Draft / Needs More Info, or submitted but nobody has
 *                    approved / rejected / booked anything yet;
 *   add travel    -> any time after that: the request itself is locked and
 *                    what was forgotten is added as a linked request with
 *                    its own approval workflow (parent_request_id —
 *                    database/scripts/049).
 */
const IN_APPROVAL_STATUSES = Object.freeze(['Pending Manager', 'Pending HR']);

/**
 * May the whole request still be changed? `newRequest` makes the SQL
 * request (pool or transaction); `lock` holds the rows until the
 * transaction ends, so an approval can't slip in while it is being edited.
 *
 * Decisions of an earlier round (before that service was sent back) don't
 * count, nor does an automatic Self Approval.
 */
async function canEditWholeRequest(newRequest, requestId, status, { lock = false } = {}) {
  if (isEditableStatus(status)) return true;
  if (!IN_APPROVAL_STATUSES.includes(status)) return false;
  const hint = lock ? 'WITH (UPDLOCK, HOLDLOCK)' : '';
  const row = (await newRequest().input('id', sql.Int, requestId).query(`
    SELECT
      (SELECT COUNT(*) FROM tbl_approval_log al ${hint}
       WHERE al.request_id = @id AND al.claim_id IS NULL
         AND al.action IN ('Approved', 'Rejected') AND al.approval_level <> 'Self'
         AND al.log_id > ISNULL((
           SELECT MAX(n.log_id) FROM tbl_approval_log n
           WHERE n.request_id = al.request_id AND n.claim_id IS NULL AND n.action = 'NeedsMoreInfo'
             AND ISNULL(n.service_type, '') = ISNULL(al.service_type, '')), 0)) AS decisions,
      (SELECT COUNT(*) FROM tbl_tickets WHERE request_id = @id) AS tickets,
      (SELECT COUNT(*) FROM tbl_quotations WHERE request_id = @id) AS quotations,
      (SELECT COUNT(*) FROM tbl_hr_service_approvals WHERE request_id = @id) AS hr_approvals
  `)).recordset[0];
  return !row.decisions && !row.tickets && !row.quotations && !row.hr_approvals;
}

/**
 * The request travel is being added to, for its own requester.
 * @returns {Promise<{error?: {status: number, message: string}, parent?: object, rootId?: number}>}
 */
async function loadParentForAddition(pool, parentId, employeeCode) {
  const parent = (await pool.request().input('id', sql.Int, parentId).query(`
    SELECT tr.*, tgt.id AS target_employee_id
    FROM tbl_travel_requests tr
    LEFT JOIN tbl_employees tgt ON tgt.employee_code = tr.target_employee_code
    WHERE tr.request_id = @id
  `)).recordset[0];
  if (!parent) return { error: { status: 404, message: 'The request you are adding travel to was not found.' } };
  if (parent.requester_code !== employeeCode) {
    return { error: { status: 403, message: 'Only the creator of a request may add travel to it.' } };
  }
  if (parent.parent_request_id === undefined) {
    return { error: { status: 503, message: 'Adding travel is not set up yet — run database/scripts/049 first.' } };
  }
  if (isEditableStatus(parent.status)) {
    return { error: { status: 409, message: 'This request can still be edited — add the travel in the request itself.' } };
  }
  return { parent, rootId: parent.parent_request_id || parent.request_id };
}

const memberKey = (m) => (m.member_type === 'Employee'
  ? `E${m.employee_id}`
  : `V${String(m.member_name || '').trim().toLowerCase()}|${m.mobile_number || ''}`);

/**
 * Added travel is for the same traveler(s) as the original request: they
 * are taken from it, whatever the browser sent. Returns an error or null.
 */
async function applyParentTravelers(pool, payload, parent) {
  payload.booking_for = parent.booking_for;
  payload.target_employee_id = parent.target_employee_id || null;
  payload.visitor_name = parent.visitor_name;
  payload.visitor_mobile = parent.visitor_mobile;
  if (parent.booking_for !== 'Group') return null;

  const members = (await pool.request().input('id', sql.Int, parent.request_id).query(`
    SELECT member_type, employee_id, member_name, mobile_number FROM tbl_travel_request_members WHERE request_id = @id
  `)).recordset;
  const wanted = members.map(memberKey).sort().join(';');
  const sent = (Array.isArray(payload.members) ? payload.members : []).map((m) => memberKey(m || {})).sort().join(';');
  return wanted === sent ? null : 'Added travel must be for the same travelers as the original request.';
}

/** Requests added to `requestId` later, oldest first ([] before 049). */
async function listAddedRequests(pool, requestId, statusDisplaySql) {
  try {
    return (await pool.request().input('id', sql.Int, requestId).query(`
      SELECT tr.*, ${statusDisplaySql}
      FROM tbl_travel_requests tr WHERE tr.parent_request_id = @id ORDER BY tr.request_id
    `)).recordset;
  } catch (error) {
    if (error.number === 207) return []; // 049 not run yet
    throw error;
  }
}

module.exports = { canEditWholeRequest, loadParentForAddition, applyParentTravelers, listAddedRequests };
