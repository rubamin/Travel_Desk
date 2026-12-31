import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import ReportPage from '../../components/dashboard/ReportPage';
import { FilterRow } from '../../components/common/ColumnFilters';
import useReportList from '../../hooks/useReportList';
import { reportCardInfo } from '../../utils/reportCards';
import { USER_COLUMNS } from '../../utils/reportExport';
import { formatDateTime } from '../../utils/dateFormat';

/** /reports/users - All Users Requests: users with requests first; a user opens their requests. */
const UsersReport = () => {
  const { role } = useAuth();
  const navigate = useNavigate();
  const list = useReportList('/reports/users');
  const info = reportCardInfo('all-users', role);
  const pathOf = (row) => `/reports/users/${encodeURIComponent(row.employee_code)}`;

  return (
    <ReportPage
      title={info.title}
      subtitle={info.hint}
      count={list.data?.totalRequests}
      countLabel={list.data?.totalRequests === 1 ? 'request' : 'requests'}
      list={list}
      columns={USER_COLUMNS}
      searchPlaceholder="Search by code, name, or department..."
    >
      <div className="table-responsive">
        <table className="table table-hover align-middle mb-0">
          <thead>
            <tr>
              <th>Sr. No</th>
              <th>Code</th>
              <th>Name</th>
              <th>Department</th>
              <th>Designation</th>
              <th className="text-end">Requests</th>
              <th className="text-end">This Month</th>
              <th className="text-end">Pending</th>
              <th>Last Request</th>
              <th></th>
            </tr>
            <FilterRow
              columns={[null, { key: 'code' }, { key: 'name' }, { key: 'department' }, { key: 'designation' }, null, null, null, null, null]}
              {...list.cf.rowProps}
            />
          </thead>
          <tbody>
            {list.rows.length === 0 && (
              <tr><td colSpan={10} className="text-center text-muted py-4">No users found.</td></tr>
            )}
            {list.rows.map((row, index) => (
              <tr key={row.employee_code} role="button" onClick={() => navigate(pathOf(row))}>
                <td className="text-muted">{list.offset + index + 1}</td>
                <td>{row.employee_code}</td>
                <td className="fw-semibold">{row.employee_name || '—'}</td>
                <td>{row.department || '—'}</td>
                <td>{row.designation || '—'}</td>
                <td className="text-end">
                  <span className={`badge ${row.total_requests ? 'bg-primary' : 'bg-light text-dark border'}`}>{row.total_requests}</span>
                </td>
                <td className="text-end">{row.this_month}</td>
                <td className="text-end">{row.pending}</td>
                <td className="text-nowrap">{formatDateTime(row.last_request_at)}</td>
                <td className="text-end text-nowrap">
                  <Link to={pathOf(row)} className="btn btn-sm btn-outline-primary" onClick={(e) => e.stopPropagation()}>View Requests</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ReportPage>
  );
};

export default UsersReport;
