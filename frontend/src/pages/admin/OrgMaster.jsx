import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { useColumnFilters, FilterRow } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';
import { refreshProfitCenters } from '../../components/common/ProfitCenterSelect';
import BulkUploadPanel from '../../components/admin/BulkUploadPanel';

const emptyForm = {
  company_code: '',
  company_name: '',
  profit_center: '',
  profit_center_name: '',
  plant_location: '',
  department: '',
  business_unit: '',
  division: ''
};

const OrgMaster = () => {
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

  const loadOrgs = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/admin/org', { params: { page, pageSize: 10, search, ...cf.params } });
      setRows(response.data.rows);
      setTotalPages(response.data.totalPages);
      setTotalCount(response.data.totalCount ?? 0);
      setUnfilteredCount(response.data.unfilteredCount ?? response.data.totalCount ?? 0);
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to load organizations.');
    } finally {
      setLoading(false);
    }
  }, [page, search, cf.params]);

  useEffect(() => { loadOrgs(); }, [loadOrgs]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const openAddForm = () => {
    setEditingId(null);
    setForm(emptyForm);
    setShowForm(true);
  };

  const openEditForm = (row) => {
    setEditingId(row.id);
    setForm({
      company_code: row.company_code,
      company_name: row.company_name,
      profit_center: row.profit_center,
      profit_center_name: row.profit_center_name || '',
      plant_location: row.plant_location,
      department: row.department,
      business_unit: row.business_unit,
      division: row.division || ''
    });
    setShowForm(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMessage('');

    try {
      if (editingId) {
        await api.put(`/admin/org/${editingId}`, form);
        setMessage('Organization updated.');
        refreshProfitCenters();
      } else {
        await api.post('/admin/org', form);
        setMessage('Organization created.');
        refreshProfitCenters();
      }
      setShowForm(false);
      loadOrgs();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to save organization.');
    }
  };

  const handleDelete = async (row) => {
    if (!window.confirm(`Delete ${row.company_name} / ${row.profit_center}? This cannot be undone.`)) return;
    try {
      await api.delete(`/admin/org/${row.id}`);
      refreshProfitCenters();
      loadOrgs();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to delete organization.');
    }
  };

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Org Master</h2>
          <p className="text-muted mb-0">MainAdmin-only company / profit center reference data.</p>
        </div>
        <button className="btn btn-primary" onClick={openAddForm} type="button">+ Add Organization</button>
      </div>

      {message && <div className="alert alert-info">{message}</div>}

      <BulkUploadPanel
        templateName="org"
        title="Upload Org Master"
        expectedColumns="Company Code, Company Name, Business Unit, Division, Plant / Location, Department, Profit Center, Profit Center Name (optional)"
        onUpload={async (file) => {
          const formData = new FormData();
          formData.append('file', file);
          const response = await api.post('/admin/org/bulk-upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
          return response.data;
        }}
        onComplete={() => { refreshProfitCenters(); loadOrgs(); }}
      />

      {showForm && (
        <form className="card shadow-sm border-0 p-4 mb-4" onSubmit={handleSubmit}>
          <h6 className="fw-semibold mb-3">{editingId ? 'Edit Organization' : 'Add Organization'}</h6>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label">Company Code</label>
              <input className="form-control" name="company_code" value={form.company_code} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Company Name</label>
              <input className="form-control" name="company_name" value={form.company_name} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Profit Center</label>
              <input className="form-control" name="profit_center" value={form.profit_center} onChange={handleChange} required />
              <div className="form-text">Only the first 4 digits are kept — e.g. 1009A1005-IT is saved as 1009.</div>
            </div>
            <div className="col-md-4">
              <label className="form-label">Profit Center Name</label>
              <input className="form-control" name="profit_center_name" value={form.profit_center_name} onChange={handleChange} maxLength={150} placeholder="e.g. Metal" />
              <div className="form-text">Shown with the code in the Book Travel drop-down (e.g. 1001 - Metal). Applies to every row of this profit center.</div>
            </div>
            <div className="col-md-4">
              <label className="form-label">Plant Location</label>
              <input className="form-control" name="plant_location" value={form.plant_location} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Department</label>
              <input className="form-control" name="department" value={form.department} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Business Unit</label>
              <input className="form-control" name="business_unit" value={form.business_unit} onChange={handleChange} required />
            </div>
            <div className="col-md-4">
              <label className="form-label">Division</label>
              <input className="form-control" name="division" value={form.division} onChange={handleChange} />
            </div>
          </div>

          <div className="mt-3 d-flex gap-2">
            <button className="btn btn-primary" type="submit">{editingId ? 'Save Changes' : 'Create Organization'}</button>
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
              placeholder="Search by code, name, or profit center..."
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
                  <th>Company Code</th>
                  <th>Company Name</th>
                  <th>Profit Center</th>
                  <th>Profit Center Name</th>
                  <th>Plant Location</th>
                  <th>Department</th>
                  <th>Business Unit</th>
                  <th>Division</th>
                  <th></th>
                </tr>
                <FilterRow columns={[null, { key: 'company_code' }, { key: 'company_name' }, { key: 'profit_center' }, { key: 'profit_center_name' }, { key: 'plant_location' }, { key: 'department' }, { key: 'business_unit' }, { key: 'division' }, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.id}>
                    <td className="text-muted">{(page - 1) * 10 + index + 1}</td>
                    <td>{row.company_code}</td>
                    <td>{row.company_name}</td>
                    <td>{row.profit_center}</td>
                    <td>{row.profit_center_name || '—'}</td>
                    <td>{row.plant_location}</td>
                    <td>{row.department}</td>
                    <td>{row.business_unit}</td>
                    <td>{row.division || '—'}</td>
                    <td className="text-end">
                      <button className="btn btn-sm btn-outline-primary me-2" onClick={() => openEditForm(row)} type="button">Edit</button>
                      <button className="btn btn-sm btn-outline-danger" onClick={() => handleDelete(row)} type="button">Delete</button>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && !loading && (
                  <tr><td colSpan={10} className="text-center text-muted py-4">No organizations found.</td></tr>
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

export default OrgMaster;
