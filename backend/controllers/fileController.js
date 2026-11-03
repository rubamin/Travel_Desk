const fs = require('fs');
const path = require('path');
const { sql, connectDB } = require('../config/db');
const { getHandledServices, handles } = require('../utils/hrAccess');
const { canUserViewRequest } = require('./requestController');
const { getSavedDocumentForAttach } = require('../utils/savedDocuments');
const { ticketViewerScope, isTicketVisible } = require('../utils/hrBookingStep');

/**
 * View / download for every file the app stores under backend/uploads:
 *   - request attachments (Aadhaar, Visa documents, other attachments)
 *   - tickets
 *   - expense claim bills
 *   - an employee's own saved documents (My Profile)
 *
 * Files are never served as public static URLs: each one is streamed
 * only after checking the logged-in user may see that request (same
 * rule as GET /api/requests/:id — see canUserViewRequest).
 * `?download=1` sends it as a download; otherwise it opens inline.
 */

const BACKEND_ROOT = path.join(__dirname, '..');
const UPLOADS_ROOT = path.join(BACKEND_ROOT, 'uploads');

const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain'
};

// Stored paths look like "uploads\\requests\\5\\x.png" on Windows or
// "uploads/requests/5/x.png" — normalise, and refuse anything that
// would resolve outside backend/uploads.
function resolveStoredPath(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/');
  if (!normalized) return null;
  const absolute = path.resolve(BACKEND_ROOT, normalized);
  if (!absolute.startsWith(UPLOADS_ROOT + path.sep)) return null;
  return absolute;
}

function sendStoredFile(req, res, { filePath, originalName, mimeType }) {
  const absolute = resolveStoredPath(filePath);
  if (!absolute || !fs.existsSync(absolute)) {
    return res.status(404).json({ message: 'This file is missing on the server. Please ask for it to be uploaded again.' });
  }

  const filename = originalName || path.basename(absolute);
  const ext = path.extname(filename || absolute).toLowerCase() || path.extname(absolute).toLowerCase();
  const contentType = mimeType || MIME_BY_EXT[ext] || 'application/octet-stream';
  const disposition = req.query.download === '1' || req.query.download === 'true' ? 'attachment' : 'inline';
  const asciiName = filename.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');

  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.sendFile(absolute);
}

async function loadRequestForAccess(pool, requestId) {
  const result = await pool.request()
    .input('id', sql.Int, requestId)
    .query('SELECT request_id, requester_code, target_employee_code, status, approver_user_id FROM tbl_travel_requests WHERE request_id = @id');
  return result.recordset[0] || null;
}

async function checkAccess(req, res) {
  const requestId = Number(req.params.id);
  if (!Number.isInteger(requestId)) {
    res.status(400).json({ message: 'Invalid request id.' });
    return null;
  }
  const pool = await connectDB();
  const travelRequest = await loadRequestForAccess(pool, requestId);
  if (!travelRequest) {
    res.status(404).json({ message: 'Travel request not found.' });
    return null;
  }
  if (!(await canUserViewRequest(pool, req.user, travelRequest))) {
    res.status(403).json({ message: 'You do not have permission to view files on this request.' });
    return null;
  }
  return { pool, requestId, travelRequest };
}

/**
 * GET /api/requests/:id/files
 * Everything uploaded against one request, grouped.
 */
/** HR on someone else's trip: the services they handle; otherwise null (no filtering). */
async function hrServicesForViewer(user, pool, requestId) {
  if (user.role !== 'HRAdmin') return null;
  const own = (await pool.request().input('id', sql.Int, requestId).query(
    'SELECT requester_code, target_employee_code FROM tbl_travel_requests WHERE request_id = @id'
  )).recordset[0];
  if (own && (own.requester_code === user.employeeId || own.target_employee_code === user.employeeId)) return null;
  return getHandledServices(user, requestId);
}

const listRequestFiles = async (req, res) => {
  try {
    const access = await checkAccess(req, res);
    if (!access) return undefined;
    const { pool, requestId, travelRequest } = access;

    const attachments = await pool.request().input('id', sql.Int, requestId).query(`
      SELECT a.attachment_id AS file_id, a.file_type, a.original_name, a.mime_type, a.file_size_bytes,
             a.is_paste_screenshot, a.uploaded_at, e.employee_name AS uploaded_by_name
      FROM tbl_attachments a
      LEFT JOIN tbl_employees e ON e.id = a.uploaded_by_user_id
      WHERE a.request_id = @id
      ORDER BY a.uploaded_at ASC
    `);

    const tickets = await pool.request().input('id', sql.Int, requestId).query(`
      SELECT t.ticket_id AS file_id, t.original_name, t.pnr_booking_id, t.uploaded_at, t.hr_approved_at,
             t.deviation_status, t.service_type, v.vendor_name, u.employee_name AS uploaded_by_name
      FROM tbl_tickets t
      LEFT JOIN tbl_vendors v ON v.id = t.vendor_id
      LEFT JOIN tbl_employees u ON u.id = t.uploaded_by_user_id
      WHERE t.request_id = @id AND t.file_path IS NOT NULL   -- remark-only entries have no file
      ORDER BY t.uploaded_at DESC
    `);

    const bills = await pool.request().input('id', sql.Int, requestId).query(`
      SELECT b.bill_id AS file_id, b.original_name, b.mime_type, b.file_size_bytes, b.uploaded_at,
             i.expense_type, i.description, e.employee_name AS uploaded_by_name
      FROM tbl_expense_claim_bills b
      INNER JOIN tbl_expense_claim_items i ON i.item_id = b.item_id
      INNER JOIN tbl_expense_claims c ON c.claim_id = i.claim_id
      LEFT JOIN tbl_employees e ON e.id = b.uploaded_by_user_id
      WHERE c.request_id = @id
      ORDER BY b.uploaded_at ASC
    `);

    // Traveler sees tickets only once the whole approval workflow is done.
    const viewScope = await ticketViewerScope(pool, req.user, travelRequest);
    let visibleTickets = tickets.recordset.filter((t) => isTicketVisible(viewScope, t));
    // A hotel HR only sees hotel documents, a train HR only train ones, …
    const hrServices = await hrServicesForViewer(req.user, pool, requestId);
    if (hrServices) visibleTickets = visibleTickets.filter((t) => !t.service_type || handles(hrServices, t.service_type));

    return res.status(200).json({
      requestId,
      attachments: attachments.recordset,
      tickets: visibleTickets,
      bills: bills.recordset
    });
  } catch (error) {
    console.error('Failed to list request files:', error);
    return res.status(500).json({ message: 'Server error while loading documents.' });
  }
};

/**
 * GET /api/requests/:id/files/:kind/:fileId   (kind: attachment | ticket | bill)
 * Query: download=1 to download instead of opening.
 */
const getRequestFile = async (req, res) => {
  const { kind } = req.params;
  const fileId = Number(req.params.fileId);
  if (!Number.isInteger(fileId)) return res.status(400).json({ message: 'Invalid file id.' });

  try {
    const access = await checkAccess(req, res);
    if (!access) return undefined;
    const { pool, requestId, travelRequest } = access;
    const query = pool.request().input('id', sql.Int, requestId).input('fileId', sql.Int, fileId);
    let row = null;

    if (kind === 'attachment') {
      row = (await query.query(`
        SELECT file_path, original_name, mime_type FROM tbl_attachments
        WHERE attachment_id = @fileId AND request_id = @id
      `)).recordset[0];
    } else if (kind === 'ticket') {
      row = (await query.query(`
        SELECT file_path, original_name, NULL AS mime_type, hr_approved_at, deviation_status, service_type FROM tbl_tickets
        WHERE ticket_id = @fileId AND request_id = @id AND file_path IS NOT NULL
      `)).recordset[0];
      if (row && !isTicketVisible(await ticketViewerScope(pool, req.user, travelRequest), row)) {
        return res.status(403).json({ message: 'This ticket becomes available once the approval workflow is complete.' });
      }
      const hrServices = row ? await hrServicesForViewer(req.user, pool, requestId) : null;
      if (row && hrServices && row.service_type && !handles(hrServices, row.service_type)) {
        return res.status(403).json({ message: 'This document belongs to a service you do not handle.' });
      }
    } else if (kind === 'bill') {
      row = (await query.query(`
        SELECT b.file_path, b.original_name, b.mime_type
        FROM tbl_expense_claim_bills b
        INNER JOIN tbl_expense_claim_items i ON i.item_id = b.item_id
        INNER JOIN tbl_expense_claims c ON c.claim_id = i.claim_id
        WHERE b.bill_id = @fileId AND c.request_id = @id
      `)).recordset[0];
    } else {
      return res.status(400).json({ message: 'kind must be attachment, ticket, or bill.' });
    }

    if (!row) return res.status(404).json({ message: 'File not found on this request.' });
    return sendStoredFile(req, res, { filePath: row.file_path, originalName: row.original_name, mimeType: row.mime_type });
  } catch (error) {
    console.error('Failed to send request file:', error);
    return res.status(500).json({ message: 'Server error while opening the file.' });
  }
};

/**
 * GET /api/employees/me/documents/:documentType/file
 * The logged-in employee's own saved document (My Profile).
 */
const getOwnSavedDocumentFile = async (req, res) => {
  try {
    const pool = await connectDB();
    const doc = await getSavedDocumentForAttach(pool, req.user.userId, req.params.documentType);
    if (!doc) return res.status(404).json({ message: 'No saved document of this type.' });
    return sendStoredFile(req, res, { filePath: doc.file_path, originalName: doc.original_name, mimeType: doc.mime_type });
  } catch (error) {
    console.error('Failed to send saved document:', error);
    return res.status(500).json({ message: 'Server error while opening the document.' });
  }
};

module.exports = { listRequestFiles, getRequestFile, getOwnSavedDocumentFile };
