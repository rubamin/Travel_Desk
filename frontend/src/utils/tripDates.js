/**
 * Date-only helpers for the booking form. Values are the strings the
 * form keeps in state: 'YYYY-MM-DD' (dates) and 'YYYY-MM-DDTHH:mm'
 * (journeys / hotels / cars). Working on the text avoids time-zone
 * shifts. The backend (requestController.js) applies the same rules.
 */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

export function dateOnly(value) {
  const m = String(value || '').match(DATE_RE);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

/** Whole calendar days from a to b (b - a), or null if either is missing. */
export function daysBetween(a, b) {
  const x = dateOnly(a);
  const y = dateOnly(b);
  if (!x || !y) return null;
  const [ay, am, ad] = x.split('-').map(Number);
  const [by, bm, bd] = y.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/**
 * Max Stay Nights / Stay Days a hotel's check-in/check-out allows:
 * 10 Oct -> 13 Oct = 3 nights, 4 days. null until both dates are set.
 */
export function stayLimits(checkIn, checkOut) {
  const nights = daysBetween(checkIn, checkOut);
  if (nights === null || nights < 0) return null;
  return { nights, days: nights + 1 };
}

/**
 * Trip Start / End Date are no longer typed in: they're the earliest
 * start and latest end across every service on the booking — journeys
 * (departure / arrival), hotels (check-in / check-out) and add-on cars
 * (pickup / drop). Same rule as the backend's deriveTripDates.
 * @returns {{ start: string, end: string }} 'YYYY-MM-DD' or ''
 */
export function deriveTripDates(form) {
  const values = [];
  (form.legs || []).forEach((leg) => values.push(leg.departure_datetime, leg.arrival_datetime));
  if (form.hotel_required) (form.hotels || []).forEach((h) => values.push(h.arrival_datetime, h.departure_datetime));
  if (form.car_required && form.request_type !== 'Car') (form.cars || []).forEach((c) => values.push(c.pickup_datetime, c.drop_datetime));
  const dates = values.map(dateOnly).filter(Boolean).sort();
  return { start: dates[0] || '', end: dates[dates.length - 1] || '' };
}
