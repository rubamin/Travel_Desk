const express = require('express');
const { listOrgs, createOrg, updateOrg, deleteOrg, bulkUploadOrgs } = require('../../controllers/masterData/orgController');
const { authenticate, authorize } = require('../../middleware/authMiddleware');
const { uploadSingleFile } = require('../../middleware/uploadMiddleware');
const { ROLES } = require('../../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(ROLES.MAIN_ADMIN));

router.get('/', listOrgs);
router.post('/', createOrg);
router.post('/bulk-upload', uploadSingleFile('file'), bulkUploadOrgs);
router.put('/:id', updateOrg);
router.delete('/:id', deleteOrg);

module.exports = router;
