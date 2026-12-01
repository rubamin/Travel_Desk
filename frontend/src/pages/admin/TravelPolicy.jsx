import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { useColumnFilters, FilterRow } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';
import BulkUploadPanel from '../../components/admin/BulkUploadPanel';
import GradeMappingPanel from '../../components/admin/GradeMappingPanel';

const REQUEST_TYPES = ['Car', 'Train', 'Flight-Domestic', 'Flight-International'];

const emptyForm = { grade_or_designation: '', request_type: 'Car', is_eligible: true, travel_class: '', max_amount: '', remarks: '' };

const TravelPolicy = () => {
  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(1);
  // Filters under the column headings (searched on the server, all pages).
  const cf = useColumnFilters();
  useEffect(() => { setPage(1); }, [cf.key]);
  const [totalPages, setTotalPages] = useState(1);
  // Footer counts: rows matching the filters / rows with no filter.
  const [totalCount, setTotalCount] = useState(0);
  const [unfilteredCount, setUnfilteredCount] = useState(0);
  const [message, setMessage] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);

  const loadPolicies = useCallback(async () => {
    try {
      const response = await api.get('/admin/travel-policy', { params: { page, pageSize: 20, ...cf.params } });
      setRows(response.data.rows);
      setTotalPages(response.data.totalPages);
      setTotalCount(response.data.totalCount ?? 0);
      setUnfilteredCount(response.data.unfilteredCount ?? response.data.totalCount ?? 0);
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to load travel policies.');
    }
  }, [page, cf.params]);

  useEffect(() => { loadPolicies(); }, [loadPolicies]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setForm((prev) => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
  };

  const openAddForm = () => {
    setEditingId(null);
    setForm(emptyForm);
    setShowForm(true);
  };

  const openEditForm = (row) => {
    setEditingId(row.policy_id);
    setForm({
      grade_or_designation: row.grade_or_designation,
      request_type: row.request_type,
      is_eligible: Boolean(row.is_eligible),
      travel_class: row.travel_class || '',
      max_amount: row.max_amount || '',
      remarks: row.remarks || ''
    });
    setShowForm(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage('');

    const payload = { ...form, max_amount: form.max_amount ? Number(form.max_amount) : null };

    try {
      if (editingId) {
        await api.put(`/admin/travel-policy/${editingId}`, payload);
        setMessage('Policy updated.');
      } else {
        await api.post('/admin/travel-policy', payload);
        setMessage('Policy created.');
      }
      setShowForm(false);
      loadPolicies();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to save policy.');
    }
  };

  const handleDeactivate = async (row) => {
    if (!window.confirm(`Deactivate the policy for ${row.grade_or_designation} / ${row.request_type}?`)) return;
    try {
      await api.delete(`/admin/travel-policy/${row.policy_id}`);
      loadPolicies();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to deactivate policy.');
    }
  };

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Travel Policy</h2>
          <p className="text-muted mb-0">
            Eligibility + max amount by Grade and Request Type. A request that violates these rules is
            flagged as a Policy Deviation and requires Business Head approval before the Reporting Manager review.
          </p>
        </div>
        <button className="btn btn-primary" onClick={openAddForm} type="button">+ Add Policy</button>
      </div>

      {message && <div className="alert alert-info">{message}</div>}

      <BulkUploadPanel
        templateName="travelPolicy"
        title="Upload Travel Policy"
        expectedColumns="Policy Grade, Request Type (Car / Train / Flight-Domestic / Flight-International), Eligible (Y/N), Class of Travel, Max Amount, Remarks"
        onUpload={async (file) => {
          const formData = new FormData();
          formData.append('file', file);
          const response = await api.post('/admin/travel-policy/bulk-upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
          return response.data;
        }}
        onComplete={loadPolicies}
      />

      {showForm && (
        <form className="card shadow-sm border-0 p-4 mb-4" onSubmit={handleSubmit}>
          <h6 className="fw-semibold mb-3">{editingId ? 'Edit Policy' : 'Add Policy'}</h6>
          <div className="row g-3">
            <div className="col-md-3">
              <label className="form-label">Grade / Designation</label>
              <input className="form-control" name="grade_or_designation" value={form.grade_or_designation} onChange={handleChange} required />
            </div>
            <div className="col-md-3">
              <label className="form-label">Request Type</label>
              <select className="form-select" name="request_type" value={form.request_type} onChange={handleChange} required>
                {REQUEST_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div className="col-md-3">
              <label className="form-label">Max Amount</label>
              <input type="number" step="0.01" className="form-control" name="max_amount" value={form.max_amount} onChange={handleChange} placeholder="leave blank = no cap" />
            </div>
            <div className="col-md-3 d-flex align-items-end">
              <div className="form-check">
                <input className="form-check-input" type="checkbox" id="is_eligible" name="is_eligible" checked={form.is_eligible} onChange={handleChange} />
                <label className="form-check-label" htmlFor="is_eligible">Eligible for this Request Type</label>
              </div>
            </div>
            <div className="col-md-4">
              <label className="form-label">Class of Travel</label>
              <input className="form-control" name="travel_class" value={form.travel_class} onChange={handleChange} placeholder="e.g. II AC / III AC / CC" />
            </div>
            <div className="col-md-8">
              <label className="form-label">Remarks</label>
              <input className="form-control" name="remarks" value={form.remarks} onChange={handleChange} />
            </div>
          </div>

          <div className="mt-3 d-flex gap-2">
            <button className="btn btn-primary" type="submit">{editingId ? 'Save Changes' : 'Create Policy'}</button>
            <button className="btn btn-outline-secondary" type="button" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <div className="table-responsive">
            <table className="table table-hover align-middle">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th>Grade / Designation</th>
                  <th>Request Type</th>
                  <th>Eligible</th>
                  <th>Class of Travel</th>
                  <th>Max Amount</th>
                  <th>Remarks</th>
                  <th>Status</th>
                  <th></th>
                </tr>
                <FilterRow columns={[null, { key: 'grade' }, { key: 'request_type', options: ['Car', 'Train', 'Flight-Domestic', 'Flight-International'] }, { key: 'eligible', options: ['Yes', 'No'] }, { key: 'travel_class' }, { key: 'max_amount' }, { key: 'remarks' }, { key: 'status', options: ['Active', 'Inactive'] }, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.policy_id} className={row.is_active ? '' : 'text-muted'}>
                    <td className="text-muted">{(page - 1) * 20 + index + 1}</td>
                    <td>{row.grade_or_designation}</td>
                    <td><span className="badge bg-light text-dark border">{row.request_type}</span></td>
                    <td>{row.is_eligible ? <span className="badge bg-success">Yes</span> : <span className="badge bg-danger">No</span>}</td>
                    <td>{row.travel_class || '—'}</td>
                    <td>{row.max_amount ? `₹${Number(row.max_amount).toLocaleString('en-IN')}` : 'No cap'}</td>
                    <td className="small">{row.remarks || '—'}</td>
                    <td>
                      <span className={`badge ${row.is_active ? 'bg-success' : 'bg-secondary'}`}>
                        {row.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="text-end">
                      <button className="btn btn-sm btn-outline-primary me-2" onClick={() => openEditForm(row)} type="button">Edit</button>
                      {row.is_active === true || row.is_active === 1 ? (
                        <button className="btn btn-sm btn-outline-danger" onClick={() => handleDeactivate(row)} type="button">Deactivate</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={9} className="text-center text-muted py-4">No policies found.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <TableFooter
            total={totalCount}
            unfilteredTotal={unfilteredCount}
            filtered={cf.active}
            page={page}
            pageSize={20}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </div>
      </div>

      <GradeMappingPanel policyGrades={[...new Set(rows.map((r) => r.grade_or_designation))]} />
    </div>
  );
};

export default TravelPolicy;
