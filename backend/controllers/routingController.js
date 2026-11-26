const { connectDB } = require('../config/db');
const { SERVICE_TYPES } = require('../utils/serviceTypes');

/**
 * GET /api/admin/routing/overview
 *
 * This file (and routes/routingRoutes.js) used to be empty, unmounted
 * stubs -- the "Admin Routing" sidebar entry pointed at a page with no
 * real backend behind it at all. This is the real implementation: a routing-health
 * dashboard for MainAdmin/HRAdmin that surfaces the gaps that would
 * otherwise silently break request routing:
 *
 *  - employees with no Reporting Manager or Business Head (their requests have nobody to
 *    approve them at the first stage)
 *  - employees with no Business Head assigned (escalation/
 *    International-flight routing has nowhere to go)
 *  - which ServiceTypes have no active HR Admin mapping at all, or no
 *    'ALL' wildcard fallback (a specific profit center with no match
 *    routes to nobody)
 *  - requests currently sitting at 'Pending Manager' with no resolvable
 *    approver -- a symptom of one of the gaps above already having
 *    bitten a real request
 */
const getRoutingOverview = async (req, res) => {
  try {
    const pool = await connectDB();

    const missingApproverResult = await pool.request().query(`
      SELECT id, employee_code, employee_name, official_email, department, profit_center
      FROM tbl_employees
      -- Nobody to approve their requests: no Reporting Manager AND no Business Head.
      WHERE is_active = 1 AND role IN ('Employee', 'Manager', 'Finance', 'HRAdmin') AND reporting_manager_id IS NULL AND business_head_id IS NULL
      ORDER BY employee_name
    `);

    const missingBusinessHeadResult = await pool.request().query(`
      SELECT id, employee_code, employee_name, official_email, department, profit_center
      FROM tbl_employees
      WHERE is_active = 1 AND role IN ('Employee', 'Manager', 'Finance', 'HRAdmin', 'BusinessHead') AND business_head_id IS NULL
      ORDER BY employee_name
    `);

    const mappingCoverageResult = await pool.request().query(`
      SELECT service_type,
        COUNT(*) AS activeMappingCount,
        SUM(CASE WHEN profit_center_or_location = 'ALL' THEN 1 ELSE 0 END) AS wildcardMappingCount
      FROM tbl_hr_admin_service_mapping
      WHERE is_active = 1
      GROUP BY service_type
    `);
    const coverageByType = new Map(mappingCoverageResult.recordset.map((r) => [r.service_type, r]));
    const serviceTypeCoverage = SERVICE_TYPES.map((serviceType) => {
      const row = coverageByType.get(serviceType);
      return {
        serviceType,
        activeMappingCount: row ? Number(row.activeMappingCount) : 0,
        hasWildcardFallback: row ? Number(row.wildcardMappingCount) > 0 : false
      };
    });

    const unresolvedPendingManagerResult = await pool.request().query(`
      SELECT tr.request_id, tr.requester_code, tr.created_at
      FROM tbl_travel_requests tr
      WHERE tr.status = 'Pending Manager' AND tr.approver_user_id IS NULL
      ORDER BY tr.created_at ASC
    `);

    return res.status(200).json({
      employeesMissingManager: missingApproverResult.recordset,
      employeesMissingBusinessHead: missingBusinessHeadResult.recordset,
      serviceTypeCoverage,
      unresolvedPendingManager: unresolvedPendingManagerResult.recordset
    });
  } catch (error) {
    console.error('Failed to build routing overview:', error);
    return res.status(500).json({ message: 'Server error while building the routing overview.' });
  }
};

module.exports = { getRoutingOverview };
