const { sql, connectDB } = require('../config/db');
const { notify } = require('../utils/notificationService');
const { recordAudit } = require('../utils/auditLog');
const { validateAttachmentFiles, writeAttachmentFilesToDisk } = require('../utils/attachments');
const { assertHRAdminHandlesRequest } = require('../utils/hrAccess');

async function getTravelRequestRow(pool, requestId) {
  const result = await pool.request().input('id', sql.Int, requestId).query(`
    SELECT request_id, requester_code, target_employee_code FROM tbl_travel_requests WHERE request_id = @id
  `);
  return result.recordset[0] || null;
}

function isTraveler(travelRequest, employeeId) {
  return travelRequest.requester_code === employeeId || travelRequest.target_employee_code === employeeId;
}

async function getTravelerUserId(pool, travelRequest) {
  const code = travelRequest.target_employee_code || travelRequest.requester_code;
  const result = await pool.request().input('code', sql.VarChar, code).query(
    'SELECT id, official_email FROM tbl_employees WHERE employee_code = @code'
  );
  return result.recordset[0] || null;
}

/**
 * POST /api/hr/requests/:id/request-visa-docs
 * HR Admin (mapped to this request) or MainAdmin triggers a request to
 * the traveler for visa documents.
 */
const requestVisaDocs = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestRow(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    if (!(await assertHRAdminHandlesRequest(req.user, Number(id)))) {
      return res.status(403).json({ message: 'You are not the Admin / HR mapped to this request.' });
    }

    const insertResult = await pool.request()
      .input('requestId', sql.Int, id)
      .input('requestedByUserId', sql.Int, req.user.userId)
      .query(`
        INSERT INTO tbl_visa_document_requests (request_id, requested_by_user_id)
        OUTPUT INSERTED.visa_req_id
        VALUES (@requestId, @requestedByUserId)
      `);

    const visaReqId = insertResult.recordset[0].visa_req_id;

    const traveler = await getTravelerUserId(pool, travelRequest);
    if (traveler) {
      await notify(traveler.id, Number(id), `Admin / HR has requested your visa documents for request #${id}. Please upload them from the request page.`);
    }

    await recordAudit(Number(id), req.user.userId, 'VisaDocsRequested', null, `visaReqId=${visaReqId}`);

    return res.status(201).json({ message: 'Visa document request sent to the traveler.', visaReqId });
  } catch (error) {
    console.error('Failed to request visa documents:', error);
    return res.status(500).json({ message: 'Server error while requesting visa documents.' });
  }
};

/**
 * GET /api/requests/:id/visa-documents
 * Latest visa document request (if any) + whatever's been uploaded
 * against it so far.
 */
const getVisaDocumentStatus = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const visaReqResult = await pool.request().input('requestId', sql.Int, id).query(`
      SELECT TOP 1 v.visa_req_id, v.status, v.requested_at, v.requested_by_user_id, e.employee_name AS requested_by_name
      FROM tbl_visa_document_requests v
      LEFT JOIN tbl_employees e ON e.id = v.requested_by_user_id
      WHERE v.request_id = @requestId
      ORDER BY v.visa_req_id DESC
    `);

    if (visaReqResult.recordset.length === 0) {
      return res.status(200).json({ visaRequest: null, documents: [] });
    }

    const visaRequest = visaReqResult.recordset[0];

    const documentsResult = await pool.request().input('visaReqId', sql.Int, visaRequest.visa_req_id).query(`
      SELECT attachment_id, original_name, file_path, uploaded_at, is_paste_screenshot
      FROM tbl_attachments WHERE visa_req_id = @visaReqId
      ORDER BY uploaded_at
    `);

    return res.status(200).json({ visaRequest, documents: documentsResult.recordset });
  } catch (error) {
    console.error('Failed to load visa document status:', error);
    return res.status(500).json({ message: 'Server error while loading visa document status.' });
  }
};

/**
 * POST /api/requests/:id/visa-documents
 * multipart/form-data: visaDocs (1+ files). Usable by the traveler
 * themselves, or by an HR Admin mapped to this request uploading on
 * their behalf (e.g. documents received offline).
 */
