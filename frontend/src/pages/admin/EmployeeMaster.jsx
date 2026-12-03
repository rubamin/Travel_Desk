import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { useColumnFilters, FilterRow } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';
import BulkUploadPanel from '../../components/admin/BulkUploadPanel';
import ProfitCenterSelect from '../../components/common/ProfitCenterSelect';
import DateInput from '../../components/common/DateInput';
import { formatDate, formatDateTime } from '../../utils/dateFormat';
import { roleLabel, userOptionLabel } from '../../utils/rbac';
import { EXPENSE_MODULE_ENABLED } from '../../utils/features';

const emptyForm = {
  employee_code: '',
  employee_name: '',
  official_email: '',
  mobile_number: '',
  designation: '',
  grade: '',
  department: '',
  profit_center: '',
  company_code: '',
  plant_location: '',
  reporting_manager_id: '',
  business_head_id: '',
  role: 'Employee',
  // Admin-only. Every other screen gets just the age worked out from it.
  date_of_birth: ''
};

// No HOD role — whoever is set as an employee's Reporting Manager approves
// their travel requests and expense claims (Business Head if none).
// Finance is hidden while the expense module is off (an employee who
// already has it keeps it: their own role is always offered).
const ROLES = ['Employee', 'Manager', 'BusinessHead', 'CMD', 'HRAdmin', 'MainAdmin', ...(EXPENSE_MODULE_ENABLED ? ['Finance'] : [])];


