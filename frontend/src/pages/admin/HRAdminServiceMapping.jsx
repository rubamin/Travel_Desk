import React, { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../services/api';
import { roleLabel, userOptionLabel } from '../../utils/rbac';
import MultiCheckSelect from '../../components/common/MultiCheckSelect';
import { isoDateToDisplay } from '../../utils/dateFormat';
import { EXPENSE_MODULE_ENABLED } from '../../utils/features';
import { useColumnFilters, FilterRow, filterRows } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';

const FINANCE = 'Finance';
const GROUP = 'Group';

// Same order + wording as the Travel Desk contact sheet.
const SERVICES = [
  { value: 'Car', label: 'Taxi Booking' },
  { value: 'Flight-Domestic', label: 'Domestic Flight Booking' },
  { value: 'Flight-International', label: 'International Flight Booking' },
  { value: 'Hotel', label: 'Hotel Booking (Domestic & International)' },
  { value: 'Train', label: 'Train Booking' },
  // Group Booking: handles every service (train / flight / car / hotel) of a
  // Group request from these profit centers (database/scripts/044).
  { value: GROUP, label: 'Group Booking' },
  // Finance (expense claims) only while the expense module is on.
  ...(EXPENSE_MODULE_ENABLED ? [{ value: FINANCE, label: 'Finance (Expense Claims)' }] : [])
];
const serviceLabel = (value) => SERVICES.find((s) => s.value === value)?.label || value;
const PAGE_TITLE = EXPENSE_MODULE_ENABLED ? 'Admin / HR & Finance Mapping' : 'Admin / HR Mapping';

// Several Responsible Persons per row (one or more Primary — shown first and
// get the mails as "To"; all of them can act), plus CC users (copied on mails and
// in-app notifications, view only).
// Alternate user (optional, no dates, per person): whenever a Responsible
// Person is on leave (they add it from My Profile), the alternate acts in
// their place; the day after the leave it comes back to them.
const emptyForm = {
  mapping_ids: [], service_type: '', user_id: '', primary_ids: [], responsible_ids: [], cc_user_ids: [], profit_centers: [], alt_by_user: {}
};
// Primaries still ticked (order kept — the first one is stored as the row's
// user_id); falls back to the first ticked person when none is left.
const keepPrimaries = (primaryIds, ids, pickFirst = true) => {
  const kept = (primaryIds || []).filter((id) => ids.includes(id));
  return kept.length || !pickFirst ? kept : ids.slice(0, 1);
};
const alternateIdOf = (alternate) => (alternate ? String(alternate.delegate_user_id) : '');
// Primary first, then the others (each { user_id, employee_name, ..., alternate, leave }).
const responsibleOf = (g) => (g.responsible && g.responsible.length
  ? g.responsible
  : [{ user_id: g.user_id, employee_name: g.employee_name, employee_code: g.employee_code, official_email: g.official_email, is_active: g.user_active, is_primary: true, alternate: g.alternate, leave: g.leave }]);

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
  const [ccCandidates, setCcCandidates] = useState([]);
  // false until database/scripts/044 is run: one person per row, no CC / Group.
  const [peopleReady, setPeopleReady] = useState(true);
  const [profitCenters, setProfitCenters] = useState([]);
  const [pcNames, setPcNames] = useState({});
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
      if (res.data.people_ready !== undefined) setPeopleReady(Boolean(res.data.people_ready));
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to load mappings.');
    }
  }, []);

  useEffect(() => { loadGroups(); }, [loadGroups]);
  useEffect(() => {
    api.get('/admin/hr-admin-mapping/assignable-users').then((res) => setUsers(res.data.rows)).catch(() => {});
    api.get('/admin/hr-admin-mapping/cc-users').then((res) => setCcCandidates(res.data.rows || [])).catch(() => {});
    api.get('/lookups/profit-centers').then((res) => { setProfitCenters(res.data.profitCenters || []); setPcNames(res.data.names || {}); }).catch(() => {});
  }, []);

  const isFinance = form.service_type === FINANCE;
  const neededRole = isFinance ? FINANCE : 'HRAdmin';
  const roleUsers = users.filter((u) => u.role === neededRole);
  const selectedUser = users.find((u) => String(u.id) === String(form.user_id));

  // A user's alternate is per person (all their mappings), so take it
  // from any sheet row where they are a Responsible Person.
  const alternateForUser = useCallback((userId) => {
    for (const g of groups) {
      const p = responsibleOf(g).find((x) => String(x.user_id) === String(userId) && x.alternate);
      if (p) return p.alternate;
    }
    return null;
  }, [groups]);
  const altMapFor = (ids) => Object.fromEntries(ids.map((id) => [String(id), alternateIdOf(alternateForUser(id))]));
  const userById = (id) => users.find((u) => String(u.id) === String(id));
  const allowMany = peopleReady && !isFinance;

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
    ...profitCenters.map((pc) => ({ value: pc, label: pcNames[pc] ? `${pc} - ${pcNames[pc]}` : pc }))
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
    const responsibleIds = responsibleOf(g).map((p) => String(p.user_id));
    const primaryIds = responsibleOf(g).filter((p) => p.is_primary).map((p) => String(p.user_id));
    if (primaryIds.length === 0) primaryIds.push(String(g.user_id));
    setForm({
      mapping_ids: g.mapping_ids,
      service_type: g.service_type,
      user_id: primaryIds[0],
      primary_ids: primaryIds,
      responsible_ids: responsibleIds,
      cc_user_ids: (g.cc_user_ids || []).map(String),
      profit_centers: g.profit_centers,
      alt_by_user: Object.fromEntries(responsibleOf(g).map((p) => [String(p.user_id), alternateIdOf(p.alternate)]))
    });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleServiceChange = (e) => {
    const serviceType = e.target.value;
    setConflicts([]);
    setForm((prev) => {
      const role = serviceType === FINANCE ? FINANCE : 'HRAdmin';
      const keep = prev.responsible_ids.filter((id) => userById(id)?.role === role);
      // Finance keeps one person and no CC.
      const ids = serviceType === FINANCE ? keep.filter((id) => id === prev.user_id).slice(0, 1) : keep;
      const primaryIds = keepPrimaries(prev.primary_ids, ids);
      return {
        ...prev,
        service_type: serviceType,
        responsible_ids: ids,
        primary_ids: primaryIds,
        user_id: primaryIds[0] || '',
        cc_user_ids: serviceType === FINANCE ? [] : prev.cc_user_ids
      };
    });
  };

  // Single picker (Finance, or before 044): that person is the primary.
  const handleUserChange = (e) => {
    const userId = e.target.value;
    setForm((prev) => ({ ...prev, user_id: userId, primary_ids: userId ? [userId] : [], responsible_ids: userId ? [userId] : [], alt_by_user: altMapFor(userId ? [userId] : []) }));
  };

  // Multi picker: keep the primaries still ticked, else the first ticked person.
  const handleResponsibleChange = (ids) => {
    setForm((prev) => {
      const primaryIds = keepPrimaries(prev.primary_ids, ids);
      return {
        ...prev,
        responsible_ids: ids,
        primary_ids: primaryIds,
        user_id: primaryIds[0] || '',
        cc_user_ids: prev.cc_user_ids.filter((id) => !ids.includes(id)),
        alt_by_user: { ...altMapFor(ids), ...Object.fromEntries(Object.entries(prev.alt_by_user).filter(([id]) => ids.includes(id))) }
      };
    });
  };

  // Primary checkbox (one or more; at least one is checked on save).
  const togglePrimary = (id) => {
    setForm((prev) => {
      const primaryIds = prev.primary_ids.includes(id)
        ? prev.primary_ids.filter((x) => x !== id)
        : [...prev.primary_ids, id];
      return { ...prev, primary_ids: primaryIds, user_id: primaryIds[0] || '' };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage('');
    setConflicts([]);
    if (!form.service_type) { setMessage('Select a service.'); return; }
    if (allowMany && form.responsible_ids.length === 0) { setMessage('Select at least one Responsible Person.'); return; }
    if (!form.user_id || (allowMany && form.primary_ids.length === 0)) {
      setMessage(allowMany ? 'Mark at least one Responsible Person as Primary.' : 'Select the Responsible Person.');
      return;
    }
    if (form.profit_centers.length === 0) { setMessage('Select at least one profit center.'); return; }
    const personIds = form.responsible_ids.includes(form.user_id) ? form.responsible_ids : [form.user_id, ...form.responsible_ids];
    const primaryIds = allowMany ? form.primary_ids.filter((id) => personIds.includes(id)) : [form.user_id];

    setSaving(true);
    try {
      const response = await api.put('/admin/hr-admin-mapping/service-group', {
        mapping_ids: form.mapping_ids,
        service_type: form.service_type,
        user_id: Number(primaryIds[0]),
        primary_user_ids: primaryIds.map(Number),
        other_user_ids: allowMany ? personIds.filter((id) => !primaryIds.includes(id)).map(Number) : [],
        cc_user_ids: allowMany ? form.cc_user_ids.map(Number) : [],
        profit_centers: form.profit_centers
      });
      // Alternates are per person: save only the ones that changed.
      const notes = [];
      for (const id of personIds) {
        const wanted = form.alt_by_user[id] || '';
        const previous = alternateIdOf(alternateForUser(id));
        if (wanted === previous) continue;
        if (wanted) {
          // eslint-disable-next-line no-await-in-loop
          const alt = await api.put(`/admin/hr-admin-mapping/user/${id}/alternate`, { delegate_user_id: Number(wanted) });
          notes.push(alt.data.message);
        } else {
          // eslint-disable-next-line no-await-in-loop
          await api.delete(`/admin/hr-admin-mapping/user/${id}/alternate`);
          notes.push(`Alternate of ${userById(id)?.employee_name || 'the user'} removed.`);
        }
      }
      setMessage([response.data.message, ...notes].join(' '));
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
    ? groups.filter((g) => [
      serviceLabel(g.service_type), g.official_email, ...g.profit_centers,
      ...responsibleOf(g).flatMap((p) => [p.employee_name, p.alternate?.delegate_name]),
      ...(g.cc_users || []).map((c) => c.employee_name)
    ].some((v) => String(v || '').toLowerCase().includes(q)))
    : groups;
  const visibleGroups = filterRows(searchedGroups, cf.debounced, {
    service: (g) => serviceLabel(g.service_type),
    profit_centers: (g) => g.profit_centers.join(' '),
    person: (g) => `${responsibleOf(g).map((p) => p.employee_name).join(' ')} ${g.user_active ? '' : 'inactive'}`,
    email: (g) => responsibleOf(g).map((p) => p.official_email).join(' '),
    cc: (g) => (g.cc_users || []).map((c) => `${c.employee_name} ${c.employee_code}`).join(' '),
    alternate: (g) => responsibleOf(g).map((p) => (p.alternate ? `${p.alternate.delegate_name} ${p.alternate.delegate_code}` : '')).join(' ')
  }, ['service']);

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">{PAGE_TITLE}</h2>
          <p className="text-muted mb-0">
            One row per service: tick the profit centers and pick the Responsible Persons (one or more Primary). Requests from those
            profit centers for that service go to all of them — each one's alternate acts on the days they have marked as leave
            in My Profile. CC users get a copy of the mails and notifications. A Group Booking row handles every service of a
            Group request.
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
                {SERVICES.map((s) => (
                  <option key={s.value} value={s.value} disabled={s.value === GROUP && !peopleReady}>{s.label}</option>
                ))}
              </select>
              {formMode === 'edit' && <div className="form-text">To change the service, remove this row and add a new one.</div>}
              {form.service_type === GROUP && (
                <div className="form-text">
                  Group requests from these profit centers go to these people for every service (train / flight / car / hotel).
                  Without a Group Booking row, a Group request follows the normal per-service mapping.
                </div>
              )}

              {allowMany ? (
                <>
                  <label className="form-label mt-3">Responsible Persons</label>
                  <MultiCheckSelect
                    idPrefix="resp"
                    options={roleUsers.map((u) => ({ value: String(u.id), label: userOptionLabel(u) }))}
                    value={form.responsible_ids}
                    onChange={handleResponsibleChange}
                    searchable
                    height={160}
                    disabled={!form.service_type}
                    emptyText={`No ${roleLabel(neededRole)} users.`}
                  />
                  {form.responsible_ids.length > 0 && (
                    <div className="border rounded p-2 mt-2">
                      <div className="small text-muted mb-1">
                        Primary — tick one or more (main responsibility — shown first and get the mails as "To"):
                      </div>
                      {form.responsible_ids.map((id) => (
                        <div className="form-check" key={id}>
                          <input
                            className="form-check-input"
                            type="checkbox"
                            id={`primary-${id}`}
                            checked={form.primary_ids.includes(id)}
                            onChange={() => togglePrimary(id)}
                          />
                          <label className="form-check-label small" htmlFor={`primary-${id}`}>
                            {userById(id)?.employee_name || id}
                            {form.primary_ids.includes(id) && <span className="badge bg-primary ms-1">Primary</span>}
                          </label>
                        </div>
                      ))}
                      {form.primary_ids.length === 0 && (
                        <div className="small text-danger mt-1">Mark at least one Responsible Person as Primary.</div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <label className="form-label mt-3">Responsible Person</label>
                  <select className="form-select" value={form.user_id} onChange={handleUserChange} required disabled={!form.service_type}>
                    <option value="">— Select —</option>
                    {roleUsers.map((u) => <option key={u.id} value={u.id}>{userOptionLabel(u)}</option>)}
                  </select>
                  {!peopleReady && !isFinance && (
                    <div className="form-text">More than one Responsible Person, CC users and Group Booking need database script 044.</div>
                  )}
                </>
              )}
              {form.service_type && roleUsers.length === 0 && (
                <div className="form-text text-warning">
                  No {roleLabel(neededRole)} users — set the role in Employee Master first.
                </div>
              )}

              <label className="form-label mt-3">Email ID (Primary)</label>
              <input
                className="form-control"
                value={allowMany
                  ? form.primary_ids.map((id) => userById(id)?.official_email).filter(Boolean).join(', ')
                  : (selectedUser?.official_email || '')}
                readOnly
                placeholder="Comes from Employee Master"
              />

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

          {allowMany && form.service_type && (
            <div className="mt-3">
              <label className="form-label">CC Users (optional)</label>
              <div className="small text-muted mb-1">
                Get a copy (CC) of every e-mail and the in-app notification for requests routed through this row, and can view
                those requests — they do not act on them.
              </div>
              <MultiCheckSelect
                idPrefix="cc"
                options={ccCandidates
                  .filter((u) => !form.responsible_ids.includes(String(u.id)) && String(u.id) !== form.user_id)
                  .map((u) => ({ value: String(u.id), label: userOptionLabel(u) }))}
                value={form.cc_user_ids}
                onChange={(v) => setForm((prev) => ({ ...prev, cc_user_ids: v }))}
                searchable
                height={160}
                emptyText="No employees."
              />
            </div>
          )}

          {form.user_id && (
            <div className="border rounded p-3 mt-3 bg-light">
              <div className="fw-semibold small mb-1">Alternate user (optional, per person)</div>
              <div className="small text-muted mb-2">
                No dates here — each person adds their own leave from <strong>My Profile</strong>.
                On those days everything mapped to them (all services, all rows) goes to their alternate; from the next day it comes back to them.
              </div>
              <div className="row g-2 align-items-end">
                {(form.responsible_ids.includes(form.user_id) ? form.responsible_ids : [form.user_id, ...form.responsible_ids])
                  .slice()
                  .sort((a, b) => Number(form.primary_ids.includes(b)) - Number(form.primary_ids.includes(a)))
                  .map((id) => {
                    const person = userById(id);
                    return (
                      <div className="col-md-6" key={id}>
                        <label className="form-label small mb-1">
                          Alternate of {person?.employee_name || id}
                          {(form.primary_ids.includes(id) || id === form.user_id) && <span className="badge bg-primary ms-1">Primary</span>}
                        </label>
                        <select
                          className="form-select form-select-sm"
                          value={form.alt_by_user[id] || ''}
                          onChange={(e) => {
                            const value = e.target.value;
                            setForm((prev) => ({ ...prev, alt_by_user: { ...prev.alt_by_user, [id]: value } }));
                          }}
                        >
                          <option value="">— None —</option>
                          {users
                            .filter((u) => u.role === person?.role && String(u.id) !== String(id))
                            .map((u) => <option key={u.id} value={u.id}>{userOptionLabel(u)}</option>)}
                        </select>
                      </div>
                    );
                  })}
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
                  <th style={headStyle}>Responsible Persons</th>
                  <th style={headStyle}>Email ID</th>
                  <th style={headStyle}>CC Users</th>
                  <th style={headStyle}>Alternate</th>
                  <th style={{ ...headStyle, width: 1 }}></th>
                </tr>
                <FilterRow columns={[null, { key: 'service', options: SERVICES.map((x) => ({ value: x.label, label: x.label })) }, { key: 'profit_centers' }, { key: 'person' }, { key: 'email' }, { key: 'cc' }, { key: 'alternate' }, null]} {...cf.rowProps} />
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
                      {responsibleOf(g).map((p) => (
                        <div key={p.user_id} className={p.is_primary ? 'fw-bold' : 'small'}>
                          {p.employee_name}
                          {p.is_primary && responsibleOf(g).length > 1 && <span className="badge bg-primary ms-1">Primary</span>}
                          {!p.is_active && <span className="badge bg-secondary ms-1">User inactive</span>}
                        </div>
                      ))}
                    </td>
                    <td className="small">
                      {responsibleOf(g).map((p) => (
                        <div key={p.user_id}>{p.official_email ? <a href={`mailto:${p.official_email}`}>{p.official_email}</a> : '—'}</div>
                      ))}
                    </td>
                    <td className="small">
                      {(g.cc_users || []).length
                        ? g.cc_users.map((c) => (
                          <div key={c.user_id}>
                            {c.employee_name}
                            {!c.is_active && <span className="badge bg-secondary ms-1">Inactive</span>}
                          </div>
                        ))
                        : <span className="text-muted">—</span>}
                    </td>
                    <td className="small">
                      {responsibleOf(g).every((p) => !p.alternate && !p.leave) && <span className="text-muted">—</span>}
                      {responsibleOf(g).map((p) => ((p.alternate || p.leave) ? (
                        <div key={p.user_id} className="mb-1">
                          {responsibleOf(g).length > 1 && <span className="text-muted">{p.employee_name}: </span>}
                          {p.alternate ? (
                            <>
                              {p.alternate.delegate_name} ({p.alternate.delegate_code})
                              {!p.alternate.delegate_active && <span className="badge bg-secondary ms-1">Inactive</span>}
                            </>
                          ) : <span className="text-muted">no alternate</span>}
                          <div><LeaveBadge leave={p.leave} alternate={p.alternate} /></div>
                        </div>
                      ) : null))}
                    </td>
                    <td className="text-nowrap">
                      <button className="btn btn-sm btn-outline-primary me-1" onClick={() => openEditForm(g)} type="button">Edit</button>
                      <button className="btn btn-sm btn-outline-danger" onClick={() => handleRemove(g)} type="button">Remove</button>
                    </td>
                  </tr>
                ))}
                {visibleGroups.length === 0 && (
                  <tr><td colSpan={8} className="text-center text-muted py-4">{groups.length ? 'No row matches the search / filters.' : 'No active mappings yet.'}</td></tr>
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
                      <td>
                        {(s.responsiblePeople && s.responsiblePeople.length)
                          ? s.responsiblePeople.map((p) => (
                            <div key={p.userId} className={p.isPrimary ? 'fw-bold' : 'small'}>
                              {p.name} ({p.code})
                              {p.isPrimary && <span className="badge bg-primary ms-1">Primary</span>}
                              {p.delegated && <span className="text-muted small"> — alternate for {p.mappedName}</span>}
                            </div>
                          ))
                          : (s.assignedHRAdminName ? `${s.assignedHRAdminName} (${s.assignedHRAdminEmployeeCode})` : '— unassigned —')}
                        {(s.ccPeople || []).length > 0 && (
                          <div className="small text-muted">CC: {s.ccPeople.map((c) => c.name).join(', ')}</div>
                        )}
                      </td>
                      <td>{s.matchedOn || '—'}{s.groupMapping ? ' (Group Booking)' : ''}</td>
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
