const { sql } = require('../config/db');
const { TODAY_IST_SQL, getDelegationForUser } = require('./mappingDelegation');
const { mappingPeopleReady } = require('./mappingMembers');

/**
 * "My Leave" (database/scripts/033 — tbl_user_leaves).
 *
 * A mapped Admin / HR or Finance user adds their own leave from My Profile.
 * While the leave covers today, everything mapped to them goes to the
 * alternate the Main Admin picked on the Mapping screen
 * (utils/mappingDelegation.js). From the day after, it is theirs again —
 * and they can see here what came in while they were away.
 */

const MAX_LEAVE_DAYS = 180;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ITEMS_PER_LEAVE = 200;

const asIso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;

async function todayIst(pool) {
  const r = await pool.request().query(`SELECT CONVERT(VARCHAR(10), ${TODAY_IST_SQL}, 23) AS today`);
  return r.recordset[0].today;
}

// Same rule as utils/hrRouting.js: which services a request needs.
function servicesOf(tr) {
  const list = [];
  if (tr.trip_mode === 'Car') list.push('Car');
  else if (tr.trip_mode === 'Train') list.push('Train');
  else if (tr.trip_mode === 'Flight') list.push(tr.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic');
  if (tr.hotel_required) list.push('Hotel');
  if (tr.car_required && !list.includes('Car')) list.push('Car');
  return list;
}

// Same rule as hrRouting / financeAccess: exact profit center wins, else 'ALL'.
function ownersOf(mappings, serviceType, profitCenter) {
  const forService = mappings.filter((m) => m.service_type === serviceType);
  const exact = forService.filter((m) => m.profit_center_or_location === profitCenter);
  return (exact.length ? exact : forService.filter((m) => m.profit_center_or_location === 'ALL')).map((m) => m.user_id);
}

/**
 * What came in during [from, to] that is mapped to the user (by today's
 * mapping): travel requests for an Admin / HR user, expense claims for a
 * Finance user.
 */
async function itemsDuringLeave(pool, user, from, to) {
  const isFinance = user.role === 'Finance';
  const mappings = (await pool.request().query(`
    SELECT m.user_id, m.service_type, m.profit_center_or_location
    FROM tbl_hr_admin_service_mapping m
    INNER JOIN tbl_employees e ON e.id = m.user_id
    WHERE m.is_active = 1 AND e.is_active = 1
  `)).recordset.filter((m) => (m.service_type === 'Finance') === isFinance);
  if (!mappings.some((m) => m.user_id === user.userId)) return [];

  const request = pool.request().input('from', sql.Date, from).input('to', sql.Date, to);

  if (isFinance) {
    const claims = (await request.query(`
      SELECT c.claim_id, c.request_id, c.status, c.submitted_at, c.total_claimed, tr.profit_center,
             e.employee_name AS employee_name
      FROM tbl_expense_claims c
      INNER JOIN tbl_travel_requests tr ON tr.request_id = c.request_id
      LEFT JOIN tbl_employees e ON e.id = c.employee_id
      WHERE c.submitted_at IS NOT NULL
        AND CAST(DATEADD(MINUTE, 330, c.submitted_at) AS DATE) BETWEEN @from AND @to
      ORDER BY c.submitted_at
    `)).recordset;
    return claims
      .filter((c) => ownersOf(mappings, 'Finance', c.profit_center).includes(user.userId))
      .map((c) => ({
        kind: 'claim',
        id: c.claim_id,
        request_id: c.request_id,
        who: c.employee_name,
        services: ['Expense claim'],
        profit_center: c.profit_center,
        status: c.status,
        at: c.submitted_at,
        link: `/expense-claims/${c.claim_id}/review`
      }));
  }

  const requests = (await request.query(`
    SELECT tr.request_id, tr.trip_mode, tr.flight_scope, tr.hotel_required, tr.car_required,
           tr.profit_center, tr.status, tr.from_city, tr.to_city, tr.created_at,
           e.employee_name AS requester_name
    FROM tbl_travel_requests tr
    LEFT JOIN tbl_employees e ON e.employee_code = tr.requester_code
    WHERE tr.status <> 'Draft'
      AND CAST(DATEADD(MINUTE, 330, tr.created_at) AS DATE) BETWEEN @from AND @to
    ORDER BY tr.created_at
  `)).recordset;
  return requests
    .map((tr) => ({
      tr,
      mine: servicesOf(tr).filter((st) => ownersOf(mappings, st, tr.profit_center).includes(user.userId))
    }))
    .filter((x) => x.mine.length > 0)
    .map(({ tr, mine }) => ({
      kind: 'request',
      id: tr.request_id,
      request_id: tr.request_id,
      who: tr.requester_name,
      services: mine,
      route: tr.from_city && tr.to_city ? `${tr.from_city} → ${tr.to_city}` : null,
      profit_center: tr.profit_center,
      status: tr.status,
      at: tr.created_at,
      link: `/requests/${tr.request_id}`
    }));
}

/** GET data for My Profile: alternate, leaves, and what came in during each. */
async function listMyLeaves(pool, user) {
  const today = await todayIst(pool);
  const alternate = await getDelegationForUser(pool, user.userId);
  const leaves = (await pool.request().input('userId', sql.Int, user.userId).query(`
    SELECT leave_id, CONVERT(VARCHAR(10), from_date, 23) AS from_date, CONVERT(VARCHAR(10), to_date, 23) AS to_date,
           reason, is_cancelled, created_at
    FROM tbl_user_leaves
    WHERE user_id = @userId
    ORDER BY from_date DESC, leave_id DESC
  `)).recordset;

  // Primary of a mapping, or (044) one of its other Responsible Persons.
  const alsoOther = (await mappingPeopleReady(pool)) ? `
    UNION ALL SELECT TOP 1 1 FROM tbl_hr_mapping_users mu
    INNER JOIN tbl_hr_admin_service_mapping m ON m.mapping_id = mu.mapping_id AND m.is_active = 1
    WHERE mu.user_id = @userId` : '';
  const mapped = (await pool.request().input('userId', sql.Int, user.userId).query(`
    SELECT TOP 1 1 AS x FROM tbl_hr_admin_service_mapping WHERE user_id = @userId AND is_active = 1${alsoOther}
  `)).recordset.length > 0;

  const rows = [];
  for (const lv of leaves) {
    const status = lv.is_cancelled ? 'Cancelled'
      : lv.from_date > today ? 'Upcoming'
        : lv.to_date >= today ? 'On leave now' : 'Completed';
    const row = { ...lv, is_cancelled: Boolean(lv.is_cancelled), status, days: daysBetween(lv.from_date, lv.to_date), items: [], item_count: 0 };
    if (!lv.is_cancelled && lv.from_date <= today) {
      const to = lv.to_date < today ? lv.to_date : today;
      // eslint-disable-next-line no-await-in-loop
      const items = await itemsDuringLeave(pool, user, lv.from_date, to);
      row.item_count = items.length;
      row.items = items.slice(0, ITEMS_PER_LEAVE);
    }
    rows.push(row);
  }

  return {
    today,
    mapped,
    alternate: alternate ? {
      user_id: alternate.delegate_user_id,
      name: alternate.delegate_name,
      code: alternate.delegate_code,
      active: Boolean(alternate.delegate_active)
    } : null,
    leaves: rows
  };
}

/** Validates + saves a new leave. Returns { leave, warning? } or throws { status, message }. */
async function addLeave(pool, user, { from_date: from, to_date: to, reason }) {
  const fail = (message, status = 400) => Object.assign(new Error(message), { status });
  if (!ISO_DATE.test(String(from || '')) || !ISO_DATE.test(String(to || ''))) throw fail('From and To dates are required.');
  if (from > to) throw fail('From date cannot be after To date.');
  const today = await todayIst(pool);
  if (from < today) throw fail('Leave can start today or later.');
  if (daysBetween(from, to) > MAX_LEAVE_DAYS) throw fail(`A leave can be at most ${MAX_LEAVE_DAYS} days.`);
  const cleanReason = String(reason || '').trim().slice(0, 200) || null;

  const overlap = (await pool.request()
    .input('userId', sql.Int, user.userId).input('from', sql.Date, from).input('to', sql.Date, to)
    .query(`
      SELECT TOP 1 CONVERT(VARCHAR(10), from_date, 23) AS from_date, CONVERT(VARCHAR(10), to_date, 23) AS to_date
      FROM tbl_user_leaves
      WHERE user_id = @userId AND is_cancelled = 0 AND from_date <= @to AND to_date >= @from
    `)).recordset[0];
  if (overlap) throw fail(`This overlaps your leave ${asIso(overlap.from_date)} to ${asIso(overlap.to_date)}.`, 409);

  const inserted = (await pool.request()
    .input('userId', sql.Int, user.userId).input('from', sql.Date, from).input('to', sql.Date, to)
    .input('reason', sql.NVarChar, cleanReason)
    .query(`
      INSERT INTO tbl_user_leaves (user_id, from_date, to_date, reason)
      OUTPUT INSERTED.leave_id
      VALUES (@userId, @from, @to, @reason)
    `)).recordset[0];

  const alternate = await getDelegationForUser(pool, user.userId);
  return {
    leaveId: inserted.leave_id,
    alternate,
    warning: !alternate
      ? 'No alternate is set for you yet — until Main Admin sets one on the Admin / HR Mapping screen, your requests keep coming to you during this leave.'
      : !alternate.delegate_active
        ? `Your alternate ${alternate.delegate_name} is inactive — ask Main Admin to pick another one, or your requests keep coming to you.`
        : null
  };
}

/**
 * Cancels an upcoming leave, or ends an ongoing one early ("I'm back"):
 * it then ends yesterday, so from today the work is yours again.
 */
async function endLeave(pool, user, leaveId) {
  const fail = (message, status = 400) => Object.assign(new Error(message), { status });
  const today = await todayIst(pool);
  const lv = (await pool.request().input('id', sql.Int, leaveId).input('userId', sql.Int, user.userId).query(`
    SELECT leave_id, CONVERT(VARCHAR(10), from_date, 23) AS from_date, CONVERT(VARCHAR(10), to_date, 23) AS to_date, is_cancelled
    FROM tbl_user_leaves WHERE leave_id = @id AND user_id = @userId
  `)).recordset[0];
  if (!lv) throw fail('Leave not found.', 404);
  if (lv.is_cancelled) throw fail('This leave is already cancelled.');
  if (lv.to_date < today) throw fail('This leave is already over.');

  const req = pool.request().input('id', sql.Int, leaveId);
  if (lv.from_date >= today) {
    await req.query('UPDATE tbl_user_leaves SET is_cancelled = 1, updated_at = GETUTCDATE() WHERE leave_id = @id');
    return { message: 'Leave cancelled — your requests stay with you.' };
  }
  await req.query(`UPDATE tbl_user_leaves SET to_date = DATEADD(DAY, -1, ${TODAY_IST_SQL}), updated_at = GETUTCDATE() WHERE leave_id = @id`);
  return { message: 'Welcome back — your leave now ends yesterday and your requests come to you again from today.' };
}

module.exports = { listMyLeaves, addLeave, endLeave };
