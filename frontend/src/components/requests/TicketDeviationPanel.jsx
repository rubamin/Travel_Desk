import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { formatDate } from '../../utils/dateFormat';
import { rupees } from '../../utils/currency';

/**
 * Bookings Admin / HR made WITHOUT a vendor quotation whose amount is
 * above the traveler's policy limit, waiting on THIS user's step of the
 * request type's deviation workflow (MainAdmin sees all). The ticket is
 * already booked — the approver approves or rejects the deviation here.
 */
const TicketDeviationPanel = () => {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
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
                <tr><th>Request</th><th>Traveler</th><th>Booking</th><th>Amount</th><th>Limit</th><th>Reason</th><th>Step</th><th>Trip</th><th></th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.ticket_id}>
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
          </div>
        )}
      </div>
    </div>
  );
};

export default TicketDeviationPanel;
