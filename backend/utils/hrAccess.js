const { resolveHRAdminsForRequest, isResponsibleFor, isCcFor } = require('./hrRouting');
const { ROLES } = require('./rbac');
const { sql, connectDB } = require('../config/db');
const { mappedToMeSql } = require('./mappingDelegation');
const { mappingPeopleReadyCached, GROUP_MAPPING_TYPE } = require('./mappingMembers');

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
  // Any Responsible Person of the mapping (primary or other, or their alternate in force).
  return resolution.services.some((s) => isResponsibleFor(s, user.userId));
}

/**
 * CC user of a mapping this request is routed through (database/scripts/044):
 * may VIEW the request, never act on it.
 */
async function isMappingCcUser(user, requestId) {
  if (!user || !user.userId) return false;
  const resolution = await resolveHRAdminsForRequest(requestId);
  return resolution.services.some((s) => isCcFor(s, user.userId));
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
  // CC users of the mapping: read-only.
  if (await isMappingCcUser(user, requestId)) return true;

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
  return resolution.services.filter((s) => isResponsibleFor(s, user.userId)).map((s) => s.serviceType);
}

/**
 * VIEW scope (never action rights): the services this user handles plus
 * those whose mapping has them as a CC user. MainAdmin -> null (= all).
 * Use for masking the request detail; keep getHandledServices for
 * anything that books / approves / uploads.
 */
