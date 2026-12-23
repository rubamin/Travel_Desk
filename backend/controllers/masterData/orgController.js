const { sql, connectDB } = require('../../config/db');
const { columnFilterSql } = require('../../utils/columnFilters');
const { normalizeProfitCenter } = require('../../utils/profitCenter');
const { parsePagination, buildPaginatedResponse, hasListFilters } = require('../../utils/pagination');
const { parseRowsFromBuffer, getCell } = require('../../utils/spreadsheet');

const REQUIRED_FIELDS = ['company_code', 'company_name', 'profit_center', 'plant_location', 'department', 'business_unit'];

// Column filters of the Org Master table (utils/columnFilters.js).
const ORG_FILTER_COLUMNS = {
  company_code: 'company_code',
  company_name: 'company_name',
  profit_center: 'profit_center',
  profit_center_name: 'profit_center_name',
  plant_location: 'plant_location',
  department: 'department',
  business_unit: 'business_unit',
  division: 'division'
};

const listOrgs = async (req, res) => {
  try {
    const pool = await connectDB();    const { page, pageSize, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const searchLike = `%${search}%`;

    const countRequest = pool.request();
    countRequest.input('searchLike', sql.NVarChar, searchLike);
    const countFilters = columnFilterSql(countRequest, req.query, ORG_FILTER_COLUMNS);
    const countResult = await countRequest.query(`
      SELECT COUNT(*) AS totalCount FROM tbl_organization
      WHERE (@searchLike = '%%' OR company_code LIKE @searchLike OR company_name LIKE @searchLike OR profit_center LIKE @searchLike OR profit_center_name LIKE @searchLike OR department LIKE @searchLike OR plant_location LIKE @searchLike)${countFilters}
    `);
    // Footer "filtered from N total": only counted when a search / column filter is set.
    const unfilteredCount = hasListFilters(req.query, ORG_FILTER_COLUMNS, ['search'])
      ? (await pool.request().query('SELECT COUNT(*) AS totalCount FROM tbl_organization')).recordset[0].totalCount
      : countResult.recordset[0].totalCount;

    const listRequest = pool.request();
    listRequest.input('searchLike', sql.NVarChar, searchLike);
    listRequest.input('offset', sql.Int, offset);
    listRequest.input('pageSize', sql.Int, pageSize);
    const listFilters = columnFilterSql(listRequest, req.query, ORG_FILTER_COLUMNS);
    const listResult = await listRequest.query(`
      SELECT id, company_code, company_name, profit_center, profit_center_name, plant_location, department, business_unit, division
      FROM tbl_organization
      WHERE (@searchLike = '%%' OR company_code LIKE @searchLike OR company_name LIKE @searchLike OR profit_center LIKE @searchLike OR profit_center_name LIKE @searchLike OR department LIKE @searchLike OR plant_location LIKE @searchLike)${listFilters}
      ORDER BY id
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `);

    return res.status(200).json(
      buildPaginatedResponse({ page, pageSize, totalCount: countResult.recordset[0].totalCount, unfilteredCount, rows: listResult.recordset })
    );
  } catch (error) {
    console.error('Failed to list org master rows:', error);
    return res.status(500).json({ message: 'Server error while listing organizations.' });
  }
};

/** Profit Center Name as typed (null when blank). */
const cleanPcName = (value) => {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  return text ? text.slice(0, 150) : null;
};

// One name per profit center: a name typed on one Org Master row is copied
// to every row of that profit center; a row saved without a name keeps the
// name the profit center already has.
const SYNC_PC_NAME_SQL = `
  IF @profit_center_name IS NOT NULL
    UPDATE tbl_organization SET profit_center_name = @profit_center_name
    WHERE LTRIM(RTRIM(profit_center)) = @profit_center AND ISNULL(profit_center_name, '') <> @profit_center_name;
`;
const EXISTING_PC_NAME_SQL = `COALESCE(@profit_center_name,
  (SELECT MAX(o2.profit_center_name) FROM tbl_organization o2 WHERE LTRIM(RTRIM(o2.profit_center)) = @profit_center))`;

function validateOrgPayload(body) {
  const missing = REQUIRED_FIELDS.filter((f) => !body[f]);
  return missing.length > 0 ? `Missing required field(s): ${missing.join(', ')}` : null;
}

const createOrg = async (req, res) => {
  const validationError = validateOrgPayload(req.body || {});
  if (validationError) return res.status(400).json({ message: validationError });

  const { company_code, company_name, plant_location, department, business_unit, division } = req.body;
  // Profit Center is stored as its first 4 digits only.
  const profit_center = normalizeProfitCenter(req.body.profit_center);

  try {
    const pool = await connectDB();    const request = pool.request();
    request.input('company_code', sql.VarChar, company_code);
    request.input('company_name', sql.NVarChar, company_name);
    request.input('profit_center', sql.NVarChar, profit_center);
    request.input('plant_location', sql.NVarChar, plant_location);
    request.input('department', sql.NVarChar, department);
    request.input('business_unit', sql.NVarChar, business_unit);
    request.input('division', sql.NVarChar, division || null);
    request.input('profit_center_name', sql.NVarChar, cleanPcName(req.body.profit_center_name));

    const result = await request.query(`
      INSERT INTO tbl_organization (company_code, company_name, profit_center, profit_center_name, plant_location, department, business_unit, division)
      OUTPUT INSERTED.id
      VALUES (@company_code, @company_name, @profit_center, ${EXISTING_PC_NAME_SQL}, @plant_location, @department, @business_unit, @division);
      ${SYNC_PC_NAME_SQL}
    `);

    return res.status(201).json({ message: 'Organization created.', id: result.recordset[0].id });
  } catch (error) {
    console.error('Failed to create org master row:', error);
    return res.status(500).json({ message: 'Server error while creating organization.' });
  }
};

const updateOrg = async (req, res) => {
  const { id } = req.params;
  const validationError = validateOrgPayload(req.body || {});
  if (validationError) return res.status(400).json({ message: validationError });

  const { company_code, company_name, plant_location, department, business_unit, division } = req.body;
  // Profit Center is stored as its first 4 digits only.
  const profit_center = normalizeProfitCenter(req.body.profit_center);

  try {
    const pool = await connectDB();    const request = pool.request();
    request.input('id', sql.Int, id);
    request.input('company_code', sql.VarChar, company_code);
    request.input('company_name', sql.NVarChar, company_name);
    request.input('profit_center', sql.NVarChar, profit_center);
    request.input('plant_location', sql.NVarChar, plant_location);
    request.input('department', sql.NVarChar, department);
    request.input('business_unit', sql.NVarChar, business_unit);
    request.input('division', sql.NVarChar, division || null);
    request.input('profit_center_name', sql.NVarChar, cleanPcName(req.body.profit_center_name));

    const result = await request.query(`
      UPDATE tbl_organization
      SET company_code = @company_code, company_name = @company_name, profit_center = @profit_center,
          profit_center_name = ${EXISTING_PC_NAME_SQL},
          plant_location = @plant_location, department = @department, business_unit = @business_unit, division = @division
      OUTPUT INSERTED.id
      WHERE id = @id;
      ${SYNC_PC_NAME_SQL}
    `);

    if (result.recordset.length === 0) return res.status(404).json({ message: 'Organization not found.' });
    return res.status(200).json({ message: 'Organization updated.' });
  } catch (error) {
    console.error('Failed to update org master row:', error);
    return res.status(500).json({ message: 'Server error while updating organization.' });
  }
};

// tbl_organization has no is_active column (it's low-churn reference
// data, not something a user record depends on the way Employee/Vendor
// do) — deletion here is a real DELETE, guarded by the FK on
// tbl_employees/tbl_travel_requests if it's actually in use.
const deleteOrg = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();    const request = pool.request();
    request.input('id', sql.Int, id);
    const result = await request.query(`
      DELETE FROM tbl_organization
      OUTPUT DELETED.id
      WHERE id = @id
    `);

    if (result.recordset.length === 0) return res.status(404).json({ message: 'Organization not found.' });
    return res.status(200).json({ message: 'Organization deleted.' });
  } catch (error) {
    console.error('Failed to delete org master row:', error);
    return res.status(500).json({ message: 'Server error while deleting organization.' });
  }
};

