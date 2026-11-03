const express = require('express');
const { requestsByStatus, turnaroundTime, vendorPerformance, pendingByServiceType } = require('../controllers/reportController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { ROLES } = require('../utils/rbac');

const router = express.Router();

// Reporting is admin/leadership-facing — Employees don't need org-wide
// aggregates about other people's requests.
router.use(authenticate, authorize(ROLES.BUSINESS_HEAD, ROLES.HR_ADMIN, ROLES.MAIN_ADMIN));

router.get('/requests-by-status', requestsByStatus);
router.get('/turnaround-time', turnaroundTime);
router.get('/vendor-performance', vendorPerformance);
router.get('/pending-by-service-type', pendingByServiceType);

module.exports = router;