const uploadVisaDocuments = async (req, res) => {
  const { id } = req.params;
  const files = req.files || [];

  if (files.length === 0) {
    return res.status(400).json({ message: 'At least one document is required.' });
  }

  try {
    validateAttachmentFiles(files);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }

  try {
    const pool = await connectDB();
    const travelRequest = await getTravelRequestRow(pool, id);
    if (!travelRequest) return res.status(404).json({ message: 'Travel request not found.' });

    const isSelf = isTraveler(travelRequest, req.user.employeeId);
    const isHrOnBehalf = await assertHRAdminHandlesRequest(req.user, Number(id));
    if (!isSelf && !isHrOnBehalf) {
      return res.status(403).json({ message: 'Only the traveler or the Admin / HR handling this request may upload visa documents.' });
    }

    const visaReqResult = await pool.request().input('requestId', sql.Int, id).query(`
      SELECT TOP 1 visa_req_id, status, requested_by_user_id FROM tbl_visa_document_requests WHERE request_id = @requestId ORDER BY visa_req_id DESC
    `);
    if (visaReqResult.recordset.length === 0) {
      return res.status(409).json({ message: 'No visa document request exists for this request yet — ask Admin / HR to request it first.' });
    }
    const visaReqRow = visaReqResult.recordset[0];
    const visaReqId = visaReqRow.visa_req_id;

    const fileEntries = files.map((file) => ({
      file,
      fileType: 'Visa',
      isPasteScreenshot: Boolean(file.originalname?.startsWith('pasted-'))
    }));
    const writtenFiles = await writeAttachmentFilesToDisk(id, fileEntries);

    // insertAttachmentRows (the shared helper) doesn't know about
    // visa_req_id — inserted directly here rather than widening that
    // helper's signature for a field only this one caller needs.
    for (const wf of writtenFiles) {
      // eslint-disable-next-line no-await-in-loop
      await pool.request()
        .input('requestId', sql.Int, id)
        .input('fileType', sql.VarChar, wf.fileType)
        .input('filePath', sql.VarChar, wf.filePath)
        .input('originalName', sql.VarChar, wf.originalName || null)
        .input('mimeType', sql.VarChar, wf.mimeType || null)
        .input('fileSizeBytes', sql.Int, wf.fileSizeBytes || null)
        .input('uploadedByUserId', sql.Int, req.user.userId)
        .input('isPasteScreenshot', sql.Bit, wf.isPasteScreenshot ? 1 : 0)
        .input('visaReqId', sql.Int, visaReqId)
        .query(`
          INSERT INTO tbl_attachments (request_id, file_type, file_path, original_name, mime_type, file_size_bytes, uploaded_by_user_id, is_paste_screenshot, visa_req_id)
          VALUES (@requestId, @fileType, @filePath, @originalName, @mimeType, @fileSizeBytes, @uploadedByUserId, @isPasteScreenshot, @visaReqId)
        `);
    }

    await pool.request().input('visaReqId', sql.Int, visaReqId).query(`
      UPDATE tbl_visa_document_requests SET status = 'Completed' WHERE visa_req_id = @visaReqId
    `);

    await recordAudit(Number(id), req.user.userId, 'VisaDocsUploaded', null, `visaReqId=${visaReqId}, files=${writtenFiles.length}`);

    // Let HR know documents are in, if it wasn't HR who just uploaded them.
    if (isSelf && visaReqRow.requested_by_user_id) {
      await notify(visaReqRow.requested_by_user_id, Number(id), `Visa documents were uploaded for request #${id}.`);
    }

    return res.status(201).json({ message: 'Visa documents uploaded.', visaReqId, uploadedCount: writtenFiles.length });
  } catch (error) {
    console.error('Failed to upload visa documents:', error);
    return res.status(500).json({ message: 'Server error while uploading visa documents.' });
  }
};

module.exports = { requestVisaDocs, getVisaDocumentStatus, uploadVisaDocuments };