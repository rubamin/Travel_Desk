import React, { useEffect, useState } from 'react';
import { UserCheck } from 'lucide-react';
import api from '../../services/api';

/**
 * Travel bookings (`requestType` set): the request type's Approval
 * Workflow step by step, as configured by the Main Admin (see
 * backend/utils/approvalWorkflow.js: previewWorkflow).
 *
 * Group Booking: the approvers are resolved from ALL employee travelers
 * (`memberEmployeeIds` + the requester): the senior-most Reporting
 * Manager among them, up to the Business Head (backend/utils/
 * approvalWorkflow.js: resolveGroupApprovers). When a Business Head is
 * one of the travelers, the requester picks the approving Business Head
 * here (`businessHeadId` / `onBusinessHeadChange`; read-only when no
 * onBusinessHeadChange is given). `onPreview` gets every loaded preview.
 */
const WorkflowRoute = ({
  requestType, profile, isGroup, memberEmployeeIds, businessHeadId, onBusinessHeadChange, onPreview, hotelRequired, carRequired
}) => {
  const [preview, setPreview] = useState(null);
  const [businessHeads, setBusinessHeads] = useState([]);
  const memberKey = (memberEmployeeIds || []).filter(Boolean).join(',');
  const bhTravelling = Boolean(isGroup && preview?.businessHeadTravelling);

  useEffect(() => {
    let cancelled = false;
    api.get('/workflows/preview', {
      params: {
        requestType,
        travelerId: profile?.id || undefined,
        bookingFor: isGroup ? 'Group' : 'Self',
        memberIds: isGroup && memberKey ? memberKey : undefined,
        businessHeadId: isGroup && businessHeadId ? businessHeadId : undefined,
        // Hotel Required: the Hotel workflow's steps are added (backend mergeHotelSteps).
        // Each service runs its own workflow (backend database/scripts/047).
        hotelRequired: hotelRequired ? 'true' : undefined,
        carRequired: carRequired ? 'true' : undefined
      }
    })
      .then((res) => {
        if (cancelled) return;
        setPreview(res.data);
        if (onPreview) onPreview(res.data);
      })
      .catch(() => { if (!cancelled) setPreview(null); });
    return () => { cancelled = true; };
    // onPreview is a callback prop — not a reason to reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestType, profile?.id, isGroup, memberKey, businessHeadId, hotelRequired, carRequired]);

  // Business Heads to pick from, once one is travelling.
  useEffect(() => {
    if (!bhTravelling || !onBusinessHeadChange) return undefined;
    let cancelled = false;
    api.get('/workflows/business-heads', { params: { exclude: memberKey || undefined } })
      .then((res) => { if (!cancelled) setBusinessHeads(res.data.rows || []); })
      .catch(() => { if (!cancelled) setBusinessHeads([]); });
    return () => { cancelled = true; };
  }, [bhTravelling, memberKey, onBusinessHeadChange]);

  if (!preview) return null;

  const stepNote = (step) => {
    if (step.role === 'HRAdmin') return '';
    if (step.autoApproved) return ' — approved automatically (self approval)';
    if (step.role === 'SpecificUser' && (step.skipped || step.duplicate)) return ` — ${step.note || 'will be skipped'}`;
    if (step.skipped) return step.note ? ` — ${step.note.replace(/^Skipped — /, '')} (will be skipped)` : ' — not set in Employee Master, will be skipped';
    if (step.duplicate) return ' — same person as the earlier step, approves once';
    return '';
  };

  return (
    <div className="card border-0 bg-light">
      <div className="card-body d-flex align-items-start">
        <UserCheck size={20} className="text-primary me-3 mt-1" />
        <div>
          <div className="fw-semibold">Approval Route</div>
          {isGroup && (
            <div className="small text-muted">
              Decided automatically from everyone travelling — the senior-most Reporting Manager among the travelers, up to the Business Head.
            </div>
          )}
          {preview.specialWorkflow && (
            <div className="small"><span className="badge bg-info text-dark">Special workflow: {preview.specialWorkflow}</span></div>
          )}
          {isGroup && preview.groupNote && (
            <div className="small text-warning">{preview.groupNote} The Business Head approves.</div>
          )}
          {bhTravelling && onBusinessHeadChange && (
            <div className="my-2" style={{ maxWidth: 420 }}>
              <label className="form-label small fw-semibold mb-1" htmlFor="group-bh-approver">
                A Business Head is travelling — select the Business Head who will approve <span className="text-danger">*</span>
              </label>
              <select
                id="group-bh-approver"
                className={`form-select form-select-sm ${preview.businessHeadPicked ? '' : 'is-invalid'}`}
                value={businessHeadId || ''}
                onChange={(e) => onBusinessHeadChange(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">— Select Business Head —</option>
                {businessHeads.map((bh) => (
                  <option key={bh.id} value={bh.id}>
                    {bh.employee_name} ({bh.employee_code}){bh.department ? ` — ${bh.department}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          {bhTravelling && !onBusinessHeadChange && !preview.businessHeadPicked && (
            <div className="small text-danger">A Business Head is travelling — select the approving Business Head in the Booking For step.</div>
          )}
          {(preview.services && preview.services.length > 1 ? preview.services : [{ serviceType: null, approval: preview.approval, deviation: preview.deviation }]).map((svc) => (
            <div key={svc.serviceType || 'main'} className={svc.serviceType ? 'mt-2' : ''}>
              {svc.serviceType && <div className="small fw-semibold text-primary">{svc.label} — its own workflow</div>}
              <ol className="small text-muted mb-0 ps-3 mt-1">
                {svc.approval.map((step, index) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <li key={`${step.role}-${index}`} className={(step.skipped || step.duplicate) && step.role !== 'HRAdmin' ? 'text-decoration-line-through' : ''}>
                    {step.label}
                    {step.approverName ? <>: <strong>{step.approverName}</strong></> : null}
                    {stepNote(step)}
                  </li>
                ))}
              </ol>
              {Array.isArray(svc.deviation) && svc.deviation.length > 0 && (
                <>
                  <div className="fw-semibold small mt-1">If {svc.label || 'the booking'} is above / outside the travel policy (Policy Deviation)</div>
                  <ol className="small text-muted mb-0 ps-3">
                    {/* Every step the Main Admin set, Admin / HR included — the user sees the whole route. */}
                    {svc.deviation.map((step, index) => (
                      // eslint-disable-next-line react/no-array-index-key
                      <li key={`dev-${step.role}-${index}`} className={(step.skipped || step.duplicate) && step.role !== 'HRAdmin' ? 'text-decoration-line-through' : ''}>
                        {step.label}
                        {step.approverName ? <>: <strong>{step.approverName}</strong></> : null}
                        {stepNote(step)}
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/**
 * `profile` is the employee profile the request will be approved
 * against (the requester's own profile for Self/Visitor/Group, or the
 * selected employee's profile for On Behalf Of) — see
 * backend/utils/employeeProfile.js: resolveApproverForEmployee mirrors
 * this exact Reporting-Manager-then-Business-Head fallback.
 */
const ApprovalRoutePanel = ({
  profile, requestType = null, isGroup = false, memberEmployeeIds = [], businessHeadId = null, onBusinessHeadChange = null, onPreview = null,
  hotelRequired = false, carRequired = false
}) => {
  if (requestType || isGroup) {
    return (
      <WorkflowRoute
        requestType={requestType || 'Car'}
        profile={profile}
        isGroup={isGroup}
        memberEmployeeIds={memberEmployeeIds}
        businessHeadId={businessHeadId}
        onBusinessHeadChange={onBusinessHeadChange}
        onPreview={onPreview}
        hotelRequired={hotelRequired}
        carRequired={carRequired}
      />
    );
  }

  if (!profile) return null;

  const hasManager = Boolean(profile.reporting_manager_name && profile.reporting_manager_active !== false && profile.reporting_manager_active !== 0);
  const approverName = hasManager ? profile.reporting_manager_name : profile.business_head_name;
  const approverLevel = hasManager ? 'Reporting Manager' : profile.business_head_name ? 'Business Head' : null;

  return (
    <div className="card border-0 bg-light">
      <div className="card-body d-flex align-items-center">
        <UserCheck size={20} className="text-primary me-3" />
        <div>
          <div className="fw-semibold">Approval Route</div>
          {approverName ? (
            <div className="text-muted small">
              This request will be routed to <strong>{approverName}</strong> ({approverLevel}) for approval.
            </div>
          ) : (
            <div className="text-danger small">
              No Reporting Manager or Business Head is set for this employee — this request cannot be submitted until Employee Master is updated.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ApprovalRoutePanel;
