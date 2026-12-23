import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import EmployeeTypeahead from '../booking/EmployeeTypeahead';
import StepList, { TYPE_LABELS, USER_PREFIX, roleText } from './WorkflowStepList';
import { formatDateTime } from '../../utils/dateFormat';
import { useColumnFilters, FilterRow, filterRows } from '../common/ColumnFilters';
import TableFooter from '../common/TableFooter';

// Main Admin > Approval Workflow > Special workflows.
// A different workflow for one specific user, a post (designation), a
// department or a role. Everyone else keeps the normal workflow. When a
// traveler matches several, the most specific wins:
// Specific user > Post > Department > Role (backend/utils/workflowRules.js).

const emptyRule = {
  ruleId: null,
  name: '',
  matchType: 'Department',
  matchValue: '',
  matchUserName: '',
  requestTypes: [],
  approval: ['Manager', 'HRAdmin'],
  deviation: [],
  isActive: true
};

const PRIORITY_NOTE = 'If a traveler matches more than one special workflow, the most specific one is used: '
  + 'Specific user, then Post, then Department, then Role. Travelers who match none follow the normal workflow.';

const errorText = (err, fallback) => err.response?.data?.message || fallback;

const SpecialWorkflows = () => {
  const [rules, setRules] = useState(null);
  const [options, setOptions] = useState({ designations: [], departments: [], roles: [], matchTypes: [], requestTypes: Object.keys(TYPE_LABELS) });
  const [userNames, setUserNames] = useState({});
  const [form, setForm] = useState(null); // rule being added / edited
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [pickerKey, setPickerKey] = useState(0);
  const cf = useColumnFilters();

  const apply = (data) => {
    setRules(data.rules || []);
    setUserNames((prev) => ({ ...prev, ...(data.users || {}) }));
  };

  const load = useCallback(async () => {
    try {
      const response = await api.get('/workflows/rules');
      apply(response.data);
      if (response.data.options) setOptions(response.data.options);
    } catch (err) {
      setMessage({ type: 'danger', text: errorText(err, 'Could not load the special workflows.') });
      setRules([]);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const stepLabel = (step) => (step.startsWith(USER_PREFIX)
    ? userNames[step.slice(USER_PREFIX.length)] || `User #${step.slice(USER_PREFIX.length)}`
    : roleText(step));
  const rememberUser = (emp) => setUserNames((prev) => ({ ...prev, [emp.id]: `${emp.employee_name} (${emp.employee_code})` }));

  const matchTypeLabel = (code) => options.matchTypes.find((m) => m.code === code)?.label || code;
  const matchText = (rule) => {
    if (rule.matchType === 'User') return rule.matchUserName || `Employee #${rule.matchValue}`;
    if (rule.matchType === 'Role') return options.roles.find((r) => r.code === rule.matchValue)?.label || rule.matchValue;
    return rule.matchValue;
  };

  const call = async (fn, fallback) => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fn();
      apply(response.data);
      setMessage({ type: 'success', text: response.data.message });
      return true;
    } catch (err) {
      setMessage({ type: 'danger', text: errorText(err, fallback) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const body = { ...form };
    const ok = await call(
      () => (form.ruleId ? api.put(`/workflows/rules/${form.ruleId}`, body) : api.post('/workflows/rules', body)),
      'Could not save the special workflow.'
    );
    if (ok) setForm(null);
  };

  const remove = (rule) => {
    if (!window.confirm(`Delete the special workflow "${rule.name}"?\n\nThose travelers will follow the normal workflow again. Requests already in approval keep their steps.`)) return;
    call(() => api.delete(`/workflows/rules/${rule.ruleId}`), 'Could not delete the special workflow.');
  };

  const toggleActive = (rule) => call(
    () => api.put(`/workflows/rules/${rule.ruleId}/active`, { isActive: !rule.isActive }),
    'Could not switch the special workflow.'
  );

  const setField = (name, value) => setForm((f) => ({ ...f, [name]: value }));
  const toggleType = (type) => setForm((f) => ({
    ...f,
    requestTypes: f.requestTypes.includes(type) ? f.requestTypes.filter((t) => t !== type) : [...f.requestTypes, type]
  }));

  if (rules === null) return <p className="text-muted">Loading…</p>;

  const shownRules = filterRows(rules, cf.debounced, {
    name: (r) => r.name,
    applies: (r) => `${matchTypeLabel(r.matchType)} ${matchText(r)}`,
    types: (r) => (r.requestTypes.length ? r.requestTypes.map((t) => TYPE_LABELS[t] || t).join(' ') : 'All'),
    approval: (r) => r.approval.map(stepLabel).join(' '),
    deviation: (r) => (r.deviation.length ? r.deviation.map(stepLabel).join(' ') : 'Normal'),
    active: (r) => (r.isActive ? 'On' : 'Off')
  }, ['active']);

  // ------------------------------------------------------------ form
  if (form) {
    const valueChoices = form.matchType === 'Designation' ? options.designations : options.departments;
    return (
      <div>
        <button type="button" className="btn btn-link px-0 mb-2" onClick={() => { setForm(null); setMessage(null); }}>&larr; All special workflows</button>
        <h5 className="fw-bold mb-3">{form.ruleId ? `Edit "${form.name}"` : 'New special workflow'}</h5>
        {message && <div className={`alert alert-${message.type}`}>{message.text}</div>}

        <div className="card border-0 shadow-sm mb-3">
          <div className="card-body">
            <div className="row g-3">
              <div className="col-md-4">
                <label className="form-label fw-semibold" htmlFor="rule-name">Name</label>
                <input id="rule-name" className="form-control" maxLength={150} placeholder="e.g. Plant heads - direct to BH"
                  value={form.name} onChange={(e) => setField('name', e.target.value)} />
              </div>
              <div className="col-md-3">
                <label className="form-label fw-semibold" htmlFor="rule-type">Applies to</label>
                <select id="rule-type" className="form-select" value={form.matchType}
                  onChange={(e) => { setField('matchType', e.target.value); setField('matchValue', ''); setField('matchUserName', ''); setPickerKey((k) => k + 1); }}>
                  {options.matchTypes.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                </select>
              </div>
              <div className="col-md-5">
                <label className="form-label fw-semibold" htmlFor="rule-value">{matchTypeLabel(form.matchType)}</label>
                {form.matchType === 'User' && (
                  <>
                    <EmployeeTypeahead
                      key={pickerKey}
                      purpose="admin"
                      placeholder="Search the employee..."
                      onSelect={(emp) => { setField('matchValue', String(emp.id)); setField('matchUserName', `${emp.employee_name} (${emp.employee_code})`); }}
                    />
                    {form.matchValue && <div className="form-text">Selected: <strong>{form.matchUserName || `Employee #${form.matchValue}`}</strong></div>}
                  </>
                )}
                {form.matchType === 'Role' && (
                  <select id="rule-value" className="form-select" value={form.matchValue} onChange={(e) => setField('matchValue', e.target.value)}>
                    <option value="">Choose a role…</option>
                    {options.roles.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                  </select>
                )}
                {(form.matchType === 'Designation' || form.matchType === 'Department') && (
                  <>
                    <input
                      id="rule-value"
                      className="form-control"
                      list="rule-value-options"
                      placeholder={`Type or pick a ${form.matchType === 'Designation' ? 'post' : 'department'}…`}
                      value={form.matchValue}
                      onChange={(e) => setField('matchValue', e.target.value)}
                    />
                    <datalist id="rule-value-options">
                      {valueChoices.map((v) => <option key={v} value={v} />)}
                    </datalist>
                    <div className="form-text">Matched to Employee Master (capital / small letters don&apos;t matter).</div>
                  </>
                )}
              </div>
              <div className="col-12">
                <div className="fw-semibold mb-1">Request types</div>
                <div className="d-flex flex-wrap gap-4">
                  {options.requestTypes.map((type) => (
                    <div className="form-check" key={type}>
                      <input className="form-check-input" type="checkbox" id={`rt-${type}`}
                        checked={form.requestTypes.includes(type)} onChange={() => toggleType(type)} />
                      <label className="form-check-label" htmlFor={`rt-${type}`}>{TYPE_LABELS[type] || type}</label>
                    </div>
                  ))}
                </div>
                <div className="form-text">None ticked = all request types.</div>
              </div>
              <div className="col-12">
                <div className="form-check form-switch">
                  <input className="form-check-input" type="checkbox" role="switch" id="rule-active"
                    checked={form.isActive} onChange={(e) => setField('isActive', e.target.checked)} />
                  <label className="form-check-label" htmlFor="rule-active">Active (switch off to use the normal workflow for now)</label>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="row g-3 mb-3">
          <div className="col-lg-6">
            <StepList
              title="Approval steps"
              help="These approvers replace the normal approval steps for the travelers this workflow applies to. Use Specific Approver to add a named person."
              steps={form.approval}
              onChange={(steps) => setField('approval', steps)}
              endLabel="Ready for booking"
              label={stepLabel}
              onPickUser={rememberUser}
              allowSelf={form.matchType === 'User'}
            />
          </div>
          <div className="col-lg-6">
            <StepList
              title="Policy deviation approvers (optional)"
              help="Leave empty to use the normal policy deviation approvers."
              steps={form.deviation}
              onChange={(steps) => setField('deviation', steps)}
              endLabel="Booking confirmed"
              label={stepLabel}
              onPickUser={rememberUser}
              allowSelf={form.matchType === 'User'}
              emptyText="Empty: the normal policy deviation approvers are used."
              emptyVariant="light border"
            />
          </div>
        </div>

        <div className="small text-muted mb-3">{PRIORITY_NOTE}</div>
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || form.approval.length === 0}>
            {busy ? 'Saving…' : 'Save special workflow'}
          </button>
          <button type="button" className="btn btn-outline-secondary" onClick={() => { setForm(null); setMessage(null); }} disabled={busy}>Cancel</button>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------ list
  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
        <p className="text-muted small mb-0" style={{ maxWidth: 760 }}>
          Give a specific user, post (designation), department or role their own approval steps — for example send all
          Plant Heads straight to a named person. {PRIORITY_NOTE}
        </p>
        <button type="button" className="btn btn-primary" onClick={() => { setMessage(null); setPickerKey((k) => k + 1); setForm({ ...emptyRule }); }}>
          + Add special workflow
        </button>
      </div>

      {message && <div className={`alert alert-${message.type}`}>{message.text}</div>}

      {rules.length === 0 ? (
        <div className="card border-0 shadow-sm"><div className="card-body text-muted">No special workflows yet — everyone follows the normal workflow.</div></div>
      ) : (
        <div className="card border-0 shadow-sm">
          <div className="table-responsive">
            <table className="table align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>Sr. No</th>
                  <th>Name</th>
                  <th>Applies to</th>
                  <th>Request types</th>
                  <th>Approval steps</th>
                  <th>Deviation</th>
                  <th>Active</th>
                  <th />
                </tr>
                <FilterRow columns={[null, { key: 'name' }, { key: 'applies' }, { key: 'types' }, { key: 'approval' }, { key: 'deviation' }, { key: 'active', options: ['On', 'Off'] }, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {shownRules.map((rule, index) => (
                  <tr key={rule.ruleId} className={rule.isActive ? '' : 'table-secondary'}>
                    <td className="text-muted">{index + 1}</td>
                    <td>
                      <div className="fw-semibold">{rule.name}</div>
                      {rule.updatedAt && <div className="small text-muted">{rule.updatedByName || 'Admin'} · {formatDateTime(rule.updatedAt)}</div>}
                    </td>
                    <td><span className="text-muted small">{matchTypeLabel(rule.matchType)}:</span> <strong>{matchText(rule)}</strong></td>
                    <td className="small">{rule.requestTypes.length ? rule.requestTypes.map((t) => TYPE_LABELS[t] || t).join(', ') : 'All'}</td>
                    <td className="small">{rule.approval.map(stepLabel).join(' › ')}</td>
                    <td className="small">{rule.deviation.length ? rule.deviation.map(stepLabel).join(' › ') : <span className="text-muted">Normal</span>}</td>
                    <td>
                      <div className="form-check form-switch mb-0">
                        <input className="form-check-input" type="checkbox" role="switch" checked={rule.isActive}
                          disabled={busy} onChange={() => toggleActive(rule)} aria-label={`Switch ${rule.name} on or off`} />
                      </div>
                    </td>
                    <td className="text-end text-nowrap">
                      <button type="button" className="btn btn-sm btn-outline-primary me-2"
                        onClick={() => { setMessage(null); setPickerKey((k) => k + 1); setForm({ ...emptyRule, ...rule, matchUserName: rule.matchUserName || '' }); }}>
                        Edit
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => remove(rule)} disabled={busy}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TableFooter className="px-3 pb-3" total={shownRules.length} unfilteredTotal={rules.length} filtered={cf.active} />
        </div>
      )}
    </div>
  );
};

export default SpecialWorkflows;
