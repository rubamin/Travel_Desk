const express = require('express');
const {
  listVendors,
  createVendor,
  updateVendor,
  deactivateVendor,
  bulkUploadVendors
} = require('../../controllers/masterData/vendorController');
const { authenticate, authorize } = require('../../middleware/authMiddleware');
const { uploadSingleFile } = require('../../middleware/uploadMiddleware');
const { ROLES } = require('../../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(ROLES.MAIN_ADMIN));

router.get('/', listVendors);
router.post('/', createVendor);
router.post('/bulk-upload', uploadSingleFile('file'), bulkUploadVendors);
router.put('/:id', updateVendor);
router.delete('/:id', deactivateVendor);

module.exports = router;
