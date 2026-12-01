import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { useColumnFilters, FilterRow } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';
import BulkUploadPanel from '../../components/admin/BulkUploadPanel';
import DateInput from '../../components/common/DateInput';
import { toIsoDateValue } from '../../utils/dateFormat';

const VENDOR_TYPES = ['Flight', 'Train', 'Hotel', 'Car'];

const emptyForm = {
  vendor_code: '',
  vendor_name: '',
  vendor_type: [],
  contact_person: '',
  email_id: '',
  mobile_number: '',
  active_start_date: '',
  active_end_date: ''
};

const VendorMaster = () => {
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
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);

  const loadVendors = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/admin/vendors', { params: { page, pageSize: 10, search, ...cf.params } });
      setRows(response.data.rows);
      setTotalPages(response.data.totalPages);
      setTotalCount(response.data.totalCount ?? 0);
      setUnfilteredCount(response.data.unfilteredCount ?? response.data.totalCount ?? 0);
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to load vendors.');
    } finally {
      setLoading(false);
    }
  }, [page, search, cf.params]);

  useEffect(() => { loadVendors(); }, [loadVendors]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    // Mobile: digits only, max 10 — matches the VARCHAR(10) column.
    const nextValue = name === 'mobile_number' ? value.replace(/\D/g, '').slice(0, 10) : value;
    setForm((prev) => ({ ...prev, [name]: nextValue }));
  };

  const toggleVendorType = (type) => {
    setForm((prev) => ({
      ...prev,
      vendor_type: prev.vendor_type.includes(type)
        ? prev.vendor_type.filter((t) => t !== type)
        : [...prev.vendor_type, type]
    }));
  };

  const openAddForm = () => {
    setEditingId(null);
    setForm(emptyForm);
    setShowForm(true);
  };

  const openEditForm = (row) => {
    setEditingId(row.id);
    setForm({
      vendor_code: row.vendor_code,
      vendor_name: row.vendor_name,
      vendor_type: row.vendor_type_list || [],
      contact_person: row.contact_person || '',
      email_id: row.email_id,
      mobile_number: row.mobile_number,
      active_start_date: toIsoDateValue(row.active_start_date),
      active_end_date: toIsoDateValue(row.active_end_date)
    });
    setShowForm(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage('');

    if (!/^\d{10}$/.test(form.mobile_number)) {
      setMessage('Mobile must be exactly 10 digits.');
      return;
    }

    if (form.vendor_type.length === 0) {
      setMessage('Select at least one Vendor Type.');
      return;
    }

    try {
      if (editingId) {
        await api.put(`/admin/vendors/${editingId}`, form);
        setMessage('Vendor updated.');
      } else {
        await api.post('/admin/vendors', form);
        setMessage('Vendor created.');
      }
      setShowForm(false);
      loadVendors();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to save vendor.');
    }
  };

  const handleDeactivate = async (row) => {
    if (!window.confirm(`Deactivate ${row.vendor_name} (${row.vendor_code})? This is a soft delete.`)) return;
    try {
      await api.delete(`/admin/vendors/${row.id}`);
      loadVendors();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to deactivate vendor.');
    }
  };

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Vendor Master</h2>
          <p className="text-muted mb-0">MainAdmin-only vendor directory.</p>
        </div>
        <button className="btn btn-primary" onClick={openAddForm} type="button">+ Add Vendor</button>
      </div>

      {message && <div className="alert alert-info">{message}</div>}

      <BulkUploadPanel
        templateName="vendors"
        expectedColumns="VendorCode, VendorName, VendorType (e.g. Flight,Hotel), ContactPerson, Email, Mobile, IsActive (Y/N), ActiveStartDate, ActiveEndDate"
        onUpload={async (file) => {
          const formData = new FormData();
          formData.append('file', file);
          const response = await api.post('/admin/vendors/bulk-upload', formData, {
            headers: { 'Content-Type': 'multipart/form-data' }
          });
          return response.data;
        }}
        onComplete={loadVendors}
      />

      {showForm && (
        <form className="card shadow-sm border-0 p-4 mb-4" onSubmit={handleSubmit}>
          <h6 className="fw-semibold mb-3">{editingId ? 'Edit Vendor' : 'Add Vendor'}</h6>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label">Vendor Code</label>
              <input className="form-control" name="vendor_code" value={form.vendor_code} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Vendor Name</label>
              <input className="form-control" name="vendor_name" value={form.vendor_name} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Contact Person</label>
              <input className="form-control" name="contact_person" value={form.contact_person} onChange={handleChange} />
            </div>
            <div className="col-md-4">
              <label className="form-label">Email</label>
              <input type="email" className="form-control" name="email_id" value={form.email_id} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Mobile</label>
              <input
                type="tel"
                inputMode="numeric"
                className={`form-control ${form.mobile_number && form.mobile_number.length !== 10 ? 'is-invalid' : ''}`}
                name="mobile_number"
                value={form.mobile_number}
                onChange={handleChange}
                placeholder="10 digits"
                maxLength={10}
                pattern="\d{10}"
                title="Exactly 10 digits"
                required
              />
              {form.mobile_number && form.mobile_number.length !== 10 && (
                <div className="invalid-feedback">Must be exactly 10 digits ({form.mobile_number.length} entered).</div>
              )}
            </div>
            <div className="col-md-4">
              <label className="form-label">Vendor Type (multi-select)</label>
              <div className="d-flex gap-3 pt-2">
                {VENDOR_TYPES.map((type) => (
                  <div className="form-check" key={type}>
                    <input
                      className="form-check-input"
                      type="checkbox"
                      checked={form.vendor_type.includes(type)}
                      onChange={() => toggleVendorType(type)}
                      id={`vendor-type-${type}`}
                    />
                    <label className="form-check-label" htmlFor={`vendor-type-${type}`}>{type}</label>
                  </div>
                ))}
              </div>
            </div>
            <div className="col-md-4">
              <label className="form-label">Active Start Date</label>
              <DateInput name="active_start_date" value={form.active_start_date} onChange={handleChange} />
            </div>
            <div className="col-md-4">
              <label className="form-label">Active End Date</label>
              <DateInput name="active_end_date" value={form.active_end_date} onChange={handleChange} />
            </div>
          </div>

          <div className="mt-3 d-flex gap-2">
            <button className="btn btn-primary" type="submit">{editingId ? 'Save Changes' : 'Create Vendor'}</button>
            <button className="btn btn-outline-secondary" type="button" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <div className="d-flex justify-content-between align-items-center mb-3">
            <input
              className="form-control"
              style={{ maxWidth: '320px' }}
              placeholder="Search by code, name, or email..."
              value={search}
              onChange={(e) => { setPage(1); setSearch(e.target.value); }}
            />
            {loading && <span className="text-muted small">Loading...</span>}
          </div>

          <div className="table-responsive">
            <table className="table table-hover align-middle">
              <thead>
                <tr>
                  <th>Sr. No</th>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Type(s)</th>
                  <th>Contact</th>
                  <th>Email</th>
                  <th>Mobile</th>
                  <th>Status</th>
                  <th></th>
                </tr>
                <FilterRow columns={[null, { key: 'code' }, { key: 'name' }, { key: 'type', options: ['Flight', 'Train', 'Hotel', 'Car'] }, { key: 'contact' }, { key: 'email' }, { key: 'mobile' }, { key: 'status', options: ['Active', 'Inactive'] }, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.id} className={row.is_active ? '' : 'text-muted'}>
                    <td className="text-muted">{(page - 1) * 10 + index + 1}</td>
                    <td>{row.vendor_code}</td>
                    <td>{row.vendor_name}</td>
                    <td>
                      {(row.vendor_type_list || []).map((t) => (
                        <span key={t} className="badge bg-light text-dark border me-1">{t}</span>
                      ))}
                    </td>
                    <td>{row.contact_person || '—'}</td>
                    <td>{row.email_id}</td>
                    <td>{row.mobile_number}</td>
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
                {rows.length === 0 && !loading && (
                  <tr><td colSpan={9} className="text-center text-muted py-4">No vendors found.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <TableFooter
            total={totalCount}
            unfilteredTotal={unfilteredCount}
            filtered={cf.active || search.trim() !== ''}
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

export default VendorMaster;
