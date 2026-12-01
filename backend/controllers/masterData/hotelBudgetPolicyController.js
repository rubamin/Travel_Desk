const { sql, connectDB } = require('../../config/db');
const { columnFilterSql } = require('../../utils/columnFilters');
const { parsePagination, buildPaginatedResponse, hasListFilters } = require('../../utils/pagination');
const { parseRowsFromBuffer, getCell, parseYesNo, parseAmount } = require('../../utils/spreadsheet');
const { normalizeCityClass } = require('../../utils/cityClass');

/**
 * Hotel Budget Policy = Annexure-HRM/23/5-A "Reimbursement Entitlement".
 * One row per Policy Grade + City Class ('A' / 'B'):
 *   max_hotel_amount     daily entitlement WITH overnight stay
 *   no_overnight_amount  daily entitlement WHERE NO overnight stay
 *   journey_allowance    journey allowance
 *   at_actuals           1 = reimbursed at actuals (amounts ignored)
 */
const REQUIRED_FIELDS = ['grade_or_designation', 'city_tier'];

const SELECT_COLUMNS = `
  policy_id, grade_or_designation, city_tier, max_hotel_amount, no_overnight_amount,
  journey_allowance, at_actuals, remarks, is_active
`;

// Column filters of the Hotel Budget Policy table (utils/columnFilters.js).
const HOTEL_FILTER_COLUMNS = {
  grade: 'grade_or_designation',
  city_class: { sql: 'city_tier', exact: true },
  with_overnight: 'max_hotel_amount',
  without_overnight: 'no_overnight_amount',
  journey_allowance: 'journey_allowance',
  remarks: 'remarks',
  status: { sql: "CASE WHEN is_active = 0 THEN 'Inactive' ELSE 'Active' END", exact: true }
};

const listPolicies = async (req, res) => {
  try {
    const pool = await connectDB();
    const { page, pageSize, offset } = parsePagination(req.query);

    const countRequest = pool.request();
    const countFilters = columnFilterSql(countRequest, req.query, HOTEL_FILTER_COLUMNS);
    const countResult = await countRequest.query(`SELECT COUNT(*) AS totalCount FROM tbl_hotel_budget_policy WHERE 1 = 1${countFilters}`);
    // Footer "filtered from N total": only counted when a search / column filter is set.
    const unfilteredCount = hasListFilters(req.query, HOTEL_FILTER_COLUMNS, [])
      ? (await pool.request().query('SELECT COUNT(*) AS totalCount FROM tbl_hotel_budget_policy')).recordset[0].totalCount
      : countResult.recordset[0].totalCount;

    const listRequest = pool.request();
    listRequest.input('offset', sql.Int, offset);
    listRequest.input('pageSize', sql.Int, pageSize);
    const listFilters = columnFilterSql(listRequest, req.query, HOTEL_FILTER_COLUMNS);
    const listResult = await listRequest.query(`
      SELECT ${SELECT_COLUMNS}
      FROM tbl_hotel_budget_policy
      WHERE 1 = 1${listFilters}
      ORDER BY grade_or_designation, city_tier, policy_id
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `);

    return res.status(200).json(
      buildPaginatedResponse({ page, pageSize, totalCount: countResult.recordset[0].totalCount, unfilteredCount, rows: listResult.recordset })
    );
  } catch (error) {
    console.error('Failed to list hotel budget policies:', error);
    return res.status(500).json({ message: 'Server error while listing hotel budget policies.' });
  }
};

/** Normalizes + validates a manual-form or Excel payload. */
function normalizePolicy(body) {
  const missing = REQUIRED_FIELDS.filter((f) => body[f] === undefined || body[f] === null || String(body[f]).trim() === '');
  if (missing.length > 0) return { error: `Missing required field(s): ${missing.join(', ')}` };

  const atActuals = Boolean(body.at_actuals === true || body.at_actuals === 1 || body.at_actuals === '1' || parseYesNo(body.at_actuals, false));
  const amounts = {};
  for (const key of ['max_hotel_amount', 'no_overnight_amount', 'journey_allowance']) {
    const value = typeof body[key] === 'number' ? body[key] : parseAmount(body[key]);
    if (Number.isNaN(value)) return { error: `${key} must be a number.` };
    if (value !== null && value < 0) return { error: `${key} cannot be negative.` };
    amounts[key] = value;
  }
  if (!atActuals && amounts.max_hotel_amount === null) {
    return { error: 'Enter the With Overnight Stay amount, or mark the row "At Actuals".' };
  }

  return {
    value: {
      grade_or_designation: String(body.grade_or_designation).trim(),
      city_tier: normalizeCityClass(body.city_tier),
      max_hotel_amount: amounts.max_hotel_amount ?? 0,
      no_overnight_amount: amounts.no_overnight_amount,
      journey_allowance: amounts.journey_allowance,
      at_actuals: atActuals,
      remarks: body.remarks ? String(body.remarks).trim() : null
    }
  };
}

