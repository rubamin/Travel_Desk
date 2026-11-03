const express = require('express');
const { listAssignedRequests } = require('../controllers/bookingController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { ROLES } = require('../utils/rbac');

const router = express.Router();

// Read-only "My Assigned Requests" queue — see bookingController.js.
router.get('/assigned', authenticate, authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN), listAssignedRequests);

module.exports = router;