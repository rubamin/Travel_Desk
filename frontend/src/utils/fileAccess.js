import api from '../services/api';

/**
 * Files are served by authenticated API endpoints (never public URLs),
 * so a plain <a href> can't open them — the browser wouldn't send the
 * login token. These helpers fetch the file with the token and hand it
 * to the browser as a blob.
 */

async function readErrorMessage(error) {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text());
      if (parsed?.message) return parsed.message;
    } catch (e) { /* not JSON */ }
  }
  if (error?.response?.status === 404) return 'File not found.';
  if (error?.response?.status === 403) return 'You do not have permission to open this file.';
  return 'Could not open the file. Please try again.';
}

async function fetchBlob(url, download) {
  try {
    const response = await api.get(url, { params: download ? { download: 1 } : undefined, responseType: 'blob' });
    return response.data;
  } catch (error) {
    throw new Error(await readErrorMessage(error));
  }
}

/** Opens the file in a new tab (PDFs and images display; other types download). */
export async function viewFile(url) {
  // Open the tab synchronously, inside the click, so popup blockers allow it.
  const tab = window.open('', '_blank');
  if (tab) {
    tab.document.title = 'Opening file...';
    tab.document.body.innerHTML = '<p style="font-family:system-ui,sans-serif;padding:24px;color:#555">Opening file...</p>';
  }
  try {
    const blob = await fetchBlob(url, false);
    const blobUrl = URL.createObjectURL(blob);
    if (tab) tab.location.href = blobUrl;
    else window.location.assign(blobUrl);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5 * 60 * 1000);
  } catch (error) {
    if (tab) tab.close();
    throw error;
  }
}

/** Downloads the file with its original name. */
export async function downloadFile(url, filename) {
  const blob = await fetchBlob(url, true);
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename || 'download';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60 * 1000);
}

export const requestFileUrl = (requestId, kind, fileId) => `/requests/${requestId}/files/${kind}/${fileId}`;
export const savedDocumentFileUrl = (documentType) => `/employees/me/documents/${encodeURIComponent(documentType)}/file`;

export function formatFileSize(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
