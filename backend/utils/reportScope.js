const { ROLES } = require('./rbac');

/**
 * Dashboard cards and their report pages: ONE definition of what each card
 * counts, used by both, so a card always shows the number of rows of the
 * report it opens (controllers/dashboardReportController.js).
 *
 * Whose requests a role gets (requests belong to the person who raised
 * them - `req` = the requester's tbl_employees row):
 *   Admin / HR, Main Admin, CMD -> everyone's
 *   Business Head               -> people whose Business Head they are
 *   Manager                     -> people who report to them
 *   everyone else               -> only their own (raised by or for them)
 * Other people's drafts are private and never counted; own lists include
 * own drafts, like My Requests.
 *
 * The SQL needs `tr` (request), `req`, and @userId / @me.
 */
const OWN = '(tr.requester_code = @me OR tr.target_employee_code = @me)';
const NOT_DRAFT = "tr.status <> 'Draft'";

// Employees (alias `e`) a role oversees; null = own requests only.
const PEOPLE_SCOPE = Object.freeze({
  [ROLES.HR_ADMIN]: '1 = 1',
  [ROLES.MAIN_ADMIN]: '1 = 1',
  [ROLES.CMD]: '1 = 1',
  [ROLES.BUSINESS_HEAD]: 'e.business_head_id = @userId',
  [ROLES.MANAGER]: 'e.reporting_manager_id = @userId'
});

const peopleScopeSql = (role) => PEOPLE_SCOPE[role] || null;

/** Requests (`tr` + `req`) of the people this role oversees. */
const teamSql = (role) => `(${NOT_DRAFT} AND ${PEOPLE_SCOPE[role].replace(/\be\./g, 'req.')})`;

// Created in the current month, India time (created_at is stored as UTC).
const IST_NOW = 'DATEADD(MINUTE, 330, GETUTCDATE())';
const THIS_MONTH = `tr.created_at >= DATEADD(MINUTE, -330, CAST(DATEFROMPARTS(YEAR(${IST_NOW}), MONTH(${IST_NOW}), 1) AS DATETIME))`;

const IN_APPROVAL = "tr.status IN ('Pending Manager', 'Pending HR')";
/**
 * One workflow per service (database/scripts/047): a request can wait on
 * Admin / HR for its hotel and on the Manager for its train at the same
 * time - it is then pending from both. Without tracks its status decides.
 */
const pendingFrom = (trackStatus) => `(${IN_APPROVAL} AND (
  EXISTS (SELECT 1 FROM tbl_request_service_tracks pt WHERE pt.request_id = tr.request_id AND pt.track_status = '${trackStatus}')
  OR (tr.status = '${trackStatus}'
      AND NOT EXISTS (SELECT 1 FROM tbl_request_service_tracks nt WHERE nt.request_id = tr.request_id))))`;

const VENDOR_ROLES = Object.freeze([ROLES.HR_ADMIN, ROLES.MAIN_ADMIN]);

/**
 * The 4 cards of a role, in order: [{ key, where }]. `where` is null for
 * the vendors card. A report whose card is not listed here is refused.
 */
function cardsForRole(role) {
  if (peopleScopeSql(role)) {
    const team = teamSql(role);
    return [
      { key: 'all-users', where: team },
      { key: 'this-month', where: `(${team} AND ${THIS_MONTH})` },
      { key: 'pending-approval', where: `(${team} AND ${IN_APPROVAL})` },
      VENDOR_ROLES.includes(role) ? { key: 'vendors', where: null } : { key: 'my-requests', where: OWN }
    ];
  }
  return [
    { key: 'total', where: OWN },
    { key: 'this-month', where: `(${OWN} AND ${THIS_MONTH})` },
    { key: 'pending-hr', where: `(${OWN} AND ${pendingFrom('Pending HR')})` },
    { key: 'pending-manager', where: `(${OWN} AND ${pendingFrom('Pending Manager')})` }
  ];
}

const cardForRole = (role, key) => cardsForRole(role).find((c) => c.key === key) || null;

module.exports = { cardsForRole, cardForRole, peopleScopeSql, teamSql, THIS_MONTH, IN_APPROVAL, VENDOR_ROLES };
