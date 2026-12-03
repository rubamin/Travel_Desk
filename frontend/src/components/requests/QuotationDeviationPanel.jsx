import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { formatDate, formatTime, formatDateTime } from '../../utils/dateFormat';
import { rupees } from '../../utils/currency';
import { useColumnFilters, FilterRow, filterRows } from '../common/ColumnFilters';
import TableFooter from '../common/TableFooter';

/**
 * Vendor quotations HR tried to finalize above the traveler's policy
 * limit, waiting on THIS user's step of the request type's policy
 * deviation workflow (MainAdmin sees all). Each one is decided on the
 * Quotations page; it is finalized after the last step approves.
 */
const QuotationDeviationPanel = () => {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const cf = useColumnFilters();

  useEffect(() => {
    api.get('/hr/quotation-deviations')
      .then((res) => setRows(res.data.rows || []))
      .catch(() => setRows([]))
      .finally(() => setLoaded(true));
  }, []);

  if (!loaded || rows.length === 0) return null;

  const shownRows = filterRows(rows, cf.debounced, {
    request: (r) => `#${r.request_id}`, traveler: (r) => r.traveler_name, service: (r) => r.service,
    vendor: (r) => `${r.vendor_name || ''} ${r.vendor_code || ''}`, amount: (r) => r.amount_gst_inclusive,
    limit: (r) => r.policy_cap, step: (r) => r.deviation_level_label,
    trip: (r) => `${r.from_city} ${r.to_city} ${formatDate(r.trip_start_date)} ${formatDate(r.trip_end_date)}`,
    created_on: (r) => formatDateTime(r.request_created_at, '')
  }, ['service']);

  return (
    <div className="card shadow-sm border-0 mb-4 border-start border-4 border-warning">
      <div className="card-body">
        <h6 className="fw-semibold mb-1">Quotations above policy — your approval needed ({rows.length})</h6>
        <p className="text-muted small mb-3">Admin / HR can't book these until you approve or reject them.</p>
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead>
              <tr><th>Sr. No</th><th>Request</th><th>Traveler</th><th>For</th><th>Vendor</th><th>Total Amount (including GST + Services)</th><th>Limit</th><th>Step</th><th>Trip</th><th>Created On</th><th></th></tr>
              <FilterRow columns={[null, { key: 'request', placeholder: '#' }, { key: 'traveler' }, { key: 'service', options: [...new Set(rows.map((r) => r.service))] }, { key: 'vendor' }, { key: 'amount' }, { key: 'limit' }, { key: 'step' }, { key: 'trip' }, { key: 'created_on', placeholder: 'dd/mm/yyyy' }, null]} {...cf.rowProps} />
            </thead>
            <tbody>
              {shownRows.map((r, index) => (
                <tr key={r.quote_id}>
                  <td className="text-muted">{index + 1}</td>
                  <td>#{r.request_id}</td>
                  <td>{r.traveler_name || '—'}</td>
                  <td><span className="badge bg-light text-dark border">{r.service}</span></td>
                  <td>{r.vendor_name || r.vendor_code}</td>
                  <td className="fw-semibold text-danger">{rupees(r.amount_gst_inclusive)}</td>
                  <td>{rupees(r.policy_cap)}</td>
                  <td className="small">{r.deviation_level_label}</td>
                  <td className="small">{r.from_city} → {r.to_city}<div className="text-muted">{formatDate(r.trip_start_date)} – {formatDate(r.trip_end_date)}</div></td>
                  <td className="small text-nowrap">{formatDate(r.request_created_at)}{r.request_created_at && <div className="text-muted">{formatTime(r.request_created_at)}</div>}</td>
                  <td className="text-end">
                    <Link className="btn btn-sm btn-warning" to={`/hr/requests/${r.request_id}/quotations`}>Review</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TableFooter className="mt-2" total={shownRows.length} unfilteredTotal={rows.length} filtered={cf.active} />
      </div>
    </div>
  );
};

export default QuotationDeviationPanel;
