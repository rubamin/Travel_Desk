const express = require('express');
const { connectDB } = require('../../config/db');
const { buildUploadTemplate } = require('../../utils/uploadTemplates');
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
// Older pages asked here for the Employee template: same file as /api/admin/templates/employees.
router.get('/template', async (req, res) => {
  try {
    const file = await buildUploadTemplate(await connectDB(), 'employees');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    return res.send(file.buffer);
  } catch (error) {
    console.error('Failed to build the employee template:', error);
    return res.status(500).json({ message: `Server error while building the template: ${error.message}` });
  }
});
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
