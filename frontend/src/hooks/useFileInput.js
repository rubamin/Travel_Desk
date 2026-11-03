import { useCallback, useRef, useState } from 'react';

/**
 * Shared click / drag-and-drop / clipboard-paste file-selection logic.
 * Used by FileDropzone.jsx (the full drop-zone box) and the compact
 * "Upload"/"Replace" buttons in MyProfile.jsx, so there is one
 * validation/staging path behind all three input methods, not three.
 *
 * @param {string[]} acceptedTypes  Extensions, e.g. ['.pdf', '.jpg', '.png'].
 *   Files are matched case-insensitively against the end of the file
 *   name — the same fallback the backend's multer fileFilter uses —
 *   rather than trusting `file.type` alone, since MIME type is
 *   inconsistently populated across browsers/OSes for drag-and-drop
 *   and clipboard paste (CSV in particular often arrives with an
 *   empty or generic type).
 * @param {number} maxSizeBytes    Per-file size limit.
 * @param {boolean} [multiple]     Allow more than one file per
 *   selection/drop/paste; when false only the first valid file is kept.
 * @param {(validFiles: File[], errors: string[]) => void} onFilesSelected
 *   Called for every input method (click, drop, or paste) once files
 *   have been run through the same validation.
 */
function useFileInput({ acceptedTypes, maxSizeBytes, multiple = true, onFilesSelected }) {
  const inputRef = useRef(null);
  const [isDragActive, setIsDragActive] = useState(false);

  const validateFile = useCallback((file) => {
    const lowerName = (file.name || '').toLowerCase();
    const matchesType = acceptedTypes.some((ext) => lowerName.endsWith(ext.toLowerCase()));
    if (!matchesType) {
      return `${file.name}: only ${acceptedTypes.join(', ')} files are allowed.`;
    }
    if (file.size > maxSizeBytes) {
      return `${file.name}: exceeds the ${Math.round(maxSizeBytes / (1024 * 1024))}MB size limit.`;
    }
    return null;
  }, [acceptedTypes, maxSizeBytes]);

  // The one path click, drag-drop, and paste all funnel through.
  const addFiles = useCallback((incomingFiles) => {
    const fileList = Array.from(incomingFiles || []);
    if (fileList.length === 0) return;

    const validFiles = [];
    const errors = [];
    for (const file of fileList) {
      const validationError = validateFile(file);
      if (validationError) errors.push(validationError);
      else validFiles.push(file);
    }

    onFilesSelected(multiple ? validFiles : validFiles.slice(0, 1), errors);
  }, [validateFile, multiple, onFilesSelected]);

  const openPicker = useCallback(() => {
    inputRef.current?.click();
  }, []);

  const handleInputChange = useCallback((e) => {
    addFiles(e.target.files);
    e.target.value = ''; // allow re-selecting the same file again later
  }, [addFiles]);

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    setIsDragActive(true);
  }, []);

  const handleDragLeave = useCallback((e) => {
    e.preventDefault();
    // Ignore the leave/enter pair fired when the pointer crosses into a
    // child element — only clear the highlight once we've actually left
    // the drop target itself.
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setIsDragActive(false);
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setIsDragActive(false);
    addFiles(e.dataTransfer?.files);
  }, [addFiles]);

  const handlePaste = useCallback((e) => {
    const items = e.clipboardData?.items || [];
    // Screenshots (e.g. from Snipping Tool) arrive as image items with
    // no real filename — keep giving those a generated name.
    const imageItems = Array.from(items).filter((item) => item.type?.startsWith('image/'));

    // A real file (PDF, XLSX, anything) copied from Explorer/Finder and
    // pasted with Ctrl+V arrives in clipboardData.files, not .items.
    // Older Firefox doesn't populate this for non-image paste — guard
    // with optional chaining/try-catch and fail silently, never throw.
    let pastedNamedFiles = [];
    try {
      pastedNamedFiles = Array.from(e.clipboardData?.files || [])
        .filter((file) => !file.type?.startsWith('image/'));
    } catch {
      pastedNamedFiles = [];
    }

    if (imageItems.length === 0 && pastedNamedFiles.length === 0) return;

    e.preventDefault();

    const pastedImageFiles = imageItems
      .map((item, index) => {
        const blob = item.getAsFile();
        if (!blob) return null;
        const ext = item.type.split('/')[1] || 'png';
        return new File([blob], `pasted-${Date.now()}-${index}.${ext}`, { type: item.type });
      })
      .filter(Boolean);

    addFiles([...pastedImageFiles, ...pastedNamedFiles]);
  }, [addFiles]);

  return {
    inputRef,
    isDragActive,
    acceptAttr: acceptedTypes.join(','),
    openPicker,
    handleInputChange,
    dropzoneHandlers: {
      onDragOver: handleDragOver,
      onDragLeave: handleDragLeave,
      onDrop: handleDrop,
      onPaste: handlePaste
    }
  };
}

export default useFileInput;