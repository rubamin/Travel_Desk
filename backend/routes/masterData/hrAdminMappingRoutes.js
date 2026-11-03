const express = require('express');
const {
  listMappings,
  createMapping,
  updateMapping,
  deactivateMapping,
  resolveMappingForRequest,
  listGroupedMappings,
  listAssignableUsers,
  saveUserMappings,
  saveAlternate,
  deleteAlternate
} = require('../../controllers/masterData/hrAdminMappingController');
const { authenticate, authorize } = require('../../middleware/authMiddleware');
const { ROLES } = require('../../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(ROLES.MAIN_ADMIN));

router.get('/', listMappings);
// Multi-service / multi-profit-center per user (declared before '/:id').
router.get('/grouped', listGroupedMappings);
router.get('/assignable-users', listAssignableUsers);
router.put('/user/:userId', saveUserMappings);
// Optional alternate user (e.g. while the mapped user is on leave).
router.put('/user/:userId/alternate', saveAlternate);
router.delete('/user/:userId/alternate', deleteAlternate);
router.post('/', createMapping);
router.put('/:id', updateMapping);
router.delete('/:id', deactivateMapping);
router.get('/resolve/:requestId', resolveMappingForRequest);

module.exports = router;
