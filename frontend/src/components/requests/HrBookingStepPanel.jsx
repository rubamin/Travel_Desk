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
  requestId, refreshKey, showDecision = true, showUploadLink = true, onDecided, budgetCheck, budgetAmount
}) => {
  const [step, setStep] = useState(null);
  const [error, setError] = useState('');
  // "Send to Business Head before booking"
  const [referOpen, setReferOpen] = useState(false);
  const [referComment, setReferComment] = useState('');
  const [referring, setReferring] = useState(false);
  const [referMsg, setReferMsg] = useState(null);

  const sendToBusinessHead = async () => {
    setReferMsg(null);
    if (referComment.trim().length < 3) {
      setReferMsg({ type: 'danger', text: 'Write what the Business Head should check / approve.' });
      return;
    }
    setReferring(true);
    try {
      const res = await api.post(`/requests/${requestId}/hr-refer-bh`, { comment: referComment.trim() });
      setReferMsg({ type: 'success', text: res.data.message });
      setReferComment('');
      setReferOpen(false);
      onDecided?.();
      load();
    } catch (err) {
      setReferMsg({ type: 'danger', text: err.response?.data?.message || 'Could not send it to the Business Head.' });
    } finally {
      setReferring(false);
    }
  };

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/requests/${requestId}/hr-step`);
      setStep(res.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load the Admin / HR booking status.');
    }
  }, [requestId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  if (error) return <div className="alert alert-danger">{error}</div>;
  if (referMsg?.type === 'success' && (!step || !step.stepOpen)) return <div className="alert alert-success">{referMsg.text}</div>;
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
              <h6 className="fw-semibold mb-1">Admin / HR step — book, then approve</h6>
              <p className="text-muted small mb-0">
                Each Admin / HR books their service and then approves. The request moves to the next approver only when
                every service below is approved. If a booked amount is above policy, it goes through the Policy Deviation workflow.
                The traveler sees the tickets only after the whole workflow is approved.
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

          {/* Admin / HR: get the Business Head's approval BEFORE booking. */}
          {step.businessHead && mine.length > 0 && myPending.length > 0 && (
            <div className="mt-3 pt-3 border-top">
              {!referOpen ? (
                <div className="d-flex flex-wrap align-items-center gap-2">
                  <button type="button" className="btn btn-outline-primary btn-sm" disabled={!step.businessHead.available}
                    onClick={() => { setReferOpen(true); setReferMsg(null); }}>
                    Send to Business Head for approval
                  </button>
                  <span className="small text-muted">
                    {step.businessHead.available
                      ? `Need the Business Head's OK before you book? ${step.businessHead.name} approves first, then it comes back to you to book.`
                      : `Not available: ${step.businessHead.reason}`}
                  </span>
                </div>
              ) : (
                <div>
                  <label className="form-label small fw-semibold">Comment for {step.businessHead.name} (Business Head) <span className="text-danger">*</span></label>
                  <textarea className="form-control form-control-sm" rows="2" maxLength={400} value={referComment}
                    onChange={(e) => setReferComment(e.target.value)}
                    placeholder="e.g. Only business class seats are available for these dates — please approve before I book" />
                  <div className="d-flex gap-2 mt-2">
                    <button type="button" className="btn btn-primary btn-sm" disabled={referring} onClick={sendToBusinessHead}>
                      {referring ? 'Sending...' : `Send to ${step.businessHead.name}`}
                    </button>
                    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setReferOpen(false)}>Cancel</button>
                  </div>
                </div>
              )}
              {referMsg && <div className={`alert alert-${referMsg.type} py-2 mt-2 mb-0 small`}>{referMsg.text}</div>}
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
              After every Admin / HR approves, this request will go through the <strong>Policy Deviation workflow</strong> instead of the normal one.
              {needsReasonInComment && <div className="mt-1 fw-semibold">Write the reason for the deviation in the comment before approving.</div>}
            </div>
          )}
        </div>
      </div>

      {showDecision && (
        <ApprovalDecisionPanel
          requestId={requestId}
          stage="HR"
          title="Admin / HR Decision"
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
