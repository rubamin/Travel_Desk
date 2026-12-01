import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../utils/dateFormat';
import QuoteRequestDetails, { quoteNumberLabel } from '../../components/quotations/QuoteRequestDetails';
import { rupees } from '../../utils/currency';
import useNoAccessRedirect from '../../hooks/useNoAccessRedirect';
import { useColumnFilters, FilterRow, filterRows } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';

const STATUS_BADGE = {
  Sent: 'bg-secondary',
  Submitted: 'bg-warning text-dark',
  'Pending BH Approval': 'bg-danger',
  Finalized: 'bg-success',
  Rejected: 'bg-dark'
};

// The request details (no. of travelers, journeys / stays / cars with
// date & time) come from the request itself (shown read-only), so only
// the vendor's own quote fields are typed.
const emptyManualForm = {
  serviceType: '', vendorId: '', quotationNumber: '', flightTrainCarNo: '', amountInclGST: ''
};

const QuotationComparison = () => {
  const { id } = useParams();
  const { role } = useAuth();
  const redirectIfNoAccess = useNoAccessRedirect();
  // The approving Reporting Manager gets read-only access (BRD §7 vs §9 — they may VIEW quotation
  // status on requests they approved, but never send/finalize/enter
  // one). HRAdmin/MainAdmin keep the full workflow.
  const canManage = role === 'HRAdmin' || role === 'MainAdmin';

  const [quotations, setQuotations] = useState([]);
  const cf = useColumnFilters();
  const [services, setServices] = useState([]);
  const [caps, setCaps] = useState({});
  const [details, setDetails] = useState({});
  const [canBhDecide, setCanBhDecide] = useState(false);
  const [bhComment, setBhComment] = useState({});
  const [vendors, setVendors] = useState([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualForm, setManualForm] = useState(emptyManualForm);

  const load = useCallback(async () => {
    try {
      const requests = [api.get(`/hr/requests/${id}/quotations`)];
      if (canManage) requests.push(api.get(`/hr/requests/${id}/eligible-vendors`));

      const [quotesRes, vendorsRes] = await Promise.all(requests);
      setQuotations(quotesRes.data.rows);
      setServices(quotesRes.data.services || []);
      setCaps(quotesRes.data.caps || {});
      setDetails(quotesRes.data.details || {});
      setCanBhDecide(Boolean(quotesRes.data.canBhDecide));
      setVendors(vendorsRes ? vendorsRes.data.rows : []);
    } catch (err) {
      if (redirectIfNoAccess(err)) return;
      setError(err.response?.data?.message || 'Failed to load quotations.');
    }
  }, [id, canManage, redirectIfNoAccess]);

  useEffect(() => { load(); }, [load]);

  const handleFinalize = async (quote) => {
    const cap = caps[quote.service]?.cap;
    const overCap = cap !== null && cap !== undefined && Number(quote.amount_gst_inclusive) > cap;
    const prompt = overCap
      ? `This quote (${rupees(quote.amount_gst_inclusive)}) is above the policy limit of ${rupees(cap)}. It will go to the Business Head for approval instead of being finalized. Continue?`
      : `Finalize this quotation? Other ${quote.service} quotations for this request will be rejected.`;
    if (!window.confirm(prompt)) return;
    setMessage('');
    try {
      const response = await api.post(`/hr/requests/${id}/quotations/${quote.quote_id}/finalize`);
      setMessage(response.data.deviation ? response.data.message : 'Quotation finalized. The winning vendor has been emailed a confirmation.');
      load();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to finalize quotation.');
    }
  };

  const handleBhDecision = async (quote, action) => {
    const comment = (bhComment[quote.quote_id] || '').trim();
    if (!comment) { setMessage('Add a comment for the Business Head decision.'); return; }
    setMessage('');
    try {
      const response = await api.post(`/hr/requests/${id}/quotations/${quote.quote_id}/bh-decision`, { action, comment });
      setMessage(response.data.message);
      load();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to record the decision.');
    }
  };

  // Request-derived values (journeys / stays / cars) for the service being quoted.
  const selectedService = manualForm.serviceType || services[0];
  const selectedDetails = details[selectedService] || null;

  const shownQuotations = filterRows(quotations, cf.debounced, {
    service: (q) => q.service, vendor: (q) => `${q.vendor_name || ''} ${q.vendor_code || ''}`,
    number: (q) => q.quotation_number, route: (q) => `${q.from_location} ${q.to_location}`,
    date: (q) => formatDate(q.travel_date || details[q.service]?.travelDate), no: (q) => q.flight_train_car_no,
    amount: (q) => q.amount_gst_inclusive, status: (q) => q.quote_status
  }, ['service', 'status']);

  const handleManualChange = (e) => {
    const { name, value } = e.target;
    setManualForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    setMessage('');
    try {
      await api.post(`/hr/requests/${id}/quotations/manual`, {
        ...manualForm,
        serviceType: manualForm.serviceType || services[0],
        amountInclGST: Number(manualForm.amountInclGST)
      });
      setMessage('Quotation recorded on behalf of the vendor.');
      setShowManualForm(false);
      setManualForm(emptyManualForm);
      load();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to record quotation.');
    }
  };

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Quotations — Request #{id}</h2>
          <p className="text-muted mb-0">
            {canManage
              ? "Compare submitted quotations side by side, or fill one in on a vendor's behalf."
              : canBhDecide
                ? 'Review quotations above the policy limit and approve or reject them.'
                : 'View-only — quotation status for a request you approved.'}
          </p>
        </div>
        {canManage && (
          <div className="d-flex gap-2">
            <Link to={`/hr/requests/${id}/send-to-vendors`} className="btn btn-outline-secondary">Send for Quotation</Link>
            <button className="btn btn-outline-primary" onClick={() => setShowManualForm((s) => !s)} type="button">
              {showManualForm ? 'Cancel' : '+ Enter on Behalf of Vendor'}
            </button>
          </div>
        )}
      </div>

      {error && <div className="alert alert-danger">{error}</div>}
      {message && <div className="alert alert-info">{message}</div>}

      {services.length > 0 && (
        <div className="card border-0 shadow-sm mb-3">
          <div className="card-body py-2">
            <div className="small fw-semibold mb-1">Policy limit per service (traveler's grade)</div>
            {services.map((svc) => (
              <div key={svc} className="small">
                <span className="badge bg-light text-dark border me-1">{svc}</span>
                {caps[svc]?.cap !== null && caps[svc]?.cap !== undefined
                  ? <><strong>{rupees(caps[svc].cap)}</strong> <span className="text-muted">— {caps[svc].basis}</span></>
                  : <span className="text-muted">No limit to check — {caps[svc]?.basis || '—'}</span>}
              </div>
            ))}
            <div className="small text-muted mt-1">Finalizing a quote above its limit sends it to the Business Head for approval.</div>
          </div>
        </div>
      )}

      {canManage && showManualForm && (
        <form className="card border-0 shadow-sm p-4 mb-4" onSubmit={handleManualSubmit}>
          <h6 className="fw-semibold mb-3">Enter Quotation on Behalf of Vendor</h6>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label">Quote For</label>
              <select className="form-select" name="serviceType" value={manualForm.serviceType || services[0] || ''} onChange={handleManualChange}>
                {services.map((svc) => <option key={svc} value={svc}>{svc}</option>)}
              </select>
            </div>
            <div className="col-md-4">
              <label className="form-label">Vendor</label>
              <select className="form-select" name="vendorId" value={manualForm.vendorId} onChange={handleManualChange} required>
                <option value="">— Select —</option>
                {vendors
                  .filter((v) => !v.services || v.services.includes(manualForm.serviceType || services[0]))
                  .map((v) => <option key={v.id} value={v.id}>{v.vendor_name} ({v.vendor_code})</option>)}
              </select>
            </div>
            <div className="col-md-4">
              <label className="form-label">Quotation Number</label>
              <input className="form-control" name="quotationNumber" value={manualForm.quotationNumber} onChange={handleManualChange} />
            </div>
            <div className="col-12">
              <QuoteRequestDetails details={selectedDetails} service={selectedService} />
              <div className="form-text mt-1">These details come from the traveler&apos;s request and can&apos;t be changed.</div>
            </div>
            <div className="col-md-6">
              <label className="form-label">{quoteNumberLabel(selectedService)}</label>
              <input className="form-control" name="flightTrainCarNo" value={manualForm.flightTrainCarNo} onChange={handleManualChange} />
            </div>
            <div className="col-md-6">
              <label className="form-label">Total Amount (including GST + Services)</label>
              <input type="number" step="0.01" min="0" className="form-control" name="amountInclGST" value={manualForm.amountInclGST} onChange={handleManualChange} required />
            </div>
          </div>
          <button className="btn btn-primary mt-3" type="submit">Save Quotation</button>
        </form>
      )}

      <div className="table-responsive">
        <table className="table table-hover align-middle bg-white">
          <thead>
            <tr>
              <th>Sr. No</th>
              <th>For</th>
              <th>Vendor</th>
              <th>Quotation #</th>
              <th>Route</th>
              <th>Travel Date</th>
              <th>No.</th>
              <th>Total Amount (including GST + Services)</th>
              <th>Status</th>
              {(canManage || canBhDecide) && <th></th>}
            </tr>
            <FilterRow columns={[null, { key: 'service', options: [...new Set(quotations.map((q) => q.service).filter(Boolean))] }, { key: 'vendor' }, { key: 'number' }, { key: 'route' }, { key: 'date', placeholder: 'dd-mm-yyyy' }, { key: 'no' }, { key: 'amount' }, { key: 'status', options: [...new Set(quotations.map((q) => q.quote_status).filter(Boolean))] }, ...((canManage || canBhDecide) ? [null] : [])]} {...cf.rowProps} />
          </thead>
          <tbody>
            {shownQuotations.map((q, index) => (
              <tr key={q.quote_id} className={q.quote_status === 'Pending BH Approval' ? 'table-warning' : ''}>
                <td className="text-muted">{index + 1}</td>
                <td><span className="badge bg-light text-dark border">{q.service}</span></td>
                <td>{q.vendor_name || q.vendor_code} {q.is_hr_entered && <span className="badge bg-light text-dark border ms-1">Admin / HR-entered</span>}</td>
                <td>{q.quotation_number}</td>
                <td>{q.from_location} → {q.to_location}</td>
                <td>{formatDate(q.travel_date || details[q.service]?.travelDate)}</td>
                <td>{q.flight_train_car_no || '—'}</td>
                <td>
                  {q.amount_gst_inclusive ? rupees(q.amount_gst_inclusive) : '—'}
                  {q.amount_gst_inclusive && caps[q.service]?.cap !== null && caps[q.service]?.cap !== undefined
                    && Number(q.amount_gst_inclusive) > caps[q.service].cap && (
                    <div><span className="badge bg-warning text-dark">Above policy ({rupees(caps[q.service].cap)})</span></div>
                  )}
                </td>
                <td>
                  <span className={`badge ${STATUS_BADGE[q.quote_status] || 'bg-secondary'}`}>{q.quote_status}</span>
                  {q.deviation_reason && <div className="small text-muted mt-1" style={{ maxWidth: 260 }}>{q.deviation_reason}</div>}
                  {q.quote_status === 'Pending BH Approval' && q.deviation_level_label && (
                    <div className="small mt-1 text-danger">
                      Waiting on: {q.deviation_level_label}{q.deviation_approver_name ? ` (${q.deviation_approver_name})` : ''}
                    </div>
                  )}
                  {q.bh_action && (
                    <div className="small mt-1">
                      Last decision: {q.bh_action.toLowerCase()} by {q.bh_action_by_name || '—'}{q.bh_comment ? ` — “${q.bh_comment}”` : ''}
                    </div>
                  )}
                </td>
                {(canManage || canBhDecide) && (
                  <td className="text-end">
                    {canManage && q.quote_status === 'Submitted' && (
                      <button className="btn btn-sm btn-success" onClick={() => handleFinalize(q)} type="button">Finalize</button>
                    )}
                    {q.can_decide && (
                      <div className="d-flex flex-column gap-1" style={{ minWidth: 220 }}>
                        <input
                          className="form-control form-control-sm"
                          placeholder="Comment (required)"
                          value={bhComment[q.quote_id] || ''}
                          onChange={(e) => setBhComment((prev) => ({ ...prev, [q.quote_id]: e.target.value }))}
                        />
                        <div className="d-flex gap-1 justify-content-end">
                          <button className="btn btn-sm btn-success" type="button" onClick={() => handleBhDecision(q, 'Approved')}>Approve</button>
                          <button className="btn btn-sm btn-outline-danger" type="button" onClick={() => handleBhDecision(q, 'Rejected')}>Reject</button>
                        </div>
                      </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {quotations.length === 0 && (
              <tr><td colSpan={canManage || canBhDecide ? 10 : 9} className="text-center text-muted py-4">No quotations yet{canManage ? ' — send this request to vendors first.' : '.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <TableFooter className="mb-3" total={shownQuotations.length} unfilteredTotal={quotations.length} filtered={cf.active} />
    </div>
  );
};

export default QuotationComparison;