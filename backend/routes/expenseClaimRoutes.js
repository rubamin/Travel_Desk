const express = require('express');
const {
  addClaimItem,
  removeClaimItem,
  getClaimDetail,
  submitClaim,
  managerDecision,
  financeDecision,
  settleClaim,
  financeQueue
} = require('../controllers/expenseClaimController');
const { authenticate, authorize, requireRequestRole } = require('../middleware/authMiddleware');
const { uploadClaimBills } = require('../middleware/uploadMiddleware');
const { LOGIN_ROLES, ROLES } = require('../utils/rbac');
const { requireExpenseModule } = require('../utils/features');

const router = express.Router();

// Whole module is switched off unless EXPENSE_MODULE_ENABLED=true.
router.use(authenticate, authorize(...LOGIN_ROLES), requireExpenseModule);

// Finance worklist — must be declared before '/:id'.
router.get('/finance/queue', authorize(ROLES.FINANCE, ROLES.MAIN_ADMIN), financeQueue);

router.get('/:id', getClaimDetail);
// Main Admin never files its own claims.
router.post('/:id/items', requireRequestRole, uploadClaimBills, addClaimItem);
router.delete('/:id/items/:itemId', requireRequestRole, removeClaimItem);
router.post('/:id/submit', requireRequestRole, submitClaim);
router.post('/:id/manager-decision', managerDecision);
// Finance stage: verify (approve / send back / reject), then record payment.
// The controller additionally checks the Finance user is mapped to the
// request's profit center (utils/financeAccess.js).
router.post('/:id/finance-decision', authorize(ROLES.FINANCE, ROLES.MAIN_ADMIN), financeDecision);
router.post('/:id/settle', authorize(ROLES.FINANCE, ROLES.MAIN_ADMIN), settleClaim);

module.exports = router;