function bindPolicy(request, p) {
  request.input('grade_or_designation', sql.NVarChar, p.grade_or_designation);
  request.input('city_tier', sql.NVarChar, p.city_tier);
  request.input('max_hotel_amount', sql.Decimal(10, 2), p.max_hotel_amount);
  request.input('no_overnight_amount', sql.Decimal(10, 2), p.no_overnight_amount);
  request.input('journey_allowance', sql.Decimal(10, 2), p.journey_allowance);
  request.input('at_actuals', sql.Bit, p.at_actuals ? 1 : 0);
  request.input('remarks', sql.NVarChar, p.remarks);
}

const createPolicy = async (req, res) => {
  const { error, value } = normalizePolicy(req.body || {});
  if (error) return res.status(400).json({ message: error });

  try {
    const pool = await connectDB();
    const request = pool.request();
    bindPolicy(request, value);
    const result = await request.query(`
      INSERT INTO tbl_hotel_budget_policy (grade_or_designation, city_tier, max_hotel_amount, no_overnight_amount, journey_allowance, at_actuals, remarks)
      OUTPUT INSERTED.policy_id
      VALUES (@grade_or_designation, @city_tier, @max_hotel_amount, @no_overnight_amount, @journey_allowance, @at_actuals, @remarks)
    `);
    return res.status(201).json({ message: 'Policy created.', policyId: result.recordset[0].policy_id });
  } catch (err) {
    console.error('Failed to create hotel budget policy:', err);
    return res.status(500).json({ message: 'Server error while creating policy.' });
  }
};

const updatePolicy = async (req, res) => {
  const { id } = req.params;
  const { error, value } = normalizePolicy(req.body || {});
  if (error) return res.status(400).json({ message: error });

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('id', sql.Int, id);
    bindPolicy(request, value);
    request.input('is_active', sql.Bit, req.body.is_active === undefined ? 1 : Boolean(req.body.is_active));
    const result = await request.query(`
      UPDATE tbl_hotel_budget_policy
      SET grade_or_designation = @grade_or_designation, city_tier = @city_tier,
          max_hotel_amount = @max_hotel_amount, no_overnight_amount = @no_overnight_amount,
          journey_allowance = @journey_allowance, at_actuals = @at_actuals,
          remarks = @remarks, is_active = @is_active
      OUTPUT INSERTED.policy_id
      WHERE policy_id = @id
    `);
    if (result.recordset.length === 0) return res.status(404).json({ message: 'Policy not found.' });
    return res.status(200).json({ message: 'Policy updated.' });
  } catch (err) {
    console.error('Failed to update hotel budget policy:', err);
    return res.status(500).json({ message: 'Server error while updating policy.' });
  }
};

const deactivatePolicy = async (req, res) => {
  const { id } = req.params;
  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('id', sql.Int, id);
    const result = await request.query(`
      UPDATE tbl_hotel_budget_policy SET is_active = 0
      OUTPUT INSERTED.policy_id
      WHERE policy_id = @id
    `);
    if (result.recordset.length === 0) return res.status(404).json({ message: 'Policy not found.' });
    return res.status(200).json({ message: 'Policy deactivated.' });
  } catch (error) {
    console.error('Failed to deactivate hotel budget policy:', error);
    return res.status(500).json({ message: 'Server error while deactivating policy.' });
  }
};

