import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import TableFooter from '../../components/common/TableFooter';
import { formatDate } from '../../utils/dateFormat';
import { rupees } from '../../utils/currency';

// Finance workflow: Pending Finance (verify) -> Finance Approved (pay) -> Settled.
const TABS = [
  { status: 'Pending Finance', label: 'To Verify' },
  { status: 'Finance Approved', label: 'To Pay' },
  { status: 'Settled', label: 'Settled' },
  { status: 'Rejected', label: 'Rejected' },
  { status: 'all', label: 'All' }
];

const PAGE_SIZE = 20;

const STATUS_BADGE = {
  'Pending Manager': 'bg-secondary',
  'Pending Finance': 'bg-warning text-dark',
  'Finance Approved': 'bg-info text-dark',
  Settled: 'bg-success',
  Rejected: 'bg-danger'
};

/**
 * Finance worklist — expense claims for the profit centers this Finance
 * user is mapped to (HR Admin / Finance Mapping). MainAdmin sees all.
 */
const FinanceClaims = () => {
  const [status, setStatus] = useState('Pending Finance');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [totalPages, setTotalPages] = useState(1);
  // Footer counts: claims on this tab / search vs. every claim visible to me.
  const [totalCount, setTotalCount] = useState(0);
  const [unfilteredCount, setUnfilteredCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/expense-claims/finance/queue', { params: { status, search: appliedSearch, page, pageSize: PAGE_SIZE } });
      setRows(res.data.rows || []);
      setTotalPages(res.data.totalPages || 1);
      setTotalCount(res.data.totalCount ?? 0);
      setUnfilteredCount(res.data.unfilteredCount ?? res.data.totalCount ?? 0);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load expense claims.');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [status, appliedSearch, page]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h2 className="fw-bold mb-1">Finance — Expense Claims</h2>
          <p className="text-muted mb-0">Verify manager-approved claims, then record the payment to settle them.</p>
        </div>
        <form className="d-flex gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setAppliedSearch(search); }}>
          <input className="form-control" style={{ width: 260 }} placeholder="Claim / request #, employee, profit center" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="btn btn-outline-secondary" type="submit">Search</button>
        </form>
      </div>

      <ul className="nav nav-pills mb-3">
        {TABS.map((t) => (
          <li className="nav-item" key={t.status}>
            <button type="button" className={`nav-link ${status === t.status ? 'active' : ''}`} onClick={() => { setStatus(t.status); setPage(1); }}>
              {t.label}
            </button>
          </li>
        ))}
      </ul>

      {error && <div className="alert alert-danger">{error}</div>}

      <div className="card border-0 shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0">
            <thead>
              <tr>
                <th>Sr. No</th>
                <th>Claim #</th>
                <th>Request</th>
                <th>Employee</th>
                <th>Profit Center</th>
                <th>Trip Dates</th>
                <th className="text-end">Claimed</th>
                <th className="text-end">Approved</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={10} className="text-center text-muted py-4">Loading...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={10} className="text-center text-muted py-4">No claims here.</td></tr>
              ) : rows.map((r, index) => (
                <tr key={r.claim_id}>
                  <td className="text-muted">{(page - 1) * PAGE_SIZE + index + 1}</td>
                  <td className="fw-semibold">#{r.claim_id}</td>
                  <td><Link to={`/requests/${r.request_id}`}>#{r.request_id}</Link><div className="small text-muted">{r.from_city} → {r.to_city}</div></td>
                  <td>{r.employee_name}<div className="small text-muted">{r.employee_code}</div></td>
                  <td>{r.profit_center}</td>
                  <td className="small">{formatDate(r.trip_start_date)} – {formatDate(r.trip_end_date)}</td>
                  <td className="text-end">{rupees(r.total_claimed)}</td>
                  <td className="text-end">{r.approved_amount !== null && r.approved_amount !== undefined ? rupees(r.approved_amount) : '—'}</td>
                  <td>
                    <span className={`badge ${STATUS_BADGE[r.status] || 'bg-secondary'}`}>{r.status}</span>
                    {r.policy_deviation ? <span className="badge bg-warning text-dark ms-1" title="Hotel claim above entitlement">Deviation</span> : null}
                    {r.status === 'Settled' && r.payment_mode && (
                      <div className="small text-muted">{r.payment_mode}{r.payment_reference ? ` · ${r.payment_reference}` : ''} · {formatDate(r.payment_date)}</div>
                    )}
                  </td>
                  <td className="text-end">
                    <Link className="btn btn-sm btn-primary" to={`/expense-claims/${r.claim_id}/review`}>
                      {r.status === 'Pending Finance' ? 'Verify' : r.status === 'Finance Approved' ? 'Pay' : 'View'}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-3 pb-3">
          {/* A status tab other than "All" counts as a filter in the footer. */}
          <TableFooter
            total={totalCount}
            unfilteredTotal={unfilteredCount}
            filtered={appliedSearch.trim() !== ''}
            page={page}
            pageSize={PAGE_SIZE}
            totalPages={totalPages}
            onPageChange={setPage}
            loading={loading}
          />
        </div>
      </div>
    </div>
  );
};

export default FinanceClaims;
