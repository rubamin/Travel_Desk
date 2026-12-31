/**
 * Turns raw approval-log / audit-log rows into plain-language history
 * entries for GET /api/requests/:id/history. Internal ids (claim,
 * ticket, quotation, vendor ids …) and key=value tokens are never shown.
 *
 * Output: { source, entry_id, occurred_at, title, detail, tone,
 *           actor_name, actor_code }   — or null to hide the row.
 * tone: success | danger | warning | info | neutral (dot colour).
 */

const { statusDisplayLabel } = require('./requestStatus');

const LEVEL_NAMES = {
  BusinessHead: 'Business Head',
  HR: 'Admin / HR',
  HRAdmin: 'Admin / HR',
  Manager: 'Reporting Manager',
  Finance: 'Finance',
  TravelHead: 'Travel Head',
  SpecificUser: 'Specific Approver',
  Self: 'Self Approval',
  HROptions: 'Admin / HR - Travel Options',
  CMD: 'CMD',
  MainAdmin: 'Main Admin'
};

const ACTION_TEXT = {
  Approved: ['approved', 'success'],
  Rejected: ['rejected', 'danger'],
  NeedsMoreInfo: ['asked for more information', 'warning'],
  Escalated: ['escalated to the Business Head', 'info']
};

// Audit actions -> [title, tone]. null = hide (duplicate of an approval row).
const AUDIT_TITLES = {
  Created: ['Request created', 'neutral'],
  // Reporting Manager decisions are already shown via the approval rows.
  ManagerApproved: null,
  ManagerRejected: null,
  ManagerNeedsMoreInfo: null,
  ManagerEscalated: ['Reporting Manager escalated to the Business Head', 'info'],
  HRApproved: null,
  HRRejected: null,
  HRNeedsMoreInfo: null,
  PolicyDeviationApproved: null,
  PolicyDeviationRejected: null,
  CreatedWithPolicyDeviation: ['Request created — policy deviation, needs Business Head approval', 'warning'],
  Updated: ['Request edited', 'neutral'],
  TravelAdded: ['Travel added to this request', 'info'],
  Submitted: ['Submitted for approval', 'info'],
  Deleted: ['Request deleted', 'danger'],
  SentToVendors: ['Sent to vendors for quotation', 'info'],
  QuotationSubmitted: ['Vendor submitted a quotation', 'info'],
  QuotationEnteredByHR: ['Admin / HR entered a quotation', 'info'],
  QuotationFinalized: ['Quotation finalized', 'success'],
  QuotationPolicyDeviation: ['Quotation above policy limit — sent to Business Head', 'warning'],
  QuotationDeviationApproved: ['Business Head approved the above-policy quotation', 'success'],
  QuotationDeviationRejected: ['Business Head rejected the above-policy quotation', 'danger'],
  TicketUploaded: ['Ticket / booking document uploaded', 'info'],
  TicketReplaced: ['Ticket / booking document replaced', 'info'],
  TicketDeleted: ['Ticket / booking document deleted', 'warning'],
  TicketApproved: ['Ticket approved by Admin / HR — visible to the traveler', 'success'],
  TicketPolicyDeviation: ['Booking amount above policy limit — sent for deviation approval', 'warning'],
  HRBookingApproved: ['Admin / HR booked and approved their part', 'success'],
  BookingPolicyDeviation: ['Booked amount above policy — request moved to the Policy Deviation workflow', 'warning'],
  TicketDeviationApproved: ['Above-policy booking amount approved', 'success'],
  TicketDeviationRejected: ['Above-policy booking amount rejected', 'danger'],
  MarkedCompleted: ['Trip marked completed', 'success'],
  ExpenseClaimCreated: ['Expense claim started', 'neutral'],
  ExpenseClaimSubmitted: ['Expense claim submitted', 'info'],
  ExpenseClaimSettled: ['Expense claim settled — payment recorded', 'success'],
  // Already shown through the approval rows (with the comment).
  ExpenseClaimManagerApproved: null,
  ExpenseClaimManagerRejected: null,
  ExpenseClaimManagerNeedsMoreInfo: null,
  ExpenseClaimFinanceApproved: null,
  ExpenseClaimFinanceRejected: null,
  ExpenseClaimFinanceNeedsMoreInfo: null
};

