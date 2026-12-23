import React from 'react';
import { formatDateTime } from '../../utils/dateFormat';

/** Label of the vendor's own "No." field — what it means differs per service. */
export const quoteNumberLabel = (service) => ({
  Train: 'Train No. / Name',
  Flight: 'Flight No.',
  Car: 'Car / Vehicle No.',
  Hotel: 'Hotel Name'
}[service] || 'Flight / Train / Car No.');

const ReadOnlyField = ({ label, value, col = 'col-md-6' }) => (
  <div className={col}>
    <label className="form-label">{label}</label>
    <input className="form-control" value={value || '—'} readOnly disabled />
  </div>
);

const DetailsTable = ({ label, head, rows }) => (
  <div className="col-12">
    <label className="form-label">{label}</label>
    <div className="table-responsive">
      <table className="table table-sm table-bordered mb-0 bg-light">
        <thead>
          <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length > 0
            ? rows.map((cells, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <tr key={i}>{cells.map((c, j) => <td key={head[j]}>{c ?? '—'}</td>)}</tr>
            ))
            : <tr><td colSpan={head.length} className="text-muted text-center">Not given in the request.</td></tr>}
        </tbody>
      </table>
    </div>
  </div>
);

const place = (city, address) => (address ? `${city || '—'} — ${address}` : city);

/**
 * What a quotation is for — read-only, straight from the traveler's
 * request (GET details from utils/quoteRequestDetails.js). Shown on the
 * vendor's quotation page and on Admin / HR's "Enter on Behalf of Vendor"
 * form. It differs per service:
 *   Train / Flight -> each journey with departure / arrival date & time
 *   Hotel          -> each stay with check-in / check-out date & time, nights
 *   Car            -> each pickup / drop with date & time
 * Trip type, traveler name and class are intentionally not shown.
 */
const QuoteRequestDetails = ({ details, service }) => {
  if (!details) return <p className="text-muted small mb-0">Request details are not available.</p>;

  const svc = service || details.service;
  const quoteFor = svc === 'Flight' && details.flightScope ? `Flight (${details.flightScope})` : svc;

  let table = null;
  if (svc === 'Hotel') {
    table = (
      <DetailsTable
        label="Hotel Stay"
        head={['Sr. No', 'City', 'Check-in (Date & Time)', 'Check-out (Date & Time)', 'Nights']}
        rows={(details.hotels || []).map((h) => [h.number, h.city, formatDateTime(h.checkIn), formatDateTime(h.checkOut), h.nights])}
      />
    );
  } else if (svc === 'Car' && details.requestType !== 'Car') {
    // Cars added to a Train / Flight trip.
    table = (
      <DetailsTable
        label="Car Pickup / Drop"
        head={['Sr. No', 'Car', 'Pickup', 'Drop', 'Pickup (Date & Time)', 'Drop (Date & Time)']}
        rows={(details.cars || []).map((c) => [c.number, c.carType || '—', place(c.city, c.pickupAddress), place(c.city, c.dropAddress), formatDateTime(c.pickup), formatDateTime(c.drop)])}
      />
    );
  } else if (svc === 'Car') {
    table = (
      <DetailsTable
        label="Car Pickup / Drop"
        head={['Sr. No', 'Car', 'Pickup', 'Drop', 'Pickup (Date & Time)', 'Drop (Date & Time)']}
        rows={(details.journeys || []).map((j) => [j.number, j.carType || '—', place(j.fromCity, j.pickupAddress), place(j.toCity, j.dropAddress), formatDateTime(j.departure), formatDateTime(j.arrival)])}
      />
    );
  } else {
    table = (
      <DetailsTable
        label={svc === 'Flight' ? 'Flight Journey' : 'Train Journey'}
        head={['Sr. No', 'From', 'To', 'Departure (Date & Time)', 'Arrival (Date & Time)']}
        rows={(details.journeys || []).map((j) => [j.number, j.fromCity, j.toCity, formatDateTime(j.departure), formatDateTime(j.arrival)])}
      />
    );
  }

  return (
    <div className="row g-3">
      <ReadOnlyField label="Quote For" value={quoteFor} />
      <ReadOnlyField label="No. of Travelers" value={String(details.travelerCount || 1)} />
      {table}
    </div>
  );
};

export default QuoteRequestDetails;
