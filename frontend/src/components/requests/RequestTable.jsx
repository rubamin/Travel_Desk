import React from 'react';
import { Link } from 'react-router-dom';
import StatusBadge from './StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { canRaiseRequests } from '../../utils/rbac';
import { formatDate, formatTime, formatDateTime } from '../../utils/dateFormat';
import { modeText, routeText } from '../../utils/requestRoute';
import { REQUEST_STATUSES, statusLabel, isApprovalComplete } from '../../utils/requestStatus';
import { useColumnFilters, FilterRow, filterRows } from '../common/ColumnFilters';

const tripDatesText = (row) => [
  formatDate(row.trip_start_date || row.departure_datetime),
  row.trip_end_date ? formatDate(row.trip_end_date) : ''
].join(' ');

// Text of each filterable column, for browser-side filtering.
const GETTERS = {
  request_id: (r) => `#${r.request_id}`,
  requester: (r) => `${r.requester_name || ''} ${r.requester_code || ''}`,
  booking_for: (r) => `${r.booking_for || ''} ${r.target_employee_name || ''} ${r.visitor_name || ''}`,
  route: routeText,
  mode: (r) => modeText(r),
  trip_dates: tripDatesText,
  profit_center: (r) => r.profit_center,
  created_on: (r) => formatDateTime(r.created_at, ''),
  status: (r) => r.status
};

/**
 * `rows` follow the shape returned by GET /api/requests.
 * `compact` trims columns down for dashboard widgets.
 * Column filters: pass `columnFilters` (useColumnFilters()) when the page
 * sends them to the server (paged list); without it the table filters
 * the rows it was given in the browser.
 * `srOffset` = rows on earlier pages ((page - 1) * pageSize), so the
 * "Sr. No" column keeps counting across pages of a server-paged list.
 */
const RequestTable = ({ rows, compact = false, emptyMessage = 'No requests found.', columnFilters = null, srOffset = 0 }) => {
  const { role, user } = useAuth();
  const canEditRow = (row) => canRaiseRequests(role) && row.requester_code === user?.employeeId;
  const own = useColumnFilters();
  const cf = columnFilters || own;
  const shown = columnFilters ? (rows || []) : filterRows(rows, own.debounced, GETTERS, ['status']);

  if ((!rows || rows.length === 0) && !cf.active) {
    return <p className="text-muted text-center py-4 mb-0">{emptyMessage}</p>;
  }

  const filterColumns = [
    null, // Sr. No
    { key: 'request_id', placeholder: '#' },
    { key: 'requester' },
    ...(compact ? [] : [{ key: 'booking_for' }]),
    { key: 'route' },
    { key: 'mode' },
    { key: 'trip_dates', placeholder: 'dd-mm-yyyy' },
    ...(compact ? [] : [{ key: 'profit_center' }]),
    { key: 'created_on', placeholder: 'dd-mm-yyyy' },
    { key: 'status', options: REQUEST_STATUSES.map((s) => ({ value: s, label: statusLabel(s) })) },
    null
  ];

  return (
    <div className="table-responsive">
      <table className="table table-hover align-middle mb-0">
        <thead>
          <tr>
            <th>Sr. No</th>
            <th>Req #</th>
            <th>Requester</th>
            {!compact && <th>Booking For</th>}
            <th>Route</th>
            <th>Mode</th>
            <th>Trip Dates</th>
            {!compact && <th>Profit Center</th>}
            <th>Created On</th>
            <th>Status</th>
            <th></th>
          </tr>
          <FilterRow columns={filterColumns} {...cf.rowProps} />
        </thead>
        <tbody>
          {shown.length === 0 && (
            <tr><td colSpan={filterColumns.length} className="text-center text-muted py-4">No request matches the filters.</td></tr>
          )}
          {shown.map((row, index) => (
            <tr key={row.request_id}>
              <td className="text-muted">{srOffset + index + 1}</td>
              <td>#{row.request_id}</td>
              <td>{row.requester_name || row.requester_code}</td>
              {!compact && <td>{row.booking_for}</td>}
              <td>{routeText(row)}</td>
              <td>{modeText(row)}</td>
              <td>
                {row.trip_start_date
                  ? <>{formatDate(row.trip_start_date)}<div className="text-muted small">to {formatDate(row.trip_end_date)}</div></>
                  : <>{formatDate(row.departure_datetime)}{row.departure_datetime && <div className="text-muted small">{formatTime(row.departure_datetime)}</div>}</>}
              </td>
              {!compact && <td>{row.profit_center}</td>}
              <td className="text-nowrap">
                {formatDate(row.created_at)}
                {row.created_at && <div className="text-muted small">{formatTime(row.created_at)}</div>}
              </td>
              <td>
                <StatusBadge status={row.status} label={row.status_display} />
                {row.policy_deviation ? (
                  isApprovalComplete(row.status)
                    ? <span className="badge bg-success ms-1" title="Policy Deviation — approved">PD Approved</span>
                    : <span className="badge bg-warning text-dark ms-1" title="Policy Deviation — approval pending">PD</span>
                ) : null}
                {row.booking_deviation_status && (
                  <span
                    className={`badge ms-1 ${{ Pending: 'bg-danger', Rejected: 'bg-dark' }[row.booking_deviation_status] || 'bg-success'}`}
                    title={`A booking on this request is above the policy limit — deviation ${row.booking_deviation_status.toLowerCase()}`}
                  >
                    Above Policy{row.booking_deviation_status === 'Pending' ? ' · Pending' : ''}
                  </span>
                )}
              </td>
              <td className="text-end text-nowrap">
                {canEditRow(row) && (
                  <Link to={`/travel-request/${row.request_id}/edit`} className="btn btn-sm btn-outline-secondary me-1">Edit</Link>
                )}
                {/* can_view false: listed in a dashboard report, but not a request this user may open. */}
                {row.can_view !== false && <Link to={`/requests/${row.request_id}`} className="btn btn-sm btn-outline-primary">View</Link>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export default RequestTable;
