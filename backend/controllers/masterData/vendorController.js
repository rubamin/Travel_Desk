const { sql, connectDB } = require('../../config/db');
const { columnFilterSql } = require('../../utils/columnFilters');
const { parsePagination, buildPaginatedResponse, hasListFilters } = require('../../utils/pagination');
const { parseRowsFromBuffer, getCell } = require('../../utils/spreadsheet');
const { parseVendorTypes, serializeVendorTypes, ALLOWED_VENDOR_TYPES } = require('../../utils/vendorTypes');
const { normalizeMobile } = require('../../utils/phone');

const REQUIRED_FIELDS = ['vendor_code', 'vendor_name', 'email_id', 'mobile_number'];

/**
 * GET /api/admin/vendors
 */
// Column filters of the Vendor Master table (utils/columnFilters.js).
const VENDOR_FILTER_COLUMNS = {
  code: 'vendor_code',
  name: 'vendor_name',
  type: 'vendor_type',
  contact: 'contact_person',
  email: 'email_id',
  mobile: 'mobile_number',
  status: { sql: "CASE WHEN is_active = 1 THEN 'Active' ELSE 'Inactive' END", exact: true }
};

const listVendors = async (req, res) => {
  try {
    const pool = await connectDB();    const { page, pageSize, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const searchLike = `%${search}%`;

    const countRequest = pool.request();
    countRequest.input('searchLike', sql.NVarChar, searchLike);
    const countFilters = columnFilterSql(countRequest, req.query, VENDOR_FILTER_COLUMNS);
    const countResult = await countRequest.query(`
      SELECT COUNT(*) AS totalCount
      FROM tbl_vendors
      WHERE (@searchLike = '%%' OR vendor_code LIKE @searchLike OR vendor_name LIKE @searchLike OR email_id LIKE @searchLike)${countFilters}
    `);
    // Footer "filtered from N total": only counted when a search / column filter is set.
    const unfilteredCount = hasListFilters(req.query, VENDOR_FILTER_COLUMNS, ['search'])
      ? (await pool.request().query('SELECT COUNT(*) AS totalCount FROM tbl_vendors')).recordset[0].totalCount
      : countResult.recordset[0].totalCount;

    const listRequest = pool.request();
    listRequest.input('searchLike', sql.NVarChar, searchLike);
    listRequest.input('offset', sql.Int, offset);
    listRequest.input('pageSize', sql.Int, pageSize);
    const listFilters = columnFilterSql(listRequest, req.query, VENDOR_FILTER_COLUMNS);
    const listResult = await listRequest.query(`
      SELECT id, vendor_code, vendor_name, vendor_type, contact_person, email_id, mobile_number,
             is_active, active_start_date, active_end_date
      FROM tbl_vendors
      WHERE (@searchLike = '%%' OR vendor_code LIKE @searchLike OR vendor_name LIKE @searchLike OR email_id LIKE @searchLike)${listFilters}
      ORDER BY id
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `);

    return res.status(200).json(
      buildPaginatedResponse({
        page,
        pageSize,
        totalCount: countResult.recordset[0].totalCount,
        unfilteredCount,
        rows: listResult.recordset.map((v) => ({ ...v, vendor_type_list: v.vendor_type ? v.vendor_type.split(',') : [] }))
      })
    );
  } catch (error) {
    console.error('Failed to list vendors:', error);
    return res.status(500).json({ message: 'Server error while listing vendors.' });
  }
};

function validateVendorPayload(body) {
  const missing = REQUIRED_FIELDS.filter((field) => !body[field]);
  if (missing.length > 0) {
    return `Missing required field(s): ${missing.join(', ')}`;
  }
  try {
    parseVendorTypes(body.vendor_type);
  } catch (error) {
    return error.message;
  }
  const mobile = normalizeMobile(body.mobile_number, 'Mobile');
  if (mobile.error) return mobile.error;
  // Normalised in place (+91 / 0 prefix, spaces, dashes removed) so the
  // INSERT/UPDATE below always stores exactly 10 digits.
  body.mobile_number = mobile.value;
  return null;
}

/**
 * POST /api/admin/vendors
 */
const createVendor = async (req, res) => {
  const validationError = validateVendorPayload(req.body || {});
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }

  const { vendor_code, vendor_name, contact_person, email_id, mobile_number, active_start_date, active_end_date } = req.body;
  const vendorTypeCsv = serializeVendorTypes(parseVendorTypes(req.body.vendor_type));

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('vendor_code', sql.VarChar, vendor_code);
    request.input('vendor_name', sql.NVarChar, vendor_name);
    request.input('vendor_type', sql.VarChar, vendorTypeCsv);
    request.input('contact_person', sql.NVarChar, contact_person || null);
    request.input('email_id', sql.NVarChar, email_id);
    request.input('mobile_number', sql.VarChar, mobile_number);
    request.input('active_start_date', sql.Date, active_start_date || null);
    request.input('active_end_date', sql.Date, active_end_date || null);

    const result = await request.query(`
      INSERT INTO tbl_vendors (vendor_code, vendor_name, vendor_type, contact_person, email_id, mobile_number, active_start_date, active_end_date)
      OUTPUT INSERTED.id
      VALUES (@vendor_code, @vendor_name, @vendor_type, @contact_person, @email_id, @mobile_number, @active_start_date, @active_end_date)
    `);

    return res.status(201).json({ message: 'Vendor created.', id: result.recordset[0].id });
  } catch (error) {
    if (error.number === 2627 || error.number === 2601) {
      return res.status(409).json({ message: 'A vendor with this code already exists.' });
    }
    if (error.number === 2628 || error.number === 8152) {
      return res.status(400).json({ message: 'One of the values is too long for its field. Please shorten it and try again.' });
    }
    console.error('Failed to create vendor:', error);
    return res.status(500).json({ message: 'Server error while creating vendor.' });
  }
};

/**
 * PUT /api/admin/vendors/:id
 */
const updateVendor = async (req, res) => {
  const { id } = req.params;
  const validationError = validateVendorPayload(req.body || {});
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }

  const { vendor_code, vendor_name, contact_person, email_id, mobile_number, active_start_date, active_end_date } = req.body;
  const vendorTypeCsv = serializeVendorTypes(parseVendorTypes(req.body.vendor_type));

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('id', sql.Int, id);
    request.input('vendor_code', sql.VarChar, vendor_code);
    request.input('vendor_name', sql.NVarChar, vendor_name);
    request.input('vendor_type', sql.VarChar, vendorTypeCsv);
    request.input('contact_person', sql.NVarChar, contact_person || null);
    request.input('email_id', sql.NVarChar, email_id);
    request.input('mobile_number', sql.VarChar, mobile_number);
    request.input('active_start_date', sql.Date, active_start_date || null);
    request.input('active_end_date', sql.Date, active_end_date || null);

    const result = await request.query(`
      UPDATE tbl_vendors
      SET vendor_code = @vendor_code, vendor_name = @vendor_name, vendor_type = @vendor_type,
          contact_person = @contact_person, email_id = @email_id, mobile_number = @mobile_number,
          active_start_date = @active_start_date, active_end_date = @active_end_date
      OUTPUT INSERTED.id
      WHERE id = @id
    `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Vendor not found.' });
    }

    return res.status(200).json({ message: 'Vendor updated.' });
  } catch (error) {
    if (error.number === 2627 || error.number === 2601) {
      return res.status(409).json({ message: 'Another vendor already has this code.' });
    }
    if (error.number === 2628 || error.number === 8152) {
      return res.status(400).json({ message: 'One of the values is too long for its field. Please shorten it and try again.' });
    }
    console.error('Failed to update vendor:', error);
    return res.status(500).json({ message: 'Server error while updating vendor.' });
  }
};

/**
 * DELETE /api/admin/vendors/:id
 * Soft delete only — flips is_active to 0.
 */
const deactivateVendor = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('id', sql.Int, id);
    const result = await request.query(`
      UPDATE tbl_vendors SET is_active = 0
      OUTPUT INSERTED.id
      WHERE id = @id
    `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Vendor not found.' });
    }

    return res.status(200).json({ message: 'Vendor deactivated.' });
  } catch (error) {
    console.error('Failed to deactivate vendor:', error);
    return res.status(500).json({ message: 'Server error while deactivating vendor.' });
  }
};

/**
 * POST /api/admin/vendors/bulk-upload
 * Same two-phase validate-then-transact pattern as employee bulk upload.
 * VendorType column accepts "Flight,Hotel" (comma or semicolon separated).
 */
