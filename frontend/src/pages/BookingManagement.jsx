import React, { useEffect, useState } from 'react';
import { statusLabel } from '../utils/requestStatus';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { isQuotationMandatory } from '../utils/vendorTypes';
import { modeText, routeText } from '../utils/requestRoute';
import { formatDate, formatTime, formatDateTime } from '../utils/dateFormat';
import { useColumnFilters, FilterRow, filterRows } from '../components/common/ColumnFilters';
import TableFooter from '../components/common/TableFooter';

const TRIP_MODE_LABEL = {
  Car: 'Car',
  Train: 'Train',
  Flight: 'Flight'
};

const BookingManagement = () => {
  const [requests, setRequests] = useState([]);
  const cf = useColumnFilters();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchAssignedRequests = async () => {
    try {
      setLoading(true);
      const response = await api.get('/bookings/assigned');
      setRequests(response.data.requests || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to load assigned requests.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAssignedRequests();
  }, []);

  const quotationRequired = (r) => {
    const carOnly = r.trip_mode ? r.trip_mode === 'Car' : (r.hr_services || []).every((x) => x === 'Car');
    if (carOnly) return 'Not Required';
    return isQuotationMandatory(r.trip_mode, r.flight_scope) ? 'Recommended' : 'Optional';
  };
  const shownRequests = filterRows(requests, cf.debounced, {
    request_id: (r) => r.request_id,
    employee: (r) => `${r.requester_name || ''} ${r.requester_code || ''}`,
    route: routeText,
    mode: (r) => modeText(r, TRIP_MODE_LABEL),
    required: quotationRequired,
    quotation: (r) => (r.quotation_status === 'Pending BH Approval' ? 'Pending Deviation Approval' : r.quotation_status || 'None'),
    created_on: (r) => formatDateTime(r.created_at, ''),
    status: (r) => statusLabel(r.status)
  }, ['required']);

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-bold mb-1">Booking Management</h2>
          <p className="text-muted mb-0">
            Read-only overview of requests assigned to you. Open a request to send it
            for vendor quotation, review quotations, or upload a ticket.
          </p>
        </div>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      <div className="card shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover mb-0">
            <thead className="table-light">
              <tr>
                <th>Sr. No</th>
                <th>Request ID</th>
                <th>Employee</th>
                <th>Route</th>
                <th>Trip Mode</th>
                <th>Quotation Required?</th>
                <th>Quotation</th>
                <th>Created On</th>
                <th>Status</th>
                <th></th>
              </tr>
              <FilterRow columns={[null, { key: 'request_id', placeholder: '#' }, { key: 'employee' }, { key: 'route' }, { key: 'mode' }, { key: 'required', options: ['Recommended', 'Optional', 'Not Required'] }, { key: 'quotation' }, { key: 'created_on', placeholder: 'dd/mm/yyyy' }, { key: 'status' }, null]} {...cf.rowProps} />
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="10" className="text-center py-4">Loading assigned requests...</td>
                </tr>
              ) : shownRequests.length === 0 ? (
                <tr>
                  <td colSpan="10" className="text-center py-4">{cf.active ? 'No request matches the filters.' : 'No assigned requests found.'}</td>
                </tr>
              ) : (
                shownRequests.map((request, index) => {
                  const mandatory = isQuotationMandatory(request.trip_mode, request.flight_scope);
                  // A hotel / car-only HR gets the row without the journey (hr_services instead).
                  const modeDisplay = modeText(request, TRIP_MODE_LABEL);
                  const carOnly = request.trip_mode ? request.trip_mode === 'Car' : (request.hr_services || []).every((s) => s === 'Car');

                  return (
                    <tr key={request.request_id}>
                      <td className="text-muted">{index + 1}</td>
                      <td>{request.request_id}</td>
                      <td>{request.requester_name || request.requester_code}</td>
                      <td>{routeText(request)}</td>
                      <td>{modeDisplay}</td>
                      <td>
                        {carOnly ? (
                          <span className="badge bg-secondary">Not Required</span>
                        ) : mandatory ? (
                          <span className="badge bg-warning text-dark">Recommended</span>
                        ) : (
                          <span className="badge bg-info text-dark">Optional</span>
                        )}
                      </td>
                      <td>
                        {request.quotation_status ? (
                          <span className="badge bg-info text-dark">{request.quotation_status === 'Pending BH Approval' ? 'Pending Deviation Approval' : request.quotation_status}</span>
                        ) : (
                          <span className="badge bg-secondary">None</span>
                        )}
                      </td>
                      <td className="text-nowrap">
                        {formatDate(request.created_at)}
                        {request.created_at && <div className="text-muted small">{formatTime(request.created_at)}</div>}
                      </td>
                      <td>{statusLabel(request.status)}</td>
                      <td>
                        <Link to={`/requests/${request.request_id}`} className="btn btn-outline-primary btn-sm">
                          Open Request
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <TableFooter className="px-3 pb-3" total={shownRequests.length} unfilteredTotal={requests.length} filtered={cf.active} loading={loading} />
      </div>
    </div>
  );
};

export default BookingManagement;