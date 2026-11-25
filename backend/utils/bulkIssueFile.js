// ==========================================================
// "Download not-added rows" for every master-data bulk upload.
//
// attachIssueFile wraps res.json on a bulk-upload route: when the reply
// has a `results` table, it adds `issueFile` = { fileName, base64, count }
// — an Excel of every row that was NOT saved, with the columns exactly
// as uploaded plus "Excel Row", "Status" and "Reason". The admin can fix
// those rows in this file and upload it again.
//
// A row is "not added" when its status is error / skipped, or — when
// nothing was saved at all (committed: false) — every row of the file.
// ==========================================================
const XLSX = require('xlsx');
const { getParsedRows } = require('./spreadsheet');

const NOT_ADDED_STATUSES = new Set(['error', 'skipped']);
const NOT_SAVED_REASON = 'Not saved: the upload was stopped because of errors in this file (see the other rows).';

function buildIssueFile(body, parsedRows, originalName) {
  if (!body || !Array.isArray(body.results)) return null;
  const nothingSaved = body.committed === false;
  const byRow = new Map();
  body.results.forEach((r) => {
    if (r && r.row !== undefined && !byRow.has(r.row)) byRow.set(r.row, r);
  });

  const notAdded = [];
  if (parsedRows && parsedRows.length > 0) {
    parsedRows.forEach((row) => {
      const result = byRow.get(row.__rowNumber);
      const failed = result && NOT_ADDED_STATUSES.has(result.status);
      if (!failed && !nothingSaved) return;
      const { __rowNumber, ...columns } = row;
      notAdded.push({
        ...columns,
        'Excel Row': __rowNumber,
        Status: failed ? result.status : 'not saved',
        Reason: failed ? result.message : (result?.status === 'error' ? result.message : NOT_SAVED_REASON)
      });
    });
  } else {
    // Rows not available (should not happen): fall back to the result table.
    body.results.filter((r) => nothingSaved || NOT_ADDED_STATUSES.has(r.status)).forEach((r) => {
      notAdded.push({ 'Excel Row': r.row, Code: r.code || '', Status: r.status, Reason: r.message });
    });
  }
  if (notAdded.length === 0) return null;

  const sheet = XLSX.utils.json_to_sheet(notAdded);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, (parsedRows?.sheetName || 'Not added').slice(0, 31));
  const base = String(originalName || 'upload').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').trim() || 'upload';
  return {
    fileName: `${base} - not added rows.xlsx`,
    count: notAdded.length,
    base64: XLSX.write(workbook, { type: 'base64', bookType: 'xlsx' })
  };
}

function attachIssueFile(req, res, next) {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    try {
      const issueFile = buildIssueFile(body, getParsedRows(req.file?.buffer), req.file?.originalname);
      if (issueFile) return originalJson({ ...body, issueFile });
    } catch (error) {
      console.error('Could not build the not-added rows file (non-fatal):', error);
    }
    return originalJson(body);
  };
  next();
}

module.exports = { attachIssueFile, buildIssueFile };
