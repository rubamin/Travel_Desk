/**
 * Route / mode text for a row of a request list.
 *
 * An HR who books only part of a request (e.g. only the hotel) gets the
 * row without the journey — no route, mode or times (backend
 * utils/hrAccess.js: maskRowsForHr). Their row carries `hr_services`
 * (['Hotel']) and `service_cities` instead.
 */
export function routeText(row) {
  if (row.from_city || row.to_city) return `${row.from_city || '—'} → ${row.to_city || '—'}`;
  return row.service_cities || '—';
}

export function modeText(row, labels = {}) {
  if (row.trip_mode) {
    const mode = labels[row.trip_mode] || row.trip_mode;
    return row.flight_scope ? `${mode} (${row.flight_scope})` : mode;
  }
  return (row.hr_services || []).join(', ') || '—';
}