const EmployeeMaster = () => {
  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(1);
  // Filters under the column headings (searched on the server, all pages).
  const cf = useColumnFilters();
  useEffect(() => { setPage(1); }, [cf.key]);
  const [totalPages, setTotalPages] = useState(1);
  // Footer counts: rows matching the filters / rows with no filter.
  const [totalCount, setTotalCount] = useState(0);
  const [unfilteredCount, setUnfilteredCount] = useState(0);
  const [search, setSearch] = useState('');
  // '' = all, 'active', 'inactive', 'locked' — "Inactive" is where bulk-uploaded
  // employees wait; "locked" lists accounts blocked after too many wrong
  // passwords. The account-locked e-mail links here with ?status=locked.
  const [statusFilter, setStatusFilter] = useState(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('status');
    return ['active', 'inactive', 'locked'].includes(fromUrl) ? fromUrl : '';
  });
  const [selectedIds, setSelectedIds] = useState([]);
  const [activating, setActivating] = useState(false);
  const [activationResults, setActivationResults] = useState([]);
  // Reporting Manager options: only users with the Manager, Business Head
  // or Main Admin role (active and inactive, with their status). To make
  // someone a manager, change their role to Manager.
  const [managerOptions, setManagerOptions] = useState([]);
  // Business Head options: every user with the Business Head role
  // (active and inactive, with their status).
  const [businessHeadOptions, setBusinessHeadOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/admin/employees', { params: { page, pageSize: 10, search, status: statusFilter, ...cf.params } });
      setRows(response.data.rows);
      setTotalPages(response.data.totalPages);
      setTotalCount(response.data.totalCount ?? 0);
      setUnfilteredCount(response.data.unfilteredCount ?? response.data.totalCount ?? 0);
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to load employees.');
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, cf.params]);

  // `current` keeps the values already saved on the employee being edited
  // in their lists, even if that person would not qualify today.
  const loadApproverOptions = useCallback(async (current = {}) => {
    try {
      const [managersRes, headsRes] = await Promise.all([
        api.get('/admin/employees/dropdown', { params: { scope: 'managers', include: current.reporting_manager_id || undefined } }),
        api.get('/admin/employees/dropdown', { params: { role: 'BusinessHead', include: current.business_head_id || undefined } })
      ]);
      setManagerOptions(managersRes.data.rows || []);
      setBusinessHeadOptions(headsRes.data.rows || []);
    } catch (err) {
      // non-fatal — form dropdowns just show empty
    }
  }, []);

  useEffect(() => { loadEmployees(); }, [loadEmployees]);
  useEffect(() => { loadApproverOptions(); }, [loadApproverOptions]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const openAddForm = () => {
    setEditingId(null);
    setForm(emptyForm);
    loadApproverOptions();
    setShowForm(true);
  };

  const openEditForm = (row) => {
    setEditingId(row.id);
    setForm({
      employee_code: row.employee_code,
      employee_name: row.employee_name,
      official_email: row.official_email,
      mobile_number: row.mobile_number || '',
      designation: row.designation,
      grade: row.grade,
      department: row.department,
      profit_center: row.profit_center,
      company_code: row.company_code,
      plant_location: row.plant_location,
      reporting_manager_id: row.reporting_manager_id || '',
      business_head_id: row.business_head_id || '',
      role: row.role,
      date_of_birth: row.date_of_birth || ''
    });
    loadApproverOptions({ reporting_manager_id: row.reporting_manager_id, business_head_id: row.business_head_id });
    setShowForm(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage('');

    const payload = {
      ...form,
      reporting_manager_id: form.reporting_manager_id || null,
      business_head_id: form.business_head_id || null,
      date_of_birth: form.date_of_birth || null
    };

    try {
      if (editingId) {
        await api.put(`/admin/employees/${editingId}`, payload);
        setMessage('Employee updated.');
      } else {
        const response = await api.post('/admin/employees', payload);
        setMessage(response.data.message);
      }
      setShowForm(false);
      loadEmployees();
      loadApproverOptions();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to save employee.');
    }
  };

  const handleEmailNewPassword = async (row) => {
    const question = `E-mail a new temporary password to ${row.employee_name} (${row.official_email})?\n\n` +
      'Their current password stops working and they must set their own at next sign-in.';
    if (!window.confirm(question)) return;
    setMessage('');
    try {
      const response = await api.post(`/admin/employees/${row.id}/email-password`);
      setMessage(response.data.message);
      loadEmployees();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to e-mail a new password.');
    }
  };

  const handleUnlock = async (row) => {
    if (!window.confirm(`Unlock ${row.employee_name}'s account now? They can sign in again straight away.`)) return;
    setMessage('');
    try {
      const response = await api.post(`/admin/employees/${row.id}/unlock`);
      setMessage(response.data.message);
      loadEmployees();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to unlock the account.');
    }
  };

  const isActive = (row) => row.is_active === true || row.is_active === 1;
  const isLocked = (row) => row.is_locked === true || row.is_locked === 1;
  const inactiveOnPage = rows.filter((r) => !isActive(r));
  const allInactiveOnPageSelected = inactiveOnPage.length > 0 && inactiveOnPage.every((r) => selectedIds.includes(r.id));

  const toggleSelected = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };
  const toggleSelectPage = () => {
    const pageIds = inactiveOnPage.map((r) => r.id);
    setSelectedIds((prev) => (allInactiveOnPageSelected
      ? prev.filter((id) => !pageIds.includes(id))
      : [...new Set([...prev, ...pageIds])]));
  };

  // Bulk-uploaded employees are created inactive with no e-mail; activating
  // is what sends their login ID + temporary password.
  const activate = async (ids, label) => {
    if (ids.length === 0) return;
    const question = `Activate ${label}?\n\nAnyone who has not set their own password yet gets the login ID and a temporary password by e-mail now.`;
    if (!window.confirm(question)) return;
    setMessage('');
    setActivationResults([]);
    setActivating(true);
    try {
      const response = await api.post('/admin/employees/activate', { ids });
      setMessage(response.data.message);
      setActivationResults(ids.length > 1 ? (response.data.results || []).filter((r) => r.status !== 'activated') : []);
      setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to activate.');
      setActivationResults((err.response?.data?.results || []).filter((r) => r.status !== 'activated'));
    } finally {
      setActivating(false);
      loadEmployees();
      loadApproverOptions();
    }
  };

  const handleDeactivate = async (row) => {
    if (!window.confirm(`Deactivate ${row.employee_name} (${row.employee_code})? This is a soft delete.`)) return;
    try {
      await api.delete(`/admin/employees/${row.id}`);
      loadEmployees();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to deactivate employee.');
    }
  };

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Employee Master</h2>
          <p className="text-muted mb-0">MainAdmin-only directory of employees.</p>
        </div>
        <button className="btn btn-primary" onClick={openAddForm} type="button">+ Add Employee</button>
      </div>

      {message && <div className="alert alert-info">{message}</div>}
      {activationResults.length > 0 && (
        <div className="alert alert-warning small">
          <ul className="mb-0">
            {activationResults.map((r) => <li key={r.id}>{r.message}</li>)}
          </ul>
        </div>
      )}

      <BulkUploadPanel
        title="Upload Employee Master"
        expectedColumns="Employee Code, Employee Name, Official Email ID, Mobile Number, Designation, Grade, Department, Profit Center, Company Code, Plant / Location, Reporting Manager (Employee Code or Name), Business Head (Code or Name — blank = found automatically from the reporting chain), Role (optional — blank keeps the current role), Date of Birth (optional, dd/mm/yyyy)"
        hint="Managers can be an Employee Code or a name (e.g. Chokshi, Payal Hemil). Upload Org Master first — every Profit Center must exist there. The full master workbook can be uploaded as-is. New employees are created INACTIVE and no e-mail is sent — activate them below (Status: Inactive) when ready; the sign-in e-mail goes out on activation. Existing employees keep their current status."
        onUpload={async (file) => {
          const formData = new FormData();
          formData.append('file', file);
          const response = await api.post('/admin/employees/bulk-upload', formData, {
            headers: { 'Content-Type': 'multipart/form-data' }
          });
          return response.data;
        }}
        onComplete={loadEmployees}
        templateName="employees"
      />

      {showForm && (
        <form className="card shadow-sm border-0 p-4 mb-4" onSubmit={handleSubmit}>
          <h6 className="fw-semibold mb-3">{editingId ? 'Edit Employee' : 'Add Employee'}</h6>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label">Employee Code</label>
              <input className="form-control" name="employee_code" value={form.employee_code} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Employee Name</label>
              <input className="form-control" name="employee_name" value={form.employee_name} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Official Email</label>
              <input type="email" className="form-control" name="official_email" value={form.official_email} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Mobile Number <span className="text-muted small">(optional)</span></label>
              <input
                className="form-control"
                name="mobile_number"
                value={form.mobile_number}
                onChange={handleChange}
                inputMode="numeric"
                placeholder="10 digits"
              />
            </div>
            <div className="col-md-4">
              <label className="form-label">Date of Birth</label>
              <DateInput name="date_of_birth" value={form.date_of_birth} onChange={handleChange} />
              <div className="form-text">Only Main Admin sees / edits this. Everyone else sees just the age (train bookings, My Profile).</div>
            </div>
            <div className="col-md-4">
              <label className="form-label">Designation</label>
              <input className="form-control" name="designation" value={form.designation} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Grade</label>
              <input className="form-control" name="grade" value={form.grade} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Department</label>
              <input className="form-control" name="department" value={form.department} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Profit Center</label>
              <ProfitCenterSelect name="profit_center" value={form.profit_center} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Company Code</label>
              <input className="form-control" name="company_code" value={form.company_code} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Plant Location</label>
              <input className="form-control" name="plant_location" value={form.plant_location} onChange={handleChange} required />
            </div>

            <div className="col-md-4">
              <label className="form-label">Reporting Manager</label>
              <select className="form-select" name="reporting_manager_id" value={form.reporting_manager_id} onChange={handleChange}>
                <option value="">— None —</option>
                {managerOptions
                  .filter((e) => e.id !== editingId)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {userOptionLabel(e)}{!['Manager', 'BusinessHead', 'CMD'].includes(e.role) ? ` (${roleLabel(e.role)})` : ''}
                    </option>
                  ))}
              </select>
              <div className="form-text">
                Approves this employee's travel requests and expense claims (Business Head if left blank).
                Only users with the <strong>Manager</strong>, Business Head or Main Admin role are listed. Not in the list? Change that person's Role to Manager.
              </div>
            </div>
            <div className="col-md-4">
              <label className="form-label">Business Head</label>
              <select className="form-select" name="business_head_id" value={form.business_head_id} onChange={handleChange}>
                <option value="">Automatic (from the reporting chain)</option>
                {businessHeadOptions
                  .filter((e) => e.id !== editingId)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {userOptionLabel(e)}{e.role !== 'BusinessHead' ? ' — not a Business Head' : ''}
                    </option>
                  ))}
              </select>
              <div className="form-text">Leave on Automatic: the first Business Head above the Reporting Manager is used. Every user with the Business Head role is listed (active and inactive).</div>
            </div>

            <div className="col-md-4">
              <label className="form-label">Role</label>
              <select className="form-select" name="role" value={form.role} onChange={handleChange}>
                {(ROLES.includes(form.role) || !form.role ? ROLES : [...ROLES, form.role]).map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
            </div>
          </div>

          {!editingId && (
            <p className="form-text mt-3 mb-0">
              The Official Email is the login ID. A temporary password is generated and emailed to it; the
              employee sets their own password at first sign-in. If the email can&apos;t be sent, the employee
              is not created.
            </p>
          )}

          <div className="mt-3 d-flex gap-2">
            <button className="btn btn-primary" type="submit">{editingId ? 'Save Changes' : 'Create Employee'}</button>
            <button className="btn btn-outline-secondary" type="button" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <div className="d-flex flex-wrap gap-2 justify-content-between align-items-center mb-3">
            <div className="d-flex gap-2 align-items-center">
              <input
                className="form-control"
                style={{ maxWidth: '320px' }}
                placeholder="Search by code, name, or email..."
                value={search}
                onChange={(e) => { setPage(1); setSearch(e.target.value); }}
              />
              <select
                className="form-select"
                style={{ maxWidth: '220px' }}
                value={statusFilter}
                onChange={(e) => { setPage(1); setStatusFilter(e.target.value); }}
              >
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="locked">Locked (wrong password)</option>
              </select>
              {loading && <span className="text-muted small">Loading...</span>}
            </div>
            <div className="d-flex gap-2 align-items-center">
              {selectedIds.length > 0 && (
                <button className="btn btn-sm btn-link" type="button" onClick={() => setSelectedIds([])}>Clear selection</button>
              )}
              <button
                className="btn btn-success btn-sm"
                type="button"
                disabled={selectedIds.length === 0 || activating}
                onClick={() => activate(selectedIds, `${selectedIds.length} selected employee(s)`)}
              >
                {activating ? 'Activating...' : `Activate selected (${selectedIds.length})`}
              </button>
            </div>
          </div>

          <div className="table-responsive">
            <table className="table table-hover align-middle">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th style={{ width: 1 }}>
                    <input
                      type="checkbox"
                      className="form-check-input"
                      title="Select every inactive employee on this page"
                      checked={allInactiveOnPageSelected}
                      onChange={toggleSelectPage}
                      disabled={inactiveOnPage.length === 0}
                    />
                  </th>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Date of Birth</th>
                  <th>Reporting Manager</th>
                  <th>Business Head</th>
                  <th>Status</th>
                  <th></th>
                </tr>
                <FilterRow columns={[null, null, { key: 'code' }, { key: 'name' }, { key: 'email', placeholder: 'Email / mobile' }, { key: 'role', options: ROLES.map((r) => ({ value: r, label: roleLabel(r) })) }, { key: 'dob', placeholder: 'dd-mm-yyyy' }, { key: 'manager' }, { key: 'business_head' }, null, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.id} className={row.is_active ? '' : 'text-muted'}>
                    <td className="text-muted">{(page - 1) * 10 + index + 1}</td>
                    <td>
                      {!isActive(row) && (
                        <input
                          type="checkbox"
                          className="form-check-input"
                          checked={selectedIds.includes(row.id)}
                          onChange={() => toggleSelected(row.id)}
                        />
                      )}
                    </td>
                    <td>{row.employee_code}</td>
                    <td>{row.employee_name}</td>
                    <td>{row.official_email}</td>
                    <td>{roleLabel(row.role)}</td>
                    <td>
                      {row.date_of_birth ? formatDate(row.date_of_birth) : '—'}
                      {row.age_years !== null && row.age_years !== undefined && <div className="small text-muted">{row.age_years} yrs</div>}
                    </td>
                    <td>{row.reporting_manager_name || '—'}</td>
                    <td>{row.business_head_name || '—'}</td>
                    <td>
                      <span className={`badge ${row.is_active ? 'bg-success' : 'bg-secondary'}`}>
                        {row.is_active ? 'Active' : 'Inactive'}
                      </span>
                      {row.must_change_password ? (
                        <span className="badge bg-warning text-dark ms-1">Password not set yet</span>
                      ) : null}
                      {isLocked(row) && (
                        <span className="badge bg-danger ms-1" title={`Locked until ${formatDateTime(row.locked_until)}`}>
                          Locked (wrong password)
                        </span>
                      )}
                    </td>
                    <td className="text-end">
                      {isLocked(row) && (
                        <button className="btn btn-sm btn-danger me-2" onClick={() => handleUnlock(row)} type="button">Unlock</button>
                      )}
                      <button className="btn btn-sm btn-outline-primary me-2" onClick={() => openEditForm(row)} type="button">Edit</button>
                      {row.is_active === true || row.is_active === 1 ? (
                        <>
                          <button className="btn btn-sm btn-outline-secondary me-2" onClick={() => handleEmailNewPassword(row)} type="button">E-mail new password</button>
                          <button className="btn btn-sm btn-outline-danger" onClick={() => handleDeactivate(row)} type="button">Deactivate</button>
                        </>
                      ) : (
                        <button
                          className="btn btn-sm btn-outline-success"
                          onClick={() => activate([row.id], `${row.employee_name} (${row.employee_code})`)}
                          type="button"
                          disabled={activating}
                        >
                          Activate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && !loading && (
                  <tr><td colSpan={11} className="text-center text-muted py-4">No employees found.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <TableFooter
            total={totalCount}
            unfilteredTotal={unfilteredCount}
            filtered={cf.active || search.trim() !== '' || statusFilter !== ''}
            page={page}
            pageSize={10}
            totalPages={totalPages}
            onPageChange={setPage}
            loading={loading}
          />
        </div>
      </div>
    </div>
  );
};

export default EmployeeMaster;