async function getViewableServices(user, requestId) {
  if (user.role === ROLES.MAIN_ADMIN) return null;
  const resolution = await resolveHRAdminsForRequest(requestId);
  return resolution.services
    .filter((s) => (user.role === ROLES.HR_ADMIN && isResponsibleFor(s, user.userId)) || isCcFor(s, user.userId))
    .map((s) => s.serviceType);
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

// Group Booking (database/scripts/044): a Group request whose profit
// center has an active 'Group' mapping (exact or 'ALL') is handled for
// EVERY service by that mapping — mirrors resolveHRAdminsForRequest.
const GROUP_MAPPING_ACTIVE = `
  (COALESCE(tr.booking_for, '') = 'Group' AND EXISTS (
    SELECT 1 FROM tbl_hr_admin_service_mapping gx
    INNER JOIN tbl_employees gxe ON gxe.id = gx.user_id AND gxe.is_active = 1
    WHERE gx.service_type = '${GROUP_MAPPING_TYPE}' AND gx.is_active = 1
      AND gx.profit_center_or_location IN (tr.profit_center, 'ALL')))
`;

// Mapping row `m` is the one routing service `serviceExpr` of request `tr`.
const mappingAppliesSql = (serviceExpr) => `
  ((${GROUP_MAPPING_ACTIVE} AND m.service_type = '${GROUP_MAPPING_TYPE}')
    OR (NOT ${GROUP_MAPPING_ACTIVE} AND m.service_type = ${serviceExpr}))
  AND ${HR_PROFIT_CENTER_MATCH}
`;

/**
 * "The logged-in user is a Responsible Person of mapping row `m`" — the
 * primary (m.user_id) or another Responsible Person (044), or the
 * alternate in force of one of them (mappingDelegation.js).
 */
const responsibleSql = (ready) => (ready
  ? `(${mappedToMeSql('m.user_id')}
      OR EXISTS (SELECT 1 FROM tbl_hr_mapping_users mu
                 INNER JOIN tbl_employees mue ON mue.id = mu.user_id AND mue.is_active = 1
                 WHERE mu.mapping_id = m.mapping_id AND mu.user_id <> m.user_id AND ${mappedToMeSql('mu.user_id')}))`
  : mappedToMeSql('m.user_id'));

/** "The logged-in user is a CC user of mapping row `m`" (044). */
const CC_OF_MAPPING_SQL = `
  EXISTS (SELECT 1 FROM tbl_hr_mapping_cc mc
          INNER JOIN tbl_employees mce ON mce.id = mc.user_id AND mce.is_active = 1
          WHERE mc.mapping_id = m.mapping_id AND mc.user_id = @userId)
`;

/** "`who` holds the mapping that routes service `serviceExpr` of request `tr`". */
const hrMappedSql = (serviceExpr, who) => `
  EXISTS (
    SELECT 1 FROM tbl_hr_admin_service_mapping m
    WHERE ${who} AND m.is_active = 1 AND ${mappingAppliesSql(serviceExpr)}
  )
`;

// The journeys, the hotel(s) or the add-on car(s) of the request.
const anyServiceSql = (who) => `
  (${hrMappedSql('tr.derived_service_type', who)}
    OR (tr.hotel_required = 1 AND ${hrMappedSql("'Hotel'", who)})
    OR (tr.car_required = 1 AND ${hrMappedSql("'Car'", who)}))
`;

/**
 * SQL that follows whether 044 has been run (tbl_hr_mapping_users /
 * tbl_hr_mapping_cc exist): rendered when used in a template literal, so
 * the backend works before and after the migration without a restart.
 */
const schemaAwareSql = (build) => {
  const render = () => build(mappingPeopleReadyCached());
  return { toString: render, valueOf: render, [Symbol.toPrimitive]: render };
};

// HR (Responsible Person) of any service of the request — action rights.
const HR_ADMIN_MATCH_EXISTS = schemaAwareSql((ready) => anyServiceSql(responsibleSql(ready)));

/**
 * One workflow per service (database/scripts/047): a service of request
 * `tr` is at its Admin / HR step (Travel Options or Booking) and the
 * logged-in user is a Responsible Person for it — or, on a request from
 * before 047, for a hotel / car covered by the main service's workflow.
 * Not once they booked + approved their part of that step.
 */
const HR_TRACK_PENDING_EXISTS = schemaAwareSql((ready) => {
  const who = responsibleSql(ready);
  const coveredBy = (svc) => `(tr.${svc === 'Hotel' ? 'hotel_required' : 'car_required'} = 1
      AND NOT EXISTS (SELECT 1 FROM tbl_request_service_tracks own WHERE own.request_id = tr.request_id AND own.service_type = '${svc}')
      AND ${hrMappedSql(`'${svc}'`, who)})`;
  return `
  EXISTS (
    SELECT 1 FROM tbl_request_service_tracks st
    WHERE st.request_id = tr.request_id AND st.track_status = 'Pending HR'
      AND (${hrMappedSql('st.service_type', who)}
           OR (st.service_type = tr.derived_service_type AND (${coveredBy('Hotel')} OR ${coveredBy('Car')})))
      AND NOT (ISNULL(st.current_approval_level, 'HRAdmin') = 'HRAdmin' AND EXISTS (
        SELECT 1 FROM tbl_hr_service_approvals hsa WHERE hsa.request_id = st.request_id AND hsa.approved_by = @userId))
  )`;
});

// CC user of a mapping of the request — VIEW only (any role).
const HR_CC_MATCH_EXISTS = schemaAwareSql((ready) => (ready ? anyServiceSql(CC_OF_MAPPING_SQL) : '(1 = 0)'));

// Extra list columns read by maskRowsForHr (display only: CC services show too).
const HR_SCOPE_COLUMNS = schemaAwareSql((ready) => {
  const who = ready ? `(${responsibleSql(true)} OR ${CC_OF_MAPPING_SQL})` : responsibleSql(false);
  return `
  CASE WHEN ${hrMappedSql('tr.derived_service_type', who)} THEN 1 ELSE 0 END AS hr_journey,
  CASE WHEN tr.hotel_required = 1 AND ${hrMappedSql("'Hotel'", who)} THEN 1 ELSE 0 END AS hr_hotel,
  CASE WHEN tr.car_required = 1 AND ${hrMappedSql("'Car'", who)} THEN 1 ELSE 0 END AS hr_car,
  CASE WHEN EXISTS (
    SELECT 1 FROM tbl_approval_log al WHERE al.request_id = tr.request_id AND al.claim_id IS NULL AND al.approver_user_id = @userId
  ) THEN 1 ELSE 0 END AS hr_participant
`;
});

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
  isMappingCcUser,
  getHandledServices,
  getViewableServices,
  HR_CC_MATCH_EXISTS,
  handles,
  journeyServiceOf,
  itemServiceOf,
  quoteServiceToServiceType,
  HR_ADMIN_MATCH_EXISTS,
  HR_TRACK_PENDING_EXISTS,
  HR_SCOPE_COLUMNS,
  maskRowsForHr
};