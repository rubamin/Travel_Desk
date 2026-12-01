const { sql, connectDB } = require('../../config/db');
const { columnFilterSql } = require('../../utils/columnFilters');
const { parsePagination, buildPaginatedResponse, hasListFilters } = require('../../utils/pagination');
const { parseRowsFromBuffer, getCell, normalizeHeader, parseYesNo, parseAmount } = require('../../utils/spreadsheet');

const REQUEST_TYPES = ['Car', 'Train', 'Flight-Domestic', 'Flight-International'];

// Column filters of the Travel Policy table (utils/columnFilters.js).
const TRAVEL_FILTER_COLUMNS = {
  grade: 'grade_or_designation',
  request_type: { sql: 'request_type', exact: true },
  eligible: { sql: "CASE WHEN is_eligible = 1 THEN 'Yes' ELSE 'No' END", exact: true },
  travel_class: 'travel_class',
  max_amount: 'max_amount',
  remarks: 'remarks',
  status: { sql: "CASE WHEN is_active = 0 THEN 'Inactive' ELSE 'Active' END", exact: true }
};
const REQUIRED_FIELDS = ['grade_or_designation', 'request_type'];

const listPolicies = async (req, res) => {
  try {
    const pool = await connectDB();    const { page, pageSize, offset } = parsePagination(req.query);

    const countRequest = pool.request();
    const countFilters = columnFilterSql(countRequest, req.query, TRAVEL_FILTER_COLUMNS);
    const countResult = await countRequest.query(`SELECT COUNT(*) AS totalCount FROM tbl_travel_policy WHERE 1 = 1${countFilters}`);
    // Footer "filtered from N total": only counted when a search / column filter is set.
    const unfilteredCount = hasListFilters(req.query, TRAVEL_FILTER_COLUMNS, [])
      ? (await pool.request().query('SELECT COUNT(*) AS totalCount FROM tbl_travel_policy')).recordset[0].totalCount
      : countResult.recordset[0].totalCount;

    const listRequest = pool.request();
    listRequest.input('offset', sql.Int, offset);
    listRequest.input('pageSize', sql.Int, pageSize);
    const listFilters = columnFilterSql(listRequest, req.query, TRAVEL_FILTER_COLUMNS);
    const listResult = await listRequest.query(`
      SELECT policy_id, grade_or_designation, request_type, is_eligible, travel_class, max_amount, remarks, is_active
      FROM tbl_travel_policy
      WHERE 1 = 1${listFilters}
      ORDER BY grade_or_designation, request_type
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `);

    return res.status(200).json(
      buildPaginatedResponse({ page, pageSize, totalCount: countResult.recordset[0].totalCount, unfilteredCount, rows: listResult.recordset })
    );
  } catch (error) {
    console.error('Failed to list travel policies:', error);
    return res.status(500).json({ message: 'Server error while listing travel policies.' });
  }
};

function validatePolicyPayload(body) {
  const missing = REQUIRED_FIELDS.filter((f) => !body[f]);
  if (missing.length > 0) return `Missing required field(s): ${missing.join(', ')}`;
  if (!REQUEST_TYPES.includes(body.request_type)) return `request_type must be one of: ${REQUEST_TYPES.join(', ')}`;
  return null;
}

const createPolicy = async (req, res) => {
  const validationError = validatePolicyPayload(req.body || {});
  if (validationError) return res.status(400).json({ message: validationError });

  const { grade_or_designation, request_type, is_eligible, max_amount, remarks, travel_class } = req.body;

  try {
    const pool = await connectDB();    const request = pool.request();
    request.input('grade_or_designation', sql.NVarChar, grade_or_designation);
    request.input('request_type', sql.VarChar, request_type);
    request.input('is_eligible', sql.Bit, is_eligible === undefined ? 1 : Boolean(is_eligible));
    request.input('max_amount', sql.Decimal(10, 2), max_amount || null);
    request.input('remarks', sql.NVarChar, remarks || null);
    request.input('travel_class', sql.NVarChar, travel_class || null);

    const result = await request.query(`
      INSERT INTO tbl_travel_policy (grade_or_designation, request_type, is_eligible, travel_class, max_amount, remarks)
      OUTPUT INSERTED.policy_id
      VALUES (@grade_or_designation, @request_type, @is_eligible, @travel_class, @max_amount, @remarks)
    `);

    return res.status(201).json({ message: 'Policy created.', policyId: result.recordset[0].policy_id });
  } catch (error) {
    if (error.number === 2627 || error.number === 2601) {
      return res.status(409).json({ message: 'A policy for this Grade + RequestType already exists.' });
    }
    console.error('Failed to create travel policy:', error);
    return res.status(500).json({ message: 'Server error while creating the policy.' });
  }
};

const updatePolicy = async (req, res) => {
  const { id } = req.params;
  const validationError = validatePolicyPayload(req.body || {});
  if (validationError) return res.status(400).json({ message: validationError });

  const { grade_or_designation, request_type, is_eligible, max_amount, remarks, is_active, travel_class } = req.body;

  try {
    const pool = await connectDB();    const request = pool.request();
    request.input('id', sql.Int, id);
    request.input('grade_or_designation', sql.NVarChar, grade_or_designation);
    request.input('request_type', sql.VarChar, request_type);
    request.input('is_eligible', sql.Bit, is_eligible === undefined ? 1 : Boolean(is_eligible));
    request.input('max_amount', sql.Decimal(10, 2), max_amount || null);
    request.input('remarks', sql.NVarChar, remarks || null);
    request.input('travel_class', sql.NVarChar, travel_class || null);
    request.input('is_active', sql.Bit, is_active === undefined ? 1 : Boolean(is_active));

    const result = await request.query(`
      UPDATE tbl_travel_policy
      SET grade_or_designation = @grade_or_designation, request_type = @request_type,
          is_eligible = @is_eligible, travel_class = @travel_class, max_amount = @max_amount, remarks = @remarks, is_active = @is_active
      OUTPUT INSERTED.policy_id
      WHERE policy_id = @id
    `);

    if (result.recordset.length === 0) return res.status(404).json({ message: 'Policy not found.' });
    return res.status(200).json({ message: 'Policy updated.' });
  } catch (error) {
    if (error.number === 2627 || error.number === 2601) {
      return res.status(409).json({ message: 'Another policy already exists for this Grade + RequestType.' });
    }
    console.error('Failed to update travel policy:', error);
    return res.status(500).json({ message: 'Server error while updating the policy.' });
  }
};

const deactivatePolicy = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();    const result = await pool.request().input('id', sql.Int, id).query(`
      UPDATE tbl_travel_policy SET is_active = 0
      OUTPUT INSERTED.policy_id
      WHERE policy_id = @id
    `);

    if (result.recordset.length === 0) return res.status(404).json({ message: 'Policy not found.' });
    return res.status(200).json({ message: 'Policy deactivated.' });
  } catch (error) {
    console.error('Failed to deactivate travel policy:', error);
    return res.status(500).json({ message: 'Server error while deactivating the policy.' });
  }
};

// ---- Excel upload -------------------------------------------------

const REQUEST_TYPE_ALIASES = {
  car: 'Car', cab: 'Car', taxi: 'Car',
  train: 'Train', rail: 'Train',
  flightdomestic: 'Flight-Domestic', domesticflight: 'Flight-Domestic', flight: 'Flight-Domestic', air: 'Flight-Domestic', airdomestic: 'Flight-Domestic',
  flightinternational: 'Flight-International', internationalflight: 'Flight-International', airinternational: 'Flight-International'
};

function normalizeRequestType(value) {
  return REQUEST_TYPE_ALIASES[normalizeHeader(value)] || null;
}

function summarize(report, rows, message) {
  return {
    message,
    totalRows: rows.length,
    successCount: report.filter((r) => r.status === 'success').length,
    errorCount: report.filter((r) => r.status === 'error').length,
    skippedCount: report.filter((r) => r.status === 'skipped').length,
    committed: true,
    results: report.sort((a, b) => a.row - b.row)
  };
}

/**
 * POST /api/admin/travel-policy/bulk-upload (MainAdmin)
 * Columns: Policy Grade, Request Type (Car / Train / Flight-Domestic /
 * Flight-International), Eligible (Y/N), Class of Travel, Max Amount,
 * Remarks. Upserts on Policy Grade + Request Type.
 */
const bulkUploadPolicies = async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'No file uploaded.' });

  let rows;
  try {
    rows = parseRowsFromBuffer(req.file.buffer, {
      requiredHeaders: [['PolicyGrade', 'Grade', 'GradeOrDesignation'], 'RequestType'],
      preferredSheets: ['Travel Policy']
    });
  } catch (error) {
    return res.status(400).json({ message: error.isHeaderError ? error.message : 'Could not parse the uploaded file. Is it a valid .csv/.xlsx?' });
  }
  if (rows.length === 0) return res.status(400).json({ message: 'The uploaded file has no data rows.' });

  const report = [];
  const validRows = [];
  const seen = new Set();

  rows.forEach((row, index) => {
    const rowNumber = row.__rowNumber || index + 2;
    const grade = getCell(row, ['PolicyGrade', 'Grade', 'GradeOrDesignation', 'Grade / Designation']);
    const requestTypeRaw = getCell(row, 'RequestType');
    const code = `${grade || '?'} / ${requestTypeRaw || '?'}`;
    if (!grade || !requestTypeRaw) {
      report.push({ row: rowNumber, code, status: 'error', message: `Missing: ${[!grade && 'Policy Grade', !requestTypeRaw && 'Request Type'].filter(Boolean).join(', ')}` });
      return;
    }
    const requestType = normalizeRequestType(requestTypeRaw);
    if (!requestType) {
      report.push({ row: rowNumber, code, status: 'error', message: `Request Type "${requestTypeRaw}" is not valid. Use one of: ${REQUEST_TYPES.join(', ')}` });
      return;
    }
    const eligibleRaw = getCell(row, ['Eligible', 'Eligible (Y/N)', 'IsEligible']);
    const eligible = parseYesNo(eligibleRaw, true);
    if (eligibleRaw && parseYesNo(eligibleRaw, null) === null) {
      report.push({ row: rowNumber, code, status: 'error', message: `Eligible must be Y or N (got "${eligibleRaw}").` });
      return;
    }
    const maxAmount = parseAmount(getCell(row, ['MaxAmount', 'Max Amount (Rs)']));
    if (Number.isNaN(maxAmount)) {
      report.push({ row: rowNumber, code, status: 'error', message: 'Max Amount must be a number (or blank for no cap).' });
      return;
    }
    const key = `${grade.toLowerCase()}|${requestType}`;
    if (seen.has(key)) {
      report.push({ row: rowNumber, code, status: 'error', message: 'Duplicate Policy Grade + Request Type in this file.' });
      return;
    }
    seen.add(key);
    validRows.push({
      rowNumber,
      code: `${grade} / ${requestType}`,
      grade,
      requestType,
      eligible,
      travelClass: getCell(row, ['ClassOfTravel', 'TravelClass', 'Class']) || null,
      maxAmount,
      remarks: getCell(row, 'Remarks') || null
    });
  });

  if (validRows.length === 0) {
    return res.status(400).json({ message: 'No valid rows to import.', totalRows: rows.length, successCount: 0, errorCount: report.length, committed: false, results: report.sort((a, b) => a.row - b.row) });
  }

  const pool = await connectDB();
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin();
    for (const r of validRows) {
      const request = new sql.Request(transaction);
      request.input('grade', sql.NVarChar, r.grade);
      request.input('requestType', sql.VarChar, r.requestType);
      request.input('eligible', sql.Bit, r.eligible ? 1 : 0);
      request.input('travelClass', sql.NVarChar, r.travelClass);
      request.input('maxAmount', sql.Decimal(10, 2), r.maxAmount);
      request.input('remarks', sql.NVarChar, r.remarks);
      // eslint-disable-next-line no-await-in-loop
      const result = await request.query(`
        UPDATE tbl_travel_policy
        SET is_eligible = @eligible, travel_class = @travelClass, max_amount = @maxAmount, remarks = @remarks, is_active = 1
        OUTPUT INSERTED.policy_id
        WHERE grade_or_designation = @grade AND request_type = @requestType;

        IF @@ROWCOUNT = 0
          INSERT INTO tbl_travel_policy (grade_or_designation, request_type, is_eligible, travel_class, max_amount, remarks)
          OUTPUT INSERTED.policy_id
          VALUES (@grade, @requestType, @eligible, @travelClass, @maxAmount, @remarks);
      `);
      const updated = (result.recordsets?.[0] || []).length > 0;
      report.push({ row: r.rowNumber, code: r.code, status: 'success', message: updated ? 'Updated.' : 'Created.' });
    }
    await transaction.commit();
    return res.status(200).json(summarize(report, rows, 'Travel policy upload complete.'));
  } catch (error) {
    await transaction.rollback();
    console.error('Travel policy bulk upload failed:', error);
    return res.status(500).json({ message: `Import failed: ${error.message}. No rows were saved.`, totalRows: rows.length, successCount: 0, errorCount: rows.length, committed: false, results: report.sort((a, b) => a.row - b.row) });
  }
};

