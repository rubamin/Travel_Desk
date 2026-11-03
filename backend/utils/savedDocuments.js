const fs = require('fs');
const path = require('path');
const { sql } = require('../config/db');
const { ATTACHMENT_MIME_TYPES, ATTACHMENT_MAX_FILE_SIZE } = require('../middleware/uploadMiddleware');
const { sanitizeFilename } = require('./attachments');

const SAVED_DOCUMENT_TYPES = Object.freeze(['Aadhaar', 'Passport', 'OtherGovtId']);
const UPLOAD_ROOT = path.join(__dirname, '..', 'uploads', 'employee-documents');

function validateSavedDocumentFile(file) {
  if (!ATTACHMENT_MIME_TYPES.has(file.mimetype)) {
    throw new Error(`"${file.originalname}" is not a PDF, JPG, or PNG file.`);
  }
  if (file.size > ATTACHMENT_MAX_FILE_SIZE) {
    throw new Error(`"${file.originalname}" exceeds the 4MB size limit.`);
  }
}

/**
 * Every saved document an employee has on file — powers "My Profile" >
 * Saved Travel Preferences, and the auto-fetch step when starting a
 * new booking (see BookTravel.jsx).
 */
async function getSavedDocumentsForUser(pool, userId) {
  const result = await pool.request().input('userId', sql.Int, userId).query(`
    SELECT document_id, document_type, original_name, mime_type, file_size_bytes, uploaded_at
    FROM tbl_employee_saved_documents
    WHERE user_id = @userId
  `);
  return result.recordset;
}

/**
 * Saves (or replaces) one employee's document for a given type —
 * writes the file to disk under uploads/employee-documents/<userId>/
 * and upserts the tbl_employee_saved_documents row. The previous
 * physical file for that type (if any) is deleted once the new one is
 * safely written, so re-uploading a document doesn't leave orphaned
 * files behind.
 */
async function upsertSavedDocument(pool, userId, documentType, file) {
  if (!SAVED_DOCUMENT_TYPES.includes(documentType)) {
    const error = new Error(`document_type must be one of: ${SAVED_DOCUMENT_TYPES.join(', ')}.`);
    error.status = 400;
    throw error;
  }
  validateSavedDocumentFile(file);

  const existing = await pool.request()
    .input('userId', sql.Int, userId)
    .input('documentType', sql.VarChar, documentType)
    .query('SELECT document_id, file_path FROM tbl_employee_saved_documents WHERE user_id = @userId AND document_type = @documentType');

  const userDir = path.join(UPLOAD_ROOT, String(userId));
  await fs.promises.mkdir(userDir, { recursive: true });
  const filename = `${documentType}-${Date.now()}-${sanitizeFilename(file.originalname)}`;
  const absolutePath = path.join(userDir, filename);
  await fs.promises.writeFile(absolutePath, file.buffer);
  const relativePath = path.join('uploads', 'employee-documents', String(userId), filename);

  if (existing.recordset.length > 0) {
    const previous = existing.recordset[0];
    await pool.request()
      .input('id', sql.Int, previous.document_id)
      .input('filePath', sql.VarChar, relativePath)
      .input('originalName', sql.VarChar, file.originalname || null)
      .input('mimeType', sql.VarChar, file.mimetype || null)
      .input('fileSizeBytes', sql.Int, file.size || null)
      .query(`
        UPDATE tbl_employee_saved_documents
        SET file_path = @filePath, original_name = @originalName, mime_type = @mimeType,
            file_size_bytes = @fileSizeBytes, uploaded_at = GETUTCDATE()
        WHERE document_id = @id
      `);

    const oldAbsolutePath = path.join(__dirname, '..', previous.file_path);
    fs.promises.unlink(oldAbsolutePath).catch(() => {}); // best-effort, non-fatal
  } else {
    await pool.request()
      .input('userId', sql.Int, userId)
      .input('documentType', sql.VarChar, documentType)
      .input('filePath', sql.VarChar, relativePath)
      .input('originalName', sql.VarChar, file.originalname || null)
      .input('mimeType', sql.VarChar, file.mimetype || null)
      .input('fileSizeBytes', sql.Int, file.size || null)
      .query(`
        INSERT INTO tbl_employee_saved_documents (user_id, document_type, file_path, original_name, mime_type, file_size_bytes)
        VALUES (@userId, @documentType, @filePath, @originalName, @mimeType, @fileSizeBytes)
      `);
  }

  return getSavedDocumentsForUser(pool, userId);
}

async function deleteSavedDocument(pool, userId, documentType) {
  const result = await pool.request()
    .input('userId', sql.Int, userId)
    .input('documentType', sql.VarChar, documentType)
    .query(`
      DELETE FROM tbl_employee_saved_documents
      OUTPUT DELETED.file_path
      WHERE user_id = @userId AND document_type = @documentType
    `);

  if (result.recordset.length === 0) return false;

  const absolutePath = path.join(__dirname, '..', result.recordset[0].file_path);
  fs.promises.unlink(absolutePath).catch(() => {}); // best-effort, non-fatal
  return true;
}

/**
 * Looks up one employee's saved document for a type (e.g. 'Aadhaar')
 * and, if present, returns just what's needed to attach it to a new
 * travel request WITHOUT re-reading/re-uploading the file bytes — see
 * requestController.js: createTravelRequest's `use_saved_documents`
 * handling. Returns null if the employee has no saved document of
 * that type.
 */
async function getSavedDocumentForAttach(pool, userId, documentType) {
  const result = await pool.request()
    .input('userId', sql.Int, userId)
    .input('documentType', sql.VarChar, documentType)
    .query(`
      SELECT file_path, original_name, mime_type, file_size_bytes
      FROM tbl_employee_saved_documents
      WHERE user_id = @userId AND document_type = @documentType
    `);
  return result.recordset[0] || null;
}

module.exports = {
  SAVED_DOCUMENT_TYPES,
  getSavedDocumentsForUser,
  upsertSavedDocument,
  deleteSavedDocument,
  getSavedDocumentForAttach
};
