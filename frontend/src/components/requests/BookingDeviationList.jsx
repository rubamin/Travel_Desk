import React from 'react';
import { formatDateTime } from '../../utils/dateFormat';
import { rupees } from '../../utils/currency';

const STATUS = {
  Pending: { badge: 'bg-danger', text: 'Pending approval' },
  Approved: { badge: 'bg-success', text: 'Deviation approved' },
  Rejected: { badge: 'bg-dark', text: 'Deviation rejected' },
  InWorkflow: { badge: 'bg-warning text-dark', text: 'In deviation workflow' }
};

/**
 * Bookings on a request that went above the traveler's policy limit
 * (`deviations` from GET /api/requests/:id/tickets): tickets Admin / HR
 * booked without a quotation and vendor quotations finalized above it.
 * Shown to the traveler and to Admin / HR (HR only gets their services).
 */
const BookingDeviationList = ({ deviations }) => {
  if (!deviations || deviations.length === 0) return null;
  const pending = deviations.filter((d) => d.status === 'Pending' || d.status === 'InWorkflow').length;
  const allApproved = deviations.every((d) => d.status === 'Approved');

  return (
    <div className={`card border-0 shadow-sm mb-4 border-start border-4 ${allApproved ? 'border-success' : 'border-danger'}`}>
      <div className="card-body">
        <h6 className={`fw-semibold mb-1 ${allApproved ? 'text-success' : 'text-danger'}`}>
          Policy Deviation{allApproved ? ' — Approved' : ''} — {deviations.length} booking{deviations.length === 1 ? '' : 's'} above the policy limit
        </h6>
        <p className="text-muted small mb-3">
          {pending > 0
            ? `${pending} still waiting for deviation approval.`
            : allApproved ? 'All deviations have been approved.' : 'All deviations have been decided.'}
        </p>
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead>
              <tr>
                <th>Sr. No</th>
                <th>Booking</th>
                <th>Amount (incl. GST)</th>
                <th>Policy Limit</th>
                <th>Above By</th>
                <th>Reason</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {deviations.map((d, index) => {
                const st = STATUS[d.status] || { badge: 'bg-secondary', text: d.status };
                const above = d.amount !== null && d.cap !== null ? d.amount - d.cap : null;
                return (
                  <tr key={d.key}>
                    <td className="text-muted">{index + 1}</td>
                    <td>
                      <div className="fw-semibold">{d.label}</div>
                      <div className="small text-muted">
                        {d.source}{d.enteredBy ? ` · ${d.enteredBy}` : ''}{d.enteredAt ? ` · ${formatDateTime(d.enteredAt)}` : ''}
                      </div>
                    </td>
                    <td className="fw-semibold text-danger">{rupees(d.amount)}</td>
                    <td>{rupees(d.cap)}</td>
                    <td>{above !== null && above > 0 ? rupees(above) : '—'}</td>
                    <td className="small" style={{ maxWidth: 260, whiteSpace: 'pre-line' }}>{d.reason || '—'}</td>
                    <td className="small">
                      <span className={`badge ${st.badge}`}>{st.text}</span>
                      {d.waitingOn && <div className="text-danger mt-1">Waiting on: {d.waitingOn}</div>}
                      {d.decisionComment && (
                        <div className="mt-1">
                          {d.decisionBy || '—'}: “{d.decisionComment}”
                          {d.decisionAt && <div className="text-muted">{formatDateTime(d.decisionAt)}</div>}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default BookingDeviationList;
