const { resolveHRAdminsForRequest } = require('./hrRouting');
const { ROLES } = require('./rbac');
const { sql, connectDB } = require('../config/db');
const { mappedToMeSql } = require('./mappingDelegation');

/**
 * MainAdmin can act on any request. An HRAdmin may only act on a
 * request if resolveHRAdminsForRequest says they're the assigned admin
 * for at least one of its service slices (Car/Train/Flight/Hotel).
 * Any other role is denied outright — this guard is only meant for the
 * vendor-coordination endpoints (send-to-vendors, quotation
 * comparison/finalize, ticket approval).
 */
async function assertHRAdminHandlesRequest(user, requestId) {
  if (user.role === ROLES.MAIN_ADMIN) return true;
  if (user.role !== ROLES.HR_ADMIN) return false;

  const resolution = await resolveHRAdminsForRequest(requestId);
  return resolution.services.some((s) => s.assignedHRAdminUserId === user.userId);
}

/**
 * Read-only widening of assertHRAdminHandlesRequest: also lets the
 * Reporting Manager who approved this request (tbl_travel_requests.approver_user_id)
 * view its quotations, per BRD §7 vs §9 — they can VIEW quotation
 * status on requests they approved, but never send/finalize/upload
 * (those stay gated behind assertHRAdminHandlesRequest).
 */
async function assertCanViewQuotations(user, requestId) {
  if (await assertHRAdminHandlesRequest(user, requestId)) return true;

  // The traveler's Business Head views quotations to decide on a
  // policy-cap deviation (hrVendorController.js: quotationBhDecision).
  if (user.role === ROLES.BUSINESS_HEAD) {
    const bhPool = await connectDB();
    const bh = await bhPool.request().input('requestId', sql.Int, requestId).query(`
      SELECT e.business_head_id FROM tbl_travel_requests tr
      INNER JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
      WHERE tr.request_id = @requestId
    `);
    if (bh.recordset.length > 0 && bh.recordset[0].business_head_id === user.userId) return true;
  }
  // Approvers of this request — its current step, anyone on its approval
  // workflow, or a quotation's policy-deviation approver — may VIEW its
  // quotations, never send / finalize / upload.
  const pool = await connectDB();
  const result = await pool.request()
    .input('requestId', sql.Int, requestId)
    .input('userId', sql.Int, user.userId)
    .query(`
      SELECT TOP 1 1 AS ok
      FROM tbl_travel_requests tr
      WHERE tr.request_id = @requestId
        AND (tr.approver_user_id = @userId
          OR EXISTS (SELECT 1 FROM tbl_approval_log al WHERE al.request_id = tr.request_id AND al.claim_id IS NULL AND al.approver_user_id = @userId)
          OR EXISTS (SELECT 1 FROM tbl_quotations q WHERE q.request_id = tr.request_id AND q.deviation_approver_user_id = @userId))
    `);
  return result.recordset.length > 0;
}

/** Service type of the journeys on a request (one per request mode). */
function journeyServiceOf(travelRequest) {
  if (!travelRequest) return null;
  if (travelRequest.trip_mode === 'Car') return 'Car';
  if (travelRequest.trip_mode === 'Train') return 'Train';
  if (travelRequest.trip_mode === 'Flight') return travelRequest.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic';
  return null;
}

/** Service type of one booking item: a journey, a hotel or an add-on car. */
function itemServiceOf(travelRequest, itemType) {
  if (itemType === 'Hotel') return 'Hotel';
  if (itemType === 'Car') return 'Car';
  return journeyServiceOf(travelRequest);
}

/** Quotation service ('Car' | 'Train' | 'Flight' | 'Hotel') -> HR service type. */
function quoteServiceToServiceType(travelRequest, quoteService) {
  if (quoteService === 'Flight') return travelRequest.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic';
  return quoteService;
}

/**
 * Which service slices of a request this user handles as HR:
 *   - MainAdmin            -> null (= everything)
 *   - HRAdmin              -> the service types they are the mapped HR for
 *                             on THIS request (e.g. ['Hotel'] — a hotel-only
 *                             HR sees only the hotel part, never the train /
 *                             flight / car bookings, and vice versa)
 *   - anyone else          -> [] (not acting as HR)
 */
async function getHandledServices(user, requestId) {
  if (user.role === ROLES.MAIN_ADMIN) return null;
  if (user.role !== ROLES.HR_ADMIN) return [];
  const resolution = await resolveHRAdminsForRequest(requestId);
  return resolution.services.filter((s) => s.assignedHRAdminUserId === user.userId).map((s) => s.serviceType);
}

const handles = (services, serviceType) => services === null || services.includes(serviceType);

// ---------------------------------------------------------------------------
// The same rules in SQL, for list pages. Every query using these must read
// the request as `tr` from a CTE that has derived_service_type (see
// TRAVEL_REQUEST_CTE in requestController.js) and bind @userId.
// ---------------------------------------------------------------------------

// Mirrors resolveHRAdminsForRequest: an exact profit center mapping wins;
// an 'ALL' mapping only applies when nobody (active) is mapped exactly.
const HR_PROFIT_CENTER_MATCH = `
  (m.profit_center_or_location = tr.profit_center
    OR (m.profit_center_or_location = 'ALL' AND NOT EXISTS (
      SELECT 1 FROM tbl_hr_admin_service_mapping x
      INNER JOIN tbl_employees xe ON xe.id = x.user_id AND xe.is_active = 1
      WHERE x.service_type = m.service_type AND x.is_active = 1 AND x.profit_center_or_location = tr.profit_center)))
`;

