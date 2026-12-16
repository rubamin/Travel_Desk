const multer = require('multer');
const { attachIssueFile } = require('../utils/bulkIssueFile');

// Bulk-upload endpoints only ever need the file in memory long enough to
// parse it with xlsx — nothing is written to disk.
const storage = multer.memoryStorage();

const ALLOWED_MIME_TYPES = new Set([
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
]);

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB is plenty for a master-data import
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIME_TYPES.has(file.mimetype) || /\.(csv|xlsx|xls)$/i.test(file.originalname)) {
      return cb(null, true);
    }
    return cb(new Error('Only .csv, .xlsx, or .xls files are allowed.'));
  }
});

// Usage: router.post('/bulk-upload', uploadSingleFile('file'), controllerFn)
// Every bulk-upload reply with a results table also gets `issueFile`: an
// Excel of the rows that were NOT added, with the reason (utils/bulkIssueFile.js).
function uploadSingleFile(fieldName = 'file') {
  return [upload.single(fieldName), attachIssueFile];
}

// ---- Travel request attachments (Step 4: Aadhaar + pasted screenshots) ----
const ATTACHMENT_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']);
const ATTACHMENT_MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB, per the spec

const attachmentUpload = multer({
  storage,
  limits: { fileSize: ATTACHMENT_MAX_FILE_SIZE },
  fileFilter: (req, file, cb) => {
    if (ATTACHMENT_MIME_TYPES.has(file.mimetype)) return cb(null, true);
    return cb(new Error('Only PDF, JPG, JPEG, or PNG files are allowed.'));
  }
});

// Usage: router.post('/', uploadRequestAttachments, controllerFn)
// req.files.aadhaar -> [file] (mandatory, exactly one)
// req.files.attachments -> [file, ...] (optional, includes pasted screenshots)
const uploadRequestAttachments = attachmentUpload.fields([
  { name: 'aadhaar', maxCount: 1 },
  { name: 'attachments', maxCount: 10 },
  // Passport copy — mandatory for an international flight (one per
  // traveler on a Group Booking). Saved as an ordinary attachment.
  { name: 'passport', maxCount: 11 }
]);

// Ticket / booking-confirmation / invoice upload — single file, same
// mime/size rules as request attachments.
const uploadTicketFile = attachmentUpload.single('ticketFile');

// Expense claim line item bills — multiple files per item, same rules.
const uploadClaimBills = attachmentUpload.array('bills', 10);

// Visa documents — multiple files per upload, same rules, usable by
// either the traveler themselves or HR on their behalf.
const uploadVisaDocuments = attachmentUpload.array('visaDocs', 10);

// Saved Travel Preferences (My Profile) — one document at a time
// (Aadhaar / Passport / Other Govt ID), same mime/size rules.
const uploadSavedDocument = attachmentUpload.single('document');

// E-mail logo (Main Admin > Email Templates) — one small image, kept in the DB.
const EMAIL_LOGO_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif']);
const uploadEmailLogo = multer({
  storage,
  limits: { fileSize: 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (EMAIL_LOGO_MIME_TYPES.has(file.mimetype)) return cb(null, true);
    return cb(new Error('The logo must be a PNG, JPG or GIF image.'));
  }
}).single('logo');

module.exports = {
  uploadSingleFile,
  uploadEmailLogo,
  uploadRequestAttachments,
  uploadTicketFile,
  uploadClaimBills,
  uploadVisaDocuments,
  uploadSavedDocument,
  ATTACHMENT_MIME_TYPES,
  ATTACHMENT_MAX_FILE_SIZE
};
