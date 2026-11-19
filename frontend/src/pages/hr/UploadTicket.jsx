import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '../../services/api';
import FileDropzone from '../../components/booking/FileDropzone';
import TicketList from '../../components/tickets/TicketList';
import BookingDeviationList from '../../components/requests/BookingDeviationList';
import HrBookingStepPanel from '../../components/requests/HrBookingStepPanel';
import { rupees } from '../../utils/currency';
import useNoAccessRedirect from '../../hooks/useNoAccessRedirect';

const quoteServiceOf = (serviceType) => (String(serviceType || '').startsWith('Flight') ? 'Flight' : serviceType);

/**
 * One card per booking on the request — every journey (or car, for Car
 * requests), every hotel, every add-on car. For each, HR uploads the
 * ticket / document and/or writes remarks: at least one of the two is
 * required. A hotel HR only gets the hotel cards, a train / flight HR
 * only the journeys, a car HR only the cars (the backend scopes `items`).
 *
 * When no vendor quotation was finalized for the service, the booking
 * amount (incl. GST) is required and the service's total is checked
 * against the policy limit as it is typed. Above the limit a reason is
 * required; it is still saved. At the Admin / HR step of the approval
 * workflow, approving then sends the request through the Policy
 * Deviation workflow (HrBookingStepPanel at the top of the page).
 */
const BookingCard = ({ requestId, item, policy, vendors, entries, onSaved, onApprove }) => {
  const [files, setFiles] = useState([]);
  const [remarks, setRemarks] = useState('');
  const [pnr, setPnr] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [amount, setAmount] = useState('');
  const [deviationReason, setDeviationReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  const service = quoteServiceOf(item.serviceType);
  const itemVendors = vendors.filter((v) => !v.services || v.services.includes(service));

  // No finalized vendor quotation for this service -> the amount is
  // checked against the policy limit (same as the backend does on save).
  const checksPolicy = Boolean(policy) && !policy.quoteFinalized;
  const amountRequired = checksPolicy && (item.amount === null || item.amount === undefined);
  const typedAmount = amount === '' ? null : Number(amount);
  const newTotal = checksPolicy && typedAmount !== null
    ? Number(policy.total || 0) - Number(item.amount || 0) + typedAmount
    : null;
  const overPolicy = newTotal !== null && policy.cap !== null && policy.cap !== undefined && newTotal > policy.cap;

  const save = async (e) => {
    e.preventDefault();
    if (files.length === 0 && !remarks.trim()) {
      setMessage({ type: 'danger', text: 'Upload a ticket / document or write remarks — at least one is required.' });
      return;
    }
    if (amountRequired && typedAmount === null) {
      setMessage({ type: 'danger', text: 'Enter the booking amount (incl. GST) — it is checked against the policy limit.' });
      return;
    }
    if (overPolicy && !deviationReason.trim()) {
      setMessage({ type: 'danger', text: 'The amount is above the policy limit — write the reason for the deviation.' });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const formData = new FormData();
      formData.append('itemType', item.itemType);
      formData.append('itemId', item.itemId);
      if (files[0]) formData.append('ticketFile', files[0]);
      if (remarks.trim()) formData.append('hrRemarks', remarks.trim());
      if (pnr) formData.append('pnrBookingId', pnr);
      if (vendorId) formData.append('vendorId', vendorId);
      if (typedAmount !== null) formData.append('amount', String(typedAmount));
      if (overPolicy) formData.append('deviationReason', deviationReason.trim());
      const res = await api.post(`/hr/requests/${requestId}/upload-ticket`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      setMessage({ type: res.data.deviation ? 'warning' : 'success', text: res.data.message });
      setFiles([]); setRemarks(''); setPnr(''); setVendorId(''); setAmount(''); setDeviationReason('');
      onSaved();
    } catch (err) {
      setMessage({ type: 'danger', text: err.response?.data?.message || 'Failed to save.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <div className="d-flex justify-content-between align-items-center mb-3">
          <h6 className="fw-semibold mb-0">{item.label}</h6>
          <div>
            <span className="badge bg-light text-dark border me-1">{item.serviceType}</span>
            {entries.some((t) => t.file_path || t.original_name) && <span className="badge bg-success me-1">Ticket uploaded</span>}
            {entries.some((t) => t.hr_remarks) && <span className="badge bg-info text-dark me-1">Remark added</span>}
            {entries.length === 0 && <span className="badge bg-warning text-dark">Pending</span>}
          </div>
        </div>

        <form onSubmit={save}>
          <div className="row g-3">
            <div className="col-md-6">
              <FileDropzone label="Ticket / Document" multiple={false} files={files} onChange={setFiles} />
            </div>
            <div className="col-md-6">
              <label className="form-label">Admin / HR Remarks</label>
              <textarea
                className="form-control"
                rows="3"
                maxLength={1000}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="e.g. Booked on Shatabdi, coach C2 seat 34 · Hotel confirmation shared by email"
              />
              <div className="form-text">Optional if you upload a file — but a file OR remarks is required.</div>
            </div>
            <div className="col-md-4">
              <label className="form-label">
                Amount incl. GST (₹){amountRequired && <span className="text-danger"> *</span>}
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                className={`form-control${overPolicy ? ' is-invalid' : ''}`}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={item.amount !== null && item.amount !== undefined ? `Entered: ${rupees(item.amount)}` : ''}
              />
              {item.amount !== null && item.amount !== undefined && (
                <div className="form-text">Already entered {rupees(item.amount)} — type a new amount only to change it.</div>
              )}
            </div>
            <div className="col-md-4">
              <label className="form-label">PNR / Booking ID</label>
              <input className="form-control" value={pnr} onChange={(e) => setPnr(e.target.value)} />
            </div>
            <div className="col-md-4">
              <label className="form-label">Vendor (optional)</label>
              <select className="form-select" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                <option value="">— No vendor —</option>
                {itemVendors.map((v) => <option key={v.id} value={v.id}>{v.vendor_name} ({v.vendor_code})</option>)}
              </select>
            </div>

            {policy && (
              <div className="col-12">
                {policy.quoteFinalized ? (
                  <div className="small text-muted">
                    {service} vendor quotation finalized at {rupees(policy.quoteAmount)} — already checked against the policy; amount is optional here.
                  </div>
                ) : (
                  <div className="small">
                    {policy.cap !== null && policy.cap !== undefined ? (
                      <>
                        {service} policy limit: <strong>{rupees(policy.cap)}</strong>
                        <span className="text-muted"> ({policy.basis})</span>
                        {' · '}Total of {service} bookings{newTotal !== null ? ' with this amount' : ' so far'}:{' '}
                        <strong className={overPolicy ? 'text-danger' : ''}>{rupees(newTotal !== null ? newTotal : policy.total)}</strong>
                      </>
                    ) : (
                      <span className="text-muted">No {service} policy limit to check — {policy.basis || '—'}</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {overPolicy && (
              <div className="col-12">
                <div className="alert alert-danger py-2 mb-2">
                  Above policy: {service} total {rupees(newTotal)} is more than the limit of {rupees(policy.cap)}.
                  You can still save it — when you approve, the request goes through the Policy Deviation workflow.
                </div>
                <label className="form-label">Reason for deviation <span className="text-danger">*</span></label>
                <textarea
                  className="form-control"
                  rows="2"
                  maxLength={1000}
                  value={deviationReason}
                  onChange={(e) => setDeviationReason(e.target.value)}
                  placeholder="e.g. Only seats left were in a higher class / peak-season hotel rates"
                />
              </div>
            )}

            <div className="col-12 text-end">
              <button className={`btn ${overPolicy ? 'btn-danger' : 'btn-primary'}`} type="submit" disabled={saving}>
                {saving ? 'Saving...' : (overPolicy ? 'Save with Deviation' : 'Save')}
              </button>
            </div>
          </div>
        </form>
        {message && <div className={`alert alert-${message.type} mt-3 mb-0 py-2`}>{message.text}</div>}

        {entries.length > 0 && (
          <div className="mt-3">
            <TicketList tickets={entries.map((t) => ({ ...t, item_label: null }))} requestId={requestId} onApprove={onApprove} showPolicy />
          </div>
        )}
      </div>
    </div>
  );
};

const HRUploadTicket = () => {
  const { id } = useParams();
  const [vendors, setVendors] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [items, setItems] = useState([]);
  const [policy, setPolicy] = useState({});
  const [deviations, setDeviations] = useState([]);
  const [error, setError] = useState('');
  const redirectIfNoAccess = useNoAccessRedirect();

  const load = useCallback(async () => {
    try {
      const [vendorsRes, ticketsRes] = await Promise.all([
        api.get(`/hr/requests/${id}/eligible-vendors`).catch(() => ({ data: { rows: [] } })),
        api.get(`/requests/${id}/tickets`)
      ]);
      setVendors(vendorsRes.data.rows || []);
      setTickets(ticketsRes.data.rows || []);
      setItems(ticketsRes.data.items || []);
      setPolicy(ticketsRes.data.policy || {});
      setDeviations(ticketsRes.data.deviations || []);
    } catch (err) {
      if (redirectIfNoAccess(err)) return;
      setError(err.response?.data?.message || 'Failed to load bookings.');
    }
  }, [id, redirectIfNoAccess]);

  useEffect(() => { load(); }, [load]);

  const handleApprove = async (ticketId) => {
    setError('');
    try {
      await api.post(`/hr/requests/${id}/tickets/${ticketId}/approve`);
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to approve.');
    }
  };

  const entriesFor = (item) => tickets.filter((t) => t.item_type === item.itemType && t.item_id === item.itemId);
  const older = tickets.filter((t) => !t.item_type);
  const pendingCount = items.filter((i) => entriesFor(i).length === 0).length;

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-start mb-3">
        <div>
          <h2 className="fw-bold mb-1">Tickets / Documents — Request #{id}</h2>
          <p className="text-muted mb-0">
            Add a ticket or document and/or remarks + the amount for <strong>each booking</strong> you handle, then approve your
            part. The traveler sees the tickets only after the whole approval workflow is complete.
          </p>
        </div>
        <Link to={`/requests/${id}`} className="btn btn-outline-secondary">Back to Request</Link>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      {/* Admin / HR step of the approval workflow: approve here once your bookings are done. */}
      <HrBookingStepPanel requestId={id} refreshKey={tickets.length} showUploadLink={false} onDecided={load} />

      {items.length > 0 && (
        <div className={`alert ${pendingCount ? 'alert-warning' : 'alert-success'} py-2`}>
          {pendingCount ? `${pendingCount} of your ${items.length} booking(s) still need a ticket / document / remark.` : 'All your bookings on this request are covered.'}
        </div>
      )}
      <BookingDeviationList deviations={deviations} />

      {items.length === 0 && !error && (
        <div className="alert alert-light border">No bookings on this request are mapped to you.</div>
      )}

      {items.map((item) => (
        <BookingCard
          key={`${item.itemType}-${item.itemId}`}
          requestId={id}
          item={item}
          policy={policy[quoteServiceOf(item.serviceType)] || null}
          vendors={vendors}
          entries={entriesFor(item)}
          onSaved={load}
          onApprove={handleApprove}
        />
      ))}

      {older.length > 0 && (
        <div className="card border-0 shadow-sm">
          <div className="card-body">
            <h6 className="fw-semibold mb-3">Earlier uploads (whole request / by vendor)</h6>
            <TicketList tickets={older} requestId={id} onApprove={handleApprove} />
          </div>
        </div>
      )}
    </div>
  );
};

export default HRUploadTicket;
