import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import StatusBadge from '../components/requests/StatusBadge';
import { modeText, routeText } from '../utils/requestRoute';
import { formatDate, formatTime, formatDateTime } from '../utils/dateFormat';
import { useColumnFilters, FilterRow, filterRows } from '../components/common/ColumnFilters';
import TableFooter from '../components/common/TableFooter';
import { REQUEST_STATUSES, statusLabel, isApprovalComplete } from '../utils/requestStatus';
import QuotationDeviationPanel from '../components/requests/QuotationDeviationPanel';
import TicketDeviationPanel from '../components/requests/TicketDeviationPanel';

/**
 * FIX — "Route not found" on the Approval page:
 * This page previously called `/approvals/pending`, `/approvals/:id/approve`
 * and `/approvals/:id/reject` — none of which exist anywhere in the
 * backend.
 * The real pending-approvals worklist is `GET /api/requests?scope=pending`
 * (see backend/controllers/requestController.js: buildWhereClause), and the
 * actual decision actions live at `/api/requests/:id/manager-decision`,
 * `/hr-decision`, and `/bh-decision` (backend/controllers/approvalController.js).
 * Those decision actions — with all their role/ownership/policy-deviation
 * checks — are already correctly wired up on the Request Detail page
 * (RequestView.jsx -> ApprovalDecisionPanel.jsx). Rather than re-implement
 * (and re-diverge) that logic here, this inbox is a clean worklist that
 * routes each row into the existing, correct decision flow.
 */
const ApprovalInbox = () => {
  const { role, user } = useAuth();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const cf = useColumnFilters();

  const fetchPendingRequests = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await api.get('/requests', { params: { scope: 'pending', pageSize: 50 } });
      setRequests(response.data.rows || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to load pending requests.');
      setRequests([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPendingRequests();
  }, []);

  const searched = requests.filter((r) => {
    if (!search.trim()) return true;
    const haystack = `${r.request_id} ${r.requester_name || ''} ${r.requester_code} ${routeText(r)}`.toLowerCase();
    return haystack.includes(search.trim().toLowerCase());
  });
  const filteredRequests = filterRows(searched, cf.debounced, {
    request_id: (r) => `#${r.request_id}`,
    employee: (r) => `${r.requester_name || ''} ${r.requester_code || ''}`,
    trip: (r) => `${modeText(r)} ${r.trip_type || ''}`,
    route: (r) => `${routeText(r)} ${r.travel_purpose || ''}`,
    created_on: (r) => formatDateTime(r.created_at, ''),
    status: (r) => r.status,
    policy: (r) => [r.policy_deviation && 'Deviation', r.booking_deviation_status && 'Booking Above Policy', r.is_over_budget && 'High Budget'].filter(Boolean).join(' ') || 'None'
  }, ['status']);

  // What this reviewer's actual next action on a given row is called,
  // purely for a friendlier label — the real decision UI lives on the
  // request detail page (see comment above).
  const actionLabelFor = (request) => {
    // One workflow per service (backend 047): e.g. "Review: Car, Train".
    if (request.my_waiting_services) return `Review: ${request.my_waiting_services}`;
    if (request.status === 'Pending Manager' && request.approver_user_id === user?.userId) {
      if (request.current_approval_level === 'BusinessHead') return 'Business Head Review';
      return request.current_approval_level === 'SpecificUser' ? 'Specific Approver Review' : 'Manager Review';
    }
    if (role === 'HRAdmin' && request.status === 'Pending HR') return 'Admin / HR Review';
    if (role === 'MainAdmin') return 'Review';
    return 'View';
  };

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-4 flex-wrap gap-2">
        <div>
          <h2 className="fw-bold mb-1">Approval Inbox</h2>
          <p className="text-muted mb-0">Review pending travel requests awaiting your decision.</p>
        </div>
        <div className="d-flex gap-2">
          <input
            className="form-control"
            style={{ width: '260px' }}
            placeholder="Search by ID, employee, or route..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="btn btn-outline-secondary" type="button" onClick={fetchPendingRequests} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      {/* Anyone can be on a quotation's policy-deviation workflow; the panel hides itself when empty. */}
      <QuotationDeviationPanel />
      <TicketDeviationPanel />

      <div className="card shadow-sm border-0">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead>
              <tr>
                <th>Sr. No</th>
                <th>Request ID</th>
                <th>Employee</th>
                <th>Trip</th>
                <th>Route</th>
                <th>Created On</th>
                <th>Status</th>
                <th>Policy</th>
                <th className="text-end">Action</th>
              </tr>
              <FilterRow
                columns={[null, { key: 'request_id', placeholder: '#' }, { key: 'employee' }, { key: 'trip' }, { key: 'route' }, { key: 'created_on', placeholder: 'dd/mm/yyyy' },
                  { key: 'status', options: REQUEST_STATUSES.map((s) => ({ value: s, label: statusLabel(s) })) },
                  { key: 'policy', placeholder: 'Deviation…' }, null]}
                {...cf.rowProps}
              />
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="9" className="text-center py-5 text-muted">Loading pending requests...</td>
                </tr>
              ) : filteredRequests.length === 0 ? (
                <tr>
                  <td colSpan="9" className="text-center py-5 text-muted">No pending requests found.</td>
                </tr>
              ) : (
                filteredRequests.map((request, index) => (
                  <tr key={request.request_id}>
                    <td className="text-muted">{index + 1}</td>
                    <td className="fw-semibold">#{request.request_id}</td>
                    <td>
                      <div className="fw-semibold">{request.requester_name || request.requester_code}</div>
                      <div className="text-muted small">{request.requester_code}</div>
                    </td>
                    <td>{modeText(request)}{request.trip_type ? ` · ${request.trip_type}` : ''}</td>
                    <td>
                      {routeText(request)}
                      {request.travel_purpose && (
                        <div className="text-muted small text-truncate" style={{ maxWidth: 260 }} title={request.travel_purpose}>
                          Purpose: {request.travel_purpose}
                        </div>
                      )}
                    </td>
                    <td className="text-nowrap">
                      {formatDate(request.created_at)}
                      {request.created_at && <div className="text-muted small">{formatTime(request.created_at)}</div>}
                    </td>
                    <td><StatusBadge status={request.status} label={request.status_display} /></td>
                    <td>
                      {request.policy_deviation
                        ? (isApprovalComplete(request.status)
                          ? <span className="badge bg-success">Deviation Approved</span>
                          : <span className="badge bg-warning text-dark">Deviation</span>)
                        : (!request.booking_deviation_status && <span className="text-muted small">—</span>)}
                      {request.booking_deviation_status && (
                        <span className={`badge ms-1 ${request.booking_deviation_status === 'Approved' ? 'bg-success' : 'bg-danger'}`}>Booking Above Policy ({request.booking_deviation_status})</span>
                      )}
                      {request.is_over_budget && (
                        <span className="badge bg-danger ms-1">High Budget</span>
                      )}
                    </td>
                    <td className="text-end">
                      <Link className="btn btn-primary btn-sm" to={`/requests/${request.request_id}`}>
                        {actionLabelFor(request)}
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TableFooter
          className="px-3 pb-3"
          total={filteredRequests.length}
          unfilteredTotal={requests.length}
          filtered={cf.active || search.trim() !== ''}
          loading={loading}
        />
      </div>
    </div>
  );
};

export default ApprovalInbox;