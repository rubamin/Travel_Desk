const { sql, connectDB } = require('../config/db');
const { columnFilterSql } = require('../utils/columnFilters');
const { parsePagination, buildPaginatedResponse, hasListFilters } = require('../utils/pagination');
const { cardsForRole, cardForRole, peopleScopeSql, teamSql, THIS_MONTH, IN_APPROVAL } = require('../utils/reportScope');
const { canUserViewRequest, requestListSql } = require('./requestController');

const {
  TRAVEL_REQUEST_CTE, BASE_SELECT, SEARCH_CLAUSE, STATUS_CLAUSE, REQUEST_FILTER_COLUMNS, bindCommonParams
} = requestListSql;

const FROM_REQUESTS = `
  FROM tr_ext tr
  LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
  LEFT JOIN tbl_employees tgt ON tgt.employee_code = tr.target_employee_code
`;

/**
 * GET /api/reports/dashboard-cards
 * The logged-in role's 4 cards with their counts: { cards: [{ key, count }] }
 */
const dashboardCards = async (req, res) => {
  try {
    const pool = await connectDB();
    const cards = cardsForRole(req.user.role);
    const counted = cards.filter((c) => c.where);
    const request = pool.request();
    bindCommonParams(request, { ...req.user, search: '', status: '' });
    const [counts, vendors] = await Promise.all([
      request.query(`
        ${TRAVEL_REQUEST_CTE}
        SELECT ${counted.map((c, i) => `COALESCE(SUM(CASE WHEN f.c${i} = 1 THEN 1 ELSE 0 END), 0) AS n${i}`).join(', ')}
        FROM (SELECT ${counted.map((c, i) => `CASE WHEN ${c.where} THEN 1 ELSE 0 END AS c${i}`).join(', ')} ${FROM_REQUESTS}) f
      `),
      counted.length < cards.length ? pool.request().query('SELECT COUNT(*) AS n FROM tbl_vendors') : null
    ]);
    return res.status(200).json({
      cards: cards.map((c) => ({
        key: c.key,
        count: c.where ? counts.recordset[0][`n${counted.indexOf(c)}`] : vendors.recordset[0].n
      }))
    });
  } catch (error) {
    console.error('Failed to load the dashboard cards:', error);
    return res.status(500).json({ message: 'Server error while loading the dashboard cards.' });
  }
};

// The report shows other people's requests: only what its table needs.
const REPORT_FIELDS = [
  'request_id', 'requester_code', 'requester_name', 'booking_for', 'target_employee_name', 'visitor_name',
  'trip_mode', 'flight_scope', 'from_city', 'to_city', 'departure_datetime', 'arrival_datetime', 'trip_start_date', 'trip_end_date',
  'profit_center', 'created_at', 'status', 'status_display', 'policy_deviation', 'booking_deviation_status'
];

/**
 * GET /api/reports/requests/:card
 * The requests behind one card of the logged-in role. all-users also takes
 * ?user=<employee code>: that person's requests (within the role's scope).
 * Plus search, status, column filters (f_*), page, pageSize.
 * ?export=1 (PDF / Excel download) leaves out the per-row can_view check;
 * only for roles that oversee other people, not the User role.
 */
const cardRequests = async (req, res) => {
  const { role } = req.user;
  const card = cardForRole(role, req.params.card);
  if (!card || !card.where) return res.status(403).json({ message: 'You do not have permission to view this report.' });
  const forExport = req.query.export === '1';
  if (forExport && !peopleScopeSql(role)) return res.status(403).json({ message: 'You do not have permission to download this report.' });
  const userCode = String(req.query.user || '').trim();
  if (userCode && card.key !== 'all-users') return res.status(400).json({ message: 'This report is not per user.' });

  try {
    const pool = await connectDB();
    const { page, pageSize, offset } = parsePagination(req.query);
    const where = `${card.where}${userCode ? ' AND tr.requester_code = @userCode' : ''}`;
    const newRequest = (query) => {
      const request = pool.request();
      bindCommonParams(request, { ...req.user, search: query.search, status: query.status });
      request.input('userCode', sql.NVarChar, userCode);
      return request;
    };
    const count = async (query) => {
      const request = newRequest(query);
      const filters = columnFilterSql(request, query, REQUEST_FILTER_COLUMNS);
      return (await request.query(`
        ${TRAVEL_REQUEST_CTE}
        SELECT COUNT(*) AS n ${FROM_REQUESTS}
        WHERE ${where} AND ${SEARCH_CLAUSE} AND ${STATUS_CLAUSE}${filters}
      `)).recordset[0].n;
    };

    const totalCount = await count(req.query);
    const unfilteredCount = hasListFilters(req.query, REQUEST_FILTER_COLUMNS, ['search', 'status']) ? await count({}) : totalCount;

    const listRequest = newRequest(req.query);
    listRequest.input('offset', sql.Int, offset);
    listRequest.input('pageSize', sql.Int, pageSize);
    const filters = columnFilterSql(listRequest, req.query, REQUEST_FILTER_COLUMNS);
    const found = (await listRequest.query(`
      ${TRAVEL_REQUEST_CTE}
      ${BASE_SELECT.replace('/*EXTRA_COLUMNS*/', '')}
      WHERE ${where} AND ${SEARCH_CLAUSE} AND ${STATUS_CLAUSE}${filters}
      ORDER BY tr.request_id DESC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `)).recordset;

    // Opening a request (documents, tickets) keeps its own, stricter rule.
    const rows = await Promise.all(found.map(async (row) => ({
      ...Object.fromEntries(REPORT_FIELDS.map((field) => [field, row[field]])),
      ...(forExport ? {} : { can_view: await canUserViewRequest(pool, req.user, row) })
    })));

    let person = null;
    if (userCode) {
      person = (await pool.request().input('code', sql.NVarChar, userCode).input('userId', sql.Int, req.user.userId)
        .query(`SELECT e.employee_code, e.employee_name FROM tbl_employees e WHERE e.employee_code = @code AND (${peopleScopeSql(role)})`))
        .recordset[0] || null;
    }
    return res.status(200).json({ ...buildPaginatedResponse({ page, pageSize, totalCount, unfilteredCount, rows }), user: person });
  } catch (error) {
    console.error('Failed to load the dashboard report:', error);
    return res.status(500).json({ message: 'Server error while loading the report.' });
  }
};

