const { sql, connectDB } = require('../config/db');
const { getActiveDelegations } = require('./mappingDelegation');
const { GROUP_MAPPING_TYPE, loadMappingPeople } = require('./mappingMembers');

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
 * Several Responsible Persons (database/scripts/044): a mapping has one or
 * more Primaries (046; the first is m.user_id, = assignedHRAdmin*) and
 * optional other Responsible Persons; ALL of them can act. `responsibleUserIds` lists every one after
 * applying each person's alternate (primary first). CC users of the
 * mapping (`ccUserIds`) only get notified and can view.
 *
 * Group Booking: for a request with booking_for = 'Group', an active
 * 'Group' mapping for its profit center (exact beats 'ALL') handles EVERY
 * service of the request (`groupMapping: true`); without one, the normal
 * per-service mapping applies.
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
 *     mappingId?: number,
 *     groupMapping?: boolean,
 *     responsibleUserIds: number[],
 *     responsibleNames: string[],
 *     responsiblePeople: Array<{userId, name, code, email, isPrimary, delegated, mappedUserId?, mappedName?}>,
 *     ccUserIds: number[],
 *     ccPeople: Array<{userId, name, code, email}>,
 *     warning?: string
 *   }>,
 *   groupMapping: boolean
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

  // Active mapping for a service type: exact profit center beats 'ALL'.
  const mappingCache = new Map();
  const findMapping = async (serviceType) => {
    if (mappingCache.has(serviceType)) return mappingCache.get(serviceType);
    const mappingLookup = pool.request();
    mappingLookup.input('serviceType', sql.VarChar, serviceType);
    mappingLookup.input('profitCenter', sql.NVarChar, travelRequest.profit_center);
    const mappingResult = await mappingLookup.query(`
      SELECT TOP 1
        m.mapping_id, m.user_id, m.service_type, m.profit_center_or_location,
        e.employee_code, e.employee_name, e.official_email
      FROM tbl_hr_admin_service_mapping m
      INNER JOIN tbl_employees e ON e.id = m.user_id
      WHERE m.service_type = @serviceType
        AND m.is_active = 1
        AND e.is_active = 1
        AND (m.profit_center_or_location = @profitCenter OR m.profit_center_or_location = 'ALL')
      ORDER BY CASE WHEN m.profit_center_or_location = @profitCenter THEN 0 ELSE 1 END ASC
    `);
    const row = mappingResult.recordset[0] || null;
    mappingCache.set(serviceType, row);
    return row;
  };

  // Group Booking: one Group mapping handles every service of the request.
  const groupMatch = travelRequest.booking_for === 'Group' ? await findMapping(GROUP_MAPPING_TYPE) : null;

  const matches = [];
  for (const serviceType of neededServiceTypes) {
    // eslint-disable-next-line no-await-in-loop
    matches.push({ serviceType, match: groupMatch || await findMapping(serviceType) });
  }
  const people = await loadMappingPeople(pool, matches.filter((x) => x.match).map((x) => x.match.mapping_id));

  for (const { serviceType, match } of matches) {
    if (!match) {
      services.push({
        serviceType,
        assignedHRAdminUserId: null,
        assignedHRAdminEmployeeCode: null,
        assignedHRAdminName: null,
        assignedHRAdminEmail: null,
        matchedOn: null,
        responsibleUserIds: [],
        responsibleNames: [],
        responsiblePeople: [],
        ccUserIds: [],
        ccPeople: [],
        warning: `No active Admin / HR is mapped to ${serviceType} for ${travelRequest.profit_center}.`
      });
      continue;
    }

    const entry = {
      serviceType,
      assignedHRAdminUserId: match.user_id,
      assignedHRAdminEmployeeCode: match.employee_code,
      assignedHRAdminName: match.employee_name,
      assignedHRAdminEmail: match.official_email,
      matchedOn: match.profit_center_or_location === travelRequest.profit_center ? 'exact' : 'wildcard',
      mappingId: match.mapping_id
    };
    if (groupMatch) entry.groupMapping = true;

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

    // Every Responsible Person (all primaries first — m.user_id = the first
    // primary — then the others), each replaced by their alternate while on
    // leave; inactive ones are skipped.
    const mapped = people.get(match.mapping_id) || { users: [], cc: [] };
    const persons = [
      { user_id: match.user_id, employee_name: match.employee_name, employee_code: match.employee_code, official_email: match.official_email, is_primary: true },
      ...mapped.users.filter((u) => u.is_primary && u.is_active && u.user_id !== match.user_id),
      ...mapped.users.filter((u) => !u.is_primary && u.is_active && u.user_id !== match.user_id)
    ];
    const responsible = [];
    persons.forEach((p) => {
      const alt = delegations.get(p.user_id);
      const actor = alt
        ? { userId: alt.delegateUserId, name: alt.delegateName, code: alt.delegateCode, email: alt.delegateEmail, isPrimary: Boolean(p.is_primary), delegated: true, mappedUserId: p.user_id, mappedName: p.employee_name }
        : { userId: p.user_id, name: p.employee_name, code: p.employee_code, email: p.official_email, isPrimary: Boolean(p.is_primary), delegated: false };
      if (!responsible.some((r) => r.userId === actor.userId)) responsible.push(actor);
    });
    const responsibleIds = new Set(responsible.map((r) => r.userId));
    const ccPeople = mapped.cc
      .filter((c) => c.is_active && !responsibleIds.has(c.user_id))
      .map((c) => ({ userId: c.user_id, name: c.employee_name, code: c.employee_code, email: c.official_email }));
    Object.assign(entry, {
      responsibleUserIds: responsible.map((r) => r.userId),
      responsibleNames: responsible.map((r) => r.name),
      responsiblePeople: responsible,
      ccUserIds: ccPeople.map((c) => c.userId),
      ccPeople
    });

    if (serviceType.startsWith('Flight') && !travelRequest.flight_scope) {
      entry.warning = 'flight_scope was not set on this request; defaulted to Domestic routing.';
    }

    services.push(entry);
  }

  return {
    requestId: travelRequest.request_id,
    profitCenter: travelRequest.profit_center,
    groupMapping: Boolean(groupMatch),
    services
  };
}

