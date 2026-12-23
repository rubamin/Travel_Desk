// ==========================================================
// Frontend mirror of backend/utils/rbac.js — keep these two files in
// sync. The backend is always the source of truth/enforcement; this
// copy only ever controls what the UI shows.
// ==========================================================

export const ROLES = Object.freeze({
  // No HOD role: approvals go to each traveler's Reporting Manager.
  EMPLOYEE: 'Employee',
  MANAGER: 'Manager', // can be chosen as a Reporting Manager
  BUSINESS_HEAD: 'BusinessHead',
  CMD: 'CMD', // Chairman & Managing Director: top approver, books travel
  HR_ADMIN: 'HRAdmin',
  MAIN_ADMIN: 'MainAdmin', // organises the system only — no own requests
  FINANCE: 'Finance',
  VENDOR: 'Vendor'
});

export const LOGIN_ROLES = Object.freeze([
  ROLES.EMPLOYEE,
  ROLES.MANAGER,
  ROLES.BUSINESS_HEAD,
  ROLES.CMD,
  ROLES.HR_ADMIN,
  ROLES.MAIN_ADMIN,
  ROLES.FINANCE
]);

/** Roles that may raise travel requests / claims (everyone but Main Admin). */
export const REQUEST_ROLES = Object.freeze(LOGIN_ROLES.filter((r) => r !== ROLES.MAIN_ADMIN));

export function canRaiseRequests(role) {
  return REQUEST_ROLES.includes(role);
}

/** Roles that approve / book other people's requests. */
export const APPROVER_ROLES = Object.freeze([ROLES.MANAGER, ROLES.BUSINESS_HEAD, ROLES.CMD, ROLES.HR_ADMIN, ROLES.MAIN_ADMIN]);

/** Approvers who also see their users' requests (CMD sees only what waits on them). */
export const TEAM_VIEW_ROLES = Object.freeze(APPROVER_ROLES.filter((r) => r !== ROLES.CMD));

/**
 * "Book on Behalf" is visible and usable by every logged-in employee.
 * The restriction lives on who can be picked as the TARGET of an
 * on-behalf booking (see allowedOnBehalfTargetRoles) — not on who may
 * open the option in the first place. Mirrors the backend rule exactly
 * — the backend still re-validates this on submit, this only controls
 * what the UI shows.
 */
export function canBookOnBehalf(role) {
  return REQUEST_ROLES.includes(role);
}

export function allowedBookingForOptions(role) {
  const base = ['Self', 'Visitor'];
  const withOnBehalf = canBookOnBehalf(role) ? [...base, 'On Behalf Of'] : base;
  return [...withOnBehalf, 'Group'];
}

/** Group Booking: requester + at most this many companions. */
export const GROUP_MAX_COMPANIONS = 10;

/**
 * Group Booking: roles that can be picked as the approver. Mirrors
 * backend/utils/rbac.js: allowedGroupApproverRoles.
 */
export function allowedGroupApproverRoles() {
  // ...plus anyone who is a Reporting Manager (checked by the backend search).
  return [ROLES.BUSINESS_HEAD, ROLES.CMD];
}

/**
 * Roles selectable as the target employee of an "On Behalf Of"
 * booking — "CMD" and "Business Head" (BusinessHead) only.
 */
export function allowedOnBehalfTargetRoles() {
  return [ROLES.CMD, ROLES.BUSINESS_HEAD];
}

/**
 * Display name for a role, e.g. in the Navbar ("BusinessHead" ->
 * "Business Head"). Unknown values are returned as they are.
 */
export const ROLE_LABELS = Object.freeze({
  [ROLES.EMPLOYEE]: 'Employee',
  [ROLES.MANAGER]: 'Reporting Manager',
  [ROLES.BUSINESS_HEAD]: 'Business Head',
  [ROLES.CMD]: 'CMD',
  [ROLES.HR_ADMIN]: 'Admin / HR',
  [ROLES.MAIN_ADMIN]: 'Main Admin',
  [ROLES.FINANCE]: 'Finance',
  [ROLES.VENDOR]: 'Vendor'
});

// Approval Workflow steps (backend/utils/approvalWorkflow.js).
export const WORKFLOW_ROLE_LABELS = Object.freeze({
  HRAdmin: 'Admin / HR - Booking',
  HROptions: 'Admin / HR - Travel Options',
  Manager: 'Reporting Manager',
  BusinessHead: 'Business Head',
  CMD: 'CMD',
  SpecificUser: 'Specific Approver',
  Self: 'Self Approval',
  MainAdmin: 'Main Admin'
});

/**
 * Text for a person in a user drop-down: "Name (CODE) - Active" or
 * "... - Inactive". `is_active` missing = no status shown.
 */
export function userOptionLabel(u) {
  const base = `${u.employee_name} (${u.employee_code})`;
  if (u.is_active === undefined || u.is_active === null) return base;
  return `${base} - ${u.is_active ? 'Active' : 'Inactive'}`;
}

export function roleLabel(role) {
  if (!role) return '';
  return ROLE_LABELS[role] || String(role);
}