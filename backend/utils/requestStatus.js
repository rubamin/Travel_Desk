const REQUEST_STATUSES = Object.freeze([
  'Draft',
  'Pending Manager',   // waiting on the traveler's Reporting Manager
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
]);

// How a stored status is SHOWN to users (the DB values stay as they are).
const STATUS_DISPLAY_LABELS = Object.freeze({
  'Pending HR': 'Pending Admin / HR',
  'HR Approved': 'Admin / HR Approved',
  'Ticket Uploaded': 'Booking Confirmed'
});

function statusDisplayLabel(status) {
  return STATUS_DISPLAY_LABELS[status] || status || '';
}

const EDITABLE_STATUSES = Object.freeze(['Draft', 'Needs More Info']);

/**
 * Edit/Delete are only permitted while a request is Draft or
 * Needs More Info — and only by its creator (checked separately by the
 * caller against requester_code).
 */
function isEditableStatus(status) {
  return EDITABLE_STATUSES.includes(status);
}

module.exports = { REQUEST_STATUSES, EDITABLE_STATUSES, isEditableStatus, statusDisplayLabel };
