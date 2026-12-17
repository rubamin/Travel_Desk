import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import ApprovalDecisionPanel from './ApprovalDecisionPanel';
import { formatDateTime } from '../../utils/dateFormat';
import { rupees } from '../../utils/currency';

/**
 * The Admin / HR step of the approval workflow (GET /requests/:id/hr-step).
 *
 * Every mapped Admin / HR (one per service: Train / Flight / Car / Hotel)
 * first BOOKS their part — a ticket / document / remark + the amount
 * (incl. GST) on every booking — and only then can Approve. The step
 * closes when every service is approved; the booked amounts are then
 * checked against policy (above policy -> Policy Deviation workflow).
 *
 * Props:
 *   requestId, refreshKey (reload when bookings change),
 *   showDecision — render the Approve / Reject / Needs More Info panel,
 *   showUploadLink — link to the Tickets / Documents page,
 *   onDecided, budgetCheck, budgetAmount (passed to ApprovalDecisionPanel)
 */
const HrBookingStepPanel = ({
  requestId, refreshKey, showDecision = true, showUploadLink = true, onDecided, budgetCheck, budgetAmount,
  // One workflow per service (backend database/scripts/047): this service's Admin / HR - Booking step.
  service = null, serviceLabel = null
}) => {
  const [step, setStep] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const res = await api.get(`/requests/${requestId}/hr-step`, { params: { service: service || undefined } });
      setStep(res.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load the Admin / HR booking status.');
    }
  }, [requestId, service]);

  useEffect(() => { load(); }, [load, refreshKey]);

  if (error) return <div className="alert alert-danger">{error}</div>;
  if (!step || !step.stepOpen) return null;

  const mine = step.services.filter((s) => s.mine);
  const myPending = mine.filter((s) => !s.approved);
  const myOverPolicy = myPending.filter((s) => s.overPolicy);
  const needsReasonInComment = myOverPolicy.some((s) => !s.deviationReasonGiven);

  // eslint-disable-next-line no-nested-ternary
  const approveBlockedReason = mine.length === 0
    ? 'None of the services on this request are mapped to you.'
    // eslint-disable-next-line no-nested-ternary
    : myPending.length === 0
      ? 'You have already booked and approved your part — waiting on the other Admin / HR.'
      : !step.myReady
        ? 'Book every booking of your part first (ticket / document / remark + amount), then approve.'
        : null;

  return (
    <>
      <div className="card border-0 shadow-sm mb-4 border-start border-4 border-primary">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
            <div>
              <h6 className="fw-semibold mb-1">{serviceLabel ? `${serviceLabel} — ` : ''}Admin / HR step — book, then approve</h6>
              <p className="text-muted small mb-0">
                Admin / HR books {serviceLabel || 'their service'} and then approves; {serviceLabel || 'it'} then moves on in its own workflow.
                If the booked amount is above policy, it goes through the Policy Deviation workflow.
                The traveler sees the tickets once every service of the request is approved.
              </p>
            </div>
            {showUploadLink && mine.length > 0 && myPending.length > 0 && (
              <Link to={`/hr/requests/${requestId}/upload-ticket`} className="btn btn-primary btn-sm">Book / Upload Tickets</Link>
            )}
          </div>

          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th style={{ width: 60 }}>Sr. No</th>
                  <th>Service</th>
                  <th>Admin / HR</th>
                  <th>Booked (incl. GST)</th>
                  <th>Policy Limit</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {step.services.map((s, idx) => (
                  <tr key={s.serviceType}>
                    <td className="text-muted">{idx + 1}</td>
                    <td className="fw-semibold">
                      {s.serviceType}
                      {s.mine && <span className="badge bg-info text-dark ms-1">Yours</span>}
                    </td>
                    <td>{s.hrName || <span className="text-danger">Not mapped</span>}</td>
                    <td>
                      {s.mine ? (
                        <>
                          {s.quoteFinalized ? `Quotation ${rupees(s.total)}` : rupees(s.total)}
                          {s.overPolicy && <span className="badge bg-danger ms-1">Above policy</span>}
                        </>
                      ) : '—'}
                    </td>
                    <td>{s.mine ? (s.quoteFinalized ? 'Checked at quotation' : rupees(s.cap)) : '—'}</td>
                    <td>
                      {/* eslint-disable-next-line no-nested-ternary */}
                      {s.approved ? (
                        <span className="badge bg-success" title={formatDateTime(s.approvedAt)}>
                          Booked &amp; approved{s.approvedByName ? ` — ${s.approvedByName}` : ''}
                        </span>
                      ) : s.ready ? (
                        <span className="badge bg-primary">Booked — awaiting approval</span>
                      ) : (
                        <span className="badge bg-warning text-dark">Booking pending</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {(step.referrals || []).length > 0 && (
            <div className="small mt-3">
              {step.referrals.map((r, i) => (
                <div key={i} className={`alert py-2 mb-2 ${r.action === 'Approved' ? 'alert-success' : 'alert-light border'}`}>
                  <strong>Business Head{r.approver_name ? ` (${r.approver_name})` : ''}:</strong>{' '}
                  {r.action === 'Approved' ? 'approved before booking' : r.action}
                  {r.acted_at ? ` on ${formatDateTime(r.acted_at)}` : ''}
                  {r.comment ? <div className="text-muted">{r.comment}</div> : null}
                </div>
              ))}
            </div>
          )}

          {myPending.some((s) => s.missing.length > 0) && (
            <div className="alert alert-warning py-2 mt-3 mb-0 small">
              <div className="fw-semibold mb-1">Still to book before you can approve:</div>
              {myPending.flatMap((s) => s.missing).map((m) => <div key={m}>• {m}</div>)}
            </div>
          )}

          {myOverPolicy.length > 0 && (
            <div className="alert alert-danger py-2 mt-3 mb-0 small">
              {myOverPolicy.map((s) => (
                <div key={s.serviceType}>
                  {s.serviceType}: booked {rupees(s.total)} is above the policy limit of {rupees(s.cap)}{s.basis ? ` (${s.basis})` : ''}.
                </div>
              ))}
              After approval, {serviceLabel || 'this service'} goes through the <strong>Policy Deviation workflow</strong> instead of the normal one.
              {needsReasonInComment && <div className="mt-1 fw-semibold">Write the reason for the deviation in the comment before approving.</div>}
            </div>
          )}
        </div>
      </div>

      {showDecision && (
        <ApprovalDecisionPanel
          requestId={requestId}
          stage="HR"
          title={serviceLabel ? `${serviceLabel} — Admin / HR Decision` : 'Admin / HR Decision'}
          service={service}
          onDecided={() => { load(); onDecided?.(); }}
          budgetCheck={budgetCheck}
          budgetAmount={budgetAmount}
          approveBlockedReason={approveBlockedReason}
          approveLabel={myPending.length > 0 ? `Approve my part (${myPending.map((s) => s.serviceType).join(', ')})` : 'Approve'}
          commentPlaceholder={needsReasonInComment
            ? 'Reason for the policy deviation (required to approve) / comment for reject or needs more info'
            : undefined}
        />
      )}
    </>
  );
};

export default HrBookingStepPanel;