// ---- Grade Mapping (Employee grade -> Policy grade) ----------------

/** GET /api/admin/travel-policy/grade-mapping -> { rows, employeeGrades } */
const listGradeMappings = async (req, res) => {
  try {
    const pool = await connectDB();
    const mappings = await pool.request().query(`
      SELECT m.mapping_id, m.employee_grade, m.policy_grade, m.remarks, m.is_active,
             (SELECT COUNT(*) FROM tbl_employees e WHERE e.grade = m.employee_grade AND e.is_active = 1) AS employee_count
      FROM tbl_grade_policy_mapping m
      ORDER BY m.employee_grade
    `);
    // Grades used in Employee Master that have no mapping yet.
    const unmapped = await pool.request().query(`
      SELECT e.grade, COUNT(*) AS employee_count
      FROM tbl_employees e
      WHERE e.is_active = 1 AND e.grade IS NOT NULL AND LTRIM(RTRIM(e.grade)) <> ''
        AND NOT EXISTS (SELECT 1 FROM tbl_grade_policy_mapping m WHERE m.employee_grade = e.grade AND m.is_active = 1)
      GROUP BY e.grade
      ORDER BY e.grade
    `);
    return res.status(200).json({ rows: mappings.recordset, unmappedGrades: unmapped.recordset });
  } catch (error) {
    console.error('Failed to list grade mappings:', error);
    return res.status(500).json({ message: 'Server error while listing grade mappings. Has database/scripts/021 been run?' });
  }
};

/** POST /api/admin/travel-policy/grade-mapping  { employee_grade, policy_grade, remarks } (upsert) */
const saveGradeMapping = async (req, res) => {
  const employeeGrade = String(req.body?.employee_grade || '').trim();
  const policyGrade = String(req.body?.policy_grade || '').trim();
  if (!employeeGrade || !policyGrade) return res.status(400).json({ message: 'Employee Grade and Policy Grade are both required.' });

  try {
    const pool = await connectDB();
    await pool.request()
      .input('employeeGrade', sql.NVarChar, employeeGrade)
      .input('policyGrade', sql.NVarChar, policyGrade)
      .input('remarks', sql.NVarChar, req.body?.remarks || null)
      .query(`
        UPDATE tbl_grade_policy_mapping SET policy_grade = @policyGrade, remarks = @remarks, is_active = 1
        WHERE employee_grade = @employeeGrade;
        IF @@ROWCOUNT = 0
          INSERT INTO tbl_grade_policy_mapping (employee_grade, policy_grade, remarks) VALUES (@employeeGrade, @policyGrade, @remarks);
      `);
    return res.status(200).json({ message: 'Grade mapping saved.' });
  } catch (error) {
    console.error('Failed to save grade mapping:', error);
    return res.status(500).json({ message: 'Server error while saving grade mapping.' });
  }
};

/** DELETE /api/admin/travel-policy/grade-mapping/:id */
const deleteGradeMapping = async (req, res) => {
  try {
    const pool = await connectDB();
    const result = await pool.request().input('id', sql.Int, req.params.id)
      .query('DELETE FROM tbl_grade_policy_mapping OUTPUT DELETED.mapping_id WHERE mapping_id = @id');
    if (result.recordset.length === 0) return res.status(404).json({ message: 'Mapping not found.' });
    return res.status(200).json({ message: 'Grade mapping deleted.' });
  } catch (error) {
    console.error('Failed to delete grade mapping:', error);
    return res.status(500).json({ message: 'Server error while deleting grade mapping.' });
  }
};

/**
 * POST /api/admin/travel-policy/grade-mapping/bulk-upload
 * Columns: Employee Grade, Policy Grade, Remarks. A row with a blank
 * Policy Grade is skipped (not an error), so the template can list
 * every grade and be filled in gradually.
 */
