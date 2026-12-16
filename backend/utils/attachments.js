const fs = require('fs');
const path = require('path');
const { sql } = require('../config/db');
const { ATTACHMENT_MIME_TYPES, ATTACHMENT_MAX_FILE_SIZE } = require('../middleware/uploadMiddleware');

const UPLOAD_ROOT = path.join(__dirname, '..', 'uploads', 'requests');

/**
 * Server-side re-validation of files multer already filtered — belt
 * and suspenders, since fileFilter/limits config can drift from this
 * check over time. Throws a descriptive Error if anything is invalid.
 */
function validateAttachmentFiles(files) {
  for (const file of files) {
    if (!ATTACHMENT_MIME_TYPES.has(file.mimetype)) {
      throw new Error(`"${file.originalname}" is not a PDF, JPG, or PNG file.`);
    }
    if (file.size > ATTACHMENT_MAX_FILE_SIZE) {
      throw new Error(`"${file.originalname}" exceeds the 4MB size limit.`);
    }
  }
}

// Shared by every upload writer (requests, expense bills, tickets, saved documents).
function sanitizeFilename(name) {
  return String(name || 'upload').replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Writes each file's buffer to disk under uploads/requests/<requestId>/
 * and returns the row data ready to insert into tbl_attachments. Pure
 * disk I/O — call BEFORE committing the surrounding SQL transaction so
 * a write failure can still trigger a rollback (see requestController).
 */
async function writeAttachmentFilesToDisk(requestId, fileEntries) {
  const requestDir = path.join(UPLOAD_ROOT, String(requestId));
  await fs.promises.mkdir(requestDir, { recursive: true });

  const written = [];
  for (const { file, fileType, isPasteScreenshot, tag } of fileEntries) {
    // `tag` (optional) marks what the file is in its stored name, e.g.
    // "passport" -> 1700000000000-passport__copy.pdf (draft files).
    const filename = `${Date.now()}-${tag ? `${tag}__` : ''}${sanitizeFilename(file.originalname || 'upload')}`;
    const absolutePath = path.join(requestDir, filename);
    // eslint-disable-next-line no-await-in-loop
    await fs.promises.writeFile(absolutePath, file.buffer);

    written.push({
      filePath: path.join('uploads', 'requests', String(requestId), filename),
      originalName: file.originalname,
      mimeType: file.mimetype,
      fileSizeBytes: file.size,
      fileType,
      isPasteScreenshot: Boolean(isPasteScreenshot)
    });
  }
  return written;
}

/**
 * Inserts one row per written attachment into tbl_attachments,
 * participating in the given transaction.
 */
async function insertAttachmentRows(tx, requestId, uploadedByUserId, writtenFiles) {
  for (const wf of writtenFiles) {
    const request = new sql.Request(tx);
    request.input('requestId', sql.Int, requestId);
    request.input('fileType', sql.VarChar, wf.fileType);
    request.input('filePath', sql.VarChar, wf.filePath);
    request.input('originalName', sql.VarChar, wf.originalName || null);
    request.input('mimeType', sql.VarChar, wf.mimeType || null);
    request.input('fileSizeBytes', sql.Int, wf.fileSizeBytes || null);
    request.input('uploadedByUserId', sql.Int, uploadedByUserId);
    request.input('isPasteScreenshot', sql.Bit, wf.isPasteScreenshot ? 1 : 0);
    // eslint-disable-next-line no-await-in-loop
    await request.query(`
      INSERT INTO tbl_attachments (request_id, file_type, file_path, original_name, mime_type, file_size_bytes, uploaded_by_user_id, is_paste_screenshot)
      VALUES (@requestId, @fileType, @filePath, @originalName, @mimeType, @fileSizeBytes, @uploadedByUserId, @isPasteScreenshot)
    `);
  }
}

module.exports = { validateAttachmentFiles, writeAttachmentFilesToDisk, insertAttachmentRows, sanitizeFilename };
