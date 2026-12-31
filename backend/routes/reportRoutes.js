const express = require('express');
const { requestsByStatus, turnaroundTime, vendorPerformance, pendingByServiceType } = require('../controllers/reportController');
const { dashboardCards, cardRequests, usersWithRequests } = require('../controllers/dashboardReportController');
const { listVendors } = require('../controllers/masterData/vendorController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { ROLES, LOGIN_ROLES } = require('../utils/rbac');
const { VENDOR_ROLES } = require('../utils/reportScope');

const router = express.Router();

router.use(authenticate);

// Dashboard cards and the reports they open: every role, each limited to
// its own scope (utils/reportScope.js).
router.get('/dashboard-cards', authorize(...LOGIN_ROLES), dashboardCards);
router.get('/requests/:card', authorize(...LOGIN_ROLES), cardRequests);
router.get('/users', authorize(...LOGIN_ROLES), usersWithRequests);
// Read-only vendor list (Vendor Master itself stays Main Admin only).
router.get('/vendors', authorize(...VENDOR_ROLES), listVendors);

// Reporting is admin/leadership-facing — Employees don't need org-wide
// aggregates about other people's requests.
router.use(authorize(ROLES.BUSINESS_HEAD, ROLES.HR_ADMIN, ROLES.MAIN_ADMIN));

router.get('/requests-by-status', requestsByStatus);
router.get('/turnaround-time', turnaroundTime);
router.get('/vendor-performance', vendorPerformance);
router.get('/pending-by-service-type', pendingByServiceType);

module.exports = router;
