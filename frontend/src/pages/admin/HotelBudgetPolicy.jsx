import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { useColumnFilters, FilterRow } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';
import BulkUploadPanel from '../../components/admin/BulkUploadPanel';

const emptyForm = {
  grade_or_designation: '',
  city_tier: 'A',
  max_hotel_amount: '',
  no_overnight_amount: '',
  journey_allowance: '',
  at_actuals: false,
  remarks: ''
};

// Annexure-HRM/23/5-A note 3: Mumbai, Kolkata, Delhi, Chennai and
// Bangalore are City 'A'; every other city is 'B'.
const CITY_CLASSES = [
  { value: 'A', label: "City 'A' (Mumbai, Kolkata, Delhi, Chennai, Bangalore)" },
  { value: 'B', label: "City 'B' (all other cities)" }
];

const rupees = (value) => (value === null || value === undefined || value === '' ? '—' : `₹${Number(value).toLocaleString('en-IN')}`);

const HotelBudgetPolicy = () => {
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
      const response = await api.get('/admin/hotel-budget-policy', { params: { page, pageSize: 20, ...cf.params } });
      setRows(response.data.rows);
      setTotalPages(response.data.totalPages);
      setTotalCount(response.data.totalCount ?? 0);
      setUnfilteredCount(response.data.unfilteredCount ?? response.data.totalCount ?? 0);
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to load hotel budget policies.');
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
      city_tier: row.city_tier,
      max_hotel_amount: row.at_actuals ? '' : row.max_hotel_amount ?? '',
      no_overnight_amount: row.no_overnight_amount ?? '',
      journey_allowance: row.journey_allowance ?? '',
      at_actuals: Boolean(row.at_actuals),
      remarks: row.remarks || ''
    });
    setShowForm(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage('');
    try {
      if (editingId) {
        await api.put(`/admin/hotel-budget-policy/${editingId}`, form);
        setMessage('Policy updated.');
      } else {
        await api.post('/admin/hotel-budget-policy', form);
        setMessage('Policy created.');
      }
      setShowForm(false);
      loadPolicies();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to save policy.');
    }
  };

  const handleDeactivate = async (row) => {
    if (!window.confirm(`Deactivate the policy for ${row.grade_or_designation} / City ${row.city_tier}?`)) return;
    try {
      await api.delete(`/admin/hotel-budget-policy/${row.policy_id}`);
      loadPolicies();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to deactivate policy.');
    }
  };

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Hotel Budget Policy</h2>
          <p className="text-muted mb-0">Daily entitlement by policy grade and city class (Annexure-HRM/23/5-A).</p>
        </div>
        <button className="btn btn-primary" onClick={openAddForm} type="button">+ Add Policy</button>
      </div>

      {message && <div className="alert alert-info">{message}</div>}

      <BulkUploadPanel
        templateName="hotelPolicy"
        title="Upload Hotel Policy"
        expectedColumns="Policy Grade, City Class (A/B), With Overnight Stay, Without Overnight Stay, Journey Allowance, At Actuals (Y/N), Remarks"
        hint='Policy Grade is the grade band (e.g. "Grade-II and Grade-III"). Employee grades are linked to these bands on the Travel Policy page → Grade Mapping. The full master workbook can be uploaded as-is.'
        onUpload={async (file) => {
          const formData = new FormData();
          formData.append('file', file);
          const response = await api.post('/admin/hotel-budget-policy/bulk-upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
          return response.data;
        }}
        onComplete={loadPolicies}
      />

      {showForm && (
        <form className="card shadow-sm border-0 p-4 mb-4" onSubmit={handleSubmit}>
          <h6 className="fw-semibold mb-3">{editingId ? 'Edit Policy' : 'Add Policy'}</h6>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label">Policy Grade</label>
              <input className="form-control" name="grade_or_designation" value={form.grade_or_designation} onChange={handleChange} placeholder="e.g. Grade-II and Grade-III" required />
            </div>
            <div className="col-md-5">
              <label className="form-label">City Class</label>
              <select className="form-select" name="city_tier" value={form.city_tier} onChange={handleChange} required>
                {!CITY_CLASSES.some((c) => c.value === form.city_tier) && form.city_tier && <option value={form.city_tier}>{form.city_tier}</option>}
                {CITY_CLASSES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <div className="col-md-3 d-flex align-items-end">
              <div className="form-check mb-2">
                <input className="form-check-input" type="checkbox" id="at_actuals" name="at_actuals" checked={form.at_actuals} onChange={handleChange} />
                <label className="form-check-label" htmlFor="at_actuals">At actuals</label>
              </div>
            </div>
            <div className="col-md-4">
              <label className="form-label">With Overnight Stay (₹/day)</label>
              <input type="number" step="0.01" min="0" className="form-control" name="max_hotel_amount" value={form.max_hotel_amount} onChange={handleChange} required={!form.at_actuals} disabled={form.at_actuals} />
            </div>
            <div className="col-md-4">
              <label className="form-label">Without Overnight Stay (₹/day)</label>
              <input type="number" step="0.01" min="0" className="form-control" name="no_overnight_amount" value={form.no_overnight_amount} onChange={handleChange} disabled={form.at_actuals} />
            </div>
            <div className="col-md-4">
              <label className="form-label">Journey Allowance (₹)</label>
              <input type="number" step="0.01" min="0" className="form-control" name="journey_allowance" value={form.journey_allowance} onChange={handleChange} disabled={form.at_actuals} />
            </div>
            <div className="col-12">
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
                  <th>Policy Grade</th>
                  <th>City Class</th>
                  <th>With Overnight Stay</th>
                  <th>Without Overnight Stay</th>
                  <th>Journey Allowance</th>
                  <th>Remarks</th>
                  <th>Status</th>
                  <th></th>
                </tr>
                <FilterRow columns={[null, { key: 'grade' }, { key: 'city_class', options: ['A', 'B'] }, { key: 'with_overnight' }, { key: 'without_overnight' }, { key: 'journey_allowance' }, { key: 'remarks' }, { key: 'status', options: ['Active', 'Inactive'] }, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.policy_id} className={row.is_active ? '' : 'text-muted'}>
                    <td className="text-muted">{(page - 1) * 20 + index + 1}</td>
                    <td>{row.grade_or_designation}</td>
                    <td>{row.city_tier}</td>
                    {row.at_actuals ? (
                      <td colSpan={3}><span className="badge bg-info-subtle text-info-emphasis">At actuals</span></td>
                    ) : (
                      <>
                        <td>{rupees(row.max_hotel_amount)}</td>
                        <td>{rupees(row.no_overnight_amount)}</td>
                        <td>{rupees(row.journey_allowance)}</td>
                      </>
                    )}
                    <td className="small">{row.remarks || '—'}</td>
                    <td>
                      <span className={`badge ${row.is_active ? 'bg-success' : 'bg-secondary'}`}>
                        {row.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="text-end text-nowrap">
                      <button className="btn btn-sm btn-outline-primary me-2" onClick={() => openEditForm(row)} type="button">Edit</button>
                      {row.is_active ? (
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
    </div>
  );
};

export default HotelBudgetPolicy;
