const express = require('express');
const {
  listPolicies,
  createPolicy,
  updatePolicy,
  deactivatePolicy,
  bulkUploadPolicies,
  listGradeMappings,
  saveGradeMapping,
  deleteGradeMapping,
  bulkUploadGradeMappings
} = require('../../controllers/masterData/travelPolicyController');
const { authenticate, authorize } = require('../../middleware/authMiddleware');
const { uploadSingleFile } = require('../../middleware/uploadMiddleware');
const { ROLES } = require('../../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(ROLES.MAIN_ADMIN));

// Grade Mapping (Employee grade -> Policy grade). Declared before /:id.
router.get('/grade-mapping', listGradeMappings);
router.post('/grade-mapping', saveGradeMapping);
router.post('/grade-mapping/bulk-upload', uploadSingleFile('file'), bulkUploadGradeMappings);
router.delete('/grade-mapping/:id', deleteGradeMapping);

router.get('/', listPolicies);
router.post('/', createPolicy);
router.post('/bulk-upload', uploadSingleFile('file'), bulkUploadPolicies);
router.put('/:id', updatePolicy);
router.delete('/:id', deactivatePolicy);

module.exports = router;