/**
 * POST /api/admin/hotel-budget-policy/bulk-upload (MainAdmin)
 * Columns: Policy Grade, City Class, With Overnight Stay, Without
 * Overnight Stay, Journey Allowance, At Actuals (Y/N), Remarks.
 * Upserts on Policy Grade + City Class (an existing row is updated and
 * re-activated).
 */
const bulkUploadPolicies = async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'No file uploaded.' });

  let rows;
  try {
    rows = parseRowsFromBuffer(req.file.buffer, {
      requiredHeaders: [['PolicyGrade', 'Grade', 'GradeOrDesignation'], ['CityClass', 'CityTier']],
      preferredSheets: ['Hotel Policy', 'Hotel Budget Policy Upload']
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
    const raw = {
      grade_or_designation: getCell(row, ['PolicyGrade', 'Grade', 'GradeOrDesignation', 'Grade / Designation']),
      city_tier: getCell(row, ['CityClass', 'CityTier']),
      max_hotel_amount: getCell(row, ['WithOvernightStay', 'With Overnight Stay (Rs per day)', 'MaxHotelAmount']),
      no_overnight_amount: getCell(row, ['WithoutOvernightStay', 'Without Overnight Stay (Rs per day)', 'NoOvernightStay']),
      journey_allowance: getCell(row, ['JourneyAllowance', 'Journey Allowance (Rs)']),
      at_actuals: getCell(row, ['AtActuals', 'At Actuals (Y/N)']),
      remarks: getCell(row, 'Remarks')
    };
    const code = `${raw.grade_or_designation || '?'} / ${raw.city_tier || '?'}`;
    const { error, value } = normalizePolicy(raw);
    if (error) {
      report.push({ row: rowNumber, code, status: 'error', message: error });
      return;
    }
    const key = `${value.grade_or_designation.toLowerCase()}|${value.city_tier.toLowerCase()}`;
    if (seen.has(key)) {
      report.push({ row: rowNumber, code, status: 'error', message: 'Duplicate Policy Grade + City Class in this file.' });
      return;
    }
    seen.add(key);
    validRows.push({ rowNumber, code, value });
  });

  if (validRows.length === 0) {
    return res.status(400).json({ message: 'No valid rows to import.', totalRows: rows.length, successCount: 0, errorCount: report.length, committed: false, results: report.sort((a, b) => a.row - b.row) });
  }

  const pool = await connectDB();
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin();
    for (const { rowNumber, code, value } of validRows) {
      const request = new sql.Request(transaction);
      bindPolicy(request, value);
      // eslint-disable-next-line no-await-in-loop
      const result = await request.query(`
        UPDATE tbl_hotel_budget_policy
        SET max_hotel_amount = @max_hotel_amount, no_overnight_amount = @no_overnight_amount,
            journey_allowance = @journey_allowance, at_actuals = @at_actuals,
            remarks = @remarks, is_active = 1
        OUTPUT INSERTED.policy_id
        WHERE grade_or_designation = @grade_or_designation AND city_tier = @city_tier;

        IF @@ROWCOUNT = 0
          INSERT INTO tbl_hotel_budget_policy (grade_or_designation, city_tier, max_hotel_amount, no_overnight_amount, journey_allowance, at_actuals, remarks)
          OUTPUT INSERTED.policy_id
          VALUES (@grade_or_designation, @city_tier, @max_hotel_amount, @no_overnight_amount, @journey_allowance, @at_actuals, @remarks);
      `);
      const updated = (result.recordsets?.[0] || []).length > 0;
      report.push({ row: rowNumber, code, status: 'success', message: updated ? 'Updated.' : 'Created.' });
    }
    await transaction.commit();
    return res.status(200).json({
      message: 'Hotel policy upload complete.',
      totalRows: rows.length,
      successCount: report.filter((r) => r.status === 'success').length,
      errorCount: report.filter((r) => r.status === 'error').length,
      committed: true,
      results: report.sort((a, b) => a.row - b.row)
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Hotel policy bulk upload failed:', error);
    return res.status(500).json({ message: `Import failed: ${error.message}. No rows were saved.`, totalRows: rows.length, successCount: 0, errorCount: rows.length, committed: false, results: report.sort((a, b) => a.row - b.row) });
  }
};

module.exports = { listPolicies, createPolicy, updatePolicy, deactivatePolicy, bulkUploadPolicies };
