import React from 'react';

/**
 * The three ways to add a file, shown under every upload box
 * (FileDropzone, My Profile documents). All three use the same checks
 * (hooks/useFileInput.js).
 */
const FileUploadHelp = ({ className = 'mt-1' }) => (
  <div className={`small text-muted ${className}`} style={{ fontSize: '0.75rem', lineHeight: 1.45 }}>
    <span className="fw-semibold">How to add a file:</span>{' '}
    <span className="text-nowrap">1) Click the box and choose the file;</span>{' '}
    <span className="text-nowrap">2) Drag the file from your computer and drop it on the box;</span>{' '}
    <span>3) Copy a file (or take a screenshot with Win+Shift+S), click once on the box, then press <kbd>Ctrl</kbd>+<kbd>V</kbd>.</span>
  </div>
);

export default FileUploadHelp;