const bulkUploadGradeMappings = async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'No file uploaded.' });

  let rows;
  try {
    rows = parseRowsFromBuffer(req.file.buffer, {
      requiredHeaders: ['EmployeeGrade', 'PolicyGrade'],
      preferredSheets: ['Grade Mapping']
    });
  } catch (error) {
    return res.status(400).json({ message: error.isHeaderError ? error.message : 'Could not parse the uploaded file. Is it a valid .csv/.xlsx?' });
  }
  if (rows.length === 0) return res.status(400).json({ message: 'The uploaded file has no data rows.' });

  const pool = await connectDB();
  const knownPolicyGrades = new Set((await pool.request().query(`
    SELECT grade_or_designation AS g FROM tbl_travel_policy WHERE is_active = 1
    UNION SELECT grade_or_designation FROM tbl_hotel_budget_policy WHERE is_active = 1
  `)).recordset.map((r) => String(r.g).trim().toLowerCase()));

  const report = [];
  const validRows = [];
  const seen = new Set();
  rows.forEach((row, index) => {
    const rowNumber = row.__rowNumber || index + 2;
    const employeeGrade = String(getCell(row, 'EmployeeGrade') || '').trim();
    const policyGrade = String(getCell(row, 'PolicyGrade') || '').trim();
    if (!employeeGrade) {
      report.push({ row: rowNumber, code: null, status: 'error', message: 'Missing: Employee Grade' });
      return;
    }
    if (!policyGrade) {
      report.push({ row: rowNumber, code: employeeGrade, status: 'skipped', message: 'Skipped — Policy Grade is blank.' });
      return;
    }
    if (seen.has(employeeGrade.toLowerCase())) {
      report.push({ row: rowNumber, code: employeeGrade, status: 'error', message: 'Duplicate Employee Grade in this file.' });
      return;
    }
    seen.add(employeeGrade.toLowerCase());
    validRows.push({ rowNumber, employeeGrade, policyGrade, remarks: getCell(row, 'Remarks') || null });
  });

  if (validRows.length === 0) {
    return res.status(400).json({ message: 'No rows to import (every row is blank or has an error).', totalRows: rows.length, successCount: 0, errorCount: report.filter((r) => r.status === 'error').length, committed: false, results: report.sort((a, b) => a.row - b.row) });
  }

  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin();
    for (const r of validRows) {
      // eslint-disable-next-line no-await-in-loop
      const result = await new sql.Request(transaction)
        .input('employeeGrade', sql.NVarChar, r.employeeGrade)
        .input('policyGrade', sql.NVarChar, r.policyGrade)
        .input('remarks', sql.NVarChar, r.remarks)
        .query(`
          UPDATE tbl_grade_policy_mapping SET policy_grade = @policyGrade, remarks = @remarks, is_active = 1
          OUTPUT INSERTED.mapping_id
          WHERE employee_grade = @employeeGrade;
          IF @@ROWCOUNT = 0
            INSERT INTO tbl_grade_policy_mapping (employee_grade, policy_grade, remarks)
            OUTPUT INSERTED.mapping_id
            VALUES (@employeeGrade, @policyGrade, @remarks);
        `);
      const updated = (result.recordsets?.[0] || []).length > 0;
      const warning = knownPolicyGrades.has(r.policyGrade.toLowerCase())
        ? ''
        : ` Warning: no Travel/Hotel Policy row uses "${r.policyGrade}" yet.`;
      report.push({ row: r.rowNumber, code: r.employeeGrade, status: 'success', message: `${updated ? 'Updated' : 'Created'}: ${r.employeeGrade} → ${r.policyGrade}.${warning}` });
    }
    await transaction.commit();
    return res.status(200).json(summarize(report, rows, 'Grade mapping upload complete.'));
  } catch (error) {
    await transaction.rollback();
    console.error('Grade mapping bulk upload failed:', error);
    return res.status(500).json({ message: `Import failed: ${error.message}. No rows were saved.`, totalRows: rows.length, successCount: 0, errorCount: rows.length, committed: false, results: report.sort((a, b) => a.row - b.row) });
  }
};

module.exports = {
  REQUEST_TYPES,
  listPolicies,
  createPolicy,
  updatePolicy,
  deactivatePolicy,
  bulkUploadPolicies,
  listGradeMappings,
  saveGradeMapping,
  deleteGradeMapping,
  bulkUploadGradeMappings
};

