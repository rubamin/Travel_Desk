const express = require('express');
const {
  listWorkflows, updateWorkflows, previewForBooking, businessHeadsForGroup, updateSettings,
  listRules, createRule, updateRule, setRuleActive, deleteRule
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
router.put('/settings', authorize(ROLES.MAIN_ADMIN), updateSettings);

// Special workflows: a different workflow for a specific user / post /
// department / role (most specific wins); everyone else stays on the normal one.
router.get('/rules', authorize(ROLES.MAIN_ADMIN), listRules);
router.post('/rules', authorize(ROLES.MAIN_ADMIN), createRule);
router.put('/rules/:id', authorize(ROLES.MAIN_ADMIN), updateRule);
router.put('/rules/:id/active', authorize(ROLES.MAIN_ADMIN), setRuleActive);
router.delete('/rules/:id', authorize(ROLES.MAIN_ADMIN), deleteRule);

module.exports = router;
