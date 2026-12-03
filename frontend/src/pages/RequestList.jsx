import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import RequestTable from '../components/requests/RequestTable';
import { useColumnFilters } from '../components/common/ColumnFilters';
import TableFooter from '../components/common/TableFooter';
import { REQUEST_STATUSES, statusLabel } from '../utils/requestStatus';
import { EXPENSE_MODULE_ENABLED } from '../utils/features';
import { TEAM_VIEW_ROLES, canRaiseRequests } from '../utils/rbac';

// Statuses that can't happen while the expense module is off.
const HIDDEN_STATUSES = EXPENSE_MODULE_ENABLED ? [] : ['Expense Pending', 'Finance Approved', 'Settled'];

const PAGE_SIZE = 10;

const SCOPES = [
  { key: 'all', label: 'All Visible to Me' },
  { key: 'mine', label: 'My Requests', ownTrips: true },
  { key: 'pending', label: 'Pending My Action' },
  { key: 'completed-mine', label: 'My Completed', ownTrips: true },
  // Approvers: their users' completed trips.
  { key: 'completed-team', label: "Completed Users' Requests", roles: TEAM_VIEW_ROLES }
];

const RequestList = () => {
  const { role } = useAuth();
  const [searchParams] = useSearchParams();
  // Main Admin has no trips of its own: it sees all requests instead.
  const ownTrips = canRaiseRequests(role);
  // Old links: ?scope=completed -> My Completed.
  const requestedScope = searchParams.get('scope') === 'completed' ? 'completed-mine' : (searchParams.get('scope') || (ownTrips ? 'mine' : 'all'));
  const [scope, setScope] = useState(!ownTrips && ['mine', 'completed-mine'].includes(requestedScope) ? 'all' : requestedScope);
  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [status, setStatus] = useState(searchParams.get('status') || '');
  const [page, setPage] = useState(1);
  // Filters under the column headings (searched on the server, all pages).
  const cf = useColumnFilters();
  useEffect(() => { setPage(1); }, [cf.key]);
  const [totalPages, setTotalPages] = useState(1);
  // Footer counts: rows matching the filters / rows with no filter.
  const [totalCount, setTotalCount] = useState(0);
  const [unfilteredCount, setUnfilteredCount] = useState(0);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // The navbar search links here with ?search=...; pick up a new term
  // even when this page is already open.
  const urlSearch = searchParams.get('search');
  useEffect(() => {
    if (urlSearch !== null) {
      setSearch(urlSearch);
      setPage(1);
    }
  }, [urlSearch]);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = { page, pageSize: PAGE_SIZE, search, status, ...cf.params };
      if (scope !== 'all') params.scope = scope;

      const response = await api.get('/requests', { params });
      setRows(response.data.rows);
      setTotalPages(response.data.totalPages);
      setTotalCount(response.data.totalCount ?? 0);
      setUnfilteredCount(response.data.unfilteredCount ?? response.data.totalCount ?? 0);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load requests.');
    } finally {
      setLoading(false);
    }
  }, [scope, search, status, page, cf.params]);

  useEffect(() => { loadRequests(); }, [loadRequests]);

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Travel Requests</h2>
          <p className="text-muted mb-0">{role === 'MainAdmin' ? 'All requests across the organization.' : 'Requests relevant to you.'}</p>
        </div>
        {ownTrips && <Link to="/travel-request" className="btn btn-primary">+ Book Travel</Link>}
      </div>

      <ul className="nav nav-pills mb-3">
        {SCOPES.filter((s) => (!s.roles || s.roles.includes(role)) && (ownTrips || !s.ownTrips)).map((s) => (
          <li className="nav-item" key={s.key}>
            <button
              className={`nav-link ${scope === s.key ? 'active' : ''}`}
              type="button"
              onClick={() => { setScope(s.key); setPage(1); }}
            >
              {s.label}
            </button>
          </li>
        ))}
      </ul>

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <div className="d-flex gap-2 mb-3 flex-wrap">
            <input
              className="form-control"
              style={{ maxWidth: '320px' }}
              placeholder="Search by request #, name, or city..."
              value={search}
              onChange={(e) => { setPage(1); setSearch(e.target.value); }}
            />
            <select
              className="form-select"
              style={{ maxWidth: '220px' }}
              value={status}
              onChange={(e) => { setPage(1); setStatus(e.target.value); }}
            >
              <option value="">All Statuses</option>
              {REQUEST_STATUSES.filter((s) => !HIDDEN_STATUSES.includes(s)).map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </select>
            {loading && <span className="text-muted small align-self-center">Loading...</span>}
          </div>

          {error && <div className="alert alert-danger">{error}</div>}

          <RequestTable rows={rows} columnFilters={cf} srOffset={(page - 1) * PAGE_SIZE} />

          <TableFooter
            total={totalCount}
            unfilteredTotal={unfilteredCount}
            filtered={cf.active || search.trim() !== '' || status !== ''}
            page={page}
            pageSize={PAGE_SIZE}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </div>
      </div>
    </div>
  );
};

export default RequestList;
