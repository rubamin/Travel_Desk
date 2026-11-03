import React, { useState } from 'react';
import FileDropzone from '../booking/FileDropzone';

const BULK_ACCEPTED_TYPES = ['.csv', '.xlsx', '.xls'];
const BULK_MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB, matches backend/middleware/uploadMiddleware.js

/**
 * Reusable bulk-upload UI: file drop-zone (click / drag-drop / paste) +
 * submit + a per-row success/error report table. `onUpload(file)`
 * should call the relevant bulk-upload endpoint and return the
 * response body.
 */
const BulkUploadPanel = ({ onUpload, expectedColumns, onComplete, title = 'Bulk Upload', hint }) => {
  const [stagedFiles, setStagedFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');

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

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <h6 className="fw-semibold mb-2">{title}</h6>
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

            {report.results?.length > 0 && (
              <div className="table-responsive" style={{ maxHeight: '260px', overflowY: 'auto' }}>
                <table className="table table-sm table-bordered mb-0">
                  <thead className="table-light">
                    <tr>
                      <th>Row</th>
                      <th>Code</th>
                      <th>Status</th>
                      <th>Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.results.map((r, i) => (
                      <tr key={`${r.row}-${i}`} className={r.status === 'error' ? 'table-danger' : r.status === 'skipped' || /Warning:/.test(r.message || '') ? 'table-warning' : 'table-success'}>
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
          </div>
        )}
      </div>
    </div>
  );
};

export default BulkUploadPanel;