const USER_FILTER_COLUMNS = {
  code: 'u.employee_code',
  name: 'u.employee_name',
  department: 'u.department',
  designation: 'u.designation'
};

/**
 * GET /api/reports/users
 * All Users Requests: everyone the role oversees, with their number of
 * requests - people who raised a request first (latest on top), then the
 * others by name. The requests of all users add up to the card's count.
 */
const usersWithRequests = async (req, res) => {
  const { role, userId, employeeId } = req.user;
  const people = peopleScopeSql(role);
  if (!people) return res.status(403).json({ message: 'You do not have permission to view this report.' });

  try {
    const pool = await connectDB();
    const { page, pageSize, offset } = parsePagination(req.query);
    // A requester who is inactive / removed / the Main Admin is listed only
    // when they have requests, so that no request is missing from the list.
    const usersCte = `
      ;WITH counts AS (
        SELECT tr.requester_code, COUNT(*) AS total_requests, MAX(tr.request_id) AS last_request_id, MAX(tr.created_at) AS last_request_at,
               SUM(CASE WHEN ${THIS_MONTH} THEN 1 ELSE 0 END) AS this_month,
               SUM(CASE WHEN ${IN_APPROVAL} THEN 1 ELSE 0 END) AS pending
        FROM tbl_travel_requests tr
        LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
        WHERE ${teamSql(role)}
        GROUP BY tr.requester_code
      ), u AS (
        SELECT COALESCE(e.employee_code, c.requester_code) AS employee_code, e.employee_name, e.department, e.designation,
               COALESCE(c.total_requests, 0) AS total_requests, COALESCE(c.this_month, 0) AS this_month, COALESCE(c.pending, 0) AS pending,
               c.last_request_id, c.last_request_at
        FROM (SELECT * FROM tbl_employees e WHERE ${people}) e
        FULL OUTER JOIN counts c ON c.requester_code = e.employee_code
        WHERE c.requester_code IS NOT NULL OR (e.is_active = 1 AND e.role <> 'MainAdmin')
      )`;
    const newRequest = (search) => pool.request()
      .input('userId', sql.Int, userId)
      .input('me', sql.NVarChar, employeeId)
      .input('searchLike', sql.NVarChar, `%${String(search || '').trim()}%`);
    const SEARCH = "(@searchLike = '%%' OR u.employee_code LIKE @searchLike OR u.employee_name LIKE @searchLike OR u.department LIKE @searchLike)";
    const totals = async (query) => {
      const request = newRequest(query.search);
      const filters = columnFilterSql(request, query, USER_FILTER_COLUMNS);
      return (await request.query(`
        ${usersCte}
        SELECT COUNT(*) AS users, COALESCE(SUM(u.total_requests), 0) AS requests FROM u WHERE ${SEARCH}${filters}
      `)).recordset[0];
    };

    const matching = await totals(req.query);
    const all = hasListFilters(req.query, USER_FILTER_COLUMNS) ? await totals({}) : matching;

    const listRequest = newRequest(req.query.search).input('offset', sql.Int, offset).input('pageSize', sql.Int, pageSize);
    const filters = columnFilterSql(listRequest, req.query, USER_FILTER_COLUMNS);
    const rows = (await listRequest.query(`
      ${usersCte}
      SELECT u.* FROM u WHERE ${SEARCH}${filters}
      ORDER BY CASE WHEN u.total_requests > 0 THEN 0 ELSE 1 END, u.last_request_id DESC, u.employee_name, u.employee_code
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `)).recordset;

    return res.status(200).json({
      ...buildPaginatedResponse({ page, pageSize, totalCount: matching.users, unfilteredCount: all.users, rows }),
      totalRequests: all.requests
    });
  } catch (error) {
    console.error('Failed to load the users report:', error);
    return res.status(500).json({ message: 'Server error while loading the report.' });
  }
};

module.exports = { dashboardCards, cardRequests, usersWithRequests };
