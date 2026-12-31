import React from 'react';
import { useAuth } from '../../context/AuthContext';
import ReportPage from '../../components/dashboard/ReportPage';
import { FilterRow } from '../../components/common/ColumnFilters';
import useReportList from '../../hooks/useReportList';
import { reportCardInfo } from '../../utils/reportCards';
import { VENDOR_COLUMNS } from '../../utils/reportExport';

const COLUMNS = [
  null, { key: 'code' }, { key: 'name' }, { key: 'type', options: ['Flight', 'Train', 'Hotel', 'Car'] },
  { key: 'contact' }, { key: 'email' }, { key: 'mobile' }, { key: 'status', options: ['Active', 'Inactive'] }
];

/** /reports/vendors - Total Vendors (read-only; vendors are managed in Vendor Master). */
const VendorReport = () => {
  const { role } = useAuth();
  const list = useReportList('/reports/vendors');
  const info = reportCardInfo('vendors', role);

  return (
    <ReportPage
      title={info.title}
      subtitle={info.hint}
      count={list.data ? list.footer.unfilteredTotal : undefined}
      countLabel={list.footer.unfilteredTotal === 1 ? 'vendor' : 'vendors'}
      list={list}
      columns={VENDOR_COLUMNS}
      searchPlaceholder="Search by code, name, or email..."
    >
      <div className="table-responsive">
        <table className="table table-hover align-middle mb-0">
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
            </tr>
            <FilterRow columns={COLUMNS} {...list.cf.rowProps} />
          </thead>
          <tbody>
            {list.rows.length === 0 && (
              <tr><td colSpan={COLUMNS.length} className="text-center text-muted py-4">No vendors found.</td></tr>
            )}
            {list.rows.map((row, index) => (
              <tr key={row.id} className={row.is_active ? '' : 'text-muted'}>
                <td className="text-muted">{list.offset + index + 1}</td>
                <td>{row.vendor_code}</td>
                <td>{row.vendor_name}</td>
                <td>{(row.vendor_type_list || []).map((t) => <span key={t} className="badge bg-light text-dark border me-1">{t}</span>)}</td>
                <td>{row.contact_person || '—'}</td>
                <td>{row.email_id}</td>
                <td>{row.mobile_number}</td>
                <td><span className={`badge ${row.is_active ? 'bg-success' : 'bg-secondary'}`}>{row.is_active ? 'Active' : 'Inactive'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ReportPage>
  );
};

export default VendorReport;
