import React, { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../services/api';
import StepList, { TYPE_LABELS, USER_PREFIX, roleText } from '../../components/admin/WorkflowStepList';
import SpecialWorkflows from '../../components/admin/SpecialWorkflows';

const ApprovalWorkflow = () => {
  const [workflows, setWorkflows] = useState(null);
  // Specific User names: { [employee id]: 'Name (CODE)' }.
  const [userNames, setUserNames] = useState({});
  const [activeType, setActiveType] = useState('Car');
  const [approval, setApproval] = useState([]);
  const [deviation, setDeviation] = useState([]);
  const [alsoApplyTo, setAlsoApplyTo] = useState([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  // 'normal' = per request type for everyone; 'special' = for a user / post / department / role.
  const [view, setView] = useState('normal');

  const load = useCallback(async () => {
    try {
      const response = await api.get('/workflows');
      setWorkflows(response.data.workflows);
      setUserNames((prev) => ({ ...prev, ...(response.data.users || {}) }));
    } catch (err) {
      setMessage({ type: 'danger', text: err.response?.data?.message || 'Could not load the approval workflows.' });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Switching type (or after load / save): start from what is saved.
  useEffect(() => {
    if (!workflows?.[activeType]) return;
    setApproval([...workflows[activeType].Approval]);
    setDeviation([...workflows[activeType].Deviation]);
    setAlsoApplyTo([]);
  }, [workflows, activeType]);

  const saved = workflows?.[activeType];
  const isDirty = useMemo(() => Boolean(saved) && (
    JSON.stringify(saved.Approval) !== JSON.stringify(approval)
    || JSON.stringify(saved.Deviation) !== JSON.stringify(deviation)
    || alsoApplyTo.length > 0
  ), [saved, approval, deviation, alsoApplyTo]);

  const switchType = (type) => {
    if (type === activeType) return;
    if (isDirty && !window.confirm('You have unsaved changes for this request type. Discard them?')) return;
    setMessage(null);
    setActiveType(type);
  };

  const toggleAlso = (type) => {
    setAlsoApplyTo((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const requestTypes = [activeType, ...alsoApplyTo];
      const response = await api.put('/workflows', { requestTypes, approval, deviation });
      setWorkflows(response.data.workflows);
      setUserNames((prev) => ({ ...prev, ...(response.data.users || {}) }));
      setMessage({ type: 'success', text: `Workflow saved for ${requestTypes.map((t) => TYPE_LABELS[t]).join(', ')}.` });
    } catch (err) {
      setMessage({ type: 'danger', text: err.response?.data?.message || 'Could not save the workflow.' });
    } finally {
      setSaving(false);
    }
  };

  if (!workflows) {
    return (
      <div className="p-4">
        <h2 className="fw-bold mb-1">Approval Workflow</h2>
        {message ? <div className={`alert alert-${message.type}`}>{message.text}</div> : <p className="text-muted">Loading…</p>}
      </div>
    );
  }

  const otherTypes = Object.keys(TYPE_LABELS).filter((t) => t !== activeType);
  const label = (step) => (step.startsWith(USER_PREFIX)
    ? userNames[step.slice(USER_PREFIX.length)] || `User #${step.slice(USER_PREFIX.length)}`
    : roleText(step));
  const rememberUser = (emp) => setUserNames((prev) => ({ ...prev, [emp.id]: `${emp.employee_name} (${emp.employee_code})` }));

  return (
    <div className="p-4">
      <h2 className="fw-bold mb-1">Approval Workflow</h2>
      <p className="text-muted mb-4" style={{ maxWidth: 760 }}>
        Choose who approves each type of travel request, and in which order. Each person approves in turn — the request
        moves to the next step only after the previous one approves. New requests follow the saved workflow; requests
        already in approval keep the steps they started with.
      </p>

      <ul className="nav nav-pills mb-3 gap-2">
        <li className="nav-item">
          <button type="button" className={`nav-link ${view === 'normal' ? 'active' : 'border'}`} onClick={() => setView('normal')}>
            Normal workflow (everyone)
          </button>
        </li>
        <li className="nav-item">
          <button type="button" className={`nav-link ${view === 'special' ? 'active' : 'border'}`} onClick={() => setView('special')}>
            Special workflows (user / post / department / role)
          </button>
        </li>
      </ul>

      {view === 'special' && <SpecialWorkflows />}

      {view === 'normal' && (
      <>
      <ul className="nav nav-tabs mb-3">
        {Object.entries(TYPE_LABELS).map(([type, text]) => (
          <li className="nav-item" key={type}>
            <button type="button" className={`nav-link ${activeType === type ? 'active' : ''}`} onClick={() => switchType(type)}>
              {text}
              {workflows[type]?.isDefault?.Approval && <span className="badge bg-light text-muted border ms-2 fw-normal">default</span>}
            </button>
          </li>
        ))}
      </ul>

      {message && <div className={`alert alert-${message.type}`}>{message.text}</div>}

      <div className="row g-3 mb-3">
        <div className="col-lg-6">
          <StepList
            title="Approval steps"
            help="After the traveler submits, the request goes to these approvers one by one. Admin / HR is whoever is mapped to the request's service and profit center."
            steps={approval}
            onChange={setApproval}
            endLabel="Ready for booking"
            label={label}
            onPickUser={rememberUser}
          />
        </div>
        <div className="col-lg-6">
          <StepList
            title="Policy deviation approvers"
            help="When Admin / HR enters a booking amount above the traveler's travel / hotel policy limit, the booking waits for these approvers one by one before it is confirmed."
            steps={deviation}
            onChange={setDeviation}
            endLabel="Booking confirmed"
            label={label}
            onPickUser={rememberUser}
          />
        </div>
      </div>

      <div className="card border-0 shadow-sm mb-3">
        <div className="card-body">
          <div className="fw-semibold mb-2">Use the same workflow for</div>
          <div className="d-flex flex-wrap gap-4">
            {otherTypes.map((type) => (
              <div className="form-check" key={type}>
                <input
                  className="form-check-input"
                  type="checkbox"
                  id={`also-${type}`}
                  checked={alsoApplyTo.includes(type)}
                  onChange={() => toggleAlso(type)}
                />
                <label className="form-check-label" htmlFor={`also-${type}`}>{TYPE_LABELS[type]}</label>
              </div>
            ))}
          </div>
          <div className="form-text">Ticked types get exactly these approval and deviation steps when you save.</div>
        </div>
      </div>

      <div className="small text-muted mb-3">
        Reporting Manager and Business Head are taken from the traveler&apos;s Employee Master record. If one is not set,
        that step is skipped and noted on the request&apos;s timeline. A Specific Approver is the one person you pick —
        skipped when they are inactive, travelling on / raising the request, or already approve an earlier step. For a
        Group Booking where a Business Head is travelling, the requester picks the Business Head who approves.
      </div>

      <div className="d-flex gap-2">
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving || approval.length === 0 || deviation.length === 0 || !isDirty}>
          {saving ? 'Saving…' : 'Save workflow'}
        </button>
        <button
          type="button"
          className="btn btn-outline-secondary"
          disabled={!isDirty || saving}
          onClick={() => { setApproval([...saved.Approval]); setDeviation([...saved.Deviation]); setAlsoApplyTo([]); setMessage(null); }}
        >
          Undo changes
        </button>
      </div>
      </>
      )}
    </div>
  );
};

export default ApprovalWorkflow;
