const { sql, connectDB } = require('../config/db');
const { getActiveDelegations } = require('./mappingDelegation');

/**
 * Given one TravelRequest, works out which ServiceType(s) it actually
 * needs (Car / Train / Flight-Domestic / Flight-International / Hotel —
 * a single request can need more than one, e.g. Car + Hotel), and for
 * each one resolves the HR Admin responsible via
 * tbl_hr_admin_service_mapping.
 *
 * This is the single function the approval/booking/routing modules
 * should call to find out who owns which slice of a request — a
 * request with both Car and Hotel can come back with two DIFFERENT HR
 * Admins, one per service type, each acting independently on their own
 * portion of the same request.
 *
 * Matching preference: an exact profit_center/location match wins over
 * a wildcard 'ALL' mapping for the same ServiceType.
 *
 * Alternate user (utils/mappingDelegation.js): while the mapped HR has an
 * alternate and is on leave today (My Profile), the alternate is the assigned HR —
 * `mappedHRAdmin*` still names the mapped one, `delegated` is true.
 *
 * @param {number} requestId
 * @returns {Promise<{
 *   requestId: number,
 *   profitCenter: string,
 *   services: Array<{
 *     serviceType: string,
 *     assignedHRAdminUserId: number|null,
 *     assignedHRAdminEmployeeCode: string|null,
 *     assignedHRAdminName: string|null,
 *     assignedHRAdminEmail: string|null,
 *     matchedOn: 'exact'|'wildcard'|null,
 *     delegated?: boolean,
 *     mappedHRAdminUserId?: number,
 *     mappedHRAdminName?: string,
 *     warning?: string
 *   }>
 * }>}
 */
async function resolveHRAdminsForRequest(requestId) {
  const pool = await connectDB();
  const requestLookup = pool.request();
  requestLookup.input('requestId', sql.Int, requestId);
  const requestResult = await requestLookup.query(`
    SELECT TOP 1 *
    FROM tbl_travel_requests
    WHERE request_id = @requestId
  `);

  if (requestResult.recordset.length === 0) {
    const error = new Error(`Travel request ${requestId} not found.`);
    error.status = 404;
    throw error;
  }

  const travelRequest = requestResult.recordset[0];
  const neededServiceTypes = [];

  if (travelRequest.trip_mode === 'Car') {
    neededServiceTypes.push('Car');
  } else if (travelRequest.trip_mode === 'Train') {
    neededServiceTypes.push('Train');
  } else if (travelRequest.trip_mode === 'Flight') {
    // Default to Domestic if flight_scope wasn't captured on the
    // request — callers get a `warning` on that entry either way so
    // this default is never silent.
    neededServiceTypes.push(travelRequest.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic');
  }

  if (travelRequest.hotel_required) {
    neededServiceTypes.push('Hotel');
  }

  // Cars added on top of a Train / Flight booking (migration 021).
  if (travelRequest.car_required && !neededServiceTypes.includes('Car')) {
    neededServiceTypes.push('Car');
  }

  const services = [];
  const delegations = await getActiveDelegations(pool);

  for (const serviceType of neededServiceTypes) {
    const mappingLookup = pool.request();
    mappingLookup.input('serviceType', sql.VarChar, serviceType);
    mappingLookup.input('profitCenter', sql.NVarChar, travelRequest.profit_center);

    const mappingResult = await mappingLookup.query(`
      SELECT TOP 1
        m.user_id, m.profit_center_or_location,
        e.employee_code, e.employee_name, e.official_email
      FROM tbl_hr_admin_service_mapping m
      INNER JOIN tbl_employees e ON e.id = m.user_id
      WHERE m.service_type = @serviceType
        AND m.is_active = 1
        AND e.is_active = 1
        AND (m.profit_center_or_location = @profitCenter OR m.profit_center_or_location = 'ALL')
      ORDER BY CASE WHEN m.profit_center_or_location = @profitCenter THEN 0 ELSE 1 END ASC
    `);

    if (mappingResult.recordset.length === 0) {
      services.push({
        serviceType,
        assignedHRAdminUserId: null,
        assignedHRAdminEmployeeCode: null,
        assignedHRAdminName: null,
        assignedHRAdminEmail: null,
        matchedOn: null,
        warning: `No active Admin / HR is mapped to ${serviceType} for ${travelRequest.profit_center}.`
      });
      continue;
    }

    const match = mappingResult.recordset[0];
    const entry = {
      serviceType,
      assignedHRAdminUserId: match.user_id,
      assignedHRAdminEmployeeCode: match.employee_code,
      assignedHRAdminName: match.employee_name,
      assignedHRAdminEmail: match.official_email,
      matchedOn: match.profit_center_or_location === travelRequest.profit_center ? 'exact' : 'wildcard'
    };

    const alternate = delegations.get(match.user_id);
    if (alternate) {
      Object.assign(entry, {
        assignedHRAdminUserId: alternate.delegateUserId,
        assignedHRAdminEmployeeCode: alternate.delegateCode,
        assignedHRAdminName: alternate.delegateName,
        assignedHRAdminEmail: alternate.delegateEmail,
        delegated: true,
        mappedHRAdminUserId: match.user_id,
        mappedHRAdminName: match.employee_name
      });
    }

    if (serviceType.startsWith('Flight') && !travelRequest.flight_scope) {
      entry.warning = 'flight_scope was not set on this request; defaulted to Domestic routing.';
    }

    services.push(entry);
  }

  return {
    requestId: travelRequest.request_id,
    profitCenter: travelRequest.profit_center,
    services
  };
}

module.exports = { resolveHRAdminsForRequest };