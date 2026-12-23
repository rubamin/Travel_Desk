// ==========================================================
// Excel templates for every bulk upload (Main Admin):
// Employee Master, Vendor Master, Org Master, Hotel Budget Policy,
// Travel Policy and Grade Mapping.
//
// Each template has: the data sheet (exact column headings the upload
// reads + one example row), a "Lists" sheet feeding the drop-downs, and
// a "How to fill" sheet. Drop-downs are either strict (only list values,
// e.g. Role, Y/N) or suggestions (pick or type, e.g. a manager's name).
// The lists come from the live data (roles, Org Master profit centers,
// employees, policy grades), so a template is always current.
//
// "Download current data" (buildDataExport) is the same workbook filled
// with every record already saved, in the same columns — so it can be
// edited and uploaded back. Columns marked "(info)" are only for reading:
// the upload ignores them.
// ==========================================================
const XLSX = require('xlsx');
const { addListValidations } = require('./excelTemplate');
const { ROLE_LABELS, assignableRoles } = require('./rbac');
const { listProfitCenters } = require('./orgLookup');
const { ALLOWED_VENDOR_TYPES } = require('./vendorTypes');

const TEMPLATE_ROWS = 2000;
const YES_NO = ['Y', 'N'];
const REQUEST_TYPES = ['Car', 'Train', 'Flight-Domestic', 'Flight-International'];

async function distinct(pool, sqlText) {
  try {
    return (await pool.request().query(sqlText)).recordset.map((r) => r.v).filter(Boolean);
  } catch (error) {
    return []; // table missing on an older database: no suggestions
  }
}

const policyGrades = (pool) => distinct(pool, `
  SELECT v FROM (
    SELECT LTRIM(RTRIM(grade_or_designation)) AS v FROM tbl_hotel_budget_policy
    UNION SELECT LTRIM(RTRIM(grade_or_designation)) FROM tbl_travel_policy
    UNION SELECT LTRIM(RTRIM(policy_grade)) FROM tbl_grade_policy_mapping
  ) x WHERE v <> '' ORDER BY v`);

/**
 * Template definitions. `lists` = drop-down columns:
 *   { column, title, values(pool) | values: [], strict }
 */
const ROLE_LABEL_SQL = `CASE e.role WHEN 'BusinessHead' THEN 'Business Head' WHEN 'HRAdmin' THEN 'Admin / HR'
  WHEN 'MainAdmin' THEN 'Main Admin' WHEN 'Manager' THEN 'Reporting Manager' ELSE e.role END`;

const TEMPLATES = {
  employees: {
    fileName: 'Employee Upload Template.xlsx',
    exportName: 'Employee Master',
    sheet: 'Employee Master',
    infoColumns: ['Status (info)'],
    exportSql: `
      SELECT e.employee_code AS EmployeeCode, e.employee_name AS EmployeeName, e.official_email AS OfficialEmail,
        e.mobile_number AS MobileNumber, e.designation AS Designation, e.grade AS Grade, e.department AS Department,
        e.profit_center AS ProfitCenter, e.company_code AS CompanyCode, e.plant_location AS PlantLocation,
        CASE WHEN rm.id IS NOT NULL THEN rm.employee_name + ' (' + rm.employee_code + ')' END AS ReportingManager,
        ${ROLE_LABEL_SQL} AS Role,
        CONVERT(VARCHAR(10), e.date_of_birth, 105) AS DateOfBirth,
        CASE WHEN bh.id IS NOT NULL THEN bh.employee_name + ' (' + bh.employee_code + ')' END AS BusinessHead,
        CASE WHEN e.is_active = 1 THEN 'Active' ELSE 'Inactive' END AS [Status (info)]
      FROM tbl_employees e
      LEFT JOIN tbl_employees rm ON rm.id = e.reporting_manager_id
      LEFT JOIN tbl_employees bh ON bh.id = e.business_head_id
      ORDER BY e.employee_code`,
    columns: ['EmployeeCode', 'EmployeeName', 'OfficialEmail', 'MobileNumber', 'Designation', 'Grade',
      'Department', 'ProfitCenter', 'CompanyCode', 'PlantLocation', 'ReportingManager', 'BusinessHead', 'Role', 'DateOfBirth'],
    example: async (lists) => ({
      EmployeeCode: 'EMP1001', EmployeeName: 'Ravi Patel', OfficialEmail: 'ravi.patel@company.com',
      MobileNumber: '9876543210', Designation: 'Executive', Grade: 'G5', Department: 'IT',
      ProfitCenter: lists.ProfitCenter[0] || '', CompanyCode: '1000', PlantLocation: 'Ahmedabad',
      ReportingManager: lists.ReportingManager[0] || '', BusinessHead: lists.BusinessHead[0] || '', Role: '', DateOfBirth: '15-08-1990'
    }),
    lists: [
      { column: 'Role', title: 'Role', strict: true, values: async () => assignableRoles().map((c) => ROLE_LABELS[c]) },
      { column: 'ProfitCenter', title: 'ProfitCenter', strict: true, values: (pool) => listProfitCenters(pool) },
      {
        column: 'ReportingManager',
        title: 'ReportingManager',
        strict: false,
        values: (pool) => distinct(pool, `
          SELECT employee_name + ' (' + employee_code + ')' AS v FROM tbl_employees
          WHERE is_active = 1 ORDER BY employee_name`)
      },
      {
        column: 'BusinessHead',
        title: 'BusinessHead',
        strict: false,
        values: (pool) => distinct(pool, `
          SELECT employee_name + ' (' + employee_code + ')' AS v FROM tbl_employees
          WHERE is_active = 1 AND role = 'BusinessHead' ORDER BY employee_name`)
      }
    ],
    notes: [
      'Fill one employee per row, starting at row 2 (row 2 is an example - replace or delete it).',
      'Required: EmployeeCode, EmployeeName, OfficialEmail, Designation, Grade, Department, ProfitCenter, CompanyCode, PlantLocation.',
      'ReportingManager: pick from the list, or type the manager\'s Employee Code OR Name (e.g. EMP1002, or Payal Chokshi). A manager in the same file is fine.',
      'BusinessHead: pick from the list, or type the Business Head\'s Employee Code OR Name. That person must have Role = Business Head (set it in their own row of this file, or in Employee Master).',
      'Leave BusinessHead BLANK to let the system find it: it goes up the Reporting Manager chain to the first person with the Business Head role.',
      'Role: pick from the list. Leave it BLANK to keep an existing employee\'s current role (a new employee then gets Employee).',
      'ProfitCenter: pick from the list (it comes from Org Master - add new ones there first).',
      'MobileNumber is optional (10 digits). DateOfBirth is optional (DD-MM-YYYY).',
      'New employees are created INACTIVE. Activate them in Employee Master to send the sign-in e-mail.'
    ]
  },
  vendors: {
    fileName: 'Vendor Upload Template.xlsx',
    exportName: 'Vendor Master',
    sheet: 'Vendor Master',
    exportSql: `
      SELECT vendor_code AS VendorCode, vendor_name AS VendorName, vendor_type AS VendorType,
        contact_person AS ContactPerson, email_id AS Email, mobile_number AS Mobile,
        CASE WHEN is_active = 1 THEN 'Y' ELSE 'N' END AS IsActive,
        CONVERT(VARCHAR(10), active_start_date, 23) AS ActiveStartDate,
        CONVERT(VARCHAR(10), active_end_date, 23) AS ActiveEndDate
      FROM tbl_vendors ORDER BY vendor_code`,
    columns: ['VendorCode', 'VendorName', 'VendorType', 'ContactPerson', 'Email', 'Mobile', 'IsActive', 'ActiveStartDate', 'ActiveEndDate'],
    example: async () => ({
      VendorCode: 'V001', VendorName: 'Sky Travels', VendorType: 'Flight, Hotel', ContactPerson: 'Amit Shah',
      Email: 'bookings@skytravels.com', Mobile: '9876543210', IsActive: 'Y', ActiveStartDate: '', ActiveEndDate: ''
    }),
    lists: [
      { column: 'VendorType', title: 'VendorType', strict: false, values: async () => [...ALLOWED_VENDOR_TYPES] },
      { column: 'IsActive', title: 'IsActive', strict: true, values: async () => YES_NO }
    ],
    notes: [
      'Required: VendorCode, VendorName, VendorType, Email, Mobile (10 digits).',
      `VendorType: pick one, or type several separated by commas (e.g. Flight, Hotel). Allowed: ${ALLOWED_VENDOR_TYPES.join(', ')}.`,
      'IsActive: Y or N (blank = Y). ActiveStartDate / ActiveEndDate are optional (YYYY-MM-DD).',
      'An existing VendorCode is updated; a new one is added.'
    ]
  },
  org: {
    fileName: 'Org Master Upload Template.xlsx',
    exportName: 'Org Master',
    sheet: 'Org Master',
    exportSql: `
      SELECT company_code AS CompanyCode, company_name AS CompanyName, business_unit AS BusinessUnit,
        division AS Division, plant_location AS PlantLocation, department AS Department, profit_center AS ProfitCenter,
        profit_center_name AS ProfitCenterName
      FROM tbl_organization ORDER BY company_code, profit_center`,
    columns: ['CompanyCode', 'CompanyName', 'BusinessUnit', 'Division', 'PlantLocation', 'Department', 'ProfitCenter', 'ProfitCenterName'],
    example: async () => ({
      CompanyCode: '1000', CompanyName: 'Rubamin Pvt Ltd', BusinessUnit: 'Metals', Division: 'Zinc',
      PlantLocation: 'Vadodara', Department: 'IT', ProfitCenter: '1009', ProfitCenterName: 'HO'
    }),
    lists: [],
    notes: [
      'Required: CompanyCode, ProfitCenter, PlantLocation.',
      'ProfitCenter: the first 4 digits are used (e.g. "1009A1005-IT" is saved as 1009).',
      'ProfitCenterName (optional): shown with the code in Book Travel (e.g. 1001 - Metal); blank keeps the existing name.',
      'Upload Org Master BEFORE Employee Master: every employee\'s Profit Center must exist here.'
    ]
  },
  hotelPolicy: {
    fileName: 'Hotel Policy Upload Template.xlsx',
    exportName: 'Hotel Budget Policy',
    sheet: 'Hotel Policy',
    infoColumns: ['Status (info)'],
    exportSql: `
      SELECT grade_or_designation AS PolicyGrade, city_tier AS CityClass, max_hotel_amount AS WithOvernightStay,
        no_overnight_amount AS WithoutOvernightStay, journey_allowance AS JourneyAllowance,
        CASE WHEN at_actuals = 1 THEN 'Y' ELSE 'N' END AS AtActuals, remarks AS Remarks,
        CASE WHEN is_active = 0 THEN 'Inactive' ELSE 'Active' END AS [Status (info)]
      FROM tbl_hotel_budget_policy ORDER BY grade_or_designation, city_tier`,
    columns: ['PolicyGrade', 'CityClass', 'WithOvernightStay', 'WithoutOvernightStay', 'JourneyAllowance', 'AtActuals', 'Remarks'],
    example: async (lists) => ({
      PolicyGrade: lists.PolicyGrade[0] || 'Grade-II and Grade-III', CityClass: 'A', WithOvernightStay: '6500',
      WithoutOvernightStay: '1200', JourneyAllowance: '500', AtActuals: 'N', Remarks: ''
    }),
    lists: [
      { column: 'PolicyGrade', title: 'PolicyGrade', strict: false, values: policyGrades },
      { column: 'CityClass', title: 'CityClass', strict: true, values: async () => ['A', 'B'] },
      { column: 'AtActuals', title: 'AtActuals', strict: true, values: async () => YES_NO }
    ],
    notes: [
      'Required: PolicyGrade, CityClass.',
      "PolicyGrade: pick an existing grade band or type a new one. CityClass: A (Mumbai, Kolkata, Delhi, Chennai, Bangalore) or B (all other cities).",
      'Amounts are Rs per day (numbers only). AtActuals: Y or N.'
    ]
  },
  travelPolicy: {
    fileName: 'Travel Policy Upload Template.xlsx',
    exportName: 'Travel Policy',
    sheet: 'Travel Policy',
    infoColumns: ['Status (info)'],
    exportSql: `
      SELECT grade_or_designation AS PolicyGrade, request_type AS RequestType,
        CASE WHEN is_eligible = 1 THEN 'Y' ELSE 'N' END AS Eligible, travel_class AS ClassOfTravel,
        max_amount AS MaxAmount, remarks AS Remarks,
        CASE WHEN is_active = 0 THEN 'Inactive' ELSE 'Active' END AS [Status (info)]
      FROM tbl_travel_policy ORDER BY grade_or_designation, request_type`,
    columns: ['PolicyGrade', 'RequestType', 'Eligible', 'ClassOfTravel', 'MaxAmount', 'Remarks'],
    example: async (lists) => ({
      PolicyGrade: lists.PolicyGrade[0] || 'Grade-II and Grade-III', RequestType: 'Train', Eligible: 'Y',
      ClassOfTravel: '2A', MaxAmount: '3000', Remarks: ''
    }),
    lists: [
      { column: 'PolicyGrade', title: 'PolicyGrade', strict: false, values: policyGrades },
      { column: 'RequestType', title: 'RequestType', strict: true, values: async () => REQUEST_TYPES },
      { column: 'Eligible', title: 'Eligible', strict: true, values: async () => YES_NO }
    ],
    notes: [
      'Required: PolicyGrade, RequestType. One row per grade + request type.',
      `RequestType: ${REQUEST_TYPES.join(', ')}. Eligible: Y or N (blank = Y).`,
      'MaxAmount: Rs (numbers only), blank = no cap.'
    ]
  },
  gradeMapping: {
    fileName: 'Grade Mapping Upload Template.xlsx',
    exportName: 'Grade Mapping',
    sheet: 'Grade Mapping',
    infoColumns: ['Employees (info)', 'Status (info)'],
    exportSql: `
      SELECT m.employee_grade AS EmployeeGrade, m.policy_grade AS PolicyGrade, m.remarks AS Remarks,
        (SELECT COUNT(*) FROM tbl_employees e WHERE e.grade = m.employee_grade AND e.is_active = 1) AS [Employees (info)],
        CASE WHEN m.is_active = 0 THEN 'Inactive' ELSE 'Active' END AS [Status (info)]
      FROM tbl_grade_policy_mapping m ORDER BY m.employee_grade`,
    columns: ['EmployeeGrade', 'PolicyGrade', 'Remarks'],
    example: async (lists) => ({
      EmployeeGrade: lists.EmployeeGrade[0] || 'G5', PolicyGrade: lists.PolicyGrade[0] || 'Grade-II and Grade-III', Remarks: ''
    }),
    lists: [
      {
        column: 'EmployeeGrade',
        title: 'EmployeeGrade',
        strict: false,
        values: (pool) => distinct(pool, `SELECT DISTINCT LTRIM(RTRIM(grade)) AS v FROM tbl_employees
          WHERE grade IS NOT NULL AND LTRIM(RTRIM(grade)) <> '' ORDER BY v`)
      },
      { column: 'PolicyGrade', title: 'PolicyGrade', strict: false, values: policyGrades }
    ],
    notes: [
      'Required: EmployeeGrade, PolicyGrade.',
      'EmployeeGrade: the grade written on employees in Employee Master. PolicyGrade: the grade band used in Travel / Hotel Policy.'
    ]
  }
};

async function buildWorkbook(pool, def, dataRows) {
  const lists = {};
  for (const list of def.lists) {
    // eslint-disable-next-line no-await-in-loop
    lists[list.column] = (await list.values(pool)) || [];
  }
  const columns = dataRows ? [...def.columns, ...(def.infoColumns || [])] : def.columns;
  const example = dataRows ? null : await def.example(lists);
  const body = dataRows
    ? dataRows.map((r) => columns.map((c) => (r[c] === null || r[c] === undefined ? '' : r[c])))
    : [def.columns.map((c) => example[c] ?? '')];
  const sheet = XLSX.utils.aoa_to_sheet([columns, ...body]);
  sheet['!cols'] = columns.map((c) => ({ wch: Math.max(14, c.length + 2, /Manager|BusinessHead/.test(c) ? 30 : 0) }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, def.sheet);

  const validations = [];
  if (def.lists.length > 0) {
    const height = Math.max(...def.lists.map((l) => lists[l.column].length), 0);
    const listRows = [def.lists.map((l) => l.title)];
    for (let i = 0; i < height; i += 1) listRows.push(def.lists.map((l) => lists[l.column][i] ?? ''));
    const listSheet = XLSX.utils.aoa_to_sheet(listRows);
    listSheet['!cols'] = def.lists.map(() => ({ wch: 28 }));
    XLSX.utils.book_append_sheet(workbook, listSheet, 'Lists');

    def.lists.forEach((l, i) => {
      const count = lists[l.column].length;
      if (count === 0) return;
      const target = XLSX.utils.encode_col(def.columns.indexOf(l.column));
      const source = XLSX.utils.encode_col(i);
      validations.push({
        sqref: `${target}2:${target}${TEMPLATE_ROWS}`,
        formula: `Lists!$${source}$2:$${source}$${count + 1}`,
        strict: l.strict,
        message: `Pick ${l.column} from the drop-down list.`
      });
    });
  }

  const notes = XLSX.utils.aoa_to_sheet([[`How to fill the ${def.sheet} sheet`], ...def.notes.map((n) => [n]),
    ...(dataRows ? [['This file holds the data saved today. Change rows and upload it again to update them; columns marked (info) are ignored by the upload.']] : []),
    ['Do not rename the column headings or the sheets. Download a fresh template to get the latest lists.']]);
  notes['!cols'] = [{ wch: 130 }];
  XLSX.utils.book_append_sheet(workbook, notes, 'How to fill');

  return addListValidations(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), 1, validations);
}

/** Builds the empty template for `name`. Returns { fileName, buffer } or null for an unknown name. */
async function buildUploadTemplate(pool, name) {
  const def = TEMPLATES[name];
  if (!def) return null;
  return { fileName: def.fileName, buffer: await buildWorkbook(pool, def, null) };
}

/** Every saved record of `name` in the template's layout. Returns { fileName, buffer, count } or null. */
async function buildDataExport(pool, name) {
  const def = TEMPLATES[name];
  if (!def) return null;
  const rows = (await pool.request().query(def.exportSql)).recordset;
  const today = new Date().toISOString().slice(0, 10);
  return {
    fileName: `${def.exportName} ${today}.xlsx`,
    buffer: await buildWorkbook(pool, def, rows),
    count: rows.length
  };
}

module.exports = { buildUploadTemplate, buildDataExport, TEMPLATE_NAMES: Object.keys(TEMPLATES) };
