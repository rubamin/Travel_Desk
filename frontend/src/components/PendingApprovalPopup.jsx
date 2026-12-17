import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../services/api';
import { routeText } from '../utils/requestRoute';
import { formatDateTime } from '../utils/dateFormat';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { rupees } from '../utils/currency';

const DISMISS_KEY = 'td_pending_popup_dismissed';

// Pages where the user is already looking at their approvals, or the
// public vendor page (no employee chrome).
const QUIET_PATHS = ['/approvals', '/hr/requests/', '/vendor/'];

/**
 * Pop-up for approvers (Reporting Manager / Business Head / Admin / HR):
 *   - booking amounts above policy waiting on their deviation decision
 *     (vendor quotations, and tickets Admin / HR booked without one)
 *   - travel requests whose current workflow step is theirs
 * Shown after login / page load and whenever a new notification arrives.
 * "Later" hides it until something new comes in (per browser session).
 */
const PendingApprovalPopup = () => {
  const { user, mustChangePassword } = useAuth();
  const socket = useSocket();
  const location = useLocation();
  const navigate = useNavigate();
  const [deviations, setDeviations] = useState([]);
  const [ticketDeviations, setTicketDeviations] = useState([]);
  const [requests, setRequests] = useState([]);
  const [open, setOpen] = useState(false);

  const check = useCallback(async () => {
    // Signed out, or must set a new password first: nothing to show.
    if (!user?.userId || mustChangePassword) {
      setOpen(false);
      return;
    }
    try {
      const [devRes, ticketDevRes, reqRes] = await Promise.all([
        api.get('/hr/quotation-deviations').catch(() => ({ data: { rows: [] } })),
        api.get('/hr/ticket-deviations').catch(() => ({ data: { rows: [] } })),
        api.get('/requests', { params: { scope: 'pending', pageSize: 50 } }).catch(() => ({ data: { rows: [] } }))
      ]);
      const devRows = devRes.data.rows || [];
      const ticketDevRows = ticketDevRes.data.rows || [];
      // Only requests whose CURRENT step is this user's (Main Admin's
      // "pending" list holds everything open — not all of it is theirs).
      const myRequests = (reqRes.data.rows || []).filter((r) => r.my_waiting_services
        || (r.status === 'Pending Manager' && r.approver_user_id === user.userId));
      setDeviations(devRows);
      setTicketDeviations(ticketDevRows);
      setRequests(myRequests);

      const signature = [...devRows.map((d) => `q${d.quote_id}`), ...ticketDevRows.map((t) => `t${t.ticket_id}`), ...myRequests.map((r) => `r${r.request_id}`)].sort().join(',');
      let dismissed = '';
      try { dismissed = sessionStorage.getItem(DISMISS_KEY) || ''; } catch (e) { dismissed = ''; }
      setOpen(Boolean(signature) && signature !== dismissed);
    } catch (e) {
      // A failed check never blocks the page.
    }
  }, [user, mustChangePassword]);

  useEffect(() => { check(); }, [check]);

  useEffect(() => {
    if (!socket) return undefined;
    const onNew = () => check();
    socket.on('notification:new', onNew);
    return () => socket.off('notification:new', onNew);
  }, [socket, check]);

  const dismiss = () => {
    const signature = [...deviations.map((d) => `q${d.quote_id}`), ...ticketDeviations.map((t) => `t${t.ticket_id}`), ...requests.map((r) => `r${r.request_id}`)].sort().join(',');
    try { sessionStorage.setItem(DISMISS_KEY, signature); } catch (e) { /* ignore */ }
    setOpen(false);
  };

  const go = (path) => { dismiss(); navigate(path); };

  if (!open || QUIET_PATHS.some((p) => location.pathname.startsWith(p))) return null;

  return (
    <>
      <div className="modal show d-block" tabIndex="-1" role="dialog" aria-modal="true" aria-labelledby="pending-approval-title">
        <div className="modal-dialog modal-dialog-centered modal-lg" role="document">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title" id="pending-approval-title">
                {deviations.length > 0 || ticketDeviations.length > 0 ? 'Policy deviation — your approval is needed' : 'Requests waiting for your approval'}
              </h5>
              <button type="button" className="btn-close" aria-label="Close" onClick={dismiss} />
            </div>
            <div className="modal-body">
              {deviations.length > 0 && (
                <div className="mb-3">
                  <p className="mb-2">
                    Admin / HR entered a booking amount above the traveler&apos;s policy limit. The booking is on hold until you approve or reject it.
                  </p>
                  <div className="table-responsive">
                    <table className="table table-sm align-middle mb-0">
                      <thead>
                        <tr><th>Sr. No</th><th>Request</th><th>Traveler</th><th>For</th><th>Total Amount (including GST + Services)</th><th>Policy limit</th><th>Created On</th><th /></tr>
                      </thead>
                      <tbody>
                        {deviations.map((d, index) => (
                          <tr key={d.quote_id}>
                            <td className="text-muted">{index + 1}</td>
                            <td>#{d.request_id}</td>
                            <td>{d.traveler_name || '—'}</td>
                            <td>{d.service}</td>
                            <td className="fw-semibold text-danger">{rupees(d.amount_gst_inclusive)}</td>
                            <td>{rupees(d.policy_cap)}</td>
                            <td className="small text-nowrap">{formatDateTime(d.request_created_at)}</td>
                            <td className="text-end">
                              <button type="button" className="btn btn-sm btn-warning" onClick={() => go(`/hr/requests/${d.request_id}/quotations`)}>Review</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {ticketDeviations.length > 0 && (
                <div className="mb-3">
                  <p className="mb-2">
                    Admin / HR booked {ticketDeviations.length === 1 ? 'a booking' : `${ticketDeviations.length} bookings`} without a vendor quotation above the traveler&apos;s policy limit.
                  </p>
                  <ul className="list-group">
                    {ticketDeviations.slice(0, 5).map((t) => (
                      <li key={t.ticket_id} className="list-group-item d-flex justify-content-between align-items-center">
                        <span>
                          <strong>#{t.request_id}</strong> {t.traveler_name || '—'} — {t.item_label || t.service_type}:{' '}
                          <span className="fw-semibold text-danger">{rupees(t.amount)}</span> (limit {rupees(t.policy_cap)})
                          {t.request_created_at && <div className="small text-muted">Created on {formatDateTime(t.request_created_at)}</div>}
                        </span>
                        <button type="button" className="btn btn-sm btn-warning" onClick={() => go('/approvals')}>Review</button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {requests.length > 0 && (
                <div>
                  {(deviations.length > 0 || ticketDeviations.length > 0) && <h6 className="fw-semibold">Requests waiting for your approval</h6>}
                  <ul className="list-group">
                    {requests.slice(0, 8).map((r) => (
                      <li key={r.request_id} className="list-group-item d-flex justify-content-between align-items-center">
                        <span>
                          <strong>#{r.request_id}</strong> {r.requester_name || r.requester_code} — {routeText(r)}
                          {r.created_at && <div className="small text-muted">Created on {formatDateTime(r.created_at)}</div>}
                          {r.travel_purpose && <div className="small text-muted text-truncate" style={{ maxWidth: 420 }} title={r.travel_purpose}>Purpose: {r.travel_purpose}</div>}
                        </span>
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => go(`/requests/${r.request_id}`)}>Open</button>
                      </li>
                    ))}
                  </ul>
                  {requests.length > 8 && <div className="small text-muted mt-2">and {requests.length - 8} more in the Approval Inbox.</div>}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-secondary" onClick={dismiss}>Later</button>
              <Link to="/approvals" className="btn btn-primary" onClick={dismiss}>Open Approval Inbox</Link>
            </div>
          </div>
        </div>
      </div>
      <div className="modal-backdrop show" />
    </>
  );
};

export default PendingApprovalPopup;
