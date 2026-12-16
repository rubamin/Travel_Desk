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
const BookingCard = ({ requestId, item, policy, vendors, entries, onSaved, onApprove, onDelete, locked }) => {
  // One entry per booking: once it has one, the form opens only to Replace it.
  const [replacing, setReplacing] = useState(null);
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
  const amountRequired = checksPolicy && (item.amount === null || item.amount === undefined || Boolean(replacing));
  const typedAmount = amount === '' ? null : Number(amount);
  const newTotal = checksPolicy && typedAmount !== null
    ? Number(policy.total || 0) - Number(item.amount || 0) + typedAmount
    : null;
  const overPolicy = newTotal !== null && policy.cap !== null && policy.cap !== undefined && newTotal > policy.cap;

  const keepsOldFile = Boolean(replacing && (replacing.file_path || replacing.original_name) && files.length === 0);
  const showForm = !locked && (entries.length === 0 || Boolean(replacing));

  const startReplace = (t) => {
    setReplacing(t);
    setFiles([]);
    setRemarks(t.hr_remarks || '');
    setPnr(t.pnr_booking_id || '');
    setVendorId(t.vendor_id ? String(t.vendor_id) : '');
    setAmount(t.amount !== null && t.amount !== undefined ? String(t.amount) : '');
    setDeviationReason(t.deviation_reason || '');
    setMessage(null);
  };
  const cancelReplace = () => {
    setReplacing(null);
    setFiles([]); setRemarks(''); setPnr(''); setVendorId(''); setAmount(''); setDeviationReason('');
  };

  const save = async (e) => {
    e.preventDefault();
    if (files.length === 0 && !remarks.trim() && !keepsOldFile) {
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
      if (replacing) {
        formData.append('replaceTicketId', String(replacing.ticket_id));
        if (keepsOldFile) formData.append('keepFile', '1');
      }
      const res = await api.post(`/hr/requests/${requestId}/upload-ticket`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      setMessage({ type: res.data.deviation ? 'warning' : 'success', text: res.data.message });
      setReplacing(null);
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

        {showForm && (
        <form onSubmit={save}>
          {replacing && (
            <div className="alert alert-info py-2 small">
              Replacing the entry added {replacing.original_name ? `with "${replacing.original_name}"` : 'with remarks only'} — saving swaps it for this one.
              {keepsOldFile && ' No new file picked: the current file is kept.'}
            </div>
          )}
          <div className="row g-3">
            <div className="col-12">
              <div className="small fw-semibold text-danger">* Ticket / Document OR Remarks — at least one of the two is mandatory.</div>
            </div>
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
              {replacing && (
                <button className="btn btn-outline-secondary me-2" type="button" onClick={cancelReplace} disabled={saving}>Cancel</button>
              )}
              <button className={`btn ${overPolicy ? 'btn-danger' : 'btn-primary'}`} type="submit" disabled={saving}>
                {saving ? 'Saving...' : (overPolicy ? 'Save with Deviation' : replacing ? 'Replace' : 'Save')}
              </button>
            </div>
          </div>
        </form>
        )}
        {message && <div className={`alert alert-${message.type} mt-3 mb-0 py-2`}>{message.text}</div>}

        {entries.length > 0 && (
          <div className="mt-3">
            {!locked && !replacing && (
              <div className="small text-muted mb-2">
                This booking already has its ticket / remark. Uploaded the wrong one (or twice)? Use <strong>Replace</strong> or <strong>Delete</strong>.
              </div>
            )}
            <TicketList
              tickets={entries.map((t) => ({ ...t, item_label: null }))}
              requestId={requestId}
              onApprove={locked ? null : onApprove}
              onReplace={locked || replacing ? null : startReplace}
              onDelete={locked || replacing ? null : onDelete}
              showPolicy
            />
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * One ticket / document for SEVERAL bookings at once — e.g. one PDF with
 * both train journeys, or one confirmation for 2 hotels. HR ticks the
 * bookings, uploads the file once, and enters the amount per booking
 * (or one total, split equally). Each booking is then saved through the
 * same endpoint and checks as a single card (policy limit, quotation
 * rules), one after the other.
 */
const BulkUploadCard = ({ requestId, items, policy, vendors, onSaved }) => {
  const [picked, setPicked] = useState([]);
  const [files, setFiles] = useState([]);
  const [remarks, setRemarks] = useState('');
  const [pnr, setPnr] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [amounts, setAmounts] = useState({});
  const [total, setTotal] = useState('');
  const [deviationReason, setDeviationReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  const keyOf = (i) => `${i.itemType}:${i.itemId}`;
  const chosen = items.filter((i) => picked.includes(keyOf(i)));
  const services = [...new Set(chosen.map((i) => quoteServiceOf(i.serviceType)))];
  const vendorChoices = vendors.filter((v) => !v.services || services.every((s) => v.services.includes(s)));

  const toggle = (item) => {
    const k = keyOf(item);
    setPicked((list) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]));
  };

  // Split one total equally (paise rounding goes on the first booking).
  const splitTotal = () => {
    const t = Number(total);
    if (!chosen.length || !Number.isFinite(t) || t <= 0) return;
    const each = Math.floor((t / chosen.length) * 100) / 100;
    const first = Math.round((t - each * (chosen.length - 1)) * 100) / 100;
    setAmounts(Object.fromEntries(chosen.map((i, idx) => [keyOf(i), String(idx === 0 ? first : each)])));
  };

  // Policy check per service, same rule as a single card.
  const overServices = services.filter((svc) => {
    const p = policy[svc];
    if (!p || p.quoteFinalized || p.cap === null || p.cap === undefined) return false;
    let t = Number(p.total || 0);
    chosen.filter((i) => quoteServiceOf(i.serviceType) === svc).forEach((i) => {
      const typed = amounts[keyOf(i)];
      if (typed !== undefined && typed !== '') t = t - Number(i.amount || 0) + Number(typed);
    });
    return t > p.cap;
  });

  const save = async (e) => {
    e.preventDefault();
    setMessage(null);
    if (chosen.length < 2) { setMessage({ type: 'danger', text: 'Tick at least 2 bookings this ticket / document is for.' }); return; }
    if (files.length === 0 && !remarks.trim()) { setMessage({ type: 'danger', text: 'Upload the ticket / document or write remarks — at least one is required.' }); return; }
    const missing = chosen.filter((i) => {
      const p = policy[quoteServiceOf(i.serviceType)];
      const needs = p && !p.quoteFinalized && (i.amount === null || i.amount === undefined);
      return needs && !(amounts[keyOf(i)] > 0);
    });
    if (missing.length) { setMessage({ type: 'danger', text: `Enter the amount (incl. GST) for: ${missing.map((i) => i.label).join(', ')}.` }); return; }
    if (overServices.length && !deviationReason.trim()) { setMessage({ type: 'danger', text: `${overServices.join(', ')} is above the policy limit — write the reason for the deviation.` }); return; }

    setSaving(true);
    const done = [];
    try {
      for (const item of chosen) {
        const formData = new FormData();
        formData.append('itemType', item.itemType);
        formData.append('itemId', item.itemId);
        if (files[0]) formData.append('ticketFile', files[0]);
        const note = remarks.trim() ? `${remarks.trim()} (same ticket for: ${chosen.map((i) => i.label).join(', ')})` : '';
        if (note) formData.append('hrRemarks', note.slice(0, 1000));
        if (pnr) formData.append('pnrBookingId', pnr);
        if (vendorId) formData.append('vendorId', vendorId);
        const a = amounts[keyOf(item)];
        if (a !== undefined && a !== '') formData.append('amount', String(Number(a)));
        if (overServices.includes(quoteServiceOf(item.serviceType))) formData.append('deviationReason', deviationReason.trim());
        // eslint-disable-next-line no-await-in-loop
        await api.post(`/hr/requests/${requestId}/upload-ticket`, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
        done.push(item.label);
      }
      setMessage({ type: overServices.length ? 'warning' : 'success', text: `Saved for ${done.length} bookings: ${done.join(', ')}.${overServices.length ? ' Above policy — when you approve, the request goes through the Policy Deviation workflow.' : ''}` });
      setPicked([]); setFiles([]); setRemarks(''); setPnr(''); setVendorId(''); setAmounts({}); setTotal(''); setDeviationReason('');
    } catch (err) {
      const why = err.response?.data?.message || 'Failed to save.';
      setMessage({ type: 'danger', text: done.length ? `Saved for ${done.join(', ')}; stopped at the next one: ${why}` : why });
    } finally {
      setSaving(false);
      if (done.length) onSaved();
    }
  };

  return (
    <div className="card border-0 shadow-sm mb-4 border-start border-4 border-primary">
      <div className="card-body">
        <h6 className="fw-semibold mb-1">Same ticket for several bookings</h6>
        <p className="small text-muted mb-3">One PDF / confirmation covers more than one journey, hotel or car? Tick them, upload it once — it is saved on every ticked booking.</p>
        <form onSubmit={save}>
          <div className="d-flex flex-wrap gap-2 mb-3">
            {items.map((i) => (
              <label key={keyOf(i)} className={`btn btn-sm ${picked.includes(keyOf(i)) ? 'btn-primary' : 'btn-outline-secondary'}`}>
                <input type="checkbox" className="form-check-input me-1" checked={picked.includes(keyOf(i))} onChange={() => toggle(i)} />
                {i.label}
              </label>
            ))}
          </div>

          {chosen.length > 0 && (
            <div className="row g-3">
              <div className="col-md-6"><FileDropzone label="Ticket / Document (one file for all ticked)" multiple={false} files={files} onChange={setFiles} /></div>
              <div className="col-md-6">
                <label className="form-label">Admin / HR Remarks</label>
                <textarea className="form-control" rows="3" maxLength={700} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. Both journeys on one PNR" />
              </div>
              <div className="col-md-4">
                <label className="form-label">PNR / Booking ID</label>
                <input className="form-control" value={pnr} onChange={(e) => setPnr(e.target.value)} />
              </div>
              <div className="col-md-4">
                <label className="form-label">Vendor (optional)</label>
                <select className="form-select" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                  <option value="">— No vendor —</option>
                  {vendorChoices.map((v) => <option key={v.id} value={v.id}>{v.vendor_name} ({v.vendor_code})</option>)}
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label">Total amount incl. GST (₹)</label>
                <div className="input-group">
                  <input type="number" step="0.01" min="0.01" className="form-control" value={total} onChange={(e) => setTotal(e.target.value)} />
                  <button type="button" className="btn btn-outline-secondary" onClick={splitTotal} disabled={!total}>Split equally</button>
                </div>
              </div>
              <div className="col-12">
                <table className="table table-sm align-middle mb-0">
                  <thead className="table-light"><tr><th style={{ width: 60 }}>Sr. No</th><th>Booking</th><th style={{ width: 220 }}>Amount incl. GST (₹)</th></tr></thead>
                  <tbody>
                    {chosen.map((i, idx) => (
                      <tr key={keyOf(i)}>
                        <td className="text-muted">{idx + 1}</td>
                        <td>{i.label} <span className="badge bg-light text-dark border ms-1">{i.serviceType}</span></td>
                        <td>
                          <input type="number" step="0.01" min="0.01" className="form-control form-control-sm" value={amounts[keyOf(i)] ?? ''}
                            placeholder={i.amount !== null && i.amount !== undefined ? `Entered: ${rupees(i.amount)}` : ''}
                            onChange={(e) => setAmounts((m) => ({ ...m, [keyOf(i)]: e.target.value }))} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {overServices.length > 0 && (
                <div className="col-12">
                  <div className="alert alert-danger py-2 mb-2">Above policy: {overServices.map((s) => `${s} (limit ${rupees(policy[s].cap)})`).join(', ')}. You can still save it — when you approve, the request goes through the Policy Deviation workflow.</div>
                  <label className="form-label">Reason for deviation <span className="text-danger">*</span></label>
                  <textarea className="form-control" rows="2" maxLength={1000} value={deviationReason} onChange={(e) => setDeviationReason(e.target.value)} />
                </div>
              )}
              <div className="col-12 text-end">
                <button className={`btn ${overServices.length ? 'btn-danger' : 'btn-primary'}`} type="submit" disabled={saving}>
                  {saving ? 'Saving...' : `Save for ${chosen.length} booking${chosen.length === 1 ? '' : 's'}`}
                </button>
              </div>
            </div>
          )}
        </form>
        {message && <div className={`alert alert-${message.type} mt-3 mb-0 py-2`}>{message.text}</div>}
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
  const [requestStatus, setRequestStatus] = useState(null);
  const [error, setError] = useState('');
  // When several bookings still need a ticket, HR first picks how to
  // upload: 'same' = one ticket for several bookings, 'multiple' = a
  // separate ticket for each booking. null = not chosen yet.
  const [uploadMode, setUploadMode] = useState(null);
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
      setRequestStatus(ticketsRes.data.requestStatus || null);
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

  const handleDelete = async (ticket) => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Delete this entry${ticket.original_name ? ` ("${ticket.original_name}")` : ''}? This cannot be undone.`)) return;
    setError('');
    try {
      await api.delete(`/hr/requests/${id}/tickets/${ticket.ticket_id}`);
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete.');
    }
  };

  // No uploads on a Rejected request (the backend refuses them too).
  const locked = requestStatus === 'Rejected';
  const entriesFor = (item) => tickets.filter((t) => t.item_type === item.itemType && t.item_id === item.itemId);
  // "Same ticket for several bookings" only for bookings that have no entry yet.
  const openItems = items.filter((i) => entriesFor(i).length === 0);
  const older = tickets.filter((t) => !t.item_type);
  const pendingCount = items.filter((i) => entriesFor(i).length === 0).length;
  // The choice is shown only when 2+ bookings still need a ticket.
  const chooseMode = !locked && openItems.length > 1;
  // Per-booking cards: bookings that already have an entry are always
  // shown (Replace / Delete / Approve). Bookings still waiting for a
  // ticket are shown only in "multiple tickets" mode (or when there is
  // just one left / no choice to make).
  const visibleItems = chooseMode && uploadMode !== 'multiple'
    ? items.filter((i) => entriesFor(i).length > 0)
    : items;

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
      {locked && <div className="alert alert-danger">This request is Rejected — tickets / documents can't be uploaded.</div>}
      {!locked && (
        <div className="alert alert-light border py-2 small mb-3">
          <span className="text-danger fw-semibold">*</span> For every booking, a <strong>Ticket / Document</strong> or <strong>Remarks</strong> is mandatory — at least one of the two.
          Each booking takes one entry; use Replace / Delete to correct it.
        </div>
      )}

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

      {chooseMode && (
        <div className="card border-0 shadow-sm mb-4">
          <div className="card-body">
            <h6 className="fw-semibold mb-1">How do you want to upload the tickets?</h6>
            <p className="small text-muted mb-3">{openItems.length} bookings still need a ticket / document. Choose one option to continue.</p>
            <div className="row g-3">
              {[
                { mode: 'same', title: 'Same ticket for multiple bookings', text: 'One PDF / confirmation covers several journeys, hotels or cars — upload it once.' },
                { mode: 'multiple', title: 'Multiple tickets for multiple bookings', text: 'Each booking has its own ticket — upload one for every booking separately.' }
              ].map((opt) => (
                <div className="col-md-6" key={opt.mode}>
                  <button
                    type="button"
                    className={`btn w-100 text-start p-3 h-100 ${uploadMode === opt.mode ? 'btn-primary' : 'btn-outline-primary'}`}
                    onClick={() => setUploadMode(opt.mode)}
                    aria-pressed={uploadMode === opt.mode}
                  >
                    <div className="d-flex align-items-start gap-2">
                      <input type="radio" className="form-check-input mt-1" readOnly checked={uploadMode === opt.mode} tabIndex={-1} />
                      <div>
                        <div className="fw-semibold">{opt.title}</div>
                        <div className="small">{opt.text}</div>
                      </div>
                    </div>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {chooseMode && uploadMode === 'same' && (
        <BulkUploadCard requestId={id} items={openItems} policy={policy} vendors={vendors} onSaved={load} />
      )}

      {visibleItems.map((item) => (
        <BookingCard
          key={`${item.itemType}-${item.itemId}`}
          requestId={id}
          item={item}
          policy={policy[quoteServiceOf(item.serviceType)] || null}
          vendors={vendors}
          entries={entriesFor(item)}
          onSaved={load}
          onApprove={handleApprove}
          onDelete={handleDelete}
          locked={locked}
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
