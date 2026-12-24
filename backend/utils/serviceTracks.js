const { sql } = require('../config/db');

/**
 * One approval workflow PER SERVICE of a request (database/scripts/047).
 *
 * A request carries its main mode (Car / Train / Flight-Domestic /
 * Flight-International), plus Hotel when Hotel Required and add-on Car(s)
 * when Car Required. Every service follows the workflow of its own tab on
 * the Approval Workflow screen, side by side. Where each one stands is
 * kept in tbl_request_service_tracks (one row per service):
 *
 *   track_status            Pending Manager | Pending HR | Needs More Info | Rejected | Approved
 *   current_approval_level  the open step's role (Manager, HRAdmin, HROptions, ...)
 *   approver_user_id        who the open (non Admin / HR) step waits on
 *   options_*               that service's Travel Options amount / policy check
 *
 * The request's own status / approver_user_id / current_approval_level
 * are a roll-up of its tracks (approvalWorkflow.js: rollupRequest), so
 * every list / filter that reads them keeps working.
 *
 * Requests that were already in the workflow when 047 ran have ONE track
 * (their main service) which also covers their hotel / car, as before
 * (coveredServices).
 */

const TRACK_STATUSES = Object.freeze(['Pending Manager', 'Pending HR', 'Needs More Info', 'Rejected', 'Approved']);
const OPEN_TRACK_STATUSES = Object.freeze(['Pending Manager', 'Pending HR']);

const SERVICE_LABELS = Object.freeze({
  Car: 'Car',
  Train: 'Train',
  'Flight-Domestic': 'Domestic Flight',
  'Flight-International': 'International Flight',
  Hotel: 'Hotel'
});
const serviceLabel = (service) => SERVICE_LABELS[service] || service || '';

/** The request's main service: Car / Train / Flight-Domestic / Flight-International (its journeys), or Hotel (a hotel-only request). */
function mainServiceOf(row) {
  if (!row) return null;
  if (row.trip_mode === 'Flight') return row.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic';
  return row.trip_mode || null;
}

/** Every service of a request, main first (same rule as hrRouting.resolveHRAdminsForRequest). */
function servicesOfRequest(row) {
  const main = mainServiceOf(row);
  const list = main ? [main] : [];
  // Hotel request (trip_mode 'Hotel'): the hotel IS the main service.
  if ((row.hotel_required || row.trip_mode === 'Hotel') && !list.includes('Hotel')) list.push('Hotel');
  if (row.car_required && !list.includes('Car')) list.push('Car');
  return list;
}

/** Ticket / quotation service ('Flight' allowed) -> service type of the request. */
function toServiceType(row, service) {
  if (service === 'Flight') return row && row.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic';
  return service;
}

const TRACK_COLUMNS = `
  track_id, request_id, service_type, track_status, current_approval_level, approver_user_id, current_step_since,
  options_status, options_amount, options_policy_cap, options_policy_basis, options_deviation, options_not_eligible,
  sent_back_comment, updated_at`;

/** The request's tracks, in service order (main service first). [] before 047. */
async function loadTracks(pool, requestId) {
  try {
    const rows = (await pool.request().input('id', sql.Int, requestId).query(`
      SELECT ${TRACK_COLUMNS} FROM tbl_request_service_tracks WHERE request_id = @id ORDER BY track_id
    `)).recordset;
    return rows;
  } catch (error) {
    if (error.number === 208) return []; // 047 not run yet
    throw error;
  }
}

async function loadTrack(pool, requestId, service) {
  const rows = await loadTracks(pool, requestId);
  return rows.find((t) => t.service_type === service) || null;
}

// Columns setTrack may write (values are always bound as parameters).
const TRACK_FIELDS = Object.freeze({
  track_status: sql.VarChar(30),
  current_approval_level: sql.VarChar(30),
  approver_user_id: sql.Int,
  options_status: sql.VarChar(20),
  options_amount: sql.Decimal(12, 2),
  options_policy_cap: sql.Decimal(12, 2),
  options_policy_basis: sql.NVarChar(500),
  options_deviation: sql.Bit,
  options_not_eligible: sql.Bit,
  sent_back_comment: sql.NVarChar(1000)
});

