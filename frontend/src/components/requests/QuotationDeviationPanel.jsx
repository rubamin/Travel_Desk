import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { formatDate } from '../../utils/dateFormat';
import { rupees } from '../../utils/currency';

/**
 * Vendor quotations HR tried to finalize above the traveler's policy
 * limit, waiting on THIS user's step of the request type's policy
 * deviation workflow (MainAdmin sees all). Each one is decided on the
 * Quotations page; it is finalized after the last step approves.
 */
const QuotationDeviationPanel = () => {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api.get('/hr/quotation-deviations')
      .then((res) => setRows(res.data.rows || []))
      .catch(() => setRows([]))
      .finally(() => setLoaded(true));
  }, []);

  if (!loaded || rows.length === 0) return null;

  return (
    <div className="card shadow-sm border-0 mb-4 border-start border-4 border-warning">
      <div className="card-body">
        <h6 className="fw-semibold mb-1">Quotations above policy — your approval needed ({rows.length})</h6>
        <p className="text-muted small mb-3">Admin / HR can't book these until you approve or reject them.</p>
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead>
              <tr><th>Request</th><th>Traveler</th><th>For</th><th>Vendor</th><th>Total Amount (including GST + Services)</th><th>Limit</th><th>Step</th><th>Trip</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.quote_id}>
                  <td>#{r.request_id}</td>
                  <td>{r.traveler_name || '—'}</td>
                  <td><span className="badge bg-light text-dark border">{r.service}</span></td>
                  <td>{r.vendor_name || r.vendor_code}</td>
                  <td className="fw-semibold text-danger">{rupees(r.amount_gst_inclusive)}</td>
                  <td>{rupees(r.policy_cap)}</td>
                  <td className="small">{r.deviation_level_label}</td>
                  <td className="small">{r.from_city} → {r.to_city}<div className="text-muted">{formatDate(r.trip_start_date)} – {formatDate(r.trip_end_date)}</div></td>
                  <td className="text-end">
                    <Link className="btn btn-sm btn-warning" to={`/hr/requests/${r.request_id}/quotations`}>Review</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default QuotationDeviationPanel;
