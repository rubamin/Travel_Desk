const fs = require('fs');
const path = require('path');
const { sql, connectDB } = require('../config/db');
const { ATTACHMENT_MIME_TYPES, ATTACHMENT_MAX_FILE_SIZE } = require('../middleware/uploadMiddleware');
const { sanitizeFilename } = require('./attachments');

const UPLOAD_ROOT = path.join(__dirname, '..', 'uploads', 'expense-bills');

function validateBillFiles(files) {
  for (const file of files) {
    if (!ATTACHMENT_MIME_TYPES.has(file.mimetype)) {
      throw new Error(`"${file.originalname}" is not a PDF, JPG, or PNG file.`);
    }
    if (file.size > ATTACHMENT_MAX_FILE_SIZE) {
      throw new Error(`"${file.originalname}" exceeds the 4MB size limit.`);
    }
  }
}

/**
 * Writes each bill file to disk under uploads/expense-bills/<itemId>/
 * and inserts one tbl_expense_claim_bills row per file.
 */
async function persistBillFiles(itemId, files, uploadedByUserId) {
  const itemDir = path.join(UPLOAD_ROOT, String(itemId));
  await fs.promises.mkdir(itemDir, { recursive: true });
  const pool = await connectDB();

  for (const file of files) {
    const filename = `${Date.now()}-${sanitizeFilename(file.originalname || 'bill')}`;
    const absolutePath = path.join(itemDir, filename);
    // eslint-disable-next-line no-await-in-loop
    await fs.promises.writeFile(absolutePath, file.buffer);

    const relativePath = path.join('uploads', 'expense-bills', String(itemId), filename);
    const isPasteScreenshot = Boolean(file.originalname?.startsWith('pasted-'));

    const request = pool.request();
    request.input('itemId', sql.Int, itemId);
    request.input('filePath', sql.VarChar, relativePath);
    request.input('originalName', sql.VarChar, file.originalname || null);
    request.input('mimeType', sql.VarChar, file.mimetype || null);
    request.input('fileSizeBytes', sql.Int, file.size || null);
    request.input('uploadedByUserId', sql.Int, uploadedByUserId);
    request.input('isPasteScreenshot', sql.Bit, isPasteScreenshot ? 1 : 0);
    // eslint-disable-next-line no-await-in-loop
    await request.query(`
      INSERT INTO tbl_expense_claim_bills (item_id, file_path, original_name, mime_type, file_size_bytes, uploaded_by_user_id, is_paste_screenshot)
      VALUES (@itemId, @filePath, @originalName, @mimeType, @fileSizeBytes, @uploadedByUserId, @isPasteScreenshot)
    `);
  }
}

module.exports = { validateBillFiles, persistBillFiles };