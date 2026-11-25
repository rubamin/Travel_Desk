const express = require('express');
const { connectDB } = require('../../config/db');
const { buildUploadTemplate, buildDataExport } = require('../../utils/uploadTemplates');
const { authenticate, authorize } = require('../../middleware/authMiddleware');
const { ROLES } = require('../../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(ROLES.MAIN_ADMIN));

function sendXlsx(res, file) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  return res.send(file.buffer);
}

/**
 * GET /api/admin/templates/:name/export
 * Every saved record (Employee Master, Vendor Master, ...) as Excel, in
 * the upload template's columns — edit and upload it back.
 */
router.get('/:name/export', async (req, res) => {
  try {
    const file = await buildDataExport(await connectDB(), req.params.name);
    if (!file) return res.status(404).json({ message: 'No such data to download.' });
    return sendXlsx(res, file);
  } catch (error) {
    console.error('Failed to export the data:', error);
    return res.status(500).json({ message: `Server error while preparing the Excel: ${error.message}` });
  }
});

/**
 * GET /api/admin/templates/:name
 * Excel template for a bulk upload: employees, vendors, org, hotelPolicy,
 * travelPolicy, gradeMapping (utils/uploadTemplates.js).
 */
router.get('/:name', async (req, res) => {
  try {
    const template = await buildUploadTemplate(await connectDB(), req.params.name);
    if (!template) return res.status(404).json({ message: 'No such template.' });
    return sendXlsx(res, template);
  } catch (error) {
    console.error('Failed to build the upload template:', error);
    return res.status(500).json({ message: `Server error while building the template: ${error.message}` });
  }
});

module.exports = router;
