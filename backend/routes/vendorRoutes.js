const express = require('express');
const {
  generateVendorLink,
  verifyVendorLink,
  submitQuotation,
  uploadTicketByVendor
} = require('../controllers/vendorAuthController');
const {
  authenticate,
  authorize,
  authenticateVendorSession,
  requireVendorSessionMatchesRequestId
} = require('../middleware/authMiddleware');
const { uploadTicketFile } = require('../middleware/uploadMiddleware');
const { ROLES } = require('../utils/rbac');

const router = express.Router();

// HRAdmin / MainAdmin trigger the emailed vendor link.
router.post(
  '/generate-link',
  authenticate,
  authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN),
  generateVendorLink
);

// Public: this is the vendor's own "login" step — no Bearer token yet.
router.post('/verify-link', verifyVendorLink);

// Vendor-session-scoped: only usable with the session token returned by
// verify-link, and only for the exact request it was scoped to.
router.post(
  '/:requestId/quotation',
  authenticateVendorSession,
  requireVendorSessionMatchesRequestId('requestId'),
  submitQuotation
);

router.post(
  '/requests/:requestId/upload-ticket',
  authenticateVendorSession,
  requireVendorSessionMatchesRequestId('requestId'),
  uploadTicketFile,
  uploadTicketByVendor
);

module.exports = router;
