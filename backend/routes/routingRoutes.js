const express = require('express');
const { getRoutingOverview } = require('../controllers/routingController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { ROLES } = require('../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(ROLES.MAIN_ADMIN, ROLES.HR_ADMIN));

router.get('/overview', getRoutingOverview);

module.exports = router;
