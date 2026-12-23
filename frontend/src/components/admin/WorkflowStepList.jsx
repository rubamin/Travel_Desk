import React, { useState } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { WORKFLOW_ROLE_LABELS } from '../../utils/rbac';
import EmployeeTypeahead from '../booking/EmployeeTypeahead';

// Shared by Approval Workflow's normal workflows and Special workflows.
export const TYPE_LABELS = {
  Car: 'Car',
  Train: 'Train',
  'Flight-Domestic': 'Flight (Domestic)',
  'Flight-International': 'Flight (International)',
  // Added to Train / Flight requests that have Hotel Required.
  Hotel: 'Hotel'
};
const SPECIFIC_USER = 'SpecificUser';
// Named steps: each goes to its dedicated person (see backend utils/approvalWorkflow.js).
const ROLE_OPTIONS = ['Manager', 'BusinessHead', 'CMD', 'HROptions', 'HRAdmin', SPECIFIC_USER];
// Self Approval: the traveler approves their own trip (automatically). Only
// offered in a Special workflow for one Specific user (allowSelf).
const SELF = 'Self';
const MAX_STEPS = 6;
// A Specific User step is stored as 'User:<employee id>'.
export const USER_PREFIX = 'User:';

export const roleText = (role) => WORKFLOW_ROLE_LABELS[role] || role;

/**
 * One ordered list of approvers: add, move up / down, remove.
 * `label(step)` turns a step into display text; `onPickUser` remembers a
 * picked Specific User's name.
 */
const StepList = ({ title, help, steps, onChange, endLabel, label, onPickUser, emptyText = 'Add at least one approver.', emptyVariant = 'warning', allowSelf = false }) => {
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
          <div className={`alert alert-${emptyVariant} small py-2`}>{emptyText}</div>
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
            {(allowSelf ? [...ROLE_OPTIONS, SELF] : ROLE_OPTIONS).map((r) => <option key={r} value={r}>{roleText(r)}</option>)}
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
        {toAdd === SELF && (
          <div className="form-text mt-2">
            The traveler approves their own request — this step is marked Approved automatically when it is reached.
          </div>
        )}
        {toAdd === SPECIFIC_USER && (
          <div className="mt-2">
            <EmployeeTypeahead
              key={pickerKey}
              purpose="admin"
              placeholder="Search the person who must approve..."
              onSelect={(emp) => setPickedUser(emp)}
            />
            <div className="form-text">
              {pickedUser
                ? <>Selected: <strong>{pickedUser.employee_name} ({pickedUser.employee_code}){pickedUser.is_active === false ? ' - Inactive' : ''}</strong> — click Add step.</>
                : 'This one person approves at this step (skipped on their own trip).'}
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

export default StepList;
