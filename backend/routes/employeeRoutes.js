const express = require('express');
const {
  getEmployeeProfile,
  searchEmployees,
  updateOwnPreferences,
  listOwnSavedDocuments,
  uploadOwnSavedDocument,
  removeOwnSavedDocument
} = require('../controllers/employeeProfileController');
const { getOwnSavedDocumentFile } = require('../controllers/fileController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { uploadSavedDocument } = require('../middleware/uploadMiddleware');
const { LOGIN_ROLES } = require('../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(...LOGIN_ROLES));

// Typeahead for "On Behalf Of" — every logged-in employee can now open
// this picker (see rbac.js: canBookOnBehalf). The results themselves
// are filtered server-side to only MD/Business Head employees — see
// searchEmployees / allowedOnBehalfTargetRoles.
router.get('/search', searchEmployees);
router.put('/me/preferences', updateOwnPreferences);
router.get('/me/documents', listOwnSavedDocuments);
router.post('/me/documents', uploadSavedDocument, uploadOwnSavedDocument);
router.delete('/me/documents/:documentType', removeOwnSavedDocument);
router.get('/me/documents/:documentType/file', getOwnSavedDocumentFile);
router.get('/:id/profile', getEmployeeProfile);

module.exports = router;
