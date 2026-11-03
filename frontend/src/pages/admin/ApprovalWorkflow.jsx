import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import api from '../../services/api';
import { WORKFLOW_ROLE_LABELS } from '../../utils/rbac';
import EmployeeTypeahead from '../../components/booking/EmployeeTypeahead';

const TYPE_LABELS = {
  Car: 'Car',
  Train: 'Train',
  'Flight-Domestic': 'Flight (Domestic)',
  'Flight-International': 'Flight (International)'
};
const SPECIFIC_USER = 'SpecificUser';
const ROLE_OPTIONS = ['Manager', 'BusinessHead', 'HRAdmin', SPECIFIC_USER];
const MAX_STEPS = 6;
// A Specific User step is stored as 'User:<employee id>'.
const USER_PREFIX = 'User:';

const roleText = (role) => WORKFLOW_ROLE_LABELS[role] || role;

/**
 * One ordered list of approvers: add, move up / down, remove.
 * `label(step)` turns a step into display text; `onPickUser` remembers a
 * picked Specific User's name.
 */
const StepList = ({ title, help, steps, onChange, endLabel, label, onPickUser }) => {
  const [toAdd, setToAdd] = useState('Manager');
  const [pickedUser, setPickedUser] = useState(null);
  const [pickerKey, setPickerKey] = useState(0);

  const addStep = () => {
    if (toAdd !== SPECIFIC_USER) {
      onChange([...steps, toAdd]);
      return;
    }
    if (!pickedUser) return;
    onPickUser(pickedUser);
    onChange([...steps, `${USER_PREFIX}${pickedUser.id}`]);
    setPickedUser(null);
    setPickerKey((k) => k + 1); // clears the search box
  };

  const move = (index, delta) => {
    const next = [...steps];
    const target = index + delta;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <div className="card border-0 shadow-sm h-100">
      <div className="card-body">
        <h6 className="fw-semibold mb-1">{title}</h6>
        <p className="text-muted small mb-3">{help}</p>

        {steps.length === 0 ? (
          <div className="alert alert-warning small py-2">Add at least one approver.</div>
        ) : (
          <ol className="list-unstyled mb-3">
            {steps.map((role, index) => (
              // eslint-disable-next-line react/no-array-index-key
              <li key={`${role}-${index}`} className="d-flex align-items-center border rounded px-2 py-2 mb-2 bg-white">
                <span className="badge rounded-pill bg-primary me-2" style={{ minWidth: 28 }}>{index + 1}</span>
                <span className="fw-semibold flex-grow-1">
                  {label(role)}
                  {role.startsWith(USER_PREFIX) && <span className="badge bg-light text-muted border ms-2 fw-normal">{roleText(SPECIFIC_USER)}</span>}
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-link text-secondary p-1"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move ${label(role)} up`}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-link text-secondary p-1"
                  onClick={() => move(index, 1)}
                  disabled={index === steps.length - 1}
                  aria-label={`Move ${label(role)} down`}
                >
                  <ArrowDown size={16} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-link text-danger p-1"
                  onClick={() => onChange(steps.filter((_, i) => i !== index))}
                  aria-label={`Remove ${label(role)}`}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ol>
        )}

        <div className="d-flex gap-2">
          <select className="form-select form-select-sm" value={toAdd} onChange={(e) => setToAdd(e.target.value)} aria-label="Approver to add">
            {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{roleText(r)}</option>)}
          </select>
          <button
            type="button"
            className="btn btn-sm btn-outline-primary text-nowrap"
            onClick={addStep}
            disabled={steps.length >= MAX_STEPS || (toAdd === SPECIFIC_USER && !pickedUser)}
          >
            Add step
          </button>
        </div>
        {toAdd === SPECIFIC_USER && (
          <div className="mt-2">
            <EmployeeTypeahead
              key={pickerKey}
              purpose="traveler"
              placeholder="Search the person who must approve..."
              onSelect={(emp) => setPickedUser(emp)}
            />
            <div className="form-text">
              {pickedUser
                ? <>Selected: <strong>{pickedUser.employee_name} ({pickedUser.employee_code})</strong> — click Add step.</>
                : 'This one person approves every request of this type at this step (skipped on their own trip).'}
            </div>
          </div>
        )}

        {steps.length > 0 && (
          <div className="small text-muted mt-3">
            {['Submitted', ...steps.map(label), endLabel].join('  ›  ')}
          </div>
        )}
      </div>
    </div>
  );
};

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
    </div>
  );
};

export default ApprovalWorkflow;
