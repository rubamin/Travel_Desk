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
  BUSINESS_HEAD: 'BusinessHead',
  HR_ADMIN: 'HRAdmin',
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
  ROLES.BUSINESS_HEAD,
  ROLES.HR_ADMIN,
  ROLES.MAIN_ADMIN,
  ROLES.FINANCE
]);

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
  return LOGIN_ROLES.includes(role);
}

/**
 * Roles that may be selected as the TARGET employee of an "On Behalf
 * Of" booking (i.e. the traveler the request is actually for). Per the
 * business rule, this is restricted to "MD" (MainAdmin) and "Business
 * Head" (BusinessHead) — everyone may open the picker, but only these
 * roles show up in its results.
 * @returns {string[]}
 */
function allowedOnBehalfTargetRoles() {
  return [ROLES.MAIN_ADMIN, ROLES.BUSINESS_HEAD];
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
 * never auto-routed). Can be picked: a Business Head, MD (MainAdmin),
 * or anyone who is a Reporting Manager (has at least one active
 * reportee) — see GROUP_APPROVER_SQL.
 * @returns {string[]}
 */
function allowedGroupApproverRoles() {
  return [ROLES.BUSINESS_HEAD, ROLES.MAIN_ADMIN];
}

/** SQL condition (on employee alias `e`) for "may be picked as a Group Booking approver". */
const GROUP_APPROVER_SQL = (alias = 'e') => `(${alias}.role IN ('BusinessHead', 'MainAdmin')
  OR EXISTS (SELECT 1 FROM tbl_employees rpt WHERE rpt.reporting_manager_id = ${alias}.id AND rpt.is_active = 1))`;

module.exports = {
  ROLES,
  LOGIN_ROLES,
  canBookOnBehalf,
  allowedBookingForOptions,
  allowedOnBehalfTargetRoles,
  allowedGroupApproverRoles,
  GROUP_APPROVER_SQL,
  GROUP_MAX_COMPANIONS
};