const bulkUploadVendors = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'No file uploaded.' });
  }

  let rows;
  try {
    rows = parseRowsFromBuffer(req.file.buffer, {
      requiredHeaders: ['VendorName', 'VendorType'],
      preferredSheets: ['Vendor Master', 'Vendor Master Data']
    });
  } catch (error) {
    return res.status(400).json({ message: error.isHeaderError ? error.message : 'Could not parse the uploaded file. Is it a valid .csv/.xlsx?' });
  }

  if (rows.length === 0) {
    return res.status(400).json({ message: 'The uploaded file has no data rows.' });
  }

  const pool = await connectDB();
  const existing = await pool.request().query('SELECT id, vendor_code FROM tbl_vendors');
  const codeToId = new Map(existing.recordset.map((v) => [v.vendor_code, v.id]));

  const report = [];
  const validRows = [];
  const seenCodesInFile = new Set();

  rows.forEach((row, index) => {
    const rowNumber = row.__rowNumber || index + 2;
    const vendorCode = getCell(row, 'VendorCode');
    const vendorName = getCell(row, 'VendorName');
    const vendorTypeRaw = getCell(row, 'VendorType');
    const contactPerson = getCell(row, 'ContactPerson');
    const email = getCell(row, ['Email', 'Email ID', 'EmailId', 'Official Email']);
    const mobile = getCell(row, ['Mobile', 'Mobile Number', 'MobileNo', 'Contact Number']);
    const isActiveRaw = getCell(row, 'IsActive');
    const activeStartDate = getCell(row, 'ActiveStartDate');
    const activeEndDate = getCell(row, 'ActiveEndDate');

    const missing = [];
    if (!vendorCode) missing.push('VendorCode');
    if (!vendorName) missing.push('VendorName');
    if (!email) missing.push('Email');
    if (!mobile) missing.push('Mobile');

    if (missing.length > 0) {
      report.push({ row: rowNumber, vendorCode: vendorCode || null, status: 'error', message: `Missing: ${missing.join(', ')}` });
      return;
    }

    if (seenCodesInFile.has(vendorCode)) {
      report.push({ row: rowNumber, vendorCode, status: 'error', message: 'Duplicate VendorCode within this file.' });
      return;
    }
    seenCodesInFile.add(vendorCode);

    const normalizedMobile = normalizeMobile(mobile, 'Mobile');
    if (normalizedMobile.error) {
      report.push({ row: rowNumber, vendorCode, status: 'error', message: normalizedMobile.error });
      return;
    }

    let vendorTypeCsv;
    try {
      vendorTypeCsv = serializeVendorTypes(parseVendorTypes(vendorTypeRaw));
    } catch (error) {
      report.push({ row: rowNumber, vendorCode, status: 'error', message: error.message });
      return;
    }

    const isActive = ['n', 'no', 'false', '0'].includes(String(isActiveRaw).trim().toLowerCase()) ? 0 : 1;

    validRows.push({
      rowNumber,
      vendorCode,
      vendorName,
      vendorTypeCsv,
      contactPerson: contactPerson || null,
      email,
      mobile: normalizedMobile.value,
      isActive,
      activeStartDate: activeStartDate || null,
      activeEndDate: activeEndDate || null,
      isUpdate: codeToId.has(vendorCode)
    });
  });

  if (validRows.length === 0) {    return res.status(400).json({
      message: 'No valid rows to import.',
      totalRows: rows.length,
      successCount: 0,
      errorCount: report.length,
      committed: false,
      results: report.sort((a, b) => a.row - b.row)
    });
  }
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin();

    for (const row of validRows) {
      const request = new sql.Request(transaction);
      request.input('vendor_code', sql.VarChar, row.vendorCode);
      request.input('vendor_name', sql.NVarChar, row.vendorName);
      request.input('vendor_type', sql.VarChar, row.vendorTypeCsv);
      request.input('contact_person', sql.NVarChar, row.contactPerson);
      request.input('email_id', sql.NVarChar, row.email);
      request.input('mobile_number', sql.VarChar, row.mobile);
      request.input('is_active', sql.Bit, row.isActive);
      request.input('active_start_date', sql.Date, row.activeStartDate);
      request.input('active_end_date', sql.Date, row.activeEndDate);

      if (row.isUpdate) {
        await request.query(`
          UPDATE tbl_vendors
          SET vendor_name = @vendor_name, vendor_type = @vendor_type, contact_person = @contact_person,
              email_id = @email_id, mobile_number = @mobile_number, is_active = @is_active,
              active_start_date = @active_start_date, active_end_date = @active_end_date
          WHERE vendor_code = @vendor_code
        `);
        report.push({ row: row.rowNumber, vendorCode: row.vendorCode, status: 'success', message: 'Updated.' });
      } else {
        await request.query(`
          INSERT INTO tbl_vendors (vendor_code, vendor_name, vendor_type, contact_person, email_id, mobile_number, is_active, active_start_date, active_end_date)
          VALUES (@vendor_code, @vendor_name, @vendor_type, @contact_person, @email_id, @mobile_number, @is_active, @active_start_date, @active_end_date)
        `);
        report.push({ row: row.rowNumber, vendorCode: row.vendorCode, status: 'success', message: 'Created.' });
      }
    }

    await transaction.commit();

    return res.status(200).json({
      message: 'Bulk upload complete.',
      totalRows: rows.length,
      successCount: report.filter((r) => r.status === 'success').length,
      errorCount: report.filter((r) => r.status === 'error').length,
      committed: true,
      results: report.sort((a, b) => a.row - b.row)
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Bulk vendor upload failed, transaction rolled back:', error);

    return res.status(500).json({
      message: `Import failed: ${error.message}. No rows were committed (transaction rolled back).`,
      totalRows: rows.length,
      successCount: 0,
      errorCount: rows.length,
      committed: false,
      results: report.map((r) => ({ ...r, status: 'error', message: 'Rolled back — a later row in the batch failed.' })).sort((a, b) => a.row - b.row)
    });
  }
};

module.exports = {
  ALLOWED_VENDOR_TYPES,
  listVendors,
  createVendor,
  updateVendor,
  deactivateVendor,
  bulkUploadVendors
};
