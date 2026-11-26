const express = require('express');
const { getOverview, backup, clear, clearOneTable, restore } = require('../../controllers/masterData/dataToolsController');
const { authenticate, authorize } = require('../../middleware/authMiddleware');
const { ROLES } = require('../../utils/rbac');

const router = express.Router();

// Main Admin only. Clear / restore need a typed confirmation word.
router.use(authenticate, authorize(ROLES.MAIN_ADMIN));

router.get('/', getOverview);
router.post('/:module/backup', backup);
router.post('/:module/clear', clear);
router.post('/:module/tables/:table/clear', clearOneTable);
router.post('/:module/restore', restore);

module.exports = router;