const HIDDEN_KEYS = ['claimid', 'ticketid', 'quoteid', 'quotationid', 'vendorids', 'vendorid', 'requestid', 'itemid', 'id', 'userid'];
const LABELS = { status: 'Status', service: 'Service', mode: 'Payment mode', vendor: 'Vendor', approved: 'Approved amount', comment: 'Comment' };
// Keys whose value may contain spaces (runs to the next key= or the end).
const MULTI_WORD = ['status', 'comment'];

/** "claimId=5 status=Finance Approved service=Hotel" -> "Status: Finance Approved · Service: Hotel" */
function cleanValue(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  const keyRe = /\b([A-Za-z]+)=/g;
  const keys = [];
  let m;
  while ((m = keyRe.exec(text)) !== null) keys.push({ key: m[1], start: m.index, valueStart: keyRe.lastIndex });
  if (keys.length === 0) return text.trim();

  const parts = [];
  const free = [text.slice(0, keys[0].start)];
  keys.forEach((k, i) => {
    const segment = text.slice(k.valueStart, i + 1 < keys.length ? keys[i + 1].start : text.length).trim();
    const lower = k.key.toLowerCase();
    let val = segment;
    if (!MULTI_WORD.includes(lower)) {
      const space = segment.search(/\s/);
      if (space >= 0) {
        val = segment.slice(0, space);
        free.push(segment.slice(space));
      }
    }
    if (HIDDEN_KEYS.includes(lower) || !val) return;
    if (lower === 'status') val = statusDisplayLabel(val);
    parts.push(lower === 'approved' ? `${LABELS.approved}: Rs. ${val}` : `${LABELS[lower] || k.key}: ${val}`);
  });
  const freeText = free.join(' ').replace(/\s+/g, ' ').trim();
  if (freeText) parts.unshift(freeText);
  return parts.join(' · ');
}

function humanize(action) {
  return String(action || '').replace(/([a-z])([A-Z])/g, '$1 $2');
}

function describeHistoryEntry(row) {
  const base = {
    source: row.source,
    entry_id: row.entry_id,
    occurred_at: row.occurred_at,
    actor_name: row.actor_name || null,
    actor_code: row.actor_code || null
  };

  if (row.source === 'approval') {
    // Seeded "Pending" chain rows are placeholders, not something that happened.
    if (row.action === 'Pending') return null;
    // 'BusinessHead:Deviation' = a step of the Policy Deviation workflow.
    const [levelKey, stage] = String(row.label || '').split(':');
    const level = `${LEVEL_NAMES[levelKey] || levelKey || 'Approver'}${stage === 'Deviation' ? ' (Policy Deviation)' : ''}`;
    const [text, tone] = ACTION_TEXT[row.action] || [humanize(row.action).toLowerCase(), 'neutral'];
    return {
      ...base,
      title: `${row.is_claim ? 'Expense claim — ' : ''}${level} ${text}`,
      detail: row.detail || '',
      tone
    };
  }

  const mapped = Object.prototype.hasOwnProperty.call(AUDIT_TITLES, row.action) ? AUDIT_TITLES[row.action] : undefined;
  if (mapped === null) return null;
  let [title, tone] = mapped || [humanize(row.action), 'neutral'];

  let detail;
  const oldText = cleanValue(row.old_value);
  const newText = cleanValue(row.new_value);
  if (row.action === 'Updated' || row.action === 'Submitted') {
    detail = oldText && newText && oldText !== newText ? `${oldText.replace('Status: ', 'Status: ')} → ${newText.replace('Status: ', '')}` : (newText || '');
  } else if (row.action === 'TicketUploaded' && /by vendor/i.test(String(row.new_value || ''))) {
    title = 'Ticket uploaded by the vendor';
    detail = newText.replace(/\(by vendor\)/i, '').trim();
  } else if (row.action === 'TicketUploaded') {
    // new_value is "<booking> (document)", "(remarks)" or "(document + remarks)".
    const raw = String(row.new_value || '');
    const hasDocument = /\(document/i.test(raw);
    const hasRemarks = /remarks\)/i.test(raw);
    if (hasDocument && hasRemarks) title = 'Admin / HR uploaded the ticket and added remarks';
    else if (hasRemarks) title = 'Admin / HR added remarks';
    else if (hasDocument) title = 'Admin / HR uploaded the ticket / booking document';
    detail = raw.replace(/\s*\((document \+ remarks|document|remarks)\)\s*$/i, '').trim();
  } else {
    detail = newText || oldText;
  }
  return { ...base, title, detail, tone };
}

module.exports = { describeHistoryEntry, cleanValue };
