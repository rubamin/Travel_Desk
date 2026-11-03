import React, { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import api from '../../services/api';
import FileActions from '../common/FileActions';
import { formatDateTime } from '../../utils/dateFormat';
import { formatFileSize, requestFileUrl } from '../../utils/fileAccess';

const ATTACHMENT_LABELS = { Aadhaar: 'Aadhaar Card', Visa: 'Visa document', Other: 'Attachment' };

/**
 * One place to see every file on a request — booking documents
 * (Aadhaar, attachments, pasted screenshots), visa documents, tickets
 * and expense bills — each with View and Download. The backend only
 * returns what this user may see (e.g. unapproved tickets stay hidden
 * from the traveler until Admin / HR approves them).
 */
const RequestFilesPanel = ({ requestId, refreshKey }) => {
  const [files, setFiles] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    api.get(`/requests/${requestId}/files`)
      .then((res) => { if (active) setFiles(res.data); })
      .catch((err) => { if (active) setError(err.response?.data?.message || 'Could not load documents.'); });
    return () => { active = false; };
  }, [requestId, refreshKey]);

  const bookingDocs = (files?.attachments || []).filter((a) => a.file_type !== 'Visa');
  const visaDocs = (files?.attachments || []).filter((a) => a.file_type === 'Visa');

  const groups = [
    {
      title: 'Booking documents',
      kind: 'attachment',
      rows: bookingDocs.map((a) => ({
        id: a.file_id,
        name: a.original_name || ATTACHMENT_LABELS[a.file_type] || 'Attachment',
        meta: [a.is_paste_screenshot ? 'Pasted screenshot' : ATTACHMENT_LABELS[a.file_type], formatFileSize(a.file_size_bytes), formatDateTime(a.uploaded_at), a.uploaded_by_name && `by ${a.uploaded_by_name}`]
      }))
    },
    {
      title: 'Visa documents',
      kind: 'attachment',
      rows: visaDocs.map((a) => ({
        id: a.file_id,
        name: a.original_name || 'Visa document',
        meta: [formatFileSize(a.file_size_bytes), formatDateTime(a.uploaded_at), a.uploaded_by_name && `by ${a.uploaded_by_name}`]
      }))
    },
    {
      title: 'Tickets',
      kind: 'ticket',
      rows: (files?.tickets || []).map((t) => ({
        id: t.file_id,
        name: t.original_name || 'Ticket',
        meta: [t.pnr_booking_id && `PNR ${t.pnr_booking_id}`, t.vendor_name, formatDateTime(t.uploaded_at), !t.hr_approved_at && 'Waiting for Admin / HR approval']
      }))
    },
    {
      title: 'Expense bills',
      kind: 'bill',
      rows: (files?.bills || []).map((b) => ({
        id: b.file_id,
        name: b.original_name || 'Bill',
        meta: [b.expense_type, b.description, formatFileSize(b.file_size_bytes), formatDateTime(b.uploaded_at)]
      }))
    }
  ].filter((g) => g.rows.length > 0);

  return (
    <div className="card border-0 shadow-sm mb-4">
      <div className="card-body">
        <h6 className="fw-semibold mb-3">Documents &amp; Tickets</h6>
        {error && <div className="text-danger small">{error}</div>}
        {!error && files === null && <div className="text-muted small">Loading documents...</div>}
        {!error && files !== null && groups.length === 0 && (
          <p className="text-muted mb-0">Nothing has been uploaded on this request yet.</p>
        )}
        {groups.map((group) => (
          <div key={group.title} className="mb-3">
            <div className="small text-muted fw-semibold mb-2">{group.title}</div>
            <ul className="list-unstyled mb-0">
              {group.rows.map((row) => (
                <li key={`${group.kind}-${row.id}`} className="d-flex flex-wrap justify-content-between align-items-center gap-2 border rounded p-2 mb-2">
                  <div className="d-flex align-items-center gap-2" style={{ minWidth: 0 }}>
                    <FileText size={16} className="text-muted flex-shrink-0" />
                    <div style={{ minWidth: 0 }}>
                      <div className="small fw-semibold text-truncate">{row.name}</div>
                      <div className="text-muted" style={{ fontSize: '0.75rem' }}>{row.meta.filter(Boolean).join(', ')}</div>
                    </div>
                  </div>
                  <FileActions url={requestFileUrl(requestId, group.kind, row.id)} filename={row.name} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
};

export default RequestFilesPanel;
