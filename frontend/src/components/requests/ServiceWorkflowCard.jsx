import React, { useState } from 'react';
import api from '../../services/api';
import ApprovalDecisionPanel from './ApprovalDecisionPanel';
import TravelOptionsPanel from './TravelOptionsPanel';
import HrBookingStepPanel from './HrBookingStepPanel';
import { WORKFLOW_ROLE_LABELS } from '../../utils/rbac';
import { formatDateTime } from '../../utils/dateFormat';

/**
 * One service of a request (Train / Flight / Car / Hotel) and ITS OWN
 * approval workflow (backend database/scripts/047): every service runs the
 * workflow of its own tab, side by side. Shows where it stands, its steps,
 * and — for whoever acts on it now — the Travel Options, Admin / HR booking
 * or approve / reject / send back panel. When it was sent back, the
 * requester replies and resubmits just this service here.
 *
 * `track` is one entry of GET /requests/:id -> tracks.
 */
const STATUS_STYLE = {
  'Pending Manager': 'bg-warning text-dark',
  'Pending HR': 'bg-warning text-dark',
  'Needs More Info': 'bg-info text-dark',
  Rejected: 'bg-danger',
  Approved: 'bg-success'
};

function statusText(track) {
  if (track.status === 'Pending Manager') {
    const role = WORKFLOW_ROLE_LABELS[track.level] || track.levelLabel || 'Approver';
    return `Pending ${role}${track.approverName ? ` — ${track.approverName}` : ''}`;
  }
  if (track.status === 'Pending HR') {
    if (track.level === 'HROptions') return track.optionsStatus === 'Shared' ? 'Options shared — awaiting traveler' : 'Pending Admin / HR — Travel Options';
    return 'Pending Admin / HR — Booking';
  }
  if (track.status === 'Needs More Info') return 'Sent back — needs more info';
  return track.status;
}

const actionStyle = (action) => ({
  Approved: 'text-success', Rejected: 'text-danger', NeedsMoreInfo: 'text-info', Skipped: 'text-muted', Pending: 'text-warning'
}[action] || 'text-muted');

const ServiceWorkflowCard = ({
  requestId, track, approvalLog, role, refreshKey, onChanged, budgetCheck, budgetAmount
}) => {
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const steps = (approvalLog || [])
    .filter((a) => !a.claim_id && a.service_type === track.service)
    .sort((a, b) => a.log_id - b.log_id);
  const isHrSide = role === 'HRAdmin' || role === 'MainAdmin';
  const hrBookingOpen = track.status === 'Pending HR' && (!track.level || track.level === 'HRAdmin');
  const escalation = ['Escalation', 'HRReferral'].includes(track.openStepStage);

  const resubmit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.post(`/requests/${requestId}/services/${encodeURIComponent(track.service)}/resubmit`, { comment: reply });
      setMsg({ type: 'success', text: r.data?.message || 'Resubmitted.' });
      setReply('');
      onChanged?.();
    } catch (err) {
      setMsg({ type: 'danger', text: err.response?.data?.message || 'Failed to resubmit.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card border-0 shadow-sm mb-4 border-start border-4 border-primary">
      <div className="card-body">
        <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
          <div>
            <h6 className="fw-semibold mb-1">
              {track.label} workflow
              {track.covers && track.covers.length > 1 && (
                <span className="text-muted fw-normal small"> (also covers {track.covers.filter((c) => c !== track.service).join(', ')})</span>
              )}
            </h6>
            {track.since && track.status !== 'Approved' && track.status !== 'Rejected' && (
              <div className="small text-muted">Since {formatDateTime(track.since)}</div>
            )}
          </div>
          <span className={`badge ${STATUS_STYLE[track.status] || 'bg-secondary'}`}>{statusText(track)}</span>
        </div>

        {steps.length > 0 && (
          <ol className="small mb-2 ps-3">
            {steps.map((a) => (
              <li key={a.log_id}>
                {WORKFLOW_ROLE_LABELS[a.approval_level] || a.approval_level}
                {a.workflow_stage === 'Deviation' ? ' (Policy Deviation)' : ''}
                {a.approver_name ? ` — ${a.approver_name}` : ''}
                {': '}
                <span className={`fw-semibold ${actionStyle(a.action)}`}>{a.action === 'NeedsMoreInfo' ? 'Sent back' : a.action}</span>
              </li>
            ))}
          </ol>
        )}

        {track.optionsDeviation && (
          <div className="alert alert-danger py-2 small mb-2">
            Policy alert: the confirmed {track.label} amount is outside the traveler&apos;s travel policy.
          </div>
        )}

        {track.status === 'Needs More Info' && (
          <div className="alert alert-info py-2 small mb-2">
            <div><strong>Sent back for more information:</strong> {track.sentBackComment || '—'}</div>
            {track.canResubmit && (
              <div className="mt-2">
                {msg && <div className={`alert alert-${msg.type} py-1 mb-2`}>{msg.text}</div>}
                <textarea
                  className="form-control form-control-sm mb-2"
                  rows={2}
                  maxLength={1000}
                  placeholder={`Your reply about ${track.label} (what you changed / the information asked for)`}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                />
                <button type="button" className="btn btn-primary btn-sm" disabled={busy || reply.trim().length < 2} onClick={resubmit}>
                  Reply &amp; Resubmit {track.label}
                </button>
                <div className="text-muted mt-1">Only the {track.label} workflow starts again; the other services are not affected.</div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="px-3">
        {track.canDecide && (
          <>
            {escalation && (
              <div className="alert alert-info py-2">
                {track.label} was escalated to the Business Head. Its later steps wait for this decision —
                <strong> Approve Escalation</strong> sends it back to the step that escalated it; <strong>Reject</strong> stops {track.label}.
              </div>
            )}
            <ApprovalDecisionPanel
              requestId={requestId}
              stage="Manager"
              service={track.service}
              title={escalation
                ? `${track.label} — Business Head Escalation Decision`
                : `${track.label} — ${WORKFLOW_ROLE_LABELS[track.level] || 'Reporting Manager'} Decision`}
              onDecided={onChanged}
              budgetCheck={budgetCheck}
              budgetAmount={budgetAmount}
              escalation={escalation}
              allowEscalate={!track.escalatedOnce && !['BusinessHead', 'CMD'].includes(role) && !['BusinessHead', 'CMD'].includes(track.level)}
            />
          </>
        )}
        <TravelOptionsPanel key={`${track.service}-${refreshKey}`} requestId={requestId} service={track.service} onChanged={onChanged} />
        {hrBookingOpen && (
          <HrBookingStepPanel
            requestId={requestId}
            service={track.service}
            serviceLabel={track.label}
            refreshKey={refreshKey}
            showDecision={isHrSide}
            showUploadLink={isHrSide}
            onDecided={onChanged}
            budgetCheck={budgetCheck}
            budgetAmount={budgetAmount}
          />
        )}
      </div>
    </div>
  );
};

export default ServiceWorkflowCard;
