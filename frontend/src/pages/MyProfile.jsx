import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Trash2, Upload } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import useFileInput from '../hooks/useFileInput';
import FileUploadHelp from '../components/common/FileUploadHelp';
import FileActions from '../components/common/FileActions';
import { savedDocumentFileUrl } from '../utils/fileAccess';
import MyLeavePanel from '../components/profile/MyLeavePanel';

// Users who can be mapped on the Admin / HR & Finance Mapping screen —
// their leave moves their work to their alternate.
const LEAVE_ROLES = ['HRAdmin', 'Finance'];

const DOCUMENT_ACCEPTED_TYPES = ['.pdf', '.jpg', '.jpeg', '.png'];
const DOCUMENT_MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB, matches backend/middleware/uploadMiddleware.js

const emptyForm = {
  name_as_per_aadhaar: '',
  frequent_flyer_number: '',
  passport_number: '',
  aadhaar_number: '',
  other_govt_id_type: '',
  other_govt_id_number: ''
};

// Which saved-document type each field pairs with, so its uploader
// sits right next to the number it backs up.
const DOCUMENT_TYPES = [
  { type: 'Aadhaar', label: 'Aadhaar Card' },
  { type: 'Passport', label: 'Passport' },
  { type: 'OtherGovtId', label: 'Other Govt ID' }
];

const SavedDocumentRow = ({ type, label, document, onUploaded, onRemoved }) => {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const uploadFile = async (file) => {
    setUploading(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('document', file);
      formData.append('document_type', type);
      const response = await api.post('/employees/me/documents', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      onUploaded(response.data.documents);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to upload document.');
    } finally {
      setUploading(false);
    }
  };

  // One path for all three input methods (click, drag-drop, paste) —
  // same validation the full FileDropzone box uses, just without its UI.
  const handleFilesSelected = (validFiles, errors) => {
    setError(errors[0] || '');
    const file = validFiles[0];
    if (file) uploadFile(file);
  };

  const { inputRef, isDragActive, acceptAttr, handleInputChange, dropzoneHandlers } = useFileInput({
    acceptedTypes: DOCUMENT_ACCEPTED_TYPES,
    maxSizeBytes: DOCUMENT_MAX_FILE_SIZE,
    multiple: false,
    onFilesSelected: handleFilesSelected
  });

  const handleRemove = async () => {
    if (!window.confirm(`Remove the saved ${label}?`)) return;
    try {
      await api.delete(`/employees/me/documents/${type}`);
      onRemoved(type);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to remove document.');
    }
  };

  return (
    <div
      className={`d-flex justify-content-between align-items-center border rounded p-2 mb-2 ${isDragActive ? 'border-primary' : ''}`}
      style={{
        backgroundColor: isDragActive ? 'var(--td-primary-tint)' : undefined,
        transition: 'background-color 0.15s ease, border-color 0.15s ease'
      }}
      tabIndex={0}
      title="You can also drag a file here or press Ctrl+V to paste"
      {...dropzoneHandlers}
    >
      <div className="d-flex align-items-center gap-2">
        <FileText size={16} className="text-muted" />
        <div>
          <div className="small fw-semibold">{label}</div>
          {document ? (
            <div className="text-muted" style={{ fontSize: '0.75rem' }}>{document.original_name || 'Saved on file'}</div>
          ) : (
            <div className="text-muted" style={{ fontSize: '0.75rem' }}>No document saved yet.</div>
          )}
          {error && <div className="text-danger" style={{ fontSize: '0.75rem' }}>{error}</div>}
        </div>
      </div>
      <div className="d-flex align-items-center gap-2">
        {document && (
          <FileActions url={savedDocumentFileUrl(type)} filename={document.original_name || `${label}`} />
        )}
        {document && (
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={handleRemove} title="Remove">
            <Trash2 size={14} />
          </button>
        )}
        <label className="btn btn-sm btn-outline-primary mb-0">
          <Upload size={14} className="me-1" />
          {uploading ? 'Uploading...' : document ? 'Replace' : 'Upload'}
          <input
            ref={inputRef}
            type="file"
            accept={acceptAttr}
            hidden
            disabled={uploading}
            onChange={handleInputChange}
          />
        </label>
      </div>
    </div>
  );
};

const MyProfile = () => {
  const { user, role } = useAuth();
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [documents, setDocuments] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user?.userId) return;
    api.get(`/employees/${user.userId}/profile`).then((response) => {
      const p = response.data.profile;
      setProfile(p);
      setDocuments(p.savedDocuments || []);
      setForm({
        name_as_per_aadhaar: p.name_as_per_aadhaar || '',
        frequent_flyer_number: p.frequent_flyer_number || '',
        passport_number: p.passport_number || '',
        aadhaar_number: p.aadhaar_number || '',
        other_govt_id_type: p.other_govt_id_type || '',
        other_govt_id_number: p.other_govt_id_number || ''
      });
    }).catch((err) => setError(err.response?.data?.message || 'Failed to load your profile.'));
  }, [user]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const response = await api.put('/employees/me/preferences', form);
      setProfile(response.data.profile);
      setMessage('Preferences saved. These will auto-fill on your next travel request.');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  if (!profile) {
    return <div className="p-4 text-muted">Loading...</div>;
  }

  return (
    <div className="p-4">
      <h2 className="fw-bold mb-1">My Profile</h2>
      <p className="text-muted mb-4">Saved preferences auto-fill your travel requests — you can still override them per request.</p>

      {error && <div className="alert alert-danger">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}

      <div className="row g-4">
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm mb-4">
            <div className="card-body">
              <h6 className="fw-semibold mb-3">Identity</h6>
              <div className="row g-3">
                <div className="col-md-6"><label className="form-label">Employee Code</label><input className="form-control" value={profile.employee_code} disabled /></div>
                <div className="col-md-6"><label className="form-label">Name</label><input className="form-control" value={profile.employee_name} disabled /></div>
                <div className="col-md-6"><label className="form-label">Email</label><input className="form-control" value={profile.official_email} disabled /></div>
                <div className="col-md-6"><label className="form-label">Mobile</label><input className="form-control" value={profile.mobile_number || '—'} disabled /></div>
                <div className="col-md-6"><label className="form-label">Designation</label><input className="form-control" value={profile.designation} disabled /></div>
                <div className="col-md-6"><label className="form-label">Grade</label><input className="form-control" value={profile.grade} disabled /></div>
                {/* Only the age — the Date of Birth is kept by Main Admin and never shown here. */}
                <div className="col-md-6">
                  <label className="form-label">Age</label>
                  <input className="form-control" value={profile.age_years ?? 'Not on record — ask Main Admin to add your Date of Birth'} disabled />
                </div>
                <div className="col-md-6"><label className="form-label">Role</label><input className="form-control" value={role} disabled /></div>
                <div className="col-md-6"><label className="form-label">Manager</label><input className="form-control" value={profile.reporting_manager_name || '—'} disabled /></div>
              </div>
              <p className="text-muted small mt-2 mb-0">
                Identity/org fields are managed by MainAdmin via Employee Master — contact them for changes here.
              </p>
            </div>
          </div>

          <div className="card border-0 shadow-sm">
            <div className="card-body d-flex justify-content-between align-items-center">
              <div>
                <h6 className="fw-semibold mb-1">Password</h6>
                <p className="text-muted small mb-0">Change the password used to sign in to Travel Desk.</p>
              </div>
              <Link to="/change-password" className="btn btn-outline-primary">Change Password</Link>
            </div>
          </div>
        </div>

        <div className="col-lg-6">
          <form className="card border-0 shadow-sm" onSubmit={handleSubmit}>
            <div className="card-body">
              <h6 className="fw-semibold mb-3">Saved Travel Preferences</h6>
              <div className="row g-3">
                <div className="col-12">
                  <label className="form-label">Name as per Aadhaar</label>
                  <input
                    className="form-control"
                    name="name_as_per_aadhaar"
                    value={form.name_as_per_aadhaar}
                    onChange={handleChange}
                    maxLength={150}
                    placeholder={profile.employee_name}
                  />
                  <div className="form-text">
                    Exactly as printed on your Aadhaar card — filled in automatically as the booking name on train tickets.
                  </div>
                </div>
                <div className="col-md-6">
                  <label className="form-label">Frequent Flyer Number</label>
                  <input className="form-control" name="frequent_flyer_number" value={form.frequent_flyer_number} onChange={handleChange} />
                </div>
                <div className="col-md-6">
                  <label className="form-label">Passport Number</label>
                  <input className="form-control" name="passport_number" value={form.passport_number} onChange={handleChange} />
                </div>
                <div className="col-md-6">
                  <label className="form-label">Aadhaar Number</label>
                  <input className="form-control" name="aadhaar_number" value={form.aadhaar_number} onChange={handleChange} />
                </div>
                <div className="col-md-6">
                  <label className="form-label">Other Govt ID Type</label>
                  <input className="form-control" name="other_govt_id_type" value={form.other_govt_id_type} onChange={handleChange} placeholder="e.g. Driving License" />
                </div>
                <div className="col-md-6">
                  <label className="form-label">Other Govt ID Number</label>
                  <input className="form-control" name="other_govt_id_number" value={form.other_govt_id_number} onChange={handleChange} />
                </div>
              </div>
              <button className="btn btn-primary mt-3" type="submit" disabled={saving}>
                {saving ? 'Saving...' : 'Save Preferences'}
              </button>
            </div>
          </form>

          <div className="card border-0 shadow-sm mt-4">
            <div className="card-body">
              <h6 className="fw-semibold mb-1">Saved Documents</h6>
              <p className="text-muted small mb-3">
                Upload these once and they'll auto-fill on your next travel request — no need to
                re-upload the same file every time.
              </p>
              {DOCUMENT_TYPES.map(({ type, label }) => (
                <SavedDocumentRow
                  key={type}
                  type={type}
                  label={label}
                  document={documents.find((d) => d.document_type === type)}
                  onUploaded={(updatedDocuments) => setDocuments(updatedDocuments)}
                  onRemoved={(removedType) => setDocuments((prev) => prev.filter((d) => d.document_type !== removedType))}
                />
              ))}
              <FileUploadHelp className="mt-2" />
            </div>
          </div>
        </div>
      </div>

      {LEAVE_ROLES.includes(role) && <MyLeavePanel />}
    </div>
  );
};

export default MyProfile;
