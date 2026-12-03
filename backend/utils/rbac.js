// ==========================================================
// Central RBAC definitions for the Travel Desk system.
// Keep this file as the single source of truth for role
// names and role-derived permission helpers so controllers,
// middleware, and routes never hardcode role strings.
// ==========================================================

// Canonical role strings, as stored in tbl_employees.role.
// Vendor is NOT stored here — vendors never get a password login,
// they only ever hold a scoped, signed link/session token (see
// vendorAuthController.js), so 'Vendor' is a token scope, not a
// value that appears in tbl_employees.role.
const ROLES = Object.freeze({
  // There is no HOD role: a travel request / expense claim is approved
  // by the traveler's REPORTING MANAGER (falling back to their Business
  // Head) — whoever that is, whatever their role.
  EMPLOYEE: 'Employee',
  // Manager: an employee who can be chosen as someone's Reporting
  // Manager (Employee Master lists only Manager / Business Head / Main
  // Admin there). Same rights as Employee, plus the Approvals inbox.
  MANAGER: 'Manager',
  BUSINESS_HEAD: 'BusinessHead',
  // CMD (Chairman & Managing Director): the top executive. Books travel
  // like anyone else, can be a Reporting Manager, a Group Booking
  // approver and an "On Behalf Of" target. Sees ONLY their own trips and
  // what is waiting on their approval right now — no team view, no reports.
  CMD: 'CMD',
  HR_ADMIN: 'HRAdmin',
  // Main Admin: system administrator ONLY — sets up masters, mappings,
  // workflows, templates. Never raises travel requests / drafts /
  // expense claims (see canRaiseRequests) and is never a traveler.
  MAIN_ADMIN: 'MainAdmin',
  // Finance: verifies manager-approved expense claims and records the
  // payment (settlement). Finance users are employees too, so they can
  // also book their own travel like anyone else.
  FINANCE: 'Finance',
  VENDOR: 'Vendor' // used only as a conceptual label / token scope marker
});

// All roles that log in with a normal email + password (i.e. rows
// that live in tbl_employees). Vendor is intentionally excluded.
const LOGIN_ROLES = Object.freeze([
  ROLES.EMPLOYEE,
  ROLES.MANAGER,
  ROLES.BUSINESS_HEAD,
  ROLES.CMD,
  ROLES.HR_ADMIN,
  ROLES.MAIN_ADMIN,
  ROLES.FINANCE
]);

// Roles that may raise their own travel requests / drafts / expense
// claims. Main Admin is left out: it only organises the system.
const REQUEST_ROLES = Object.freeze(LOGIN_ROLES.filter((r) => r !== ROLES.MAIN_ADMIN));

/** True when this role may create / submit travel requests. */
function canRaiseRequests(role) {
  return REQUEST_ROLES.includes(role);
}

// Roles that may be chosen as somebody's Reporting Manager.
const MANAGER_ROLES = Object.freeze([ROLES.MANAGER, ROLES.BUSINESS_HEAD, ROLES.CMD]);

/**
 * Business rule (updated): "Book on Behalf" (booking_for = "On Behalf
 * Of") is now visible and usable by EVERY logged-in employee — the
 * restriction is no longer on who may *initiate* an on-behalf booking,
 * but on who may be *chosen as the target* of one (see
 * allowedOnBehalfTargetRoles / the WHERE clause in
 * employeeProfileController.searchEmployees): only employees whose own
 * role is "MD" (MainAdmin) or "Business Head" (BusinessHead) can be
 * selected in the "On Behalf Of" employee picker.
 *
 * This is the single reusable helper both the backend (route guard) and
 * the frontend (show/hide the option in the UI) should call, so the
 * rule only ever has to be defined once.
 *
 * @param {string} role - one of the ROLES values
 * @returns {boolean}
 */
function canBookOnBehalf(role) {
  return REQUEST_ROLES.includes(role);
}

/**
 * Roles that may be selected as the TARGET employee of an "On Behalf
 * Of" booking (i.e. the traveler the request is actually for). Per the
 * business rule, this is restricted to "CMD" and "Business
 * Head" (BusinessHead) — everyone may open the picker, but only these
 * roles show up in its results.
 * @returns {string[]}
 */
function allowedOnBehalfTargetRoles() {
  return [ROLES.CMD, ROLES.BUSINESS_HEAD];
}