/**
 * "The logged-in user is the HR of this service on request `tr`" — the
 * mapped HR, or their alternate while one is in force (mappingDelegation.js).
 */
const hrMappedSql = (serviceExpr) => `
  EXISTS (
    SELECT 1 FROM tbl_hr_admin_service_mapping m
    WHERE ${mappedToMeSql('m.user_id')} AND m.is_active = 1 AND m.service_type = ${serviceExpr} AND ${HR_PROFIT_CENTER_MATCH}
  )
`;

// HR of the journeys, the hotel(s) or the add-on car(s) of the request.
const HR_ADMIN_MATCH_EXISTS = `
  (${hrMappedSql('tr.derived_service_type')}
    OR (tr.hotel_required = 1 AND ${hrMappedSql("'Hotel'")})
    OR (tr.car_required = 1 AND ${hrMappedSql("'Car'")}))
`;

// Extra list columns read by maskRowsForHr.
const HR_SCOPE_COLUMNS = `
  CASE WHEN ${hrMappedSql('tr.derived_service_type')} THEN 1 ELSE 0 END AS hr_journey,
  CASE WHEN tr.hotel_required = 1 AND ${hrMappedSql("'Hotel'")} THEN 1 ELSE 0 END AS hr_hotel,
  CASE WHEN tr.car_required = 1 AND ${hrMappedSql("'Car'")} THEN 1 ELSE 0 END AS hr_car,
  CASE WHEN EXISTS (
    SELECT 1 FROM tbl_approval_log al WHERE al.request_id = tr.request_id AND al.claim_id IS NULL AND al.approver_user_id = @userId
  ) THEN 1 ELSE 0 END AS hr_participant
`;

/**
 * List pages, for an HRAdmin: on a request they only book part of, the
 * row shows just that part. A hotel HR sees "Hotel · Mumbai", never the
 * train / flight / car route, mode or times (and the other way round).
 * Their own trips and requests they approve stay complete. Rows must
 * carry the HR_SCOPE_COLUMNS; adds `hr_services` (and `service_cities`
 * when the journey is hidden).
 */
async function maskRowsForHr(pool, rows, user) {
  if (user.role !== ROLES.HR_ADMIN) return rows;
  const hidden = [];
  rows.forEach((row) => {
    const fullView = row.requester_code === user.employeeId
      || row.target_employee_code === user.employeeId
      || row.approver_user_id === user.userId
      || row.hr_participant;
    if (!fullView && row.hr_journey !== undefined) {
      const journeyService = journeyServiceOf(row);
      row.hr_services = [
        row.hr_journey ? journeyService : null,
        row.hr_hotel ? 'Hotel' : null,
        row.hr_car ? 'Car' : null
      ].filter(Boolean);
      if (!row.hr_journey) {
        hidden.push({ row, destination: row.to_city });
        ['trip_mode', 'flight_scope', 'trip_type', 'from_city', 'to_city', 'departure_datetime', 'arrival_datetime']
          .forEach((field) => { row[field] = null; });
      }
    }
    delete row.hr_journey;
    delete row.hr_hotel;
    delete row.hr_car;
    delete row.hr_participant;
  });
  if (hidden.length === 0) return rows;

  // Cities of the hotels / cars this HR books, instead of the route.
  const ids = hidden.map((h) => Number(h.row.request_id)).filter(Number.isInteger).join(',');
  const citiesOf = new Map();
  const add = (requestId, city) => {
    if (!city) return;
    const list = citiesOf.get(requestId) || [];
    if (!list.includes(city)) list.push(city);
    citiesOf.set(requestId, list);
  };
  try {
    const hotels = await pool.request().query(`
      SELECT request_id, city FROM tbl_travel_request_hotel WHERE request_id IN (${ids}) ORDER BY request_id, hotel_number
    `);
    const cars = await pool.request().query(`
      SELECT request_id, city FROM tbl_travel_request_cars WHERE request_id IN (${ids}) ORDER BY request_id, car_number
    `);
    const byId = new Map(hidden.map((h) => [h.row.request_id, h]));
    hotels.recordset.forEach((r) => { if (byId.get(r.request_id)?.row.hr_services.includes('Hotel')) add(r.request_id, r.city); });
    cars.recordset.forEach((r) => { if (byId.get(r.request_id)?.row.hr_services.includes('Car')) add(r.request_id, r.city); });
  } catch (error) {
    if (error.number !== 207 && error.number !== 208) throw error; // 021 not applied: no city columns
  }
  hidden.forEach(({ row, destination }) => {
    // Older hotels have no city of their own — they are at the destination.
    const cities = citiesOf.get(row.request_id) || (row.hr_services.includes('Hotel') && destination ? [destination] : []);
    row.service_cities = cities.join(', ') || null;
  });
  return rows;
}

module.exports = {
  assertHRAdminHandlesRequest,
  assertCanViewQuotations,
  getHandledServices,
  handles,
  journeyServiceOf,
  itemServiceOf,
  quoteServiceToServiceType,
  HR_ADMIN_MATCH_EXISTS,
  HR_SCOPE_COLUMNS,
  maskRowsForHr
};