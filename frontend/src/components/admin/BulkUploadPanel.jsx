import React, { useState } from 'react';
import api from '../../services/api';
import FileDropzone from '../booking/FileDropzone';
import { useColumnFilters, FilterRow, filterRows } from '../common/ColumnFilters';
import TableFooter from '../common/TableFooter';

/**
 * Downloads an Excel from the server: the empty template of a bulk upload,
 * or (`/export`) every record already saved, in the same columns
 * (backend/utils/uploadTemplates.js).
 */
async function downloadExcel(path, templateName) {
  const response = await api.get(path, { responseType: 'blob' });
  const disposition = response.headers?.['content-disposition'] || '';
  const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] || `${templateName}.xlsx`;
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves a base64 .xlsx (issueFile from the server) as a download. */
function downloadBase64Xlsx({ base64, fileName }) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const BULK_ACCEPTED_TYPES = ['.csv', '.xlsx', '.xls'];
const BULK_MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB, matches backend/middleware/uploadMiddleware.js

/**
 * Reusable bulk-upload UI: file drop-zone (click / drag-drop / paste) +
 * submit + a per-row success/error report table. `onUpload(file)`
 * should call the relevant bulk-upload endpoint and return the
 * response body. `templateName` (employees, vendors, org, hotelPolicy,
 * travelPolicy, gradeMapping) shows a "Download Excel template" button:
 * the right columns, drop-down lists and a "How to fill" sheet.
 * When some rows were not added, the server sends `issueFile` and a
 * "Download not-added rows" button appears: those rows with the reason,
 * ready to fix and upload again.
 */
const BulkUploadPanel = ({ onUpload, expectedColumns, onComplete, title = 'Bulk Upload', hint, templateName }) => {
  const [stagedFiles, setStagedFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState('');
  const cf = useColumnFilters();

  // kind: 'template' (empty, with drop-downs) | 'data' (everything saved)
  const download = async (kind) => {
    setDownloading(kind);
    setError('');
    try {
      const path = kind === 'data' ? `/admin/templates/${templateName}/export` : `/admin/templates/${templateName}`;
      await downloadExcel(path, templateName);
    } catch (err) {
      // The error body of a blob request is a Blob: read the server's message.
      let detail = '';
      try {
        const text = err.response?.data instanceof Blob ? await err.response.data.text() : '';
        detail = text ? JSON.parse(text).message : '';
      } catch (parseError) {
        detail = '';
      }
      const status = err.response?.status;
      setError(`Could not download the Excel${status ? ` (error ${status})` : ' (the server did not answer - is the backend running?)'}${detail ? `: ${detail}` : '.'}`
        + (status === 404 ? ' Restart the backend and refresh this page (Ctrl+F5).' : ''));
    } finally {
      setDownloading('');
    }
  };

  const file = stagedFiles[0] || null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!file) return;

    setUploading(true);
    setError('');
    setReport(null);

    try {
      const response = await onUpload(file);
      setReport(response);
      onComplete?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Bulk upload failed.');
      // A validation-only failure (no DB rows touched) still comes back
      // with a results array on the error response body.
      if (err.response?.data?.results) {
        setReport(err.response.data);
      }
    } finally {
      setUploading(false);
    }
  };

  const shownResults = filterRows(report?.results || [], cf.debounced, {
    row: (r) => r.row,
    code: (r) => r.code || r.employeeCode || r.vendorCode,
    status: (r) => r.status,
    message: (r) => r.message
  }, ['status']);

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <h6 className="fw-semibold mb-0">{title}</h6>
          {templateName && (
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-sm btn-outline-success" onClick={() => download('template')} disabled={Boolean(downloading)}
                title="Empty file with the right columns and drop-down lists">
                {downloading === 'template' ? 'Preparing...' : 'Download Excel template'}
              </button>
              <button type="button" className="btn btn-sm btn-success" onClick={() => download('data')} disabled={Boolean(downloading)}
                title="Everything already saved, in the same columns - edit it and upload it back">
                {downloading === 'data' ? 'Preparing...' : 'Download current data (Excel)'}
              </button>
            </div>
          )}
        </div>
        <p className="text-muted small mb-1">
          Expected columns: <code>{expectedColumns}</code>.
        </p>
        <p className="text-muted small mb-3">
          {hint || 'You can upload the full "Travel Desk Master Upload" workbook here — the right sheet is picked automatically.'}
        </p>

        <form onSubmit={handleSubmit}>
          <FileDropzone
            label="File"
            multiple={false}
            files={stagedFiles}
            onChange={setStagedFiles}
            accept={BULK_ACCEPTED_TYPES}
            maxSizeBytes={BULK_MAX_FILE_SIZE}
          />
          <button className="btn btn-outline-primary btn-sm mt-2" type="submit" disabled={!file || uploading}>
            {uploading ? 'Uploading...' : 'Upload'}
          </button>
        </form>

        {error && <div className="alert alert-danger mt-3 mb-0">{error}</div>}

        {report && (
          <div className="mt-3">
            <div className={`alert ${report.committed ? 'alert-success' : 'alert-warning'} py-2`}>
              {report.message} — {report.successCount} succeeded, {report.errorCount} failed{report.skippedCount ? `, ${report.skippedCount} skipped` : ''} out of {report.totalRows} row(s).
              {!report.committed && ' No rows were saved.'}
            </div>

            {report.issueFile && (
              <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                <button type="button" className="btn btn-sm btn-danger" onClick={() => downloadBase64Xlsx(report.issueFile)}>
                  Download not-added rows (Excel) — {report.issueFile.count}
                </button>
                <span className="small text-muted">The rows that were not added, with the reason. Fix them in this file and upload it again.</span>
              </div>
            )}

            {report.results?.length > 0 && (
              <div className="table-responsive" style={{ maxHeight: '260px', overflowY: 'auto' }}>
                <table className="table table-sm table-bordered mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Sr. No</th>
                      <th>Row</th>
                      <th>Code</th>
                      <th>Status</th>
                      <th>Message</th>
                    </tr>
                    <FilterRow columns={[null, { key: 'row' }, { key: 'code' }, { key: 'status', options: [...new Set(report.results.map((r) => r.status))] }, { key: 'message' }]} {...cf.rowProps} />
                  </thead>
                  <tbody>
                    {shownResults.map((r, i) => (
                      <tr key={`${r.row}-${i}`} className={r.status === 'error' ? 'table-danger' : r.status === 'skipped' || /Warning:/.test(r.message || '') ? 'table-warning' : 'table-success'}>
                        <td>{i + 1}</td>
                        <td>{r.row}</td>
                        <td>{r.code || r.employeeCode || r.vendorCode || '—'}</td>
                        <td>{r.status}</td>
                        <td>{r.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {report.results?.length > 0 && (
              <TableFooter className="mt-1" total={shownResults.length} unfilteredTotal={report.results.length} filtered={cf.active} />
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default BulkUploadPanel;
