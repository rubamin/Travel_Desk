const XLSX = require('xlsx');

// The rows parsed from each uploaded file buffer, so the "not added rows"
// Excel (utils/bulkIssueFile.js) can repeat the original columns.
const parsedRowsByBuffer = new WeakMap();

/** Rows parseRowsFromBuffer returned for this buffer (or null). */
function getParsedRows(buffer) {
  return (buffer && parsedRowsByBuffer.get(buffer)) || null;
}

/**
 * Header text -> comparison key. Case, spaces, underscores and
 * punctuation are all ignored, so "EmployeeCode", "employee_code",
 * " Employee Code " and "Plant / Location" vs "PlantLocation" all match.
 */
function normalizeHeader(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function cellText(value) {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value.trim() : String(value).trim();
}

/**
 * Finds the header row inside one sheet: the first row (within the
 * first 15) that contains every one of `requiredHeaders` (each entry
 * may be a string or an array of alternative names). Returns -1 if
 * the sheet doesn't have such a row.
 */
function findHeaderRow(matrix, requiredHeaders) {
  const required = (requiredHeaders || []).map((h) => (Array.isArray(h) ? h : [h]).map(normalizeHeader));
  const limit = Math.min(matrix.length, 15);
  for (let r = 0; r < limit; r += 1) {
    const keys = new Set((matrix[r] || []).map(normalizeHeader).filter(Boolean));
    if (keys.size === 0) continue;
    if (required.length === 0) return r;
    if (required.every((alts) => alts.some((k) => keys.has(k)))) return r;
  }
  return -1;
}

function matrixToObjects(matrix, headerRowIndex) {
  const headers = (matrix[headerRowIndex] || []).map((h) => cellText(h));
  const rows = [];
  for (let r = headerRowIndex + 1; r < matrix.length; r += 1) {
    const line = matrix[r] || [];
    if (!line.some((v) => cellText(v) !== '')) continue; // skip blank lines
    const obj = { __rowNumber: r + 1 };
    headers.forEach((h, i) => {
      if (!h) return;
      obj[h] = cellText(line[i]);
    });
    rows.push(obj);
  }
  return rows;
}

/**
 * Parses an uploaded .csv/.xlsx/.xls buffer into row objects keyed by
 * the header row's text.
 *
 * options.requiredHeaders - headers that identify the right sheet and
 *   header row (strings or arrays of alternatives). The first sheet
 *   (preferred sheets first) that contains all of them is used, so the
 *   same "all in one" workbook can be uploaded on every master page.
 * options.preferredSheets - sheet names to try first.
 *
 * Every returned row also has `__rowNumber` (the real Excel row number)
 * for error reports. Throws an Error with a readable message when no
 * sheet has the expected headers.
 */
function parseRowsFromBuffer(buffer, options = {}) {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const { requiredHeaders = [], preferredSheets = [] } = options;

  const preferred = preferredSheets
    .map((name) => workbook.SheetNames.find((s) => normalizeHeader(s) === normalizeHeader(name)))
    .filter(Boolean);
  const order = [...new Set([...preferred, ...workbook.SheetNames])];

  for (const sheetName of order) {
    const sheet = workbook.Sheets[sheetName];
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false, blankrows: true });
    const headerRow = findHeaderRow(matrix, requiredHeaders);
    if (headerRow >= 0) {
      const rows = matrixToObjects(matrix, headerRow);
      rows.sheetName = sheetName;
      parsedRowsByBuffer.set(buffer, rows);
      return rows;
    }
  }

  if (requiredHeaders.length > 0) {
    const names = requiredHeaders.map((h) => (Array.isArray(h) ? h[0] : h)).join(', ');
    const error = new Error(`No sheet in this file has the expected columns (${names}). Download the template and use its column headings.`);
    error.isHeaderError = true;
    throw error;
  }
  return [];
}

/**
 * Case/space/punctuation-insensitive lookup of a column value. Pass a
 * string or an array of alternative header names; the first one that
 * exists in the row wins.
 */
function getCell(row, columnNames) {
  const names = Array.isArray(columnNames) ? columnNames : [columnNames];
  const keys = Object.keys(row);
  for (const name of names) {
    const target = normalizeHeader(name);
    const matchingKey = keys.find((key) => key !== '__rowNumber' && normalizeHeader(key) === target);
    if (matchingKey !== undefined) {
      const value = row[matchingKey];
      return typeof value === 'string' ? value.trim() : value;
    }
  }
  return '';
}

/** Excel "Y/Yes/True/1" -> true, "N/No/False/0" -> false, blank -> fallback. */
function parseYesNo(value, fallback = null) {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v) return fallback;
  if (['y', 'yes', 'true', '1', 'eligible', 'active'].includes(v)) return true;
  if (['n', 'no', 'false', '0', 'not eligible', 'inactive'].includes(v)) return false;
  return fallback;
}

/** "6,500" / "₹ 6500" / "6500.00" -> 6500; blank -> null; junk -> NaN. */
function parseAmount(value) {
  const v = String(value ?? '').replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

module.exports = { parseRowsFromBuffer, getParsedRows, getCell, normalizeHeader, parseYesNo, parseAmount };
