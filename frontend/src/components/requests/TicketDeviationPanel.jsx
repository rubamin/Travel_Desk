import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { formatDate, formatTime, formatDateTime } from '../../utils/dateFormat';
import { rupees } from '../../utils/currency';
import { useColumnFilters, FilterRow, filterRows } from '../common/ColumnFilters';
import TableFooter from '../common/TableFooter';

/**
 * Bookings Admin / HR made WITHOUT a vendor quotation whose amount is
 * above the traveler's policy limit, waiting on THIS user's step of the
 * request type's deviation workflow (MainAdmin sees all). The ticket is
 * already booked — the approver approves or rejects the deviation here.
 */
const TicketDeviationPanel = () => {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const cf = useColumnFilters();
  const [comment, setComment] = useState({});
  const [message, setMessage] = useState('');

  const load = useCallback(() => {
    api.get('/hr/ticket-deviations')
      .then((res) => setRows(res.data.rows || []))
      .catch(() => setRows([]))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => { load(); }, [load]);

  const decide = async (row, action) => {
    const text = (comment[row.ticket_id] || '').trim();
    if (!text) { setMessage('Add a comment for the deviation decision.'); return; }
    setMessage('');
    try {
      const res = await api.post(`/hr/requests/${row.request_id}/tickets/${row.ticket_id}/deviation-decision`, { action, comment: text });
      setMessage(res.data.message);
      load();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to record the decision.');
    }
  };

  if (!loaded || (rows.length === 0 && !message)) return null;

  const shownRows = filterRows(rows, cf.debounced, {
    request: (r) => `#${r.request_id}`, traveler: (r) => r.traveler_name,
    booking: (r) => `${r.item_label || r.service_type || ''} ${r.uploaded_by_name || ''}`,
    amount: (r) => r.amount, limit: (r) => r.policy_cap, reason: (r) => r.deviation_reason,
    step: (r) => r.deviation_level_label, trip: (r) => `${r.from_city} ${r.to_city} ${formatDate(r.trip_start_date)} ${formatDate(r.trip_end_date)}`,
    created_on: (r) => formatDateTime(r.request_created_at, '')
  });

  return (
    <div className="card shadow-sm border-0 mb-4 border-start border-4 border-danger">
      <div className="card-body">
        <h6 className="fw-semibold mb-1">Bookings above policy (no quotation) — your approval needed ({rows.length})</h6>
        <p className="text-muted small mb-3">Admin / HR booked these directly at an amount above the traveler&apos;s policy limit and gave a reason.</p>
        {message && <div className="alert alert-info py-2">{message}</div>}
        {rows.length > 0 && (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr><th>Sr. No</th><th>Request</th><th>Traveler</th><th>Booking</th><th>Amount</th><th>Limit</th><th>Reason</th><th>Step</th><th>Trip</th><th>Created On</th><th></th></tr>
                <FilterRow columns={[null, { key: 'request', placeholder: '#' }, { key: 'traveler' }, { key: 'booking' }, { key: 'amount' }, { key: 'limit' }, { key: 'reason' }, { key: 'step' }, { key: 'trip' }, { key: 'created_on', placeholder: 'dd/mm/yyyy' }, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {shownRows.map((r, index) => (
                  <tr key={r.ticket_id}>
                    <td className="text-muted">{index + 1}</td>
                    <td><Link to={`/requests/${r.request_id}`}>#{r.request_id}</Link></td>
                    <td>{r.traveler_name || '—'}</td>
                    <td className="small">
                      {r.item_label || r.service_type}
                      {r.uploaded_by_name && <div className="text-muted">by {r.uploaded_by_name}</div>}
                    </td>
                    <td className="fw-semibold text-danger">{rupees(r.amount)}</td>
                    <td>{rupees(r.policy_cap)}</td>
                    <td className="small" style={{ maxWidth: 240 }}>{r.deviation_reason}</td>
                    <td className="small">{r.deviation_level_label}</td>
                    <td className="small">{r.from_city} → {r.to_city}<div className="text-muted">{formatDate(r.trip_start_date)} – {formatDate(r.trip_end_date)}</div></td>
                    <td className="small text-nowrap">{formatDate(r.request_created_at)}{r.request_created_at && <div className="text-muted">{formatTime(r.request_created_at)}</div>}</td>
                    <td style={{ minWidth: 220 }}>
                      <input
                        className="form-control form-control-sm mb-1"
                        placeholder="Comment (required)"
                        value={comment[r.ticket_id] || ''}
                        onChange={(e) => setComment((prev) => ({ ...prev, [r.ticket_id]: e.target.value }))}
                      />
                      <div className="d-flex gap-1 justify-content-end">
                        <button className="btn btn-sm btn-success" type="button" onClick={() => decide(r, 'Approved')}>Approve</button>
                        <button className="btn btn-sm btn-outline-danger" type="button" onClick={() => decide(r, 'Rejected')}>Reject</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <TableFooter className="mt-2" total={shownRows.length} unfilteredTotal={rows.length} filtered={cf.active} />
          </div>
        )}
      </div>
    </div>
  );
};

export default TicketDeviationPanel;
