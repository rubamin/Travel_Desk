import React from 'react';
import { Paperclip, X } from 'lucide-react';
import useFileInput from '../../hooks/useFileInput';
import FileUploadHelp from '../common/FileUploadHelp';

const DEFAULT_ACCEPTED_TYPES = ['.pdf', '.jpg', '.jpeg', '.png'];
const DEFAULT_MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB

// e.g. ['.pdf', '.jpg', '.jpeg', '.png'] -> "PDF, JPG, JPEG, or PNG"
function formatTypesLabel(extensions) {
  const labels = [...new Set(extensions.map((ext) => ext.replace('.', '').toUpperCase()))];
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(', ')}, or ${labels[labels.length - 1]}`;
}

/**
 * A file drop-zone that accepts all three input methods — file-picker
 * click, drag-and-drop, and clipboard paste (Ctrl+V) of either a
 * screenshot or a real file copied from Explorer/Finder — through one
 * shared validation path (see useFileInput).
 *
 * `accept` and `maxSizeBytes` let each call site set its own allowed
 * types/size instead of all sharing one rule — defaults match the
 * original PDF/JPG/PNG/4MB behavior for the existing call sites.
 *
 * `multiple` allows more than one staged file; when false, a new
 * selection replaces the existing one (used for the mandatory single
 * Aadhaar upload).
 */
const FileDropzone = ({
  label,
  multiple = true,
  files,
  onChange,
  required = false,
  accept = DEFAULT_ACCEPTED_TYPES,
  maxSizeBytes = DEFAULT_MAX_FILE_SIZE
}) => {
  const [error, setError] = React.useState('');

  const handleFilesSelected = (validFiles, errors) => {
    setError(errors[0] || '');
    if (validFiles.length === 0) return;
    onChange(multiple ? [...files, ...validFiles] : [validFiles[0]]);
  };

  const { inputRef, isDragActive, acceptAttr, openPicker, handleInputChange, dropzoneHandlers } =
    useFileInput({ acceptedTypes: accept, maxSizeBytes, multiple, onFilesSelected: handleFilesSelected });

  const removeFile = (index) => {
    onChange(files.filter((_, i) => i !== index));
  };

  const typesLabel = formatTypesLabel(accept);
  const maxSizeLabel = `${Math.round(maxSizeBytes / (1024 * 1024))}MB`;

  return (
    <div>
      <label className="form-label">
        {label} {required && <span className="text-danger">*</span>}
      </label>
      <div
        className={`border border-dashed rounded p-3 text-center ${isDragActive ? 'border-primary' : ''}`}
        style={{
          cursor: 'pointer',
          outline: 'none',
          backgroundColor: isDragActive ? 'var(--td-primary-tint)' : 'var(--td-slate-50, #f8fafc)',
          transition: 'background-color 0.15s ease, border-color 0.15s ease'
        }}
        tabIndex={0}
        onClick={openPicker}
        onKeyDown={(e) => { if (e.key === 'Enter') openPicker(); }}
        {...dropzoneHandlers}
      >
        <Paperclip size={18} className="mb-1 text-muted" />
        <div className="small text-muted">
          Click to browse, drag a file here, or click here and press Ctrl+V to paste — {typesLabel}, max {maxSizeLabel}
        </div>
        <input
          ref={inputRef}
          type="file"
          className="d-none"
          multiple={multiple}
          accept={acceptAttr}
          onChange={handleInputChange}
        />
      </div>

      <FileUploadHelp />

      {error && <div className="text-danger small mt-1">{error}</div>}

      {files.length > 0 && (
        <ul className="list-unstyled mt-2 mb-0">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="d-flex align-items-center justify-content-between border rounded px-2 py-1 mb-1 small">
              <span>{file.name} <span className="text-muted">({Math.round(file.size / 1024)} KB)</span></span>
              <button type="button" className="btn btn-sm btn-link text-danger p-0" onClick={() => removeFile(index)}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default FileDropzone;