/**
 * Returns the list of booking_for options a given role is allowed to use
 * when creating a Travel Request. Useful for the frontend to build the
 * <select> options and for the backend to validate the submitted value.
 * @param {string} role
 * @returns {string[]}
 */
function allowedBookingForOptions(role) {
  const base = ['Self', 'Visitor'];
  const withOnBehalf = canBookOnBehalf(role) ? [...base, 'On Behalf Of'] : base;
  return [...withOnBehalf, 'Group'];
}

/**
 * Group Booking: the requester always travels, plus up to this many
 * companions (employees and/or visitors) on the same request.
 */
const GROUP_MAX_COMPANIONS = 10;

/**
 * Group Booking: the requester MUST pick the approver themself (it is
 * never auto-routed). Can be picked: a Business Head, CMD,
 * or anyone who is a Reporting Manager (has at least one active
 * reportee) — see GROUP_APPROVER_SQL.
 * @returns {string[]}
 */
function allowedGroupApproverRoles() {
  return [ROLES.BUSINESS_HEAD, ROLES.CMD];
}

/** SQL condition (on employee alias `e`) for "may be picked as a Group Booking approver". */
// Main Admin is never an approver here (it only organises the system).
const GROUP_APPROVER_SQL = (alias = 'e') => `(${alias}.role <> 'MainAdmin' AND (${alias}.role IN ('Manager', 'BusinessHead', 'CMD')
  OR EXISTS (SELECT 1 FROM tbl_employees rpt WHERE rpt.reporting_manager_id = ${alias}.id AND rpt.is_active = 1)))`;

// Display names (match frontend/src/utils/rbac.js ROLE_LABELS).
const ROLE_LABELS = Object.freeze({
  [ROLES.EMPLOYEE]: 'Employee',
  [ROLES.MANAGER]: 'Reporting Manager',
  [ROLES.BUSINESS_HEAD]: 'Business Head',
  [ROLES.CMD]: 'CMD',
  [ROLES.HR_ADMIN]: 'Admin / HR',
  [ROLES.MAIN_ADMIN]: 'Main Admin',
  [ROLES.FINANCE]: 'Finance'
});

// Other spellings people type in Excel for a role.
const ROLE_ALIASES = Object.freeze({
  hradmin: ROLES.HR_ADMIN,
  hr: ROLES.HR_ADMIN,
  admin: ROLES.HR_ADMIN,
  adminhr: ROLES.HR_ADMIN,
  mainadmin: ROLES.MAIN_ADMIN,
  superadmin: ROLES.MAIN_ADMIN,
  md: ROLES.CMD,
  chairman: ROLES.CMD,
  chairmanmanagingdirector: ROLES.CMD,
  bh: ROLES.BUSINESS_HEAD,
  manager: ROLES.MANAGER,
  reportingmanager: ROLES.MANAGER,
  rm: ROLES.MANAGER,
  user: ROLES.EMPLOYEE
});

const roleKey = (value) => String(value || '').toLowerCase().replace(/[^a-z]/g, '');

/**
 * A role as typed in an upload ("Business Head", "Admin / HR",
 * "BusinessHead", "main admin", ...) -> its code, or null if unknown.
 */
function parseRoleInput(value) {
  const key = roleKey(value);
  if (!key) return null;
  const byCodeOrLabel = LOGIN_ROLES.find((code) => roleKey(code) === key || roleKey(ROLE_LABELS[code]) === key);
  return byCodeOrLabel || ROLE_ALIASES[key] || null;
}

/**
 * Roles offered in drop-downs and the upload template. Finance is left
 * out while the expense module is off (utils/features.js); the role
 * itself still works for existing accounts.
 */
function assignableRoles() {
  // eslint-disable-next-line global-require
  const { isExpenseModuleEnabled } = require('./features');
  return LOGIN_ROLES.filter((code) => code !== ROLES.FINANCE || isExpenseModuleEnabled());
}

module.exports = {
  ROLE_LABELS,
  parseRoleInput,
  assignableRoles,
  ROLES,
  LOGIN_ROLES,
  REQUEST_ROLES,
  MANAGER_ROLES,
  canRaiseRequests,
  canBookOnBehalf,
  allowedBookingForOptions,
  allowedOnBehalfTargetRoles,
  allowedGroupApproverRoles,
  GROUP_APPROVER_SQL,
  GROUP_MAX_COMPANIONS
};
