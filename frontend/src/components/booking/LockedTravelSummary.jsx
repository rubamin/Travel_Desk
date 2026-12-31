import React from 'react';
import { formatDateTime } from '../../utils/dateFormat';
import AddedTravelList from '../requests/AddedTravelList';

/** What is already on a request travel is being added to — read-only. */
const LockedTravelSummary = ({ data }) => {
  const { request, legs = [], hotels = [], cars = [], addedRequests = [] } = data;
  const isCar = request.trip_mode === 'Car';
  const mode = `${request.trip_mode}${request.flight_scope ? ` (${request.flight_scope})` : ''}`;
  const rows = [
    ...legs.map((l) => ({
      key: `j${l.journey_id}`,
      type: isCar && l.car_type ? `Car (${l.car_type})` : mode,
      detail: `${l.from_city} → ${l.to_city}`,
      start: l.departure_datetime,
      end: l.arrival_datetime
    })),
    ...hotels.map((h) => ({ key: `h${h.hotel_id}`, type: 'Hotel', detail: h.city || '—', start: h.arrival_datetime, end: h.departure_datetime })),
    ...cars.map((c) => ({
      key: `c${c.car_id}`,
      type: c.car_type ? `Car (${c.car_type})` : 'Car',
      detail: `${c.pickup_address} → ${c.drop_address}`,
      start: c.pickup_datetime,
      end: c.drop_datetime
    }))
  ];

  return (
    <>
      <div className="card border-0 shadow-sm mb-4">
        <div className="card-body">
          <h6 className="fw-semibold mb-1">Already on request #{request.request_id}</h6>
          <p className="text-muted small mb-3">These details are locked and cannot be changed.</p>
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead><tr><th>Type</th><th>Details</th><th>Start</th><th>End</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td>{r.type}</td>
                    <td>{r.detail}</td>
                    <td>{formatDateTime(r.start)}</td>
                    <td>{formatDateTime(r.end)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <AddedTravelList rows={addedRequests} />
    </>
  );
};

export default LockedTravelSummary;
