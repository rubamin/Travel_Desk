import { EXPENSE_MODULE_ENABLED } from './features';

const EXPENSE_STATUSES = ['Expense Pending', 'Finance Approved', 'Settled'];

// Mirrors backend/utils/requestStatus.js
const ALL_REQUEST_STATUSES = [
  'Draft',
  'Pending Manager',
  'Manager Approved',
  'Pending HR',
  'HR Approved',
  'Vendor Quotation Pending',
  'Ticket Uploaded',
  'Expense Pending',
  'Finance Approved',
  'Settled',
  'Closed',
  'Rejected',
  'Needs More Info'
];

// While the expense module is off a trip ends at "Trip Completed" (Closed):
// the expense / Finance statuses are not offered anywhere.
export const REQUEST_STATUSES = EXPENSE_MODULE_ENABLED
  ? ALL_REQUEST_STATUSES
  : ALL_REQUEST_STATUSES.filter((s) => !EXPENSE_STATUSES.includes(s));

const BADGE_CLASS_BY_STATUS = {
  Draft: 'bg-secondary',
  'Pending Manager': 'bg-warning text-dark',
  'Manager Approved': 'bg-info text-dark',
  'Pending HR': 'bg-warning text-dark',
  'HR Approved': 'bg-info text-dark',
  'Vendor Quotation Pending': 'bg-primary',
  'Ticket Uploaded': 'bg-success',
  'Expense Pending': 'bg-warning text-dark',
  'Finance Approved': 'bg-info text-dark',
  Settled: 'bg-success',
  Closed: 'bg-success',
  Rejected: 'bg-danger',
  'Needs More Info': 'bg-danger'
};

// How a stored status is SHOWN (the DB values stay as they are).
const STATUS_DISPLAY_LABELS = {
  'Pending HR': 'Pending Admin / HR',
  'HR Approved': 'Admin / HR Approved',
  // Set only when every booking is done AND the whole approval workflow
  // is over — the traveler can now see the tickets.
  'Ticket Uploaded': 'Booking Confirmed',
  Closed: 'Trip Completed'
};

// The approval workflow is over and the request was approved (a policy
// deviation on it was approved too). Mirrors backend RELEASED_STATUSES.
const APPROVED_STATUSES = ['HR Approved', 'Vendor Quotation Pending', 'Ticket Uploaded', 'Expense Pending', 'Finance Approved', 'Settled', 'Closed'];
export function isApprovalComplete(status) {
  return APPROVED_STATUSES.includes(status);
}

export function statusLabel(status) {
  return STATUS_DISPLAY_LABELS[status] || status || '';
}

export function statusBadgeClass(status) {
  return BADGE_CLASS_BY_STATUS[status] || 'bg-secondary';
}

export function isEditableStatus(status) {
  return status === 'Draft' || status === 'Needs More Info';
}
