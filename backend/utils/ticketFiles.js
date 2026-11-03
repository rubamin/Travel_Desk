const fs = require('fs');
const path = require('path');
const { sanitizeFilename } = require('./attachments');

const UPLOAD_ROOT = path.join(__dirname, '..', 'uploads', 'tickets');

/**
 * Writes a single ticket/booking-confirmation/invoice file to disk
 * under uploads/tickets/<requestId>/ and returns the relative path to
 * store in tbl_tickets.file_path.
 */
async function writeTicketFileToDisk(requestId, file) {
  const requestDir = path.join(UPLOAD_ROOT, String(requestId));
  await fs.promises.mkdir(requestDir, { recursive: true });

  const filename = `${Date.now()}-${sanitizeFilename(file.originalname || 'ticket')}`;
  const absolutePath = path.join(requestDir, filename);
  await fs.promises.writeFile(absolutePath, file.buffer);

  return path.join('uploads', 'tickets', String(requestId), filename);
}

module.exports = { writeTicketFileToDisk };
