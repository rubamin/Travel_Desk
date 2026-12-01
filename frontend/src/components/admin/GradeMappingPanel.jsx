import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import BulkUploadPanel from './BulkUploadPanel';
import { useColumnFilters, FilterRow, filterRows } from '../common/ColumnFilters';
import TableFooter from '../common/TableFooter';

/**
 * Grade Mapping: Employee Master grade (e.g. "901-901") -> policy grade
 * band used by Travel Policy and Hotel Policy (e.g. "Grade-VI and
 * below"). Without a mapping, policies are looked up by the raw grade.
 */
const GradeMappingPanel = ({ policyGrades = [] }) => {
  const [rows, setRows] = useState([]);
  const [unmapped, setUnmapped] = useState([]);
  const cf = useColumnFilters();
  const [form, setForm] = useState({ employee_grade: '', policy_grade: '', remarks: '' });
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await api.get('/admin/travel-policy/grade-mapping');
      setRows(response.data.rows || []);
      setUnmapped(response.data.unmappedGrades || []);
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to load grade mapping.');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleSave = async (e) => {
    e.preventDefault();
    setMessage('');
    try {
      await api.post('/admin/travel-policy/grade-mapping', form);
      setForm({ employee_grade: '', policy_grade: '', remarks: '' });
      setMessage('Grade mapping saved.');
      load();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to save grade mapping.');
    }
  };

  const handleDelete = async (row) => {
    if (!window.confirm(`Remove the mapping for grade ${row.employee_grade}?`)) return;
    try {
      await api.delete(`/admin/travel-policy/grade-mapping/${row.mapping_id}`);
      load();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to delete grade mapping.');
    }
  };

  const shownRows = filterRows(rows, cf.debounced, {
    employee_grade: (r) => r.employee_grade, policy_grade: (r) => r.policy_grade,
    employees: (r) => r.employee_count, remarks: (r) => r.remarks
  });

  return (
    <div className="mt-4">
      <h4 className="fw-bold mb-1">Grade Mapping</h4>
      <p className="text-muted">
        Links each grade in Employee Master to the policy grade band above, so the right Travel Policy and Hotel
        Policy rows are applied to every employee.
      </p>

      {message && <div className="alert alert-info">{message}</div>}

      {unmapped.length > 0 && (
        <div className="alert alert-warning small">
          Grades in Employee Master with no mapping yet:{' '}
          {unmapped.map((u) => (
            <button
              key={u.grade}
              type="button"
              className="btn btn-sm btn-outline-dark py-0 px-2 me-1 mb-1"
              onClick={() => setForm((prev) => ({ ...prev, employee_grade: u.grade }))}
            >
              {u.grade} ({u.employee_count})
            </button>
          ))}
        </div>
      )}

      <BulkUploadPanel
        templateName="gradeMapping"
        title="Upload Grade Mapping"
        expectedColumns="Employee Grade, Policy Grade, Remarks"
        hint="Rows with a blank Policy Grade are skipped. The full master workbook can be uploaded as-is."
        onUpload={async (file) => {
          const formData = new FormData();
          formData.append('file', file);
          const response = await api.post('/admin/travel-policy/grade-mapping/bulk-upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
          return response.data;
        }}
        onComplete={load}
      />

      <form className="card shadow-sm border-0 p-3 mb-3" onSubmit={handleSave}>
        <div className="row g-2 align-items-end">
          <div className="col-md-3">
            <label className="form-label">Employee Grade</label>
            <input className="form-control" value={form.employee_grade} onChange={(e) => setForm({ ...form, employee_grade: e.target.value })} placeholder="e.g. 901-901" required />
          </div>
          <div className="col-md-4">
            <label className="form-label">Policy Grade</label>
            <input className="form-control" list="policy-grade-options" value={form.policy_grade} onChange={(e) => setForm({ ...form, policy_grade: e.target.value })} required />
            <datalist id="policy-grade-options">
              {policyGrades.map((g) => <option key={g} value={g} />)}
            </datalist>
          </div>
          <div className="col-md-3">
            <label className="form-label">Remarks</label>
            <input className="form-control" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
          </div>
          <div className="col-md-2">
            <button className="btn btn-primary w-100" type="submit">Save Mapping</button>
          </div>
        </div>
      </form>

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead>
                <tr><th>Sr. No</th><th>Employee Grade</th><th>Policy Grade</th><th>Employees</th><th>Remarks</th><th></th></tr>
                <FilterRow columns={[null, { key: 'employee_grade' }, { key: 'policy_grade' }, { key: 'employees' }, { key: 'remarks' }, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {shownRows.map((row, index) => (
                  <tr key={row.mapping_id}>
                    <td className="text-muted">{index + 1}</td>
                    <td>{row.employee_grade}</td>
                    <td>{row.policy_grade}</td>
                    <td>{row.employee_count}</td>
                    <td>{row.remarks || '—'}</td>
                    <td className="text-end text-nowrap">
                      <button type="button" className="btn btn-sm btn-outline-primary me-2" onClick={() => setForm({ employee_grade: row.employee_grade, policy_grade: row.policy_grade, remarks: row.remarks || '' })}>Edit</button>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => handleDelete(row)}>Remove</button>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={6} className="text-center text-muted py-4">No grade mappings yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <TableFooter total={shownRows.length} unfilteredTotal={rows.length} filtered={cf.active} />
        </div>
      </div>
    </div>
  );
};

export default GradeMappingPanel;
