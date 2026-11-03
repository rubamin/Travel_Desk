import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { roleLabel } from '../../utils/rbac';
import Pagination from '../../components/admin/Pagination';
import MultiCheckSelect from '../../components/common/MultiCheckSelect';
import DateInput from '../../components/common/DateInput';
import { isoDateToDisplay } from '../../utils/dateFormat';

const SERVICE_TYPES = ['Car', 'Train', 'Flight-Domestic', 'Flight-International', 'Hotel'];
const FINANCE = 'Finance';

// Alternate user (optional): handles everything mapped to the user from
// alt_from to alt_to, e.g. while they are on leave.
const emptyAlternate = { alt_user_id: '', alt_from: '', alt_to: '' };
const emptyForm = { user_id: '', service_types: [], profit_centers: [], ...emptyAlternate };

const isoDay = (value) => (value ? String(value).slice(0, 10) : '');
const alternateOf = (entry) => (entry?.alternate
  ? { alt_user_id: String(entry.alternate.delegate_user_id), alt_from: isoDay(entry.alternate.from_date), alt_to: isoDay(entry.alternate.to_date) }
  : emptyAlternate);

const HRAdminServiceMapping = () => {
  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [grouped, setGrouped] = useState([]);
  const [users, setUsers] = useState([]);
  const [profitCenters, setProfitCenters] = useState([]);
  const [message, setMessage] = useState('');
  const [conflicts, setConflicts] = useState([]);
  const [showForm, setShowForm] = useState(false);
  // 'add' keeps whatever the user already has; 'edit' makes the user's
  // mapping exactly what's ticked (backend mode 'replace').
  const [formMode, setFormMode] = useState('add');
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const [resolveRequestId, setResolveRequestId] = useState('');
  const [resolveResult, setResolveResult] = useState(null);
  const [resolveError, setResolveError] = useState('');

  const loadMappings = useCallback(async () => {
    try {
      const [listRes, groupedRes] = await Promise.all([
        api.get('/admin/hr-admin-mapping', { params: { page, pageSize: 10 } }),
        api.get('/admin/hr-admin-mapping/grouped')
      ]);
      setRows(listRes.data.rows);
      setTotalPages(listRes.data.totalPages);
      setGrouped(groupedRes.data.rows);
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to load mappings.');
    }
  }, [page]);

  useEffect(() => { loadMappings(); }, [loadMappings]);
  useEffect(() => {
    api.get('/admin/hr-admin-mapping/assignable-users').then((res) => setUsers(res.data.rows)).catch(() => {});
    api.get('/lookups/profit-centers').then((res) => setProfitCenters(res.data.profitCenters || [])).catch(() => {});
  }, []);

  const selectedUser = users.find((u) => String(u.id) === String(form.user_id));
  const isFinanceUser = selectedUser?.role === FINANCE;

  const serviceOptions = SERVICE_TYPES.map((t) => ({ value: t, label: t }));
  const profitCenterOptions = [
    { value: 'ALL', label: 'ALL (any profit center without its own mapping)' },
    ...profitCenters.map((pc) => ({ value: pc, label: pc }))
  ];

  const openAddForm = () => {
    setFormMode('add');
    setForm(emptyForm);
    setConflicts([]);
    setShowForm(true);
  };

  const openEditForUser = (entry) => {
    setFormMode('edit');
    setConflicts([]);
    setForm({
      user_id: entry.user_id,
      service_types: entry.role === FINANCE ? [FINANCE] : entry.service_types,
      profit_centers: entry.profit_centers,
      ...alternateOf(entry)
    });
    setShowForm(true);
  };

  const handleUserChange = (e) => {
    const userId = e.target.value;
    const user = users.find((u) => String(u.id) === String(userId));
    const existing = grouped.find((g) => String(g.user_id) === String(userId));
    setConflicts([]);
    setForm({
      user_id: userId,
      service_types: user?.role === FINANCE ? [FINANCE] : (formMode === 'edit' && existing ? existing.service_types : []),
      profit_centers: formMode === 'edit' && existing ? existing.profit_centers : [],
      ...alternateOf(existing)
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage('');
    setConflicts([]);
    const serviceTypes = isFinanceUser ? [FINANCE] : form.service_types;
    if (!form.user_id) { setMessage('Select a user.'); return; }
    if (formMode === 'add' && (serviceTypes.length === 0 || form.profit_centers.length === 0)) {
      setMessage('Select at least one service and one profit center.');
      return;
    }
    if (formMode === 'edit' && (serviceTypes.length === 0 || form.profit_centers.length === 0)
      && !window.confirm('Nothing is selected — this removes ALL mappings for this user. Continue?')) {
      return;
    }
    const hasAlternate = Boolean(form.alt_user_id || form.alt_from || form.alt_to);
    if (hasAlternate && (!form.alt_user_id || !form.alt_from || !form.alt_to)) {
      setMessage('Alternate user: select the user and both From and To dates (or clear all three).');
      return;
    }
    if (hasAlternate && form.alt_from > form.alt_to) {
      setMessage('Alternate user: From date cannot be after To date.');
      return;
    }
    const combos = serviceTypes.length * form.profit_centers.length;
    const hadAlternate = Boolean(grouped.find((g) => String(g.user_id) === String(form.user_id))?.alternate);
    setSaving(true);
    try {
      const response = await api.put(`/admin/hr-admin-mapping/user/${form.user_id}`, {
        service_types: form.profit_centers.length ? serviceTypes : [],
        profit_centers: serviceTypes.length ? form.profit_centers : [],
        mode: formMode === 'edit' ? 'replace' : 'add'
      });
      let alternateNote = '';
      if (hasAlternate) {
        const alt = await api.put(`/admin/hr-admin-mapping/user/${form.user_id}/alternate`, {
          delegate_user_id: Number(form.alt_user_id),
          from_date: form.alt_from,
          to_date: form.alt_to
        });
        alternateNote = ` ${alt.data.message}`;
      } else if (hadAlternate) {
        await api.delete(`/admin/hr-admin-mapping/user/${form.user_id}/alternate`);
        alternateNote = ' Alternate removed.';
      }
      setMessage(`${response.data.message} (${combos} combination${combos === 1 ? '' : 's'} selected)${alternateNote}`);
      setShowForm(false);
      loadMappings();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to save mapping.');
      setConflicts(err.response?.data?.conflicts || []);
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async (row) => {
    if (!window.confirm(`Deactivate this mapping (${row.service_type} @ ${row.profit_center_or_location})?`)) return;
    try {
      await api.delete(`/admin/hr-admin-mapping/${row.mapping_id}`);
      loadMappings();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to deactivate mapping.');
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

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Admin / HR &amp; Finance Mapping</h2>
          <p className="text-muted mb-0">
            Pick a user, tick one or more services and one or more profit centers — every
            combination is mapped in one go. Admin / HR users get travel services; Finance users get the
            profit centers whose expense claims they verify and settle.
          </p>
        </div>
        <button className="btn btn-primary" onClick={openAddForm} type="button">+ Add Mapping</button>
      </div>

      {message && <div className="alert alert-info">{message}</div>}
      {conflicts.length > 0 && (
        <div className="alert alert-warning">
          <div className="fw-semibold mb-1">Already mapped to someone else:</div>
          <ul className="mb-0 small">
            {conflicts.map((c) => <li key={c.mapping_id}>{c.service_type} @ {c.profit_center} — {c.owner}</li>)}
          </ul>
        </div>
      )}

      {showForm && (
        <form className="card shadow-sm border-0 p-4 mb-4" onSubmit={handleSubmit}>
          <h6 className="fw-semibold mb-1">{formMode === 'edit' ? 'Edit Mapping' : 'Add Mapping'}</h6>
          <p className="small text-muted mb-3">
            {formMode === 'edit'
              ? 'The user will have exactly the ticked combinations — anything unticked is deactivated.'
              : 'The ticked combinations are added on top of whatever this user already has.'}
          </p>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label">User</label>
              <select className="form-select" name="user_id" value={form.user_id} onChange={handleUserChange} required disabled={formMode === 'edit'}>
                <option value="">— Select —</option>
                <optgroup label="Admin / HR">
                  {users.filter((u) => u.role === 'HRAdmin').map((u) => <option key={u.id} value={u.id}>{u.employee_name} ({u.employee_code})</option>)}
                </optgroup>
                <optgroup label="Finance">
                  {users.filter((u) => u.role === FINANCE).map((u) => <option key={u.id} value={u.id}>{u.employee_name} ({u.employee_code})</option>)}
                </optgroup>
              </select>
              {users.length === 0 && (
                <div className="form-text text-warning">No HRAdmin / Finance users yet — set the role in Employee Master first.</div>
              )}
              {selectedUser && <div className="form-text">Role: <strong>{roleLabel(selectedUser.role)}</strong></div>}
            </div>
            <div className="col-md-4">
              <label className="form-label">Services</label>
              {isFinanceUser ? (
                <div className="border rounded p-3 bg-light small">
                  <span className="badge bg-primary me-1">Finance</span>
                  Expense-claim verification &amp; settlement for the ticked profit centers.
                </div>
              ) : (
                <MultiCheckSelect
                  idPrefix="svc"
                  options={serviceOptions}
                  value={form.service_types}
                  onChange={(v) => setForm((prev) => ({ ...prev, service_types: v }))}
                  disabled={!form.user_id}
                />
              )}
            </div>
            <div className="col-md-4">
              <label className="form-label">Profit Centers</label>
              <MultiCheckSelect
                idPrefix="pc"
                options={profitCenterOptions}
                value={form.profit_centers}
                onChange={(v) => setForm((prev) => ({ ...prev, profit_centers: v }))}
                searchable
                disabled={!form.user_id}
                emptyText="No profit centers in Org Master yet."
              />
            </div>
          </div>
          {form.user_id && (
            <div className="small text-muted mt-2">
              {(isFinanceUser ? 1 : form.service_types.length) * form.profit_centers.length} combination(s) will be mapped.
            </div>
          )}

          {form.user_id && (
            <div className="border rounded p-3 mt-3 bg-light">
              <div className="fw-semibold small mb-1">Alternate user (optional)</div>
              <div className="small text-muted mb-2">
                E.g. while {selectedUser?.employee_name || 'this user'} is on leave: from the From date to the To date (both
                included) everything mapped to them goes to the alternate — notifications, booking, approvals.
              </div>
              <div className="row g-2 align-items-end">
                <div className="col-md-5">
                  <label className="form-label small mb-1">Alternate user</label>
                  <select
                    className="form-select form-select-sm"
                    value={form.alt_user_id}
                    onChange={(e) => setForm((prev) => ({ ...prev, alt_user_id: e.target.value }))}
                  >
                    <option value="">— None —</option>
                    {users
                      .filter((u) => u.role === selectedUser?.role && String(u.id) !== String(form.user_id))
                      .map((u) => <option key={u.id} value={u.id}>{u.employee_name} ({u.employee_code})</option>)}
                  </select>
                </div>
                <div className="col-md-3">
                  <label className="form-label small mb-1">From</label>
                  <DateInput name="alt_from" value={form.alt_from} onChange={(e) => setForm((prev) => ({ ...prev, alt_from: e.target.value }))} />
                </div>
                <div className="col-md-3">
                  <label className="form-label small mb-1">To</label>
                  <DateInput name="alt_to" value={form.alt_to} min={form.alt_from || undefined} onChange={(e) => setForm((prev) => ({ ...prev, alt_to: e.target.value }))} />
                </div>
                <div className="col-md-1">
                  <button
                    type="button"
                    className="btn btn-sm btn-link text-danger"
                    onClick={() => setForm((prev) => ({ ...prev, ...emptyAlternate }))}
                    disabled={!form.alt_user_id && !form.alt_from && !form.alt_to}
                  >
                    Clear
                  </button>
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
          <h6 className="fw-semibold mb-3">By User</h6>
          <div className="table-responsive">
            <table className="table table-hover align-middle">
              <thead>
                <tr><th>User</th><th>Role</th><th>Services</th><th>Profit Centers</th><th>Alternate</th><th></th></tr>
              </thead>
              <tbody>
                {grouped.map((g) => (
                  <tr key={g.user_id} className={g.user_active ? '' : 'text-muted'}>
                    <td>{g.employee_name} ({g.employee_code}){!g.user_active && <span className="badge bg-secondary ms-1">User inactive</span>}</td>
                    <td>{roleLabel(g.role)}</td>
                    <td>{g.service_types.map((t) => <span key={t} className="badge bg-light text-dark border me-1">{t}</span>)}</td>
                    <td>
                      {g.profit_centers.map((pc) => <span key={pc} className="badge bg-light text-dark border me-1">{pc}</span>)}
                      {!g.is_full_grid && <div className="small text-warning">Not every service × profit center pair is mapped — see the rows below.</div>}
                    </td>
                    <td className="small">
                      {g.alternate ? (
                        <>
                          <div>{g.alternate.delegate_name} ({g.alternate.delegate_code})</div>
                          <div className="text-muted">{isoDateToDisplay(isoDay(g.alternate.from_date))} – {isoDateToDisplay(isoDay(g.alternate.to_date))}</div>
                          {g.alternate.in_force ? <span className="badge bg-warning text-dark">Handling now</span>
                            : g.alternate.upcoming ? <span className="badge bg-info text-dark">Upcoming</span>
                              : <span className="badge bg-secondary">{g.alternate.delegate_active ? 'Ended' : 'Alternate inactive'}</span>}
                        </>
                      ) : <span className="text-muted">—</span>}
                    </td>
                    <td className="text-end">
                      <button className="btn btn-sm btn-outline-primary" onClick={() => openEditForUser(g)} type="button">Edit</button>
                    </td>
                  </tr>
                ))}
                {grouped.length === 0 && (
                  <tr><td colSpan={6} className="text-center text-muted py-4">No active mappings yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card border-0 shadow-sm mb-4">
        <div className="card-body">
          <h6 className="fw-semibold mb-3">All Mapping Rows</h6>
          <div className="table-responsive">
            <table className="table table-hover align-middle">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Service Type</th>
                  <th>Profit Center</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.mapping_id} className={row.is_active ? '' : 'text-muted'}>
                    <td>{row.employee_name} ({row.employee_code})</td>
                    <td><span className="badge bg-light text-dark border">{row.service_type}</span></td>
                    <td>{row.profit_center_or_location}</td>
                    <td>
                      <span className={`badge ${row.is_active ? 'bg-success' : 'bg-secondary'}`}>
                        {row.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="text-end">
                      {row.is_active === true || row.is_active === 1 ? (
                        <button className="btn btn-sm btn-outline-danger" onClick={() => handleDeactivate(row)} type="button">Deactivate</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={5} className="text-center text-muted py-4">No mappings found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
        </div>
      </div>

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <h6 className="fw-semibold mb-2">Test Routing for a Request</h6>
          <p className="text-muted small mb-3">
            Enter a Request ID to preview which Admin / HR user(s) resolveHRAdminsForRequest() would
            route each service slice of that request to.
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
              <table className="table table-sm table-bordered mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Service Type</th>
                    <th>Assigned Admin / HR</th>
                    <th>Matched On</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {resolveResult.services.map((s) => (
                    <tr key={s.serviceType} className={s.assignedHRAdminUserId ? '' : 'table-warning'}>
                      <td>{s.serviceType}</td>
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
