import React, { useEffect, useState } from 'react';
import api from '../../services/api';

/**
 * Renders the Approve/Reject/Needs More Info (+ Escalate for the Reporting Manager)
 * action panel when the current viewer is actually the person who
 * needs to act next on this request.
 *
 * `budgetCheck` ({ maxAmount, isOverBudget } | null, from GET
 * /requests/:id — see requestController.js: getBudgetCheck, which
 * reuses policyValidation.js's validatePolicy()) drives BRD §7: "If
 * the requested travel budget exceeds the configured threshold, the
 * system displays a High Budget pop-up notification to alert the approver
 * before approval." The dismissible warning modal below fires
 * whenever budgetCheck.isOverBudget is true, for whichever stage is
 * currently reviewing, and the Approve button stays disabled until
 * it's been dismissed.
 */
const ApprovalDecisionPanel = ({
  requestId, stage, title, onDecided, budgetCheck, budgetAmount,
  // Admin / HR step: Approve stays disabled (with this reason) until their bookings are done.
  approveBlockedReason = null, approveLabel = 'Approve', commentPlaceholder,
  // `escalation`: the request was escalated / sent to this Business Head —
  // only "Approve Escalation" or "Reject" (Reject stops the request).
  // `allowEscalate`: show "Escalate to Business Head" (never for a Business Head).
  escalation = false, allowEscalate = true,
  // One workflow per service (backend database/scripts/047): which service's step this decides.
  service = null
}) => {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showBudgetWarning, setShowBudgetWarning] = useState(false);
  const [budgetWarningAcknowledged, setBudgetWarningAcknowledged] = useState(false);

  useEffect(() => {
    if (budgetCheck?.isOverBudget) {
      setShowBudgetWarning(true);
      setBudgetWarningAcknowledged(false);
    } else {
      setShowBudgetWarning(false);
      setBudgetWarningAcknowledged(true);
    }
  }, [budgetCheck]);

  const isOverBudget = Boolean(budgetCheck?.isOverBudget);
  const approveBlockedByBudget = isOverBudget && !budgetWarningAcknowledged;

  const decide = async (action) => {
    if (action !== 'Approved' && !comment) {
      setError('A comment is required for this action.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const endpoint = stage === 'Manager' ? 'manager-decision' : stage === 'HR' ? 'hr-decision' : 'bh-decision';
      const res = await api.post(`/requests/${requestId}/${endpoint}`, { action, comment, service: service || undefined });
      setComment('');
      if (res?.data?.message) setNotice(res.data.message);
      onDecided?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to record decision.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <h6 className="fw-semibold mb-3">{title || (stage === 'BH' ? 'Business Head — Policy Deviation Decision' : stage === 'Manager' ? 'Reporting Manager Decision' : stage === 'HR' ? 'Admin / HR Decision' : `${stage} Decision`)}</h6>

        {isOverBudget && (
          <div className="alert alert-danger d-flex justify-content-between align-items-center py-2">
            <span>
              This request's budget (₹{Number(budgetAmount || 0).toLocaleString('en-IN')}) exceeds the approved
              threshold of ₹{Number(budgetCheck.maxAmount).toLocaleString('en-IN')} — please review carefully before approving.
            </span>
            <span className="badge bg-danger ms-2">High Budget</span>
          </div>
        )}

        {error && <div className="alert alert-danger py-2">{error}</div>}
        {notice && <div className="alert alert-success py-2">{notice}</div>}
        {approveBlockedReason && <div className="alert alert-warning py-2 small">{approveBlockedReason}</div>}
        <textarea
          className="form-control mb-3"
          rows="2"
          placeholder={commentPlaceholder || 'Comment (required for reject / needs more info / escalate)'}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <div className="d-flex gap-2 flex-wrap">
          <button
            className="btn btn-success"
            disabled={busy || approveBlockedByBudget || Boolean(approveBlockedReason)}
            title={approveBlockedReason || (approveBlockedByBudget ? 'Review the High Budget notice before approving' : undefined)}
            onClick={() => decide('Approved')}
            type="button"
          >
            {escalation ? 'Approve Escalation' : approveLabel}
          </button>
          {stage !== 'BH' && !escalation && (
            <button className="btn btn-outline-warning" disabled={busy} onClick={() => decide('NeedsMoreInfo')} type="button">Needs More Info</button>
          )}
          <button className="btn btn-outline-danger" disabled={busy} onClick={() => decide('Rejected')} type="button">Reject</button>
          {stage === 'Manager' && !escalation && allowEscalate && (
            <button className="btn btn-outline-info" disabled={busy} onClick={() => decide('Escalated')} type="button">Escalate to Business Head</button>
          )}
        </div>
      </div>

      {showBudgetWarning && (
        <>
          <div className="modal show d-block" tabIndex="-1" role="dialog" aria-modal="true">
            <div className="modal-dialog modal-dialog-centered" role="document">
              <div className="modal-content">
                <div className="modal-header border-0">
                  <h5 className="modal-title text-danger">High Budget</h5>
                  <button
                    type="button"
                    className="btn-close"
                    aria-label="Close"
                    onClick={() => {
                      setBudgetWarningAcknowledged(true);
                      setShowBudgetWarning(false);
                    }}
                  />
                </div>
                <div className="modal-body">
                  This request exceeds the approved budget threshold of ₹{Number(budgetCheck.maxAmount).toLocaleString('en-IN')} — please review before approving.
                </div>
                <div className="modal-footer border-0">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setBudgetWarningAcknowledged(true);
                      setShowBudgetWarning(false);
                    }}
                  >
                    I've reviewed this
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div className="modal-backdrop show" />
        </>
      )}
    </div>
  );
};

export default ApprovalDecisionPanel;