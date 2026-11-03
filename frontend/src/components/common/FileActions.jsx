import React, { useState } from 'react';
import { Download, Eye } from 'lucide-react';
import { downloadFile, viewFile } from '../../utils/fileAccess';

/**
 * "View" and "Download" buttons for one stored file. `url` is an API
 * path such as /requests/5/files/ticket/3 (see utils/fileAccess.js).
 */
const FileActions = ({ url, filename, size = 'sm' }) => {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const run = async (kind, e) => {
    e.stopPropagation();
    setError('');
    setBusy(kind);
    try {
      if (kind === 'view') await viewFile(url);
      else await downloadFile(url, filename);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <span className="d-inline-flex flex-column align-items-end">
      <span className="d-inline-flex gap-1">
        <button type="button" className={`btn btn-${size} btn-outline-primary`} onClick={(e) => run('view', e)} disabled={Boolean(busy)} title="View">
          <Eye size={14} className="me-1" />{busy === 'view' ? 'Opening...' : 'View'}
        </button>
        <button type="button" className={`btn btn-${size} btn-outline-secondary`} onClick={(e) => run('download', e)} disabled={Boolean(busy)} title="Download">
          <Download size={14} className="me-1" />{busy === 'download' ? 'Downloading...' : 'Download'}
        </button>
      </span>
      {error && <span className="text-danger small mt-1">{error}</span>}
    </span>
  );
};

export default FileActions;
