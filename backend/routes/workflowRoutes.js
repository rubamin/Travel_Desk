const express = require('express');
const {
  listWorkflows, updateWorkflows, previewForBooking, businessHeadsForGroup
} = require('../controllers/workflowController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { ROLES } = require('../utils/rbac');

const router = express.Router();

router.use(authenticate);

// Anyone booking can see who will approve their request.
router.get('/preview', previewForBooking);
// Group Booking with a Business Head travelling: who can approve instead.
router.get('/business-heads', businessHeadsForGroup);

// Main Admin sets the workflows.
router.get('/', authorize(ROLES.MAIN_ADMIN), listWorkflows);
router.put('/', authorize(ROLES.MAIN_ADMIN), updateWorkflows);

module.exports = router;
