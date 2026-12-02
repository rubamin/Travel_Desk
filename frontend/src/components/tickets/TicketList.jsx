import React from 'react';
import { formatDateTime } from '../../utils/dateFormat';
import FileActions from '../common/FileActions';
import { requestFileUrl } from '../../utils/fileAccess';

/**
 * `tickets` comes straight from GET /api/requests/:id/tickets — the
 * backend already hides unapproved entries from Employee/Manager/BH and
 * other services' entries from HR. Entries are grouped per booking
 * (journey / hotel / car); each has a file, HR remarks, or both.
 */
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const DEVIATION_BADGE = { Pending: 'bg-danger', Approved: 'bg-success', Rejected: 'bg-dark', InWorkflow: 'bg-warning text-dark' };
const DEVIATION_TEXT = { InWorkflow: 'in approval workflow' };

/**
 * `showPolicy` (Admin / HR upload page) adds the booking amount and,
 * for an amount above the policy limit, the deviation status + reason.
 */
// `onReplace` / `onDelete` (Admin / HR upload page, while bookings can still change): per-entry buttons.
const TicketList = ({ tickets, requestId, onApprove, onReplace, onDelete, showPolicy = false }) => {
  if (!tickets || tickets.length === 0) {
    return <p className="text-muted mb-0">No tickets or documents available yet.</p>;
  }

  const groups = [];
  tickets.forEach((t) => {
    const key = t.item_label || 'Whole request';
    let group = groups.find((g) => g.key === key);
    if (!group) { group = { key, rows: [] }; groups.push(group); }
    group.rows.push(t);
  });

  return (
    <div>
      {groups.map((g) => (
        <div key={g.key} className="mb-3">
          <div className="small fw-semibold text-uppercase text-muted mb-1">{g.key}</div>
          <ul className="list-unstyled mb-0">
            {g.rows.map((t) => (
              <li key={t.ticket_id} className="border rounded p-2 mb-2">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
                  <span className="fw-semibold">
                    {t.file_path || t.original_name ? (t.original_name || 'Ticket file') : 'Admin / HR remarks'}{' '}
                    <span className={`badge ms-1 ${t.file_path || t.original_name ? 'bg-primary' : 'bg-info text-dark'}`}>
                      {t.file_path || t.original_name ? (t.hr_remarks ? 'Ticket uploaded + Remark added' : 'Ticket uploaded') : 'Remark added'}
                    </span>
                    {t.hr_approved_at ? (
                      <span className="badge bg-success ms-1">Approved</span>
                    ) : (
                      <span className="badge bg-warning text-dark ms-1">Pending Approval</span>
                    )}
                  </span>
                  <div className="d-inline-flex gap-2 align-items-start">
                    {(t.file_path || t.original_name) && (
                      <FileActions url={requestFileUrl(requestId || t.request_id, 'ticket', t.ticket_id)} filename={t.original_name || 'ticket'} />
                    )}
                    {onApprove && !t.hr_approved_at && (
                      <button className="btn btn-sm btn-outline-success" onClick={() => onApprove(t.ticket_id)} type="button">Approve</button>
                    )}
                    {onReplace && t.item_type && (
                      <button className="btn btn-sm btn-outline-primary" onClick={() => onReplace(t)} type="button">Replace</button>
                    )}
                    {onDelete && (
                      <button className="btn btn-sm btn-outline-danger" onClick={() => onDelete(t)} type="button">Delete</button>
                    )}
                  </div>
                </div>
                {t.hr_remarks && <div className="small mt-1" style={{ whiteSpace: 'pre-line' }}><span className="text-muted">Admin / HR remarks:</span> {t.hr_remarks}</div>}
                {showPolicy && t.amount !== null && t.amount !== undefined && (
                  <div className="small mt-1">
                    <span className="text-muted">Amount incl. GST:</span> <strong>{rupees(t.amount)}</strong>
                    {t.deviation_status && (
                      <span className={`badge ${DEVIATION_BADGE[t.deviation_status] || 'bg-secondary'} ms-2`}>
                        Above policy{t.policy_cap !== null && t.policy_cap !== undefined ? ` (${rupees(t.policy_cap)})` : ''} — deviation {DEVIATION_TEXT[t.deviation_status] || t.deviation_status.toLowerCase()}
                      </span>
                    )}
                  </div>
                )}
                {showPolicy && t.deviation_status && (
                  <div className={`small mt-1 ${t.deviation_status === 'Rejected' ? 'text-danger' : ''}`}>
                    <span className="text-muted">Reason:</span> {t.deviation_reason}
                    {t.deviation_status === 'Pending' && t.deviation_level && (
                      <span className="text-danger"> · Waiting on: {t.deviation_level === 'HRAdmin' ? 'Admin / HR' : (t.deviation_approver_name || t.deviation_level)}</span>
                    )}
                    {t.deviation_comment && (
                      <div>Last decision by {t.deviation_action_by_name || '—'}: “{t.deviation_comment}”</div>
                    )}
                  </div>
                )}
                <div className="text-muted small">
                  {t.vendor_name && <>Vendor: {t.vendor_name} · </>}
                  {t.pnr_booking_id && <>PNR: {t.pnr_booking_id} · </>}
                  Added {formatDateTime(t.uploaded_at)}
                  {t.uploaded_by_name ? ` by ${t.uploaded_by_name}` : ' by vendor'}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
};

export default TicketList;
