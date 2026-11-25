const express = require('express');
const {
  listTemplates,
  getTemplateDetails,
  updateTemplate,
  restoreTemplateDefault,
  previewTemplate,
  sendTestEmail,
  setEnabled,
  getLayoutSettings,
  updateLayout,
  uploadLogo,
  removeLogo,
  restoreLayoutDefault
} = require('../../controllers/masterData/emailTemplateController');
const { authenticate, authorize } = require('../../middleware/authMiddleware');
const { uploadEmailLogo } = require('../../middleware/uploadMiddleware');
const { ROLES } = require('../../utils/rbac');

const router = express.Router();

// Main Admin only. Templates are a fixed list: no create / delete routes.
router.use(authenticate, authorize(ROLES.MAIN_ADMIN));

// Logo / header / footer shared by every e-mail (before /:key).
router.get('/layout', getLayoutSettings);
router.put('/layout', updateLayout);
router.post('/layout/logo', (req, res, next) => uploadEmailLogo(req, res, (err) => (
  err ? res.status(400).json({ message: err.code === 'LIMIT_FILE_SIZE' ? 'The logo can be at most 1 MB.' : err.message }) : next()
)), uploadLogo);
router.delete('/layout/logo', removeLogo);
router.post('/layout/reset', restoreLayoutDefault);

router.get('/', listTemplates);
router.get('/:key', getTemplateDetails);
router.put('/:key', updateTemplate);
router.post('/:key/reset', restoreTemplateDefault);
// Stop / start (never delete) an e-mail.
router.put('/:key/enabled', setEnabled);
router.post('/:key/preview', previewTemplate);
router.post('/:key/test', sendTestEmail);

module.exports = router;
