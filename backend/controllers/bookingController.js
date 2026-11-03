const { sql, connectDB } = require('../config/db');
const { HR_ADMIN_MATCH_EXISTS, HR_SCOPE_COLUMNS, maskRowsForHr } = require('../utils/hrAccess');

// Mirrors requestController.js's TRAVEL_REQUEST_CTE (derives ServiceType
// from trip_mode + flight_scope so HR Admin's mapping can be matched in SQL).
const TRAVEL_REQUEST_CTE = `
;WITH tr_ext AS (
  SELECT tr.*,
    CASE tr.trip_mode
      WHEN 'Car' THEN 'Car'
      WHEN 'Train' THEN 'Train'
      WHEN 'Flight' THEN CASE WHEN tr.flight_scope = 'International' THEN 'Flight-International' ELSE 'Flight-Domestic' END
    END AS derived_service_type
  FROM tbl_travel_requests tr
)
`;

/**
 * GET /api/bookings/assigned
 * Read-only "My Assigned Requests" queue for HRAdmin/MainAdmin — an
 * overview of the requests each is responsible for coordinating past
 * Reporting Manager / HR approval. HRAdmin sees requests matching their HR Admin
 * Service Mapping (utils/hrAccess.js: HR_ADMIN_MATCH_EXISTS), and on each
 * only the services they book (a hotel HR sees the hotel, not the train /
 * flight / car); MainAdmin sees everything. Draft requests
 * are excluded (nothing assigned yet). This is purely informational
 * — the actual Send-for-Quotation / Quotations / Upload-Ticket
 * workflow lives on the request detail page and its
 * /hr/requests/:id/* sub-pages, not here.
 */
const listAssignedRequests = async (req, res) => {
  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('userId', sql.Int, req.user.userId);

    const isHr = req.user.role !== 'MainAdmin';
    const whereClause = isHr ? HR_ADMIN_MATCH_EXISTS : '1 = 1';

    const result = await request.query(`
      ${TRAVEL_REQUEST_CTE}
      SELECT
        tr.request_id, tr.requester_code, req.employee_name AS requester_name, tr.target_employee_code,
        tr.trip_mode, tr.flight_scope, tr.from_city, tr.to_city, tr.status, tr.created_at,
        tr.hotel_required, tr.car_required, tr.approver_user_id,
        (
          SELECT TOP 1 q.quote_status
          FROM tbl_quotations q
          WHERE q.request_id = tr.request_id
          ORDER BY q.quote_id DESC
        ) AS quotation_status
        ${isHr ? `, ${HR_SCOPE_COLUMNS}` : ''}
      FROM tr_ext tr
      LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
      WHERE tr.status <> 'Draft' AND (${whereClause})
      ORDER BY tr.created_at DESC
    `);

    const rows = await maskRowsForHr(pool, result.recordset, req.user);
    return res.status(200).json({ requests: rows });
  } catch (error) {
    console.error('Failed to list assigned requests:', error);
    return res.status(500).json({ message: 'Server error while loading assigned requests.' });
  }
};

module.exports = { listAssignedRequests };
