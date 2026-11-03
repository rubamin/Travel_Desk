const express = require('express');
const {
  listEmployees,
  getEmployeeDropdown,
  createEmployee,
  emailNewPassword,
  updateEmployee,
  deactivateEmployee,
  bulkUploadEmployees
} = require('../../controllers/masterData/employeeController');
const { authenticate, authorize } = require('../../middleware/authMiddleware');
const { uploadSingleFile } = require('../../middleware/uploadMiddleware');
const { ROLES } = require('../../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(ROLES.MAIN_ADMIN));

router.get('/dropdown', getEmployeeDropdown);
router.get('/', listEmployees);
router.post('/', createEmployee);
router.post('/bulk-upload', uploadSingleFile('file'), bulkUploadEmployees);
router.post('/:id/email-password', emailNewPassword);
router.put('/:id', updateEmployee);
router.delete('/:id', deactivateEmployee);

module.exports = router;