/** Everyone who may act on this service entry (falls back to the single assigned HR). */
function responsibleIdsOf(service) {
  if (Array.isArray(service.responsibleUserIds) && service.responsibleUserIds.length) return service.responsibleUserIds;
  return service.assignedHRAdminUserId ? [service.assignedHRAdminUserId] : [];
}

/** True when `userId` is a Responsible Person (or their alternate in force) of this service entry. */
const isResponsibleFor = (service, userId) => Boolean(userId) && responsibleIdsOf(service).includes(userId);

/** True when `userId` is a CC user of the mapping behind this service entry. */
const isCcFor = (service, userId) => Boolean(userId) && (service.ccUserIds || []).includes(userId);

/**
 * Notifies the people of every mapping a request is routed through:
 *  - each Responsible Person once (per `channels`, default in-app + e-mail);
 *  - the CC users of a mapping are CC'd on the e-mail of that mapping's
 *    first Responsible Person (the Primary, or their alternate) — so they
 *    get ONE copy — and get the in-app notification when 'InApp' is in
 *    `channels`.
 * Never throws. Returns the notified Responsible Person ids.
 *
 * @param {number} requestId
 * @param {string} message
 * `services` (optional): only the teams of these service types (one
 * service's own workflow — database/scripts/047).
 *
 * @param {{channels?: string[], email?: {template: string, vars: Object}, resolution?: Object, services?: string[]}} [options]
 */
async function notifyServiceTeams(requestId, message, options = {}) {
  const { channels = ['InApp', 'Email'], email = null, services: onlyServices = null } = options;
  try {
    // Lazy require: keeps routing free of the notification stack.
    // eslint-disable-next-line global-require
    const { notify } = require('./notificationService');
    const resolution = options.resolution || await resolveHRAdminsForRequest(Number(requestId));
    const ccOf = new Map(); // responsible user id -> Set of CC e-mails
    const ccUsers = new Set();
    for (const service of resolution.services) {
      if (Array.isArray(onlyServices) && onlyServices.length && !onlyServices.includes(service.serviceType)) continue;
      const ids = responsibleIdsOf(service);
      ids.forEach((id) => { if (!ccOf.has(id)) ccOf.set(id, new Set()); });
      if (ids.length === 0) continue;
      (service.ccPeople || []).forEach((c) => {
        if (c.email) ccOf.get(ids[0]).add(c.email);
        ccUsers.add(c.userId);
      });
    }

    for (const [userId, ccEmails] of ccOf) {
      const mail = ccEmails.size ? { ...(email || {}), cc: [...ccEmails] } : email;
      // eslint-disable-next-line no-await-in-loop
      await notify(userId, Number(requestId), message, channels, null, mail);
    }
    if (channels.includes('InApp')) {
      for (const userId of ccUsers) {
        if (ccOf.has(userId)) continue;
        // eslint-disable-next-line no-await-in-loop
        await notify(userId, Number(requestId), message, ['InApp']);
      }
    }
    return [...ccOf.keys()];
  } catch (error) {
    console.error('Failed to notify the Admin / HR team (non-fatal):', error);
    return [];
  }
}

module.exports = {
  resolveHRAdminsForRequest,
  responsibleIdsOf,
  isResponsibleFor,
  isCcFor,
  notifyServiceTeams
};
