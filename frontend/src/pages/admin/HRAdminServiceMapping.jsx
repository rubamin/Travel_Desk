import React, { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../services/api';
import { roleLabel, userOptionLabel } from '../../utils/rbac';
import MultiCheckSelect from '../../components/common/MultiCheckSelect';
import { isoDateToDisplay } from '../../utils/dateFormat';
import { EXPENSE_MODULE_ENABLED } from '../../utils/features';
import { useColumnFilters, FilterRow, filterRows } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';

const FINANCE = 'Finance';

// Same order + wording as the Travel Desk contact sheet.
const SERVICES = [
  { value: 'Car', label: 'Taxi Booking' },
  { value: 'Flight-Domestic', label: 'Domestic Flight Booking' },
  { value: 'Flight-International', label: 'International Flight Booking' },
  { value: 'Hotel', label: 'Hotel Booking (Domestic & International)' },
  { value: 'Train', label: 'Train Booking' },
  // Finance (expense claims) only while the expense module is on.
  ...(EXPENSE_MODULE_ENABLED ? [{ value: FINANCE, label: 'Finance (Expense Claims)' }] : [])
];
const serviceLabel = (value) => SERVICES.find((s) => s.value === value)?.label || value;
const PAGE_TITLE = EXPENSE_MODULE_ENABLED ? 'Admin / HR & Finance Mapping' : 'Admin / HR Mapping';

// Alternate user (optional, no dates): whenever the Responsible Person is
// on leave (they add it from My Profile), everything mapped to them goes
// to the alternate; the day after the leave it comes back to them.
const emptyForm = { mapping_ids: [], service_type: '', user_id: '', profit_centers: [], alt_user_id: '' };
const alternateIdOf = (alternate) => (alternate ? String(alternate.delegate_user_id) : '');

// Alternate cell: whether the person is on leave and who is covering.
const LeaveBadge = ({ leave, alternate }) => {
  if (leave?.on_leave_to) {
    return alternate?.in_force
      ? <span className="badge bg-warning text-dark">On leave till {isoDateToDisplay(leave.on_leave_to)} — alternate handling</span>
      : <span className="badge bg-danger">On leave till {isoDateToDisplay(leave.on_leave_to)} — no active alternate!</span>;
  }
  if (leave?.next_from) {
    return <span className="badge bg-info text-dark">Leave {isoDateToDisplay(leave.next_from)} – {isoDateToDisplay(leave.next_to)}</span>;
  }
  return null;
};

const headStyle = { background: '#1f4e79', color: '#fff', verticalAlign: 'middle' };

const HRAdminServiceMapping = () => {
  const [groups, setGroups] = useState([]);
  const cf = useColumnFilters();
  const [users, setUsers] = useState([]);
  const [profitCenters, setProfitCenters] = useState([]);
  const [message, setMessage] = useState('');
  const [conflicts, setConflicts] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [formMode, setFormMode] = useState('add');
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('');

  const [resolveRequestId, setResolveRequestId] = useState('');
  const [resolveResult, setResolveResult] = useState(null);
  const [resolveError, setResolveError] = useState('');

  const loadGroups = useCallback(async () => {
    try {
      const res = await api.get('/admin/hr-admin-mapping/service-groups');
      // Finance mappings stay saved but are not shown while the expense module is off.
      setGroups((res.data.rows || []).filter((g) => EXPENSE_MODULE_ENABLED || g.service_type !== FINANCE));
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to load mappings.');
    }
  }, []);

  useEffect(() => { loadGroups(); }, [loadGroups]);
  useEffect(() => {
    api.get('/admin/hr-admin-mapping/assignable-users').then((res) => setUsers(res.data.rows)).catch(() => {});
    api.get('/lookups/profit-centers').then((res) => setProfitCenters(res.data.profitCenters || [])).catch(() => {});
  }, []);

  const isFinance = form.service_type === FINANCE;
  const neededRole = isFinance ? FINANCE : 'HRAdmin';
  const roleUsers = users.filter((u) => u.role === neededRole);
  const selectedUser = users.find((u) => String(u.id) === String(form.user_id));

  // The user's alternate is per person (all their mappings), so take it
  // from any sheet row of that person.
  const alternateForUser = useCallback(
    (userId) => groups.find((g) => String(g.user_id) === String(userId) && g.alternate)?.alternate || null,
    [groups]
  );

  // Profit centers already taken for this service by OTHER rows — shown in
  // the picker so the admin sees the owner before saving.
  const takenBy = useMemo(() => {
    const map = new Map();
    const editing = new Set(form.mapping_ids);
    groups
      .filter((g) => g.service_type === form.service_type && !g.mapping_ids.some((id) => editing.has(id)))
      .forEach((g) => g.profit_centers.forEach((pc) => map.set(pc, g.employee_name)));
    return map;
  }, [groups, form.service_type, form.mapping_ids]);

  const profitCenterOptions = [
    { value: 'ALL', label: 'ALL (any profit center without its own mapping)' },
    ...profitCenters.map((pc) => ({ value: pc, label: pc }))
  ].map((o) => (takenBy.has(o.value) ? { ...o, label: `${o.label} — mapped to ${takenBy.get(o.value)}` } : o));

  const openAddForm = () => {
    setFormMode('add');
    setForm(emptyForm);
    setConflicts([]);
    setShowForm(true);
  };

  const openEditForm = (g) => {
    setFormMode('edit');
    setConflicts([]);
    setForm({
      mapping_ids: g.mapping_ids,
      service_type: g.service_type,
      user_id: String(g.user_id),
      profit_centers: g.profit_centers,
      alt_user_id: alternateIdOf(g.alternate)
    });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleServiceChange = (e) => {
    const serviceType = e.target.value;
    setConflicts([]);
    setForm((prev) => {
      const keepUser = users.find((u) => String(u.id) === String(prev.user_id))?.role === (serviceType === FINANCE ? FINANCE : 'HRAdmin');
      return {
        ...prev,
        service_type: serviceType,
        user_id: keepUser ? prev.user_id : '',
        alt_user_id: keepUser ? prev.alt_user_id : ''
      };
    });
  };

  const handleUserChange = (e) => {
    const userId = e.target.value;
    setForm((prev) => ({ ...prev, user_id: userId, alt_user_id: alternateIdOf(alternateForUser(userId)) }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage('');
    setConflicts([]);
    if (!form.service_type) { setMessage('Select a service.'); return; }
    if (!form.user_id) { setMessage('Select the Responsible Person.'); return; }
    if (form.profit_centers.length === 0) { setMessage('Select at least one profit center.'); return; }
    const hasAlternate = Boolean(form.alt_user_id);
    const previousAlternate = alternateIdOf(alternateForUser(form.user_id));

    setSaving(true);
    try {
      const response = await api.put('/admin/hr-admin-mapping/service-group', {
        mapping_ids: form.mapping_ids,
        service_type: form.service_type,
        user_id: Number(form.user_id),
        profit_centers: form.profit_centers
      });
      let alternateNote = '';
      if (hasAlternate && form.alt_user_id !== previousAlternate) {
        const alt = await api.put(`/admin/hr-admin-mapping/user/${form.user_id}/alternate`, {
          delegate_user_id: Number(form.alt_user_id)
        });
        alternateNote = ` ${alt.data.message}`;
      } else if (!hasAlternate && previousAlternate) {
        await api.delete(`/admin/hr-admin-mapping/user/${form.user_id}/alternate`);
        alternateNote = ' Alternate removed.';
      }
      setMessage(`${response.data.message}${alternateNote}`);
      setShowForm(false);
      loadGroups();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to save mapping.');
      setConflicts(err.response?.data?.conflicts || []);
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (g) => {
    const question = `Remove this mapping?\n\n${serviceLabel(g.service_type)} — ${g.profit_centers.join(', ')} — ${g.employee_name}`;
    if (!window.confirm(question)) return;
    setMessage('');
    try {
      const res = await api.post('/admin/hr-admin-mapping/service-group/remove', { mapping_ids: g.mapping_ids });
      setMessage(res.data.message);
      if (showForm && form.mapping_ids.some((id) => g.mapping_ids.includes(id))) setShowForm(false);
      loadGroups();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to remove mapping.');
    }
  };

  const handleResolve = async (e) => {
    e.preventDefault();
    setResolveError('');
    setResolveResult(null);
    try {
      const response = await api.get(`/admin/hr-admin-mapping/resolve/${resolveRequestId}`);
      setResolveResult(response.data);
    } catch (err) {
      setResolveError(err.response?.data?.message || 'Failed to resolve Admin / HR for this request.');
    }
  };

  const q = filter.trim().toLowerCase();
  const searchedGroups = q
    ? groups.filter((g) => [serviceLabel(g.service_type), g.employee_name, g.official_email, g.alternate?.delegate_name, ...g.profit_centers]
      .some((v) => String(v || '').toLowerCase().includes(q)))
    : groups;
  const visibleGroups = filterRows(searchedGroups, cf.debounced, {
    service: (g) => serviceLabel(g.service_type),
    profit_centers: (g) => g.profit_centers.join(' '),
    person: (g) => `${g.employee_name || ''} ${g.user_active ? '' : 'inactive'}`,
    email: (g) => g.official_email,
    alternate: (g) => (g.alternate ? `${g.alternate.delegate_name} ${g.alternate.delegate_code}` : '')
  }, ['service']);

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">{PAGE_TITLE}</h2>
          <p className="text-muted mb-0">
            One row per service: tick the profit centers and pick the Responsible Person. Requests from those profit
            centers for that service go to them — or to their alternate on the days they have marked as leave in My Profile.
          </p>
        </div>
        <button className="btn btn-primary" onClick={openAddForm} type="button">+ Add Mapping</button>
      </div>

      {message && <div className="alert alert-info">{message}</div>}
      {conflicts.length > 0 && (
        <div className="alert alert-warning">
          <div className="fw-semibold mb-1">Already mapped in another row:</div>
          <ul className="mb-0 small">
            {conflicts.map((c) => <li key={c.mapping_id}>{serviceLabel(c.service_type)} @ {c.profit_center} — {c.owner}</li>)}
          </ul>
        </div>
      )}

      {showForm && (
        <form className="card shadow-sm border-0 p-4 mb-4" onSubmit={handleSubmit}>
          <h6 className="fw-semibold mb-1">{formMode === 'edit' ? 'Edit Mapping' : 'Add Mapping'}</h6>
          <p className="small text-muted mb-3">
            {formMode === 'edit'
              ? 'This row will have exactly the ticked profit centers — anything unticked is removed from it.'
              : 'Creates one row: this service, these profit centers, this Responsible Person.'}
          </p>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label">Service</label>
              <select className="form-select" value={form.service_type} onChange={handleServiceChange} required disabled={formMode === 'edit'}>
                <option value="">— Select —</option>
                {SERVICES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
              {formMode === 'edit' && <div className="form-text">To change the service, remove this row and add a new one.</div>}

              <label className="form-label mt-3">Responsible Person</label>
              <select className="form-select" value={form.user_id} onChange={handleUserChange} required disabled={!form.service_type}>
                <option value="">— Select —</option>
                {roleUsers.map((u) => <option key={u.id} value={u.id}>{userOptionLabel(u)}</option>)}
              </select>
              {form.service_type && roleUsers.length === 0 && (
                <div className="form-text text-warning">
                  No {roleLabel(neededRole)} users — set the role in Employee Master first.
                </div>
              )}

              <label className="form-label mt-3">Email ID</label>
              <input className="form-control" value={selectedUser?.official_email || ''} readOnly placeholder="Comes from Employee Master" />

            </div>

            <div className="col-md-8">
              <label className="form-label">Profit Centers</label>
              <MultiCheckSelect
                idPrefix="pc"
                options={profitCenterOptions}
                value={form.profit_centers}
                onChange={(v) => setForm((prev) => ({ ...prev, profit_centers: v }))}
                searchable
                height={320}
                disabled={!form.service_type}
                emptyText="No profit centers in Org Master yet."
              />
              {takenBy.size > 0 && (
                <div className="form-text">
                  A profit center marked “mapped to …” already belongs to another row for this service — it can’t be in two rows.
                </div>
              )}
            </div>
          </div>

          {form.user_id && (
            <div className="border rounded p-3 mt-3 bg-light">
              <div className="fw-semibold small mb-1">Alternate user (optional)</div>
              <div className="small text-muted mb-2">
                No dates here — {selectedUser?.employee_name || 'this person'} adds their own leave from <strong>My Profile</strong>.
                On those days everything mapped to them (all services, all rows) goes to the alternate; from the next day it comes back to them.
              </div>
              <div className="row g-2 align-items-end">
                <div className="col-md-6">
                  <label className="form-label small mb-1">Alternate user</label>
                  <select
                    className="form-select form-select-sm"
                    value={form.alt_user_id}
                    onChange={(e) => setForm((prev) => ({ ...prev, alt_user_id: e.target.value }))}
                  >
                    <option value="">— None —</option>
                    {users
                      .filter((u) => u.role === selectedUser?.role && String(u.id) !== String(form.user_id))
                      .map((u) => <option key={u.id} value={u.id}>{userOptionLabel(u)}</option>)}
                  </select>
                </div>
              </div>
            </div>
          )}

          <div className="mt-3 d-flex gap-2">
            <button className="btn btn-primary" type="submit" disabled={saving}>{saving ? 'Saving...' : formMode === 'edit' ? 'Save Changes' : 'Create Mapping'}</button>
            <button className="btn btn-outline-secondary" type="button" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="card border-0 shadow-sm mb-4">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-center mb-3">
            <h6 className="fw-semibold mb-0">Travel Desk Contacts</h6>
            <input
              className="form-control form-control-sm"
              style={{ maxWidth: '280px' }}
              placeholder="Search service, person, profit center..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className="table-responsive">
            <table className="table table-bordered align-middle mb-0">
              <thead>
                <tr>
                  <th style={headStyle}>Sr. No</th>
                  <th style={headStyle}>Service</th>
                  <th style={headStyle}>Profit Centers</th>
                  <th style={headStyle}>Responsible Person</th>
                  <th style={headStyle}>Email ID</th>
                  <th style={headStyle}>Alternate</th>
                  <th style={{ ...headStyle, width: 1 }}></th>
                </tr>
                <FilterRow columns={[null, { key: 'service', options: SERVICES.map((x) => ({ value: x.label, label: x.label })) }, { key: 'profit_centers' }, { key: 'person' }, { key: 'email' }, { key: 'alternate' }, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {visibleGroups.map((g, index) => (
                  <tr key={g.group_key} className={g.user_active ? '' : 'text-muted'}>
                    <td className="text-muted">{index + 1}</td>
                    <td>{serviceLabel(g.service_type)}</td>
                    <td>
                      {g.profit_centers.map((pc) => (
                        <span key={pc} className="badge bg-light text-dark border me-1 mb-1">{pc}</span>
                      ))}
                    </td>
                    <td>
                      {g.employee_name}
                      {!g.user_active && <span className="badge bg-secondary ms-1">User inactive</span>}
                    </td>
                    <td>{g.official_email ? <a href={`mailto:${g.official_email}`}>{g.official_email}</a> : '—'}</td>
                    <td className="small">
                      {g.alternate ? (
                        <div>
                          {g.alternate.delegate_name} ({g.alternate.delegate_code})
                          {!g.alternate.delegate_active && <span className="badge bg-secondary ms-1">Inactive</span>}
                        </div>
                      ) : <span className="text-muted">—</span>}
                      <LeaveBadge leave={g.leave} alternate={g.alternate} />
                    </td>
                    <td className="text-nowrap">
                      <button className="btn btn-sm btn-outline-primary me-1" onClick={() => openEditForm(g)} type="button">Edit</button>
                      <button className="btn btn-sm btn-outline-danger" onClick={() => handleRemove(g)} type="button">Remove</button>
                    </td>
                  </tr>
                ))}
                {visibleGroups.length === 0 && (
                  <tr><td colSpan={7} className="text-center text-muted py-4">{groups.length ? 'No row matches the search / filters.' : 'No active mappings yet.'}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <TableFooter total={visibleGroups.length} unfilteredTotal={groups.length} filtered={cf.active || q !== ''} />
        </div>
      </div>

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <h6 className="fw-semibold mb-2">Test Routing for a Request</h6>
          <p className="text-muted small mb-3">
            Enter a Request ID to preview which Admin / HR user each service of that request goes to today.
          </p>
          <form className="d-flex gap-2 mb-3" onSubmit={handleResolve}>
            <input
              className="form-control"
              style={{ maxWidth: '200px' }}
              placeholder="Request ID"
              value={resolveRequestId}
              onChange={(e) => setResolveRequestId(e.target.value)}
              required
            />
            <button className="btn btn-outline-primary" type="submit">Resolve</button>
          </form>

          {resolveError && <div className="alert alert-danger">{resolveError}</div>}

          {resolveResult && (
            <div className="table-responsive">
              <div className="small text-muted mb-2">Profit center of the request: <strong>{resolveResult.profitCenter}</strong></div>
              <table className="table table-sm table-bordered mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Sr. No</th>
                    <th>Service</th>
                    <th>Assigned Admin / HR</th>
                    <th>Matched On</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {resolveResult.services.map((s, index) => (
                    <tr key={s.serviceType} className={s.assignedHRAdminUserId ? '' : 'table-warning'}>
                      <td className="text-muted">{index + 1}</td>
                      <td>{serviceLabel(s.serviceType)}</td>
                      <td>{s.assignedHRAdminName ? `${s.assignedHRAdminName} (${s.assignedHRAdminEmployeeCode})` : '— unassigned —'}</td>
                      <td>{s.matchedOn || '—'}</td>
                      <td>{[s.delegated ? `Alternate for ${s.mappedHRAdminName}.` : '', s.warning || ''].filter(Boolean).join(' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default HRAdminServiceMapping;
