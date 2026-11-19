const express = require('express');
const {
  listEmployees,
  getEmployeeDropdown,
  createEmployee,
  emailNewPassword,
  unlockAccount,
  updateEmployee,
  deactivateEmployee,
  activateEmployees,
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
// Bulk-uploaded employees start inactive; activating sends the sign-in e-mail.
router.post('/activate', activateEmployees);
router.post('/:id/email-password', emailNewPassword);
router.post('/:id/unlock', unlockAccount);
router.put('/:id', updateEmployee);
router.delete('/:id', deactivateEmployee);

module.exports = router;