const OPTIONS_RESET = Object.freeze({
  options_status: null,
  options_amount: null,
  options_policy_cap: null,
  options_policy_basis: null,
  options_deviation: null,
  options_not_eligible: null
});

/**
 * Creates / updates the track of one service. `patch` holds TRACK_FIELDS
 * values; `touch: true` restarts its "pending since" clock.
 */
async function setTrack(pool, requestId, service, patch = {}, { touch = false } = {}) {
  const keys = Object.keys(patch).filter((k) => TRACK_FIELDS[k] !== undefined);
  const request = pool.request().input('id', sql.Int, requestId).input('svc', sql.VarChar(30), service);
  keys.forEach((k) => request.input(`p_${k}`, TRACK_FIELDS[k], patch[k]));
  const sets = keys.map((k) => `${k} = @p_${k}`);
  if (touch) sets.push('current_step_since = GETUTCDATE()');
  sets.push('updated_at = GETUTCDATE()');
  const status = patch.track_status || 'Pending Manager';
  request.input('initStatus', sql.VarChar(30), status);
  await request.query(`
    IF NOT EXISTS (SELECT 1 FROM tbl_request_service_tracks WHERE request_id = @id AND service_type = @svc)
      INSERT INTO tbl_request_service_tracks (request_id, service_type, track_status, current_step_since)
      VALUES (@id, @svc, @initStatus, GETUTCDATE());
    UPDATE tbl_request_service_tracks SET ${sets.join(', ')}
    WHERE request_id = @id AND service_type = @svc;
  `);
}

async function deleteTrack(pool, requestId, service) {
  await pool.request().input('id', sql.Int, requestId).input('svc', sql.VarChar(30), service)
    .query('DELETE FROM tbl_request_service_tracks WHERE request_id = @id AND service_type = @svc');
}

/**
 * The services a track's workflow handles: its own service, and — for
 * the main service's track — any service of the request with no track
 * of its own (requests already in the workflow when 047 ran).
 * `row` needs trip_mode, flight_scope, hotel_required, car_required.
 */
function coveredServicesSync(row, service, tracks) {
  if (service !== mainServiceOf(row)) return [service];
  const own = new Set(tracks.map((t) => t.service_type));
  return servicesOfRequest(row).filter((s) => s === service || !own.has(s));
}

async function coveredServices(pool, row, service) {
  return coveredServicesSync(row, service, await loadTracks(pool, row.request_id));
}

/** The track whose workflow handles `service` (its own, or the main one covering it), or null. */
function trackHandlingSync(row, service, tracks) {
  const own = tracks.find((t) => t.service_type === service);
  if (own) return own;
  const main = tracks.find((t) => t.service_type === mainServiceOf(row));
  if (main && coveredServicesSync(row, main.service_type, tracks).includes(service)) return main;
  return null;
}

/** Is the Admin / HR - Booking step of this track open? */
const isTrackAtHrBooking = (track) => Boolean(track) && track.track_status === 'Pending HR'
  && (!track.current_approval_level || track.current_approval_level === 'HRAdmin');

/** Is the Admin / HR - Travel Options step of this track open? */
const isTrackAtOptions = (track) => Boolean(track) && track.track_status === 'Pending HR' && track.current_approval_level === 'HROptions';

module.exports = {
  TRACK_STATUSES,
  OPEN_TRACK_STATUSES,
  OPTIONS_RESET,
  SERVICE_LABELS,
  serviceLabel,
  mainServiceOf,
  servicesOfRequest,
  toServiceType,
  loadTracks,
  loadTrack,
  setTrack,
  deleteTrack,
  coveredServices,
  coveredServicesSync,
  trackHandlingSync,
  isTrackAtHrBooking,
  isTrackAtOptions
};
