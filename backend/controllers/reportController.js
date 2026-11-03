const { sql, connectDB } = require('../config/db');

function parseDateFilters(query) {
  return {
    dateFrom: query.dateFrom ? new Date(query.dateFrom) : null,
    dateTo: query.dateTo ? new Date(query.dateTo) : null,
    profitCenter: (query.profitCenter || '').trim() || null,
    department: (query.department || '').trim() || null
  };
}

function bindDateFilters(request, filters) {
  request.input('dateFrom', sql.DateTime, filters.dateFrom);
  request.input('dateTo', sql.DateTime, filters.dateTo);
  request.input('profitCenter', sql.NVarChar, filters.profitCenter);
  request.input('department', sql.NVarChar, filters.department);
}

/**
 * GET /api/reports/requests-by-status
 * Query params: dateFrom, dateTo, profitCenter, department
 */
const requestsByStatus = async (req, res) => {
  try {
    const pool = await connectDB();    const filters = parseDateFilters(req.query);

    const request = pool.request();
    bindDateFilters(request, filters);
    const result = await request.query(`
      SELECT tr.status, COUNT(*) AS count
      FROM tbl_travel_requests tr
      LEFT JOIN tbl_employees e ON e.employee_code = tr.requester_code
      WHERE (@dateFrom IS NULL OR tr.created_at >= @dateFrom)
        AND (@dateTo IS NULL OR tr.created_at <= @dateTo)
        AND (@profitCenter IS NULL OR tr.profit_center = @profitCenter)
        AND (@department IS NULL OR e.department = @department)
      GROUP BY tr.status
      ORDER BY count DESC
    `);

    return res.status(200).json({ rows: result.recordset });
  } catch (error) {
    console.error('Failed to build requests-by-status report:', error);
    return res.status(500).json({ message: 'Server error while building the report.' });
  }
};

/**
 * GET /api/reports/turnaround-time
 * Average minutes from request creation to each approval stage being
 * reached (Reporting Manager / HRAdmin / Finance), plus sample size per stage.
 */
const turnaroundTime = async (req, res) => {
  try {
    const pool = await connectDB();    const filters = parseDateFilters(req.query);

    const request = pool.request();
    bindDateFilters(request, filters);
    const result = await request.query(`
      SELECT
        al.approval_level,
        AVG(CAST(DATEDIFF(MINUTE, tr.created_at, al.acted_at) AS FLOAT)) AS avg_minutes_to_stage,
        COUNT(*) AS sample_size
      FROM tbl_approval_log al
      INNER JOIN tbl_travel_requests tr ON tr.request_id = al.request_id
      LEFT JOIN tbl_employees e ON e.employee_code = tr.requester_code
      WHERE al.action = 'Approved' AND al.claim_id IS NULL
        AND (@dateFrom IS NULL OR tr.created_at >= @dateFrom)
        AND (@dateTo IS NULL OR tr.created_at <= @dateTo)
        AND (@profitCenter IS NULL OR tr.profit_center = @profitCenter)
        AND (@department IS NULL OR e.department = @department)
      GROUP BY al.approval_level
      ORDER BY avg_minutes_to_stage ASC
    `);

    return res.status(200).json({ rows: result.recordset });
  } catch (error) {
    console.error('Failed to build turnaround-time report:', error);
    return res.status(500).json({ message: 'Server error while building the report.' });
  }
};

/**
 * GET /api/reports/vendor-performance
 * Average quotation response time (Sent -> Submitted) and finalize
 * rate per vendor.
 */
const vendorPerformance = async (req, res) => {
  try {
    const pool = await connectDB();    const filters = parseDateFilters(req.query);

    const request = pool.request();
    request.input('dateFrom', sql.DateTime, filters.dateFrom);
    request.input('dateTo', sql.DateTime, filters.dateTo);
    const result = await request.query(`
      SELECT
        v.vendor_code, v.vendor_name, v.vendor_type,
        COUNT(q.quote_id) AS total_sent,
        SUM(CASE WHEN q.quote_status IN ('Submitted', 'Finalized', 'Rejected') THEN 1 ELSE 0 END) AS total_responded,
        SUM(CASE WHEN q.quote_status = 'Finalized' THEN 1 ELSE 0 END) AS total_finalized,
        AVG(CASE WHEN q.submitted_at IS NOT NULL THEN CAST(DATEDIFF(MINUTE, q.sent_at, q.submitted_at) AS FLOAT) END) AS avg_response_minutes
      FROM tbl_quotations q
      INNER JOIN tbl_vendors v ON v.vendor_code = q.vendor_code
      WHERE (@dateFrom IS NULL OR q.sent_at >= @dateFrom)
        AND (@dateTo IS NULL OR q.sent_at <= @dateTo)
      GROUP BY v.vendor_code, v.vendor_name, v.vendor_type
      ORDER BY avg_response_minutes ASC
    `);

    return res.status(200).json({ rows: result.recordset });
  } catch (error) {
    console.error('Failed to build vendor-performance report:', error);
    return res.status(500).json({ message: 'Server error while building the report.' });
  }
};

/**
 * GET /api/reports/pending-by-service-type
 * Counts of 'Pending HR' requests grouped by the ServiceType they
 * imply (Car/Train/Flight-Domestic/Flight-International/Hotel is
 * counted separately when hotel_required is set) — powers the HR
 * Admin dashboard widget.
 */
const pendingByServiceType = async (req, res) => {
  try {
    const pool = await connectDB();
    const result = await pool.request().query(`
      ;WITH tr_ext AS (
        SELECT tr.*,
          CASE tr.trip_mode
            WHEN 'Car' THEN 'Car'
            WHEN 'Train' THEN 'Train'
            WHEN 'Flight' THEN CASE WHEN tr.flight_scope = 'International' THEN 'Flight-International' ELSE 'Flight-Domestic' END
          END AS derived_service_type
        FROM tbl_travel_requests tr
        WHERE tr.status = 'Pending HR'
      )
      SELECT derived_service_type AS service_type, COUNT(*) AS count FROM tr_ext GROUP BY derived_service_type
      UNION ALL
      SELECT 'Hotel' AS service_type, COUNT(*) AS count FROM tr_ext WHERE hotel_required = 1
      UNION ALL
      SELECT 'Car (add-on)' AS service_type, COUNT(*) AS count FROM tr_ext WHERE car_required = 1
    `);

    return res.status(200).json({ rows: result.recordset.filter((r) => r.count > 0) });
  } catch (error) {
    console.error('Failed to build pending-by-service-type report:', error);
    return res.status(500).json({ message: 'Server error while building the report.' });
  }
};

module.exports = { requestsByStatus, turnaroundTime, vendorPerformance, pendingByServiceType };
