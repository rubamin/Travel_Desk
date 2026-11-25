import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import api from '../services/api';
import TicketUploadForm from '../components/tickets/TicketUploadForm';
import QuoteRequestDetails, { quoteNumberLabel } from '../components/quotations/QuoteRequestDetails';

/**
 * Route: /vendor/quotation/:token
 *
 * There is NO vendor login page. The vendor arrives here straight from
 * the link emailed to them. This page:
 *   1. Calls POST /api/vendor/verify-link with the token from the URL.
 *   2. On success, gets back a short-lived vendor SESSION token scoped
 *      to that one request, plus the request/vendor/quotation details.
 *   3. Uses that session token (NOT the employee `td_token`) to submit
 *      the quotation via POST /api/vendor/:requestId/quotation.
 */
const VendorQuotationAccess = () => {
  const { token } = useParams();

  const [status, setStatus] = useState('verifying'); // verifying | verified | error
  const [errorMessage, setErrorMessage] = useState('');
  const [sessionToken, setSessionToken] = useState(null);
  const [context, setContext] = useState(null); // { request, vendor, quotation }

  // Only these are typed by the vendor. The request details (no. of
  // travelers, journeys / hotel stays / cars with date & time) come from
  // the traveler's request and are shown read-only.
  const [form, setForm] = useState({
    quotationNumber: '',
    flightTrainCarNo: '',
    amountInclGST: ''
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState('');

  useEffect(() => {
    let isMounted = true;

    async function verifyLink() {
      try {
        const response = await api.post('/vendor/verify-link', { token });

        if (!isMounted) return;

        const { sessionToken: nextSessionToken, request, vendor, quotation, details } = response.data;

        setSessionToken(nextSessionToken);
        setContext({ request, vendor, quotation, details: details || null });
        setForm((prev) => ({
          ...prev,
          quotationNumber: quotation?.quotationNumber || '',
          flightTrainCarNo: quotation?.flightTrainCarNo || '',
          amountInclGST: quotation?.amount ? String(quotation.amount) : ''
        }));
        setStatus('verified');
      } catch (err) {
        if (!isMounted) return;
        setErrorMessage(err.response?.data?.message || 'This link is invalid or has expired.');
        setStatus('error');
      }
    }

    verifyLink();

    return () => {
      isMounted = false;
    };
  }, [token]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitMessage('');

    try {
      await api.post(
        `/vendor/${context.request.requestId}/quotation`,
        {
          // Only the vendor's own fields — request details are fixed server-side.
          quotationNumber: form.quotationNumber,
          flightTrainCarNo: form.flightTrainCarNo,
          amountInclGST: Number(form.amountInclGST)
        },
        {
          headers: { Authorization: `Bearer ${sessionToken}` }
        }
      );

      setSubmitMessage('Quotation submitted successfully. You may close this page.');
    } catch (err) {
      setSubmitMessage(err.response?.data?.message || 'Failed to submit quotation.');
    } finally {
      setSubmitting(false);
    }
  };

  if (status === 'verifying') {
    return (
      <div className="d-flex align-items-center justify-content-center vh-100">
        <div className="spinner-border text-primary me-3" role="status" />
        <span>Verifying your link...</span>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="min-vh-100 d-flex align-items-center justify-content-center p-3">
        <div className="card shadow-sm border-0" style={{ maxWidth: '480px' }}>
          <div className="card-body p-4 text-center">
            <img src="/logo-web.png" alt="Rubamin" className="mb-4" style={{ height: 36 }} />
            <h4 className="fw-bold mb-2">Link not valid</h4>
            <p className="text-muted mb-0">{errorMessage}</p>
            <p className="text-muted small mt-3 mb-0">
              Ask the Travel Desk team to resend your quotation link.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const details = context.details;
  const service = context.quotation.service || context.request.tripMode;

  return (
    <div className="min-vh-100 p-3">
      <div className="container" style={{ maxWidth: '720px' }}>
        <div className="d-flex align-items-center justify-content-between py-2 mb-3 border-bottom">
          <img src="/logo-web.png" alt="Rubamin" style={{ height: 34 }} />
          <span className="fw-semibold text-uppercase small text-muted" style={{ letterSpacing: '0.12em' }}>Vendor Quotation</span>
        </div>
        <div className="card shadow-sm border-0 mb-3">
          <div className="card-body p-4">
            <h4 className="fw-bold mb-1">{service} Quotation for Request #{context.request.requestId}</h4>
            <p className="text-muted mb-0">
              {service === 'Hotel'
                ? `Hotel stay · ${(details?.hotels || []).map((h) => h.city).filter(Boolean).join(', ') || context.request.toCity}`
                : `${context.request.fromCity} → ${context.request.toCity}`}
            </p>
            <p className="text-muted small mb-0">Vendor: {context.vendor.vendorName}</p>
          </div>
        </div>

        {submitMessage && (
          <div className={`alert ${submitMessage.includes('successfully') ? 'alert-success' : 'alert-danger'}`}>
            {submitMessage}
          </div>
        )}

        {context.quotation.status === 'Finalized' ? (
          <TicketUploadForm
            title="Your quotation was finalized — upload the ticket / booking confirmation"
            onUpload={(file, pnrBookingId) => {
              const formData = new FormData();
              formData.append('ticketFile', file);
              if (pnrBookingId) formData.append('pnrBookingId', pnrBookingId);
              return api.post(
                `/vendor/requests/${context.request.requestId}/upload-ticket`,
                formData,
                { headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'multipart/form-data' } }
              );
            }}
          />
        ) : (
        <form className="card shadow-sm border-0 p-4" onSubmit={handleSubmit}>
          <h6 className="fw-semibold mb-2">Request Details</h6>
          <QuoteRequestDetails details={details} service={service} />
          <div className="form-text mt-2">These details are as requested by the traveler and can&apos;t be changed.</div>

          <h6 className="fw-semibold mt-4 mb-2">Your Quotation</h6>
          <div className="row g-3">
            <div className="col-md-6">
              <label className="form-label">Quotation Number</label>
              <input className="form-control" name="quotationNumber" value={form.quotationNumber} onChange={handleChange} required />
            </div>
            <div className="col-md-6">
              <label className="form-label">{quoteNumberLabel(service)}</label>
              <input className="form-control" name="flightTrainCarNo" value={form.flightTrainCarNo} onChange={handleChange} />
            </div>
            <div className="col-md-6">
              <label className="form-label">Total Amount (including GST + Services)</label>
              <input type="number" step="0.01" min="0" className="form-control" name="amountInclGST" value={form.amountInclGST} onChange={handleChange} required />
            </div>
          </div>

          <button className="btn btn-primary mt-4" type="submit" disabled={submitting}>
            {submitting ? 'Submitting...' : 'Submit Quotation'}
          </button>
        </form>
        )}
      </div>
    </div>
  );
};

export default VendorQuotationAccess;
