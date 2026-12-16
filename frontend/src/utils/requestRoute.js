/**
 * Route / mode text for a row of a request list.
 *
 * An HR who books only part of a request (e.g. only the hotel) gets the
 * row without the journey — no route, mode or times (backend
 * utils/hrAccess.js: maskRowsForHr). Their row carries `hr_services`
 * (['Hotel']) and `service_cities` instead.
 */
// A Draft whose first journey has no start date & time yet: its cities
// are not shown (they may only be the form's starting values).
const isUndatedDraft = (row) => row.status === 'Draft' && !row.departure_datetime && !row.trip_start_date;

export function routeText(row) {
  if (isUndatedDraft(row)) return '—';
  if (row.from_city || row.to_city) return `${row.from_city || '—'} → ${row.to_city || '—'}`;
  return row.service_cities || '—';
}

// An undated Car draft: "Car" may be only the form's starting value,
// not something the user chose.
const isBlankDraft = (row) => isUndatedDraft(row) && row.trip_mode === 'Car';

export function modeText(row, labels = {}) {
  if (isBlankDraft(row)) return '—';
  if (row.trip_mode) {
    const mode = labels[row.trip_mode] || row.trip_mode;
    return row.flight_scope ? `${mode} (${row.flight_scope})` : mode;
  }
  return (row.hr_services || []).join(', ') || '—';
}
