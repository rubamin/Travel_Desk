const express = require('express');
const {
  listPolicies,
  createPolicy,
  updatePolicy,
  deactivatePolicy,
  bulkUploadPolicies
} = require('../../controllers/masterData/hotelBudgetPolicyController');
const { authenticate, authorize } = require('../../middleware/authMiddleware');
const { uploadSingleFile } = require('../../middleware/uploadMiddleware');
const { ROLES } = require('../../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(ROLES.MAIN_ADMIN));

router.get('/', listPolicies);
router.post('/', createPolicy);
router.post('/bulk-upload', uploadSingleFile('file'), bulkUploadPolicies);
router.put('/:id', updatePolicy);
router.delete('/:id', deactivatePolicy);

module.exports = router;
