import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '../../services/api';
import { isQuotationMandatory } from '../../utils/vendorTypes';
import useNoAccessRedirect from '../../hooks/useNoAccessRedirect';

const SendForQuotation = () => {
  const { id } = useParams();
  const [vendors, setVendors] = useState([]);
  // Which part of the trip the quotation is for: the request's own mode,
  // or Hotel / Car when the request also needs those.
  const [services, setServices] = useState([]);
  const [service, setService] = useState('');
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState('');
  const [results, setResults] = useState(null);
  const [sending, setSending] = useState(false);

  const [request, setRequest] = useState(null);
  const [requestLoading, setRequestLoading] = useState(true);
  const [requestError, setRequestError] = useState('');
  const redirectIfNoAccess = useNoAccessRedirect();

  const loadRequest = useCallback(async () => {
    setRequestLoading(true);
    setRequestError('');
    try {
      const response = await api.get(`/requests/${id}`);
      setRequest(response.data.request);
    } catch (err) {
      if (redirectIfNoAccess(err)) return;
      setRequestError(err.response?.data?.message || 'Failed to load this request.');
    } finally {
      setRequestLoading(false);
    }
  }, [id, redirectIfNoAccess]);

  const loadVendors = useCallback(async () => {
    try {
      const response = await api.get(`/hr/requests/${id}/eligible-vendors`);
      setVendors(response.data.rows);
      setServices(response.data.services || []);
      setService((prev) => prev || response.data.defaultService || '');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load eligible vendors.');
    }
  }, [id]);

  useEffect(() => { loadRequest(); }, [loadRequest]);
  useEffect(() => { loadVendors(); }, [loadVendors]);

  const toggleVendor = (vendorId) => {
    setSelected((prev) => (prev.includes(vendorId) ? prev.filter((v) => v !== vendorId) : [...prev, vendorId]));
  };

  const handleSend = async () => {
    if (selected.length === 0) return;
    setSending(true);
    setError('');
    setResults(null);
    try {
      const response = await api.post(`/hr/requests/${id}/send-to-vendors`, { vendorIds: selected, serviceType: service });
      setResults(response.data.results);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to send request to vendors.');
    } finally {
      setSending(false);
    }
  };

  if (requestLoading) {
    return (
      <div className="p-4">
        <p className="text-muted mb-0">Loading request…</p>
      </div>
    );
  }

  if (requestError || !request) {
    return (
      <div className="p-4">
        <div className="alert alert-danger">{requestError || 'Request not found.'}</div>
      </div>
    );
  }

  const tripMode = request.trip_mode;
  const flightScope = request.flight_scope;

  // Car requests skip quotation — unless HR wants a hotel quote for one.
  const isCarNoQuotation = tripMode === 'Car' && !services.includes('Hotel');
  const serviceVendors = vendors.filter((v) => !v.services || v.services.includes(service));
  const isMandatory = isQuotationMandatory(tripMode, flightScope);
  const isOptional = !isCarNoQuotation && !isMandatory;

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Send for Quotation — Request #{id}</h2>

          {isCarNoQuotation && (
            <p className="text-muted mb-0">
              Vendor quotation is not required for Taxi/Car requests — you can skip
              straight to <Link to={`/hr/requests/${id}/upload-ticket`}>ticket upload</Link>.
            </p>
          )}

          {isOptional && (
            <p className="text-muted mb-0">
              Select one or more vendors whose type matches this request's mode.
              Quotation is optional for this request — you can also skip straight to{' '}
              <Link to={`/hr/requests/${id}/upload-ticket`}>ticket upload</Link>.
            </p>
          )}

          {isMandatory && (
            <p className="text-muted mb-0">
              Select one or more vendors whose type matches this request's mode.
              Vendor quotation is recommended for international travel. You can also
              go straight to <Link to={`/hr/requests/${id}/upload-ticket`}>ticket upload</Link> —
              the amount you enter there is checked against the policy limit.
            </p>
          )}
        </div>
        <Link to={`/hr/requests/${id}/quotations`} className="btn btn-outline-secondary">View Quotations</Link>
      </div>

      {isCarNoQuotation && (
        <div className="alert alert-secondary">
          No vendor quotation step applies to Taxi/Car requests.{' '}
          <Link to={`/hr/requests/${id}/upload-ticket`}>Go to ticket upload</Link>.
        </div>
      )}

      {isOptional && (
        <div className="alert alert-info">
          Quotation optional for this request.{' '}
          <Link to={`/hr/requests/${id}/upload-ticket`}>Skip to ticket upload</Link> if you'd
          rather not send it for vendor quotation.
        </div>
      )}

      {isMandatory && (
        <div className="alert alert-warning mb-3">
          Vendor quotation is recommended for international travel, but not required —
          a ticket can be uploaded without it (amount is then checked against the policy).
        </div>
      )}

      {error && <div className="alert alert-danger">{error}</div>}

      {!isCarNoQuotation && (
        <div className="card border-0 shadow-sm mb-3">
          <div className="card-body">
            {services.length > 1 && (
              <div className="mb-3">
                <label className="form-label d-block">Quotation for</label>
                <div className="btn-group" role="group">
                  {services.map((svc) => (
                    <button
                      key={svc}
                      type="button"
                      className={`btn btn-sm ${service === svc ? 'btn-primary' : 'btn-outline-primary'}`}
                      onClick={() => { setService(svc); setSelected([]); }}
                    >
                      {svc}
                    </button>
                  ))}
                </div>
                <div className="form-text">A {service} quote is checked against the {service === 'Hotel' ? 'hotel entitlement' : 'travel policy limit'} when you finalize it.</div>
              </div>
            )}
            {serviceVendors.length === 0 ? (
              <p className="text-muted mb-0">No active {service} vendors found.</p>
            ) : (
              <div className="row g-2">
                {serviceVendors.map((v) => (
                  <div className="col-md-6" key={v.id}>
                    <div className="form-check border rounded p-2">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id={`vendor-${v.id}`}
                        checked={selected.includes(v.id)}
                        onChange={() => toggleVendor(v.id)}
                      />
                      <label className="form-check-label w-100" htmlFor={`vendor-${v.id}`}>
                        <div className="fw-semibold">{v.vendor_name} <span className="text-muted small">({v.vendor_code})</span></div>
                        <div className="text-muted small">{v.email_id} · {v.vendor_type}</div>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button className="btn btn-primary mt-3" onClick={handleSend} disabled={selected.length === 0 || sending} type="button">
              {sending ? 'Sending...' : `Send to ${selected.length || ''} Vendor(s)`}
            </button>
          </div>
        </div>
      )}

      {results && (
        <div className="card border-0 shadow-sm">
          <div className="card-body">
            <h6 className="fw-semibold mb-2">Results</h6>
            <ul className="list-unstyled mb-0">
              {results.map((r) => (
                <li key={r.vendorId} className={`small mb-1 ${r.status === 'error' ? 'text-danger' : 'text-success'}`}>
                  {r.vendorName || `Vendor #${r.vendorId}`}: {r.status === 'error' ? r.message : `Sent (emailed: ${r.emailed ? 'yes' : 'no, check console log'})`}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
};

export default SendForQuotation;