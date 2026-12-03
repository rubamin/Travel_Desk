const { sql } = require('../config/db');
const { resolvePolicyGrades } = require('./gradePolicy');
const { getCityClass } = require('./cityClass');

/**
 * Policy caps used when money is actually committed — finalizing a
 * vendor quotation (hrVendorController.finalizeQuotation) and claiming
 * a hotel expense (expenseClaimController.addClaimItem). Before this,
 * tbl_travel_policy was only checked against the requester's own
 * budget estimate at submission, and tbl_hotel_budget_policy was only
 * shown as an info line on the booking form.
 *
 * Every function returns `cap: null` when there is nothing to check
 * against (Visitor traveler with no grade, no policy row configured,
 * "at actuals" entitlement) — an absent rule is never treated as a
 * deviation, same as validatePolicy() in policyValidation.js.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

function toDateText(value) {
  if (!value) return null;
  if (value instanceof Date) {
    // Stored moments are UTC; the calendar day that matters is India's
    // (UTC+05:30). A DATE column (UTC midnight) stays on the same day.
    const ist = new Date(value.getTime() + 330 * 60000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`;
  }
  const m = String(value).match(DATE_RE);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function nightsBetween(from, to) {
  const a = toDateText(from);
  const b = toDateText(to);
  if (!a || !b) return 0;
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.max(0, Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000));
}

const rupees = (n) => `Rs. ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * Hotel entitlement (Annexure-HRM/23/5-A) for an employee grade +
 * city. Same lookup the booking form's info line uses
 * (GET /api/lookups/hotel-entitlement).
 * @returns {Promise<null | {policyGrade, cityClass, atActuals, withOvernightStay, withoutOvernightStay, journeyAllowance, remarks}>}
 */
async function getHotelEntitlement(pool, { grade, designation }, city) {
  const cityClass = getCityClass(city);
  if (!cityClass) return null;
  const candidates = await resolvePolicyGrades(pool, grade, designation);
  for (const policyGrade of candidates) {
    // eslint-disable-next-line no-await-in-loop
    const row = (await pool.request()
      .input('grade', sql.NVarChar, policyGrade)
      .input('cityClass', sql.NVarChar, cityClass)
      .query(`
        SELECT TOP 1 grade_or_designation, city_tier, max_hotel_amount, no_overnight_amount, journey_allowance, at_actuals, remarks
        FROM tbl_hotel_budget_policy
        WHERE grade_or_designation = @grade AND city_tier = @cityClass AND is_active = 1
      `)).recordset[0];
    if (row) {
      return {
        policyGrade: row.grade_or_designation,
        cityClass,
        atActuals: Boolean(row.at_actuals),
        withOvernightStay: row.max_hotel_amount === null ? null : Number(row.max_hotel_amount),
        withoutOvernightStay: row.no_overnight_amount === null ? null : Number(row.no_overnight_amount),
        journeyAllowance: row.journey_allowance === null ? null : Number(row.journey_allowance),
        remarks: row.remarks
      };
    }
  }
  return null;
}

/** The employee whose grade governs a request: on-behalf target, else the requester. */
async function getRequestTraveler(pool, requestId) {
  const result = await pool.request().input('id', sql.Int, requestId).query(`
    SELECT TOP 1
      tr.request_id, tr.booking_for, tr.trip_mode, tr.flight_scope, tr.to_city, tr.hotel_required,
      tr.trip_start_date, tr.trip_end_date, tr.departure_datetime, tr.arrival_datetime,
      e.id AS employee_id, e.grade, e.designation, e.business_head_id, e.employee_name
    FROM tbl_travel_requests tr
    LEFT JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
    WHERE tr.request_id = @id
  `);
  return result.recordset[0] || null;
}

/** 1 + Group Booking companions. */
async function getTravelerCount(pool, requestId) {
  try {
    const result = await pool.request().input('id', sql.Int, requestId)
      .query('SELECT COUNT(*) AS c FROM tbl_travel_request_members WHERE request_id = @id');
    return 1 + Number(result.recordset[0]?.c || 0);
  } catch (error) {
    if (error.number === 208) return 1; // members table not created yet
    throw error;
  }
}

/** tbl_travel_policy.max_amount for a grade + request type (Car/Train/Flight-Domestic/Flight-International). */
async function getTravelPolicyCap(pool, { grade, designation }, requestType) {
  const candidates = await resolvePolicyGrades(pool, grade, designation);
  for (const policyGrade of candidates) {
    // eslint-disable-next-line no-await-in-loop
    const row = (await pool.request()
      .input('grade', sql.NVarChar, policyGrade)
      .input('requestType', sql.VarChar, requestType)
      .query(`
        SELECT TOP 1 grade_or_designation, is_eligible, max_amount
        FROM tbl_travel_policy
        WHERE grade_or_designation = @grade AND request_type = @requestType AND is_active = 1
      `)).recordset[0];
    if (row) {
      return {
        policyGrade: row.grade_or_designation,
        isEligible: Boolean(row.is_eligible),
        maxAmount: row.max_amount === null ? null : Number(row.max_amount)
      };
    }
  }
  return null;
}

/**
 * Hotel cap for one person across a list of stays:
 * nights x "with overnight stay" amount, or the "without overnight
 * stay" amount for a same-day stay. Returns cap null when any stay has
 * no policy row or is "at actuals" (nothing reliable to compare to).
 */
async function computeHotelCap(pool, traveler, stays) {
  if (!traveler?.grade || stays.length === 0) return { cap: null, basis: 'No grade / no hotel stays to check.' };
  let total = 0;
  const parts = [];
  for (const stay of stays) {
    // eslint-disable-next-line no-await-in-loop
    const ent = await getHotelEntitlement(pool, traveler, stay.city);
    if (!ent) return { cap: null, basis: `No hotel policy configured for ${stay.city || 'the hotel city'}.` };
    if (ent.atActuals) return { cap: null, basis: `Hotel entitlement is at actuals (${ent.policyGrade}).` };
    const nights = stay.nights !== undefined && stay.nights !== null && stay.nights !== ''
      ? Number(stay.nights)
      : nightsBetween(stay.from, stay.to);
    const perUnit = nights > 0 ? ent.withOvernightStay : ent.withoutOvernightStay;
    if (perUnit === null || perUnit === undefined) {
      return { cap: null, basis: `Hotel policy for ${ent.policyGrade} / City ${ent.cityClass} has no amount set.` };
    }
    const units = Math.max(nights, 1);
    total += perUnit * units;
    parts.push(`${stay.city || 'Hotel'} (City ${ent.cityClass}): ${units} x ${rupees(perUnit)}`);
  }
  return { cap: total, basis: parts.join(' + ') };
}

/** The hotel stays on a request; falls back to the trip dates at the destination. */
async function getRequestHotelStays(pool, traveler) {
  let rows = [];
  try {
    rows = (await pool.request().input('id', sql.Int, traveler.request_id).query(`
      SELECT city, arrival_datetime, departure_datetime, stay_nights
      FROM tbl_travel_request_hotel WHERE request_id = @id ORDER BY hotel_number
    `)).recordset;
  } catch (error) {
    if (error.number !== 207 && error.number !== 208) throw error;
  }
  if (rows.length > 0) {
    return rows.map((h) => ({ city: h.city || traveler.to_city, from: h.arrival_datetime, to: h.departure_datetime, nights: h.stay_nights }));
  }
  const from = traveler.trip_start_date || traveler.departure_datetime;
  const to = traveler.trip_end_date || traveler.arrival_datetime;
  return from && to ? [{ city: traveler.to_city, from, to }] : [];
}

/**
 * Cap for one finalized quotation.
 * service: 'Hotel' -> hotel entitlement for the stays on the request;
 *          'Car' / 'Train' / 'Flight' -> tbl_travel_policy max_amount.
 * Group bookings: the quote covers every traveler, so the per-person
 * cap is multiplied by the traveler count.
 * @returns {Promise<{cap: number|null, basis: string, notEligible?: boolean}>}
 */
/**
 * Group Booking: every employee traveler is checked against THEIR OWN
 * grade's policy, visitors against the lead traveler's. The group cap is
 * the sum; any employee not eligible makes the group "not eligible".
 */
async function computeGroupCap(pool, traveler, service) {
  let members = [];
  try {
    members = (await pool.request().input('id', sql.Int, traveler.request_id).query(`
      SELECT m.member_type, m.member_name, e.grade, e.designation, e.employee_name
      FROM tbl_travel_request_members m
      LEFT JOIN tbl_employees e ON e.id = m.employee_id
      WHERE m.request_id = @id
    `)).recordset;
  } catch (error) {
    if (error.number !== 208) throw error;
  }
  const people = [
    { name: traveler.employee_name, grade: traveler.grade, designation: traveler.designation },
    ...members.map((m) => (m.member_type === 'Employee' && m.grade
      ? { name: m.employee_name || m.member_name, grade: m.grade, designation: m.designation }
      : { name: `${m.member_name} (visitor)`, grade: traveler.grade, designation: traveler.designation }))
  ];

  let requestType = service;
  if (service === 'Flight') requestType = traveler.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic';
  const stays = service === 'Hotel' ? await getRequestHotelStays(pool, traveler) : [];

  let total = 0;
  const parts = [];
  const notEligible = [];
  for (const person of people) {
    if (service === 'Hotel') {
      // eslint-disable-next-line no-await-in-loop
      const hotel = await computeHotelCap(pool, { ...traveler, grade: person.grade, designation: person.designation }, stays);
      if (hotel.cap === null) return { cap: null, basis: `${person.name}: ${hotel.basis}` };
      total += hotel.cap;
      parts.push(`${person.name} ${rupees(hotel.cap)}`);
    } else {
      // eslint-disable-next-line no-await-in-loop
      const policy = await getTravelPolicyCap(pool, person, requestType);
      if (!policy) return { cap: null, basis: `${person.name}: no travel policy configured for ${requestType}.` };
      if (!policy.isEligible) { notEligible.push(`${person.name} (${policy.policyGrade})`); continue; }
      if (policy.maxAmount === null) return { cap: null, basis: `${person.name}: no max amount set for ${policy.policyGrade} / ${requestType}.` };
      total += policy.maxAmount;
      parts.push(`${person.name} ${rupees(policy.maxAmount)}`);
    }
  }
  if (notEligible.length) {
    return { cap: total, notEligible: true, basis: `Not eligible for ${requestType}: ${notEligible.join(', ')}.${parts.length ? ` Others: ${parts.join(' + ')}` : ''}` };
  }
  return { cap: total, basis: `Group (each traveler's own grade): ${parts.join(' + ')}` };
}

async function computeQuoteCap(pool, requestId, service) {
  const traveler = await getRequestTraveler(pool, requestId);
  if (!traveler) return { cap: null, basis: 'Request not found.' };
  if (traveler.booking_for === 'Group' && traveler.grade) return computeGroupCap(pool, traveler, service);
  if (traveler.booking_for === 'Visitor' || !traveler.grade) {
    return { cap: null, basis: 'Visitor booking — no employee grade to check against.' };
  }
  const travelers = await getTravelerCount(pool, requestId);
  const multiplier = travelers > 1 ? ` x ${travelers} travelers` : '';

  if (service === 'Hotel') {
    const stays = await getRequestHotelStays(pool, traveler);
    const hotel = await computeHotelCap(pool, traveler, stays);
    if (hotel.cap === null) return hotel;
    return { cap: hotel.cap * travelers, basis: `${hotel.basis}${multiplier}` };
  }

  let requestType = service;
  if (service === 'Flight') requestType = traveler.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic';
  const policy = await getTravelPolicyCap(pool, traveler, requestType);
  if (!policy) return { cap: null, basis: `No travel policy configured for ${requestType}.` };
  if (!policy.isEligible) {
    return { cap: 0, notEligible: true, basis: `Grade ${policy.policyGrade} is not eligible for ${requestType}.` };
  }
  if (policy.maxAmount === null) return { cap: null, basis: `No max amount set for ${policy.policyGrade} / ${requestType}.` };
  return { cap: policy.maxAmount * travelers, basis: `${policy.policyGrade} / ${requestType}: ${rupees(policy.maxAmount)}${multiplier}` };
}

module.exports = {
  getHotelEntitlement,
  getRequestTraveler,
  getTravelerCount,
  getTravelPolicyCap,
  computeHotelCap,
  getRequestHotelStays,
  computeQuoteCap,
  nightsBetween,
  rupees
};
