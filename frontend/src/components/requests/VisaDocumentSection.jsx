import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import FileDropzone from '../booking/FileDropzone';
import { formatDate } from '../../utils/dateFormat';
import FileActions from '../common/FileActions';
import { requestFileUrl } from '../../utils/fileAccess';

const STATUS_BADGE = { Requested: 'bg-warning text-dark', Submitted: 'bg-info text-dark', Completed: 'bg-success' };

/**
 * `canRequest` — true for Admin / HR/MainAdmin handling this request,
 * lets them trigger a new visa document request.
 * `canUpload` — true for the traveler themselves, or Admin / HR on their
 * behalf — both use the exact same upload endpoint/component.
 */
const VisaDocumentSection = ({ requestId, canRequest, canUpload }) => {
  const [status, setStatus] = useState(null);
  const [files, setFiles] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await api.get(`/requests/${requestId}/visa-documents`);
      setStatus(response.data);
    } catch (err) {
      // non-fatal — just means nothing to show
    }
  }, [requestId]);

  useEffect(() => { load(); }, [load]);

  const handleRequestDocs = async () => {
    setBusy(true);
    setMessage('');
    try {
      await api.post(`/hr/requests/${requestId}/request-visa-docs`);
      setMessage('Visa document request sent to the traveler.');
      load();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to request visa documents.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async () => {
    if (files.length === 0) return;
    setBusy(true);
    setMessage('');
    try {
      const formData = new FormData();
      files.forEach((file) => formData.append('visaDocs', file));
      await api.post(`/requests/${requestId}/visa-documents`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setMessage('Visa documents uploaded.');
      setFiles([]);
      load();
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to upload visa documents.');
    } finally {
      setBusy(false);
    }
  };

  // Nothing requested yet, and nobody here can request it — don't
  // clutter the page with an empty visa section.
  if (!status?.visaRequest && !canRequest) return null;

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <div className="d-flex justify-content-between align-items-center mb-3">
          <h6 className="fw-semibold mb-0">Visa Documents</h6>
          {canRequest && (
            <button className="btn btn-sm btn-outline-primary" onClick={handleRequestDocs} disabled={busy} type="button">
              {status?.visaRequest ? 'Request Again' : 'Request Visa Documents'}
            </button>
          )}
        </div>

        {message && <div className="alert alert-info py-2">{message}</div>}

        {status?.visaRequest ? (
          <>
            <div className="mb-2">
              <span className={`badge ${STATUS_BADGE[status.visaRequest.status] || 'bg-secondary'}`}>{status.visaRequest.status}</span>
              <span className="text-muted small ms-2">
                Requested by {status.visaRequest.requested_by_name} on {formatDate(status.visaRequest.requested_at)}
              </span>
            </div>

            {status.documents.length > 0 && (
              <ul className="list-unstyled small mb-3">
                {status.documents.map((d) => (
                  <li key={d.attachment_id} className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
                    <span>{d.original_name || 'Visa document'} <span className="text-muted">({formatDate(d.uploaded_at)})</span></span>
                    <FileActions url={requestFileUrl(requestId, 'attachment', d.attachment_id)} filename={d.original_name || 'visa-document'} />
                  </li>
                ))}
              </ul>
            )}

            {canUpload && status.visaRequest.status !== 'Completed' && (
              <div>
                <FileDropzone label="Upload Visa Documents" multiple files={files} onChange={setFiles} />
                <button className="btn btn-primary mt-2" onClick={handleUpload} disabled={busy || files.length === 0} type="button">
                  Upload
                </button>
              </div>
            )}
          </>
        ) : (
          <p className="text-muted small mb-0">No visa document request yet.</p>
        )}
      </div>
    </div>
  );
};

export default VisaDocumentSection;