/**
 * POST /api/admin/org/bulk-upload  (MainAdmin)
 * Columns: Company Code, Company Name, Business Unit, Division,
 * Plant / Location, Department, Profit Center, Profit Center Name (optional;
 * also read from a 'Profit Center Text' column).
 * A row is matched to an existing Org Master row on
 * Company Code + Profit Center + Plant/Location + Department; a match is
 * updated (company name / BU / division), anything else is inserted.
 * Rows with errors are reported and skipped; the rest are saved in one
 * transaction.
 */
const bulkUploadOrgs = async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'No file uploaded.' });

  let rows;
  try {
    rows = parseRowsFromBuffer(req.file.buffer, {
      requiredHeaders: ['CompanyCode', 'ProfitCenter', ['PlantLocation', 'Plant / Location', 'Location']],
      preferredSheets: ['Org Master', 'Organization Master']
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
    const data = {
      company_code: getCell(row, ['CompanyCode', 'LE Code']),
      company_name: getCell(row, ['CompanyName', 'LE Text', 'Company']),
      business_unit: getCell(row, ['BusinessUnit', 'BU', 'BU Text']),
      division: getCell(row, ['Division', 'Division Text']),
      plant_location: getCell(row, ['PlantLocation', 'Plant / Location', 'Location', 'PA-PSA']),
      department: getCell(row, ['Department', 'Dept']),
      profit_center: normalizeProfitCenter(getCell(row, ['ProfitCenter', 'Cost Centre', 'Cost Center'])),
      profit_center_name: cleanPcName(getCell(row, ['ProfitCenterName', 'Profit Center Name', 'Profit Center Text', 'ProfitCenterText']))
    };
    const missing = [
      ['company_code', 'Company Code'], ['company_name', 'Company Name'], ['business_unit', 'Business Unit'],
      ['plant_location', 'Plant / Location'], ['department', 'Department'], ['profit_center', 'Profit Center']
    ].filter(([k]) => !data[k]).map(([, label]) => label);

    if (missing.length) {
      report.push({ row: rowNumber, code: data.profit_center || null, status: 'error', message: `Missing: ${missing.join(', ')}` });
      return;
    }
    const tooLong = [['profit_center', 100], ['plant_location', 100], ['department', 100], ['business_unit', 100], ['company_code', 50], ['company_name', 150], ['division', 150]]
      .filter(([k, max]) => String(data[k] || '').length > max).map(([k, max]) => `${k} (max ${max} characters)`);
    if (tooLong.length) {
      report.push({ row: rowNumber, code: data.profit_center, status: 'error', message: `Too long: ${tooLong.join(', ')}` });
      return;
    }
    const key = [data.company_code, data.profit_center, data.plant_location, data.department].map((v) => String(v).toLowerCase()).join('|');
    if (seen.has(key)) {
      report.push({ row: rowNumber, code: data.profit_center, status: 'error', message: 'Duplicate row (same Company + Profit Center + Location + Department) in this file.' });
      return;
    }
    seen.add(key);
    validRows.push({ rowNumber, data });
  });

  if (validRows.length === 0) {
    return res.status(400).json({ message: 'No valid rows to import.', totalRows: rows.length, successCount: 0, errorCount: report.length, committed: false, results: report.sort((a, b) => a.row - b.row) });
  }

  const pool = await connectDB();
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin();
    for (const { rowNumber, data } of validRows) {
      const request = new sql.Request(transaction);
      Object.entries(data).forEach(([k, v]) => request.input(k, k === 'company_code' ? sql.VarChar : sql.NVarChar, v || null));
      // eslint-disable-next-line no-await-in-loop
      const result = await request.query(`
        UPDATE tbl_organization
        SET company_name = @company_name, business_unit = @business_unit, division = @division,
            profit_center_name = ${EXISTING_PC_NAME_SQL}
        OUTPUT INSERTED.id
        WHERE company_code = @company_code AND LTRIM(RTRIM(profit_center)) = @profit_center
          AND plant_location = @plant_location AND department = @department;

        IF @@ROWCOUNT = 0
          INSERT INTO tbl_organization (company_code, company_name, profit_center, profit_center_name, plant_location, department, business_unit, division)
          OUTPUT INSERTED.id
          VALUES (@company_code, @company_name, @profit_center, ${EXISTING_PC_NAME_SQL}, @plant_location, @department, @business_unit, @division);
        ${SYNC_PC_NAME_SQL}
      `);
      const updated = (result.recordsets?.[0] || []).length > 0;
      report.push({ row: rowNumber, code: data.profit_center, status: 'success', message: updated ? 'Updated.' : 'Created.' });
    }
    await transaction.commit();
    return res.status(200).json({
      message: 'Org Master upload complete.',
      totalRows: rows.length,
      successCount: report.filter((r) => r.status === 'success').length,
      errorCount: report.filter((r) => r.status === 'error').length,
      committed: true,
      results: report.sort((a, b) => a.row - b.row)
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Org Master bulk upload failed:', error);
    return res.status(500).json({ message: `Import failed: ${error.message}. No rows were saved.`, totalRows: rows.length, successCount: 0, errorCount: rows.length, committed: false, results: report.sort((a, b) => a.row - b.row) });
  }
};

module.exports = { listOrgs, createOrg, updateOrg, deleteOrg, bulkUploadOrgs };

