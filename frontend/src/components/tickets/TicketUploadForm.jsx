import React, { useState } from 'react';
import FileDropzone from '../booking/FileDropzone';

/**
 * Shared upload form for the ticket/booking-confirmation/invoice.
 * `onUpload(file, pnrBookingId)` does the actual POST — the vendor page
 * calls it with the vendor session token attached, the Admin / HR page calls it
 * with the normal authenticated api instance (optionally also passing
 * a vendorId for the "on behalf of" case, handled by the caller).
 *
 * Reuses the SAME attachment component (file picker + Ctrl+V paste,
 * PDF/JPG/JPEG/PNG, 4MB max) as the travel request Step 4 attachments
 * and the expense claim bill uploads — no divergent file-upload UI
 * anywhere in the app.
 */
const TicketUploadForm = ({ onUpload, title = 'Upload Ticket / Booking Confirmation' }) => {
  const [files, setFiles] = useState([]);
  const [pnrBookingId, setPnrBookingId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (files.length === 0) return;

    setUploading(true);
    setMessage('');
    try {
      await onUpload(files[0], pnrBookingId);
      setMessage('Ticket uploaded successfully.');
      setFiles([]);
      setPnrBookingId('');
    } catch (err) {
      setMessage(err.response?.data?.message || 'Failed to upload ticket.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <form className="card border-0 shadow-sm p-4" onSubmit={handleSubmit}>
      <h6 className="fw-semibold mb-3">{title}</h6>

      {message && <div className={`alert ${message.includes('success') ? 'alert-success' : 'alert-danger'}`}>{message}</div>}

      <div className="row g-3">
        <div className="col-md-6">
          <label className="form-label">PNR / Booking ID</label>
          <input className="form-control" value={pnrBookingId} onChange={(e) => setPnrBookingId(e.target.value)} />
        </div>
        <div className="col-md-6">
          <FileDropzone label="Ticket File" multiple={false} files={files} onChange={setFiles} required />
        </div>
      </div>

      <button className="btn btn-primary mt-3" type="submit" disabled={files.length === 0 || uploading}>
        {uploading ? 'Uploading...' : 'Upload Ticket'}
      </button>
    </form>
  );
};

export default TicketUploadForm;
