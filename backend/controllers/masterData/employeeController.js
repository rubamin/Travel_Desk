const { sql, connectDB } = require('../../config/db');
const { columnFilterSql } = require('../../utils/columnFilters');
const { listProfitCenters, findProfitCenter, notInOrgMasterMessage } = require('../../utils/orgLookup');
const { parsePagination, buildPaginatedResponse, hasListFilters } = require('../../utils/pagination');
const { parseRowsFromBuffer, getCell } = require('../../utils/spreadsheet');
const { LOGIN_ROLES, ROLE_LABELS, parseRoleInput, assignableRoles } = require('../../utils/rbac');
const { normalizeMobile } = require('../../utils/phone');
const { parseDateOfBirth, ageSql } = require('../../utils/age');
const { recordAudit } = require('../../utils/auditLog');
const { withTransaction } = require('../../utils/transaction');
const { generateTempPassword } = require('../../utils/passwordPolicy');
const {
  findAccountById, hashPassword, replacePassword, clearFailedLogins, IS_LOCKED_SQL
} = require('../../utils/passwordService');
const { EmailDeliveryError, sendNewAccountEmail, sendAdminResetEmail } = require('../../utils/authEmails');
const { AUTH_AUDIT_ACTIONS } = require('../../utils/passwordConstants');

// New accounts get a random temporary password that is only ever
// emailed (never shown on screen); the person must set their own at
// first sign-in (must_change_password = 1).

const REQUIRED_FIELDS = [
  'employee_code',
  'employee_name',
  'official_email',
  // mobile_number is optional (blank -> NULL); when given it must be 10 digits.
  'designation',
  'grade',
  'department',
  'profit_center',
  'company_code',
  'plant_location'
];

/**
 * GET /api/admin/employees
 * Server-side paginated + searchable list.
 */
// Column filters of the Employee Master table (utils/columnFilters.js).
const EMPLOYEE_FILTER_COLUMNS = {
  code: 'e.employee_code',
  name: 'e.employee_name',
  email: "COALESCE(e.official_email, '') + ' ' + COALESCE(e.mobile_number, '')",
  role: { sql: 'e.role', exact: true },
  dob: 'CONVERT(VARCHAR(10), e.date_of_birth, 105)',
  manager: "COALESCE(rm.employee_name, '') + ' ' + COALESCE(rm.employee_code, '')",
  business_head: "COALESCE(bh.employee_name, '') + ' ' + COALESCE(bh.employee_code, '')"
};
const EMPLOYEE_FILTER_JOINS = `
  LEFT JOIN tbl_employees rm ON rm.id = e.reporting_manager_id
  LEFT JOIN tbl_employees bh ON bh.id = e.business_head_id`;

const listEmployees = async (req, res) => {
  try {
    const pool = await connectDB();    const { page, pageSize, offset } = parsePagination(req.query);
    const search = (req.query.search || '').trim();
    const searchLike = `%${search}%`;
    // ?status=active | inactive | locked (anything else = all)
    const status = String(req.query.status || '').toLowerCase();
    const STATUS_SQL = {
      active: ' AND e.is_active = 1',
      inactive: ' AND e.is_active = 0',
      locked: ' AND e.locked_until > SYSUTCDATETIME()'
    };
    const statusSql = STATUS_SQL[status] || '';

    const countRequest = pool.request();
    countRequest.input('searchLike', sql.NVarChar, searchLike);
    const countFilters = columnFilterSql(countRequest, req.query, EMPLOYEE_FILTER_COLUMNS);
    const countResult = await countRequest.query(`
      SELECT COUNT(*) AS totalCount
      FROM tbl_employees e
      ${EMPLOYEE_FILTER_JOINS}
      WHERE (@searchLike = '%%' OR e.employee_code LIKE @searchLike OR e.employee_name LIKE @searchLike OR e.official_email LIKE @searchLike)${statusSql}${countFilters}
    `);
    // Footer "filtered from N total": only counted when a search / column filter is set.
    const unfilteredCount = hasListFilters(req.query, EMPLOYEE_FILTER_COLUMNS, ['search', 'status'])
      ? (await pool.request().query('SELECT COUNT(*) AS totalCount FROM tbl_employees')).recordset[0].totalCount
      : countResult.recordset[0].totalCount;

    const listRequest = pool.request();
    listRequest.input('searchLike', sql.NVarChar, searchLike);
    listRequest.input('offset', sql.Int, offset);
    listRequest.input('pageSize', sql.Int, pageSize);
    const listFilters = columnFilterSql(listRequest, req.query, EMPLOYEE_FILTER_COLUMNS);
    const listResult = await listRequest.query(`
      SELECT
        e.id, e.employee_code, e.employee_name, e.official_email, e.mobile_number,
        e.designation, e.grade, e.department, e.profit_center, e.company_code, e.plant_location,
        e.role, e.is_active, e.must_change_password, e.created_at,
        e.locked_until, ${IS_LOCKED_SQL.replace(/locked_until/g, 'e.locked_until')} AS is_locked,
        e.reporting_manager_id, rm.employee_name AS reporting_manager_name,
        e.business_head_id, bh.employee_name AS business_head_name,
        e.frequent_flyer_number, e.passport_number, e.aadhaar_number,
        e.other_govt_id_type, e.other_govt_id_number,
        e.preferred_seat, e.preferred_meal, e.preferred_class,
        -- Admin-only screen: the DOB itself is returned here and nowhere else.
        CONVERT(VARCHAR(10), e.date_of_birth, 23) AS date_of_birth,
        ${ageSql('e.date_of_birth')} AS age_years
      FROM tbl_employees e
      LEFT JOIN tbl_employees rm ON rm.id = e.reporting_manager_id
      LEFT JOIN tbl_employees bh ON bh.id = e.business_head_id
      WHERE (@searchLike = '%%' OR e.employee_code LIKE @searchLike OR e.employee_name LIKE @searchLike OR e.official_email LIKE @searchLike)${statusSql}${listFilters}
      ORDER BY e.id
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `);

    return res.status(200).json(
      buildPaginatedResponse({
        page,
        pageSize,
        totalCount: countResult.recordset[0].totalCount,
        unfilteredCount,
        rows: listResult.recordset
      })
    );
  } catch (error) {
    console.error('Failed to list employees:', error);
    return res.status(500).json({ message: 'Server error while listing employees.' });
  }
};

/**
 * GET /api/admin/employees/dropdown
 * Lightweight list for Reporting Manager / Business Head <select> options.
 * Optional ?role=BusinessHead filters to a specific role.
 * Optional ?scope=managers returns only the people who can be picked as a
 * Reporting Manager: anyone already set as an active employee's Reporting
 * Manager, plus Business Heads and CMD — not every employee.
 * ?include=<id> always adds that one person (the value already saved on
 * the employee being edited), so an existing choice never disappears.
 */
const getEmployeeDropdown = async (req, res) => {
  try {
    const pool = await connectDB();
    const { role } = req.query;
    const managersOnly = String(req.query.scope || '').toLowerCase() === 'managers';
    const includeId = Number(req.query.include) || null;

    const request = pool.request();
    request.input('role', sql.NVarChar, role || null);
    request.input('includeId', sql.Int, includeId);

    // Reporting Manager list: only the Reporting Manager, Business Head
    // and CMD roles (Main Admin only organises — never a manager). Active AND inactive users are listed (with is_active,
    // the screen shows the status); active ones first.
    const managerFilter = managersOnly ? "AND e.role IN ('Manager', 'BusinessHead', 'CMD')" : '';

    const result = await request.query(`
      SELECT e.id, e.employee_code, e.employee_name, e.role, e.is_active
      FROM tbl_employees e
      WHERE ((@role IS NULL OR e.role = @role) ${managerFilter})
         OR e.id = @includeId
      ORDER BY e.is_active DESC, e.employee_name
    `);

    return res.status(200).json({ rows: result.recordset });
  } catch (error) {
    console.error('Failed to load employee dropdown:', error);
    return res.status(500).json({ message: 'Server error while loading employee dropdown.' });
  }
};

/**
 * Checks the form fields. Also normalizes body.mobile_number in place
 * (optional: blank -> null, else exactly 10 digits).
 */
function validateEmployeePayload(body) {
  const missing = REQUIRED_FIELDS.filter((field) => !body[field]);
  if (missing.length > 0) {
    return `Missing required field(s): ${missing.join(', ')}`;
  }
  if (body.role && !LOGIN_ROLES.includes(body.role)) {
    return `Invalid role. Allowed: ${LOGIN_ROLES.join(', ')}`;
  }
  const mobile = normalizeMobile(body.mobile_number, 'Mobile Number', { optional: true });
  if (mobile.error) return mobile.error;
  body.mobile_number = mobile.value;
  return null;
}

/**
 * The Business Head field may only hold an active employee whose role is
 * Business Head (the Business Head step of every approval / policy
 * deviation workflow goes to this person). Returns an error message or null.
 */
async function validateBusinessHead(businessHeadId, selfId = null) {
  if (!businessHeadId) return null;
  if (selfId && Number(businessHeadId) === Number(selfId)) {
    return 'An employee cannot be their own Business Head.';
  }
  const pool = await connectDB();
  const row = (await pool.request().input('id', sql.Int, Number(businessHeadId)).query(
    'SELECT employee_name, role, is_active FROM tbl_employees WHERE id = @id'
  )).recordset[0];
  if (!row) return 'The selected Business Head does not exist.';
  // An inactive Business Head may be saved (the screen shows the status);
  // their approvals wait until they are activated.
  if (row.role !== 'BusinessHead') {
    return `${row.employee_name} does not have the Business Head role — only Business Heads can be set as Business Head.`;
  }
  return null;
}

/**
 * Business Head found automatically: going up the Reporting Manager chain
 * from `managerId`, the first active employee with the Business Head
 * role (null when there is none). `selfId` stops a loop back to the
 * employee themself.
 */
async function findBusinessHeadInChain(pool, managerId, selfId = null) {
  const seen = new Set(selfId ? [Number(selfId)] : []);
  let id = Number(managerId) || null;
  while (id && !seen.has(id) && seen.size < 50) {
    seen.add(id);
    // eslint-disable-next-line no-await-in-loop
    const person = (await pool.request().input('id', sql.Int, id).query(
      'SELECT id, role, is_active, reporting_manager_id FROM tbl_employees WHERE id = @id'
    )).recordset[0];
    if (!person) return null;
    if (person.role === 'BusinessHead' && person.is_active) return person.id;
    id = person.reporting_manager_id;
  }
  return null;
}

/**
 * POST /api/admin/employees
 */
const createEmployee = async (req, res) => {
  const validationError = validateEmployeePayload(req.body || {});
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }

  const orgProfitCenter = await findProfitCenter(null, req.body.profit_center);
  if (!orgProfitCenter) {
    return res.status(400).json({ message: notInOrgMasterMessage(req.body.profit_center) });
  }
  req.body.profit_center = orgProfitCenter;

  const dob = parseDateOfBirth(req.body.date_of_birth);
  if (dob.error) return res.status(400).json({ message: dob.error });

  const bhError = await validateBusinessHead(req.body.business_head_id);
  if (bhError) return res.status(400).json({ message: bhError });

  const {
    employee_code, employee_name, official_email, mobile_number, designation,
    grade, department, profit_center, company_code, plant_location,
    reporting_manager_id, business_head_id, role
  } = req.body;

  try {
    // Business Head left blank: found from the Reporting Manager chain.
    const businessHeadId = business_head_id || await findBusinessHeadInChain(await connectDB(), reporting_manager_id);
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);

    const id = await withTransaction(async (tx) => {
      const request = new sql.Request(tx);
      request.input('employee_code', sql.VarChar, employee_code);
      request.input('employee_name', sql.NVarChar, employee_name);
      request.input('official_email', sql.NVarChar, official_email);
      request.input('mobile_number', sql.VarChar, mobile_number);
      request.input('designation', sql.NVarChar, designation);
      request.input('grade', sql.NVarChar, grade);
      request.input('department', sql.NVarChar, department);
      request.input('profit_center', sql.NVarChar, profit_center);
      request.input('company_code', sql.NVarChar, company_code);
      request.input('plant_location', sql.NVarChar, plant_location);
      request.input('reporting_manager_id', sql.Int, reporting_manager_id || null);
      request.input('business_head_id', sql.Int, businessHeadId || null);
      request.input('role', sql.NVarChar, role || 'Employee');
      request.input('password', sql.VarChar, passwordHash);
      request.input('date_of_birth', sql.Date, dob.value);

      const result = await request.query(`
        INSERT INTO tbl_employees (
          employee_code, employee_name, official_email, mobile_number, designation,
          grade, department, profit_center, company_code, plant_location,
          reporting_manager_id, business_head_id, role, password,
          must_change_password, password_changed_at, date_of_birth
        )
        OUTPUT INSERTED.id
        VALUES (
          @employee_code, @employee_name, @official_email, @mobile_number, @designation,
          @grade, @department, @profit_center, @company_code, @plant_location,
          @reporting_manager_id, @business_head_id, @role, @password,
          1, SYSUTCDATETIME(), @date_of_birth
        )
      `);

      const newId = result.recordset[0].id;
      await recordAudit(null, req.user.userId, AUTH_AUDIT_ACTIONS.USER_CREATED, null,
        `${employee_code} (${official_email})`, tx);
      // Sent before commit: if the email fails, the employee is not created.
      await sendNewAccountEmail({ name: employee_name, email: official_email, tempPassword });
      return newId;
    });

    return res.status(201).json({
      message: `Employee created. The login ID and a temporary password were emailed to ${official_email}.`,
      id
    });
  } catch (error) {
    if (error instanceof EmailDeliveryError) {
      return res.status(502).json({
        message: `Employee NOT created: the sign-in email could not be sent (${error.message}).`
      });
    }
    if (error.number === 2627 || error.number === 2601) {
      return res.status(409).json({ message: 'An employee with this code or email already exists.' });
    }
    console.error('Failed to create employee:', error);
    return res.status(500).json({ message: 'Server error while creating employee.' });
  }
};

/**
 * POST /api/admin/employees/:id/unlock
 * Lifts the lock set after MAX_FAILED_LOGINS wrong passwords straight
 * away (before its LOCKOUT_MINUTES are up) and resets the counter.
 */
const unlockAccount = async (req, res) => {
  try {
    const account = await findAccountById(Number(req.params.id));
    if (!account) {
      return res.status(404).json({ message: 'Employee not found.' });
    }

    await clearFailedLogins(account.id);
    await recordAudit(null, req.user.userId, AUTH_AUDIT_ACTIONS.ACCOUNT_UNLOCKED_BY_ADMIN, null,
      `${account.employee_code} (${account.official_email})`);

    return res.status(200).json({
      message: account.is_locked
        ? `${account.employee_name}'s account is unlocked. They can sign in now.`
        : `${account.employee_name}'s account was not locked. The wrong-password count was reset.`
    });
  } catch (error) {
    console.error('Failed to unlock account:', error);
    return res.status(500).json({ message: 'Server error while unlocking the account.' });
  }
};

/**
 * POST /api/admin/employees/:id/email-password
 * Replaces the password with a new random temporary one and emails it;
 * the employee must set their own at next sign-in. If the email can't
 * be sent, the old password is kept.
 */
const emailNewPassword = async (req, res) => {
  try {
    const account = await findAccountById(Number(req.params.id));

    if (!account) {
      return res.status(404).json({ message: 'Employee not found.' });
    }
    if (!account.is_active) {
      return res.status(400).json({ message: 'This employee is inactive. Activate them before sending a password.' });
    }

    const tempPassword = generateTempPassword();
    await withTransaction(async (tx) => {
      await replacePassword(tx, { account, newPassword: tempPassword, mustChange: true });
      await recordAudit(null, req.user.userId, AUTH_AUDIT_ACTIONS.PASSWORD_RESET_BY_ADMIN, null,
        `${account.employee_code} (${account.official_email})`, tx);
      // Sent before commit: if the email fails, the old password stays.
      await sendAdminResetEmail({ name: account.employee_name, email: account.official_email, tempPassword });
    });
    // A fresh temporary password also lifts a wrong-password lock.
    await clearFailedLogins(account.id);

    return res.status(200).json({
      message: `A new temporary password was emailed to ${account.official_email}. They must set their own password at next sign-in.`
    });
  } catch (error) {
    if (error instanceof EmailDeliveryError) {
      return res.status(502).json({
        message: `Password NOT changed: the email could not be sent (${error.message}).`
      });
    }
    console.error('Failed to email a new password:', error);
    return res.status(500).json({ message: 'Server error while sending a new password.' });
  }
};

/**
 * PUT /api/admin/employees/:id
 */
const updateEmployee = async (req, res) => {
  const { id } = req.params;
  const validationError = validateEmployeePayload(req.body || {});
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }

  const orgProfitCenter = await findProfitCenter(null, req.body.profit_center);
  if (!orgProfitCenter) {
    return res.status(400).json({ message: notInOrgMasterMessage(req.body.profit_center) });
  }
  req.body.profit_center = orgProfitCenter;

  const dob = parseDateOfBirth(req.body.date_of_birth);
  if (dob.error) return res.status(400).json({ message: dob.error });

  const bhError = await validateBusinessHead(req.body.business_head_id, id);
  if (bhError) return res.status(400).json({ message: bhError });
  if (req.body.reporting_manager_id && Number(req.body.reporting_manager_id) === Number(id)) {
    return res.status(400).json({ message: 'An employee cannot be their own Reporting Manager.' });
  }

  const {
    employee_code, employee_name, official_email, mobile_number, designation,
    grade, department, profit_center, company_code, plant_location,
    reporting_manager_id, business_head_id, role,
    frequent_flyer_number, passport_number, aadhaar_number,
    other_govt_id_type, other_govt_id_number,
    preferred_seat, preferred_meal, preferred_class
  } = req.body;

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('id', sql.Int, id);
    request.input('employee_code', sql.VarChar, employee_code);
    request.input('employee_name', sql.NVarChar, employee_name);
    request.input('official_email', sql.NVarChar, official_email);
    request.input('mobile_number', sql.VarChar, mobile_number);
    request.input('designation', sql.NVarChar, designation);
    request.input('grade', sql.NVarChar, grade);
    request.input('department', sql.NVarChar, department);
    request.input('profit_center', sql.NVarChar, profit_center);
    request.input('company_code', sql.NVarChar, company_code);
    request.input('plant_location', sql.NVarChar, plant_location);
    request.input('reporting_manager_id', sql.Int, reporting_manager_id || null);
    // Business Head left blank: found from the Reporting Manager chain.
    request.input('business_head_id', sql.Int, business_head_id
      || await findBusinessHeadInChain(pool, reporting_manager_id, id));
    request.input('role', sql.NVarChar, role || 'Employee');
    request.input('frequent_flyer_number', sql.NVarChar, frequent_flyer_number || null);
    request.input('passport_number', sql.NVarChar, passport_number || null);
    request.input('aadhaar_number', sql.NVarChar, aadhaar_number || null);
    request.input('other_govt_id_type', sql.NVarChar, other_govt_id_type || null);
    request.input('other_govt_id_number', sql.NVarChar, other_govt_id_number || null);
    request.input('preferred_seat', sql.NVarChar, preferred_seat || null);
    request.input('preferred_meal', sql.NVarChar, preferred_meal || null);
    request.input('preferred_class', sql.NVarChar, preferred_class || null);
    request.input('date_of_birth', sql.Date, dob.value);
    // Fields the edit form doesn't send (an employee's own saved travel
    // preferences, or the DOB) are left as they are instead of wiped.
    const KEEP_IF_ABSENT = ['frequent_flyer_number', 'passport_number', 'aadhaar_number', 'other_govt_id_type',
      'other_govt_id_number', 'preferred_seat', 'preferred_meal', 'preferred_class', 'date_of_birth'];
    KEEP_IF_ABSENT.forEach((field) => request.input(`${field}__set`, sql.Bit, field in req.body ? 1 : 0));
    const keep = (field) => `${field} = CASE WHEN @${field}__set = 1 THEN @${field} ELSE ${field} END`;

    const result = await request.query(`
      UPDATE tbl_employees
      SET
        employee_code = @employee_code,
        employee_name = @employee_name,
        official_email = @official_email,
        mobile_number = @mobile_number,
        designation = @designation,
        grade = @grade,
        department = @department,
        profit_center = @profit_center,
        company_code = @company_code,
        plant_location = @plant_location,
        reporting_manager_id = @reporting_manager_id,
        business_head_id = @business_head_id,
        role = @role,
        ${KEEP_IF_ABSENT.map(keep).join(',\n        ')}
      OUTPUT INSERTED.id
      WHERE id = @id
    `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Employee not found.' });
    }

    return res.status(200).json({ message: 'Employee updated.' });
  } catch (error) {
    if (error.number === 2627 || error.number === 2601) {
      return res.status(409).json({ message: 'Another employee already has this code or email.' });
    }
    console.error('Failed to update employee:', error);
    return res.status(500).json({ message: 'Server error while updating employee.' });
  }
};

/**
 * DELETE /api/admin/employees/:id
 * Soft delete only — flips is_active to 0. Travel requests / approvals
 * reference employees historically, so rows are never hard-deleted.
 */
const deactivateEmployee = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('id', sql.Int, id);
    const result = await request.query(`
      UPDATE tbl_employees SET is_active = 0
      OUTPUT INSERTED.id
      WHERE id = @id
    `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Employee not found.' });
    }

    return res.status(200).json({ message: 'Employee deactivated.' });
  } catch (error) {
    console.error('Failed to deactivate employee:', error);
    return res.status(500).json({ message: 'Server error while deactivating employee.' });
  }
};

/**
 * POST /api/admin/employees/bulk-upload
 * Excel/CSV import. Two-phase:
 *   1. Parse + validate every row in memory (missing fields, bad role,
 *      unresolvable manager codes) — these are reported WITHOUT
 *      touching the database.
 *   2. Upsert every row that passed phase 1 inside a single SQL
 *      transaction. If any row fails at the database level partway
 *      through, the WHOLE transaction rolls back — a bad file never
 *      partially commits.
 *   3. NEW employees are created INACTIVE and NO e-mail is sent. The
 *      Main Admin activates them from Employee Master (one by one or
 *      several at once); the sign-in e-mail goes out at activation
 *      (activateEmployees). Existing employees are updated and keep
 *      their current Active / Inactive status.
 */
const bulkUploadEmployees = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'No file uploaded.' });
  }

  let rows;
  try {
    // Accepts both this app's own template headers (EmployeeCode,
    // OfficialEmail, ReportingManagerCode, ...) and the HR "Employee
    // Master Data" sheet headers (Official Email ID, Plant / Location,
    // Reporting Manager, Business Head).
    rows = parseRowsFromBuffer(req.file.buffer, {
      requiredHeaders: ['EmployeeCode', 'EmployeeName'],
      preferredSheets: ['Employee Master', 'Employee Master Data']
    });
  } catch (error) {
    return res.status(400).json({ message: error.isHeaderError ? error.message : 'Could not parse the uploaded file. Is it a valid .csv/.xlsx?' });
  }

  if (rows.length === 0) {
    return res.status(400).json({ message: 'The uploaded file has no data rows.' });
  }

  const pool = await connectDB();
  // ---- Phase 1: validate every row ----
  const existingEmployees = await pool.request().query('SELECT id, employee_code, official_email FROM tbl_employees');
  const codeToId = new Map(existingEmployees.recordset.map((e) => [String(e.employee_code), e.id]));
  const emailOwner = new Map(existingEmployees.recordset.map((e) => [String(e.official_email || '').toLowerCase(), String(e.employee_code)]));
  // Profit Center must come from Org Master — matched case-insensitively
  // and saved with Org Master's spelling.
  const orgProfitCenters = new Map((await listProfitCenters(pool)).map((pc) => [pc.toLowerCase(), pc]));

  const report = [];
  const validRows = [];
  const seenCodesInFile = new Set();
  const seenEmailsInFile = new Set();

  rows.forEach((row, index) => {
    const rowNumber = row.__rowNumber || index + 2; // real Excel row number
    const employeeCode = String(getCell(row, ['EmployeeCode', 'Emp Code', 'Employee ID']) || '').trim();
    const employeeName = getCell(row, 'EmployeeName');
    const officialEmail = String(getCell(row, ['OfficialEmail', 'Official Email ID', 'OfficialEmailId', 'Email', 'Email ID']) || '').trim();
    const mobileRaw = getCell(row, ['MobileNumber', 'Mobile', 'Mobile No']);
    const designation = getCell(row, 'Designation');
    const grade = getCell(row, 'Grade');
    const department = getCell(row, 'Department');
    const profitCenter = getCell(row, 'ProfitCenter');
    const companyCode = getCell(row, ['CompanyCode', 'Company']);
    const plantLocation = getCell(row, ['PlantLocation', 'Plant / Location', 'Location', 'Plant']);
    // Manager columns: an employee code OR a name ("Chokshi, Payal Hemil")
    const reportingManagerRef = getCell(row, ['ReportingManagerCode', 'Reporting Manager', 'ReportingManager']);
    // (A "Division Head / HOD" column, if present, is ignored — there is no HOD.)
    const businessHeadRef = getCell(row, ['BusinessHeadCode', 'Business Head', 'BusinessHead']);
    // Role: the code or its display name ("Business Head", "Admin / HR"...).
    // Blank = an existing employee keeps their role; a new one gets Employee.
    const roleText = getCell(row, 'Role');
    const role = roleText ? parseRoleInput(roleText) : null;
    // Optional. Blank keeps whatever DOB the employee already has.
    const dobRaw = getCell(row, ['DateOfBirth', 'Date of Birth', 'DOB', 'Birth Date']);

    const missing = [];
    if (!employeeCode) missing.push('Employee Code');
    if (!employeeName) missing.push('Employee Name');
    if (!officialEmail) missing.push('Official Email');
    // Mobile Number is optional.
    if (!designation) missing.push('Designation');
    if (!grade) missing.push('Grade');
    if (!department) missing.push('Department');
    if (!profitCenter) missing.push('Profit Center');
    if (!companyCode) missing.push('Company Code');
    if (!plantLocation) missing.push('Plant / Location');

    if (missing.length > 0) {
      report.push({ row: rowNumber, code: employeeCode || null, employeeCode: employeeCode || null, status: 'error', message: `Missing: ${missing.join(', ')}` });
      return;
    }

    const mobile = normalizeMobile(mobileRaw, 'Mobile Number', { optional: true });
    if (mobile.error) {
      report.push({ row: rowNumber, code: employeeCode, employeeCode, status: 'error', message: mobile.error });
      return;
    }

    const dob = parseDateOfBirth(dobRaw);
    if (dob.error) {
      report.push({ row: rowNumber, code: employeeCode, employeeCode, status: 'error', message: dob.error });
      return;
    }

    const orgProfitCenter = orgProfitCenters.get(String(profitCenter).trim().toLowerCase());
    if (!orgProfitCenter) {
      report.push({ row: rowNumber, code: employeeCode, employeeCode, status: 'error', message: `Profit Center "${profitCenter}" does not exist in Org Master. Upload Org Master first.` });
      return;
    }

    if (roleText && (!role || !LOGIN_ROLES.includes(role))) {
      const allowed = assignableRoles().map((code) => ROLE_LABELS[code]).join(', ');
      report.push({ row: rowNumber, code: employeeCode, employeeCode, status: 'error', message: `Invalid Role "${roleText}". Allowed: ${allowed}` });
      return;
    }

    if (seenCodesInFile.has(employeeCode)) {
      report.push({ row: rowNumber, code: employeeCode, employeeCode, status: 'error', message: 'Duplicate Employee Code within this file.' });
      return;
    }
    const emailKey = officialEmail.toLowerCase();
    if (seenEmailsInFile.has(emailKey)) {
      report.push({ row: rowNumber, code: employeeCode, employeeCode, status: 'error', message: `Duplicate Official Email "${officialEmail}" within this file.` });
      return;
    }
    const existingOwner = emailOwner.get(emailKey);
    if (existingOwner && existingOwner !== employeeCode) {
      report.push({ row: rowNumber, code: employeeCode, employeeCode, status: 'error', message: `Official Email "${officialEmail}" already belongs to employee ${existingOwner}.` });
      return;
    }
    seenCodesInFile.add(employeeCode);
    seenEmailsInFile.add(emailKey);

    validRows.push({
      rowNumber,
      employeeCode,
      employeeName,
      officialEmail,
      mobileNumber: mobile.value,
      designation,
      grade,
      department,
      profitCenter: orgProfitCenter,
      companyCode,
      plantLocation,
      reportingManagerRef,
      businessHeadRef,
      role,
      dateOfBirth: dob.value,
      isUpdate: codeToId.has(employeeCode)
    });
  });

  if (validRows.length === 0) {
    return res.status(400).json({
      message: 'No valid rows to import.',
      totalRows: rows.length,
      successCount: 0,
      errorCount: report.length,
      committed: false,
      results: report.sort((a, b) => a.row - b.row)
    });
  }

  // ---- Phase 2: upsert valid rows, then link managers, in one transaction ----
  // Managers are linked AFTER every row is saved, so a manager listed
  // further down the same file (or a manager who is also new) still
  // resolves. A manager that can't be found is left blank with a
  // warning instead of failing the whole row.
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin();
    const rowMessages = new Map();

    for (const row of validRows) {
      const request = new sql.Request(transaction);
      request.input('employee_code', sql.VarChar, row.employeeCode);
      request.input('employee_name', sql.NVarChar, row.employeeName);
      request.input('official_email', sql.NVarChar, row.officialEmail);
      request.input('mobile_number', sql.VarChar, row.mobileNumber);
      request.input('designation', sql.NVarChar, row.designation);
      request.input('grade', sql.NVarChar, row.grade);
      request.input('department', sql.NVarChar, row.department);
      request.input('profit_center', sql.NVarChar, row.profitCenter);
      request.input('company_code', sql.NVarChar, row.companyCode);
      request.input('plant_location', sql.NVarChar, row.plantLocation);
      request.input('role', sql.NVarChar, row.role);
      request.input('date_of_birth', sql.Date, row.dateOfBirth);

      if (row.isUpdate) {
        // eslint-disable-next-line no-await-in-loop
        await request.query(`
          UPDATE tbl_employees
          SET employee_name = @employee_name, official_email = @official_email,
              mobile_number = COALESCE(@mobile_number, mobile_number), designation = @designation, grade = @grade,
              department = @department, profit_center = @profit_center, company_code = @company_code,
              plant_location = @plant_location, role = COALESCE(@role, role),
              date_of_birth = COALESCE(@date_of_birth, date_of_birth)
          WHERE employee_code = @employee_code
        `);
        rowMessages.set(row.employeeCode, ['Updated.']);
      } else {
        // Inactive, with a random password nobody is ever told: the real
        // temporary password is generated and e-mailed at activation.
        // eslint-disable-next-line no-await-in-loop
        request.input('password', sql.VarChar, await hashPassword(generateTempPassword()));
        // eslint-disable-next-line no-await-in-loop
        await request.query(`
          INSERT INTO tbl_employees (
            employee_code, employee_name, official_email, mobile_number, designation,
            grade, department, profit_center, company_code, plant_location, role, password,
            must_change_password, password_changed_at, date_of_birth, is_active
          )
          VALUES (
            @employee_code, @employee_name, @official_email, @mobile_number, @designation,
            @grade, @department, @profit_center, @company_code, @plant_location, COALESCE(@role, 'Employee'), @password,
            1, SYSUTCDATETIME(), @date_of_birth, 0
          )
        `);
        // eslint-disable-next-line no-await-in-loop
        await recordAudit(null, req.user.userId, AUTH_AUDIT_ACTIONS.USER_CREATED, null,
          `${row.employeeCode} (${row.officialEmail}) - bulk upload, inactive`, transaction);
        rowMessages.set(row.employeeCode, ['Created (Inactive — activate to send the sign-in e-mail).']);
      }
    }

    // Fresh directory (includes the rows just written) for manager lookups.
    // New rows are inactive, so "this file's rows" are added to the active ones.
    const fileCodes = new Set(validRows.map((r) => String(r.employeeCode)));
    const directory = (await new sql.Request(transaction).query(
      'SELECT id, employee_code, employee_name, role, is_active FROM tbl_employees'
    )).recordset.filter((e) => e.is_active || fileCodes.has(String(e.employee_code)));
    const resolveManager = (ref, label, selfCode) => {
      const result = resolveEmployeeRef(directory, ref);
      if (result.id && String(result.code) === String(selfCode)) {
        return { id: null, warning: `${label} "${ref}" is the employee themself — left blank.` };
      }
      if (result.warning) return { id: null, warning: `${label} ${result.warning} — left blank.` };
      return { id: result.id || null };
    };
    // Business Head: only someone with the Business Head role.
    const resolveBusinessHead = (ref, selfCode) => {
      const result = resolveManager(ref, 'Business Head', selfCode);
      if (!result.id) return result;
      const person = directory.find((e) => e.id === result.id);
      if (person && person.role !== 'BusinessHead') {
        return { id: null, warning: `Business Head "${ref}" (${person.employee_name}) does not have the Business Head role — set their Role to Business Head; found from the reporting chain instead.` };
      }
      return result;
    };

    // Pass 1: Reporting Manager (code or name). A Business Head column is
    // only used when an old file still has it filled in.
    const explicitBh = new Set();
    for (const row of validRows) {
      const rm = resolveManager(row.reportingManagerRef, 'Reporting Manager', row.employeeCode);
      const bh = row.businessHeadRef ? resolveBusinessHead(row.businessHeadRef, row.employeeCode) : null;
      if (bh?.id) explicitBh.add(row.employeeCode);
      const request = new sql.Request(transaction);
      request.input('employee_code', sql.VarChar, row.employeeCode);
      request.input('reporting_manager_id', sql.Int, rm.id);
      request.input('business_head_id', sql.Int, bh?.id || null);
      // eslint-disable-next-line no-await-in-loop
      await request.query(`
        UPDATE tbl_employees
        SET reporting_manager_id = @reporting_manager_id, business_head_id = @business_head_id
        WHERE employee_code = @employee_code
      `);
      const messages = rowMessages.get(row.employeeCode);
      [rm, bh].forEach((m) => { if (m?.warning) messages.push(`Warning: ${m.warning}`); });
    }

    // Pass 2: Business Head found automatically = going up the Reporting
    // Manager chain, the first active person with the Business Head role
    // (after pass 1, so managers and roles from this same file count).
    const chain = (await new sql.Request(transaction).query(
      'SELECT id, employee_code, employee_name, role, is_active, reporting_manager_id FROM tbl_employees'
    )).recordset;
    const byId = new Map(chain.map((e) => [e.id, e]));
    const findBusinessHead = (employeeId) => {
      const seen = new Set([employeeId]);
      let current = byId.get(byId.get(employeeId)?.reporting_manager_id);
      while (current && !seen.has(current.id)) {
        if (current.role === 'BusinessHead' && (current.is_active || fileCodes.has(String(current.employee_code)))) return current;
        seen.add(current.id);
        current = byId.get(current.reporting_manager_id);
      }
      return null;
    };
    for (const row of validRows) {
      const messages = rowMessages.get(row.employeeCode);
      if (!explicitBh.has(row.employeeCode)) {
        const self = chain.find((e) => String(e.employee_code) === String(row.employeeCode));
        const head = self ? findBusinessHead(self.id) : null;
        // eslint-disable-next-line no-await-in-loop
        await new sql.Request(transaction)
          .input('employee_code', sql.VarChar, row.employeeCode)
          .input('business_head_id', sql.Int, head ? head.id : null)
          .query('UPDATE tbl_employees SET business_head_id = @business_head_id WHERE employee_code = @employee_code');
        messages.push(head
          ? `Business Head: ${head.employee_name} (from the reporting chain).`
          : 'No Business Head found up the reporting chain - left blank.');
      }
      report.push({
        row: row.rowNumber,
        code: row.employeeCode,
        employeeCode: row.employeeCode,
        status: 'success',
        message: messages.join(' ')
      });
    }

    await transaction.commit();

    const createdCount = validRows.filter((r) => !r.isUpdate).length;
    return res.status(200).json({
      message: createdCount
        ? `Bulk upload complete. ${createdCount} new employee(s) were created as Inactive — no e-mail was sent. Activate them from the list below; the sign-in e-mail goes out on activation.`
        : 'Bulk upload complete.',
      totalRows: rows.length,
      successCount: report.filter((r) => r.status === 'success').length,
      errorCount: report.filter((r) => r.status === 'error').length,
      committed: true,
      results: report.sort((a, b) => a.row - b.row)
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Bulk employee upload failed, transaction rolled back:', error);

    return res.status(500).json({
      message: `Import failed: ${error.message}. No rows were committed (transaction rolled back).`,
      totalRows: rows.length,
      successCount: 0,
      errorCount: rows.length,
      committed: false,
      results: report
        .map((r) => ({ ...r, status: 'error', message: r.status === 'error' ? r.message : 'Rolled back — another row in the batch failed.' }))
        .sort((a, b) => a.row - b.row)
    });
  }
};

const USER_ACTIVATED_ACTION = 'UserActivated';

/**
 * Activates one employee.
 *  - Never set their own password (must_change_password = 1, e.g. created
 *    by a bulk upload): a new temporary password is generated and e-mailed
 *    BEFORE commit — if the e-mail fails, they stay inactive.
 *  - Already has their own password (was deactivated earlier): just
 *    activated, no e-mail.
 * @returns {Promise<{id:number, status:'activated'|'skipped'|'error', message:string}>}
 */
async function activateOne(id, actorUserId) {
  const account = await findAccountById(id);
  if (!account) return { id, status: 'error', message: 'Employee not found.' };
  const who = `${account.employee_name} (${account.employee_code})`;
  if (account.is_active) return { id, status: 'skipped', message: `${who} is already active.` };

  const sendCredentials = Boolean(account.must_change_password);
  try {
    await withTransaction(async (tx) => {
      const tempPassword = sendCredentials ? generateTempPassword() : null;
      if (sendCredentials) {
        await replacePassword(tx, { account, newPassword: tempPassword, mustChange: true });
      }
      await new sql.Request(tx).input('id', sql.Int, id)
        .query('UPDATE tbl_employees SET is_active = 1 WHERE id = @id');
      await recordAudit(null, actorUserId, USER_ACTIVATED_ACTION, null,
        `${account.employee_code} (${account.official_email})${sendCredentials ? ' - sign-in e-mail sent' : ''}`, tx);
      // Sent before commit: if the e-mail fails, the employee stays inactive.
      if (sendCredentials) {
        await sendNewAccountEmail({ name: account.employee_name, email: account.official_email, tempPassword });
      }
    });
  } catch (error) {
    if (error instanceof EmailDeliveryError) {
      return { id, status: 'error', message: `${who} NOT activated: the sign-in e-mail could not be sent (${error.message}).` };
    }
    throw error;
  }
  return {
    id,
    status: 'activated',
    message: sendCredentials
      ? `${who} activated — login ID and temporary password e-mailed to ${account.official_email}.`
      : `${who} activated (they already have their own password — no e-mail sent).`
  };
}

/**
 * POST /api/admin/employees/activate
 * Body: { ids: number[] } — one or many (e.g. everyone a bulk upload created).
 */
const activateEmployees = async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : [])
    .map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) return res.status(400).json({ message: 'Select at least one employee to activate.' });
  if (ids.length > 500) return res.status(400).json({ message: 'Activate at most 500 employees at a time.' });

  const results = [];
  try {
    for (const id of ids) {
      // One by one: each gets its own transaction + e-mail, so one failed
      // e-mail never blocks the others.
      // eslint-disable-next-line no-await-in-loop
      results.push(await activateOne(id, req.user.userId));
    }
  } catch (error) {
    console.error('Failed to activate employees:', error);
    return res.status(500).json({
      message: `Server error while activating employees (${results.filter((r) => r.status === 'activated').length} activated before the error).`,
      results
    });
  }

  const activated = results.filter((r) => r.status === 'activated').length;
  const failed = results.filter((r) => r.status === 'error').length;
  const skipped = results.filter((r) => r.status === 'skipped').length;
  const summary = [`${activated} activated`, failed ? `${failed} failed` : '', skipped ? `${skipped} already active` : '']
    .filter(Boolean).join(', ');
  return res.status(failed && !activated ? 502 : 200).json({
    message: ids.length === 1 ? results[0].message : `Activation done — ${summary}.`,
    activated,
    failed,
    skipped,
    results
  });
};

/**
 * Turns a manager reference from the sheet into an employee id. The
 * reference can be an Employee Code ("51") or a name in either order
 * ("Payal Chokshi" or HR's "Chokshi, Payal Hemil") — names are matched
 * on their words, ignoring order, commas and case; a middle name in
 * the sheet that isn't in Employee Master still matches.
 */
function nameTokens(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
}

function resolveEmployeeRef(directory, ref) {
  const value = String(ref ?? '').trim();
  if (!value) return {};

  const byCode = directory.find((e) => String(e.employee_code).toLowerCase() === value.toLowerCase());
  if (byCode) return { id: byCode.id, code: byCode.employee_code };

  // "Payal Chokshi (EMP1002)" — the template's drop-down: use the code.
  const bracketCode = /\(([^()]+)\)\s*$/.exec(value);
  if (bracketCode) {
    const code = bracketCode[1].trim().toLowerCase();
    const byBracket = directory.find((e) => String(e.employee_code).toLowerCase() === code);
    if (byBracket) return { id: byBracket.id, code: byBracket.employee_code };
  }

  const wanted = nameTokens(value);
  if (wanted.length === 0) return { warning: `"${value}" not found` };
  const wantedKey = [...wanted].sort().join(' ');

  const exact = directory.filter((e) => [...nameTokens(e.employee_name)].sort().join(' ') === wantedKey);
  if (exact.length === 1) return { id: exact[0].id, code: exact[0].employee_code };
  if (exact.length > 1) return { warning: `"${value}" matches more than one employee — use the Employee Code` };

  // Every word of the Employee Master name appears in the sheet's name
  // (e.g. master "Payal Chokshi", sheet "Chokshi, Payal Hemil").
  const partial = directory.filter((e) => {
    const tokens = nameTokens(e.employee_name);
    return tokens.length >= 2 && tokens.every((t) => wanted.includes(t));
  });
  if (partial.length === 1) return { id: partial[0].id, code: partial[0].employee_code };
  if (partial.length > 1) return { warning: `"${value}" matches more than one employee — use the Employee Code` };

  return { warning: `"${value}" not found in Employee Master` };
}

module.exports = {
  listEmployees,
  getEmployeeDropdown,
  createEmployee,
  emailNewPassword,
  unlockAccount,
  updateEmployee,
  deactivateEmployee,
  activateEmployees,
  bulkUploadEmployees
};
