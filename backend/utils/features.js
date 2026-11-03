/**
 * Feature switches.
 *
 * Expense module — expense claims / Finance verification / settlement.
 * Off for now: a trip ends at "Trip Completed" (status 'Closed'). Set
 * EXPENSE_MODULE_ENABLED=true in backend/.env (and
 * VITE_EXPENSE_MODULE_ENABLED=true in frontend/.env) to bring it back.
 *
 * Read on every call (not at require time): server.js loads .env after
 * the controllers are required.
 */
function isExpenseModuleEnabled() {
  return String(process.env.EXPENSE_MODULE_ENABLED || '').toLowerCase() === 'true';
}

/** Express guard for expense / Finance endpoints: 404 while the module is off. */
function requireExpenseModule(req, res, next) {
  if (isExpenseModuleEnabled()) return next();
  return res.status(404).json({ message: 'Expense claims and Finance settlement are not enabled.' });
}

module.exports = { isExpenseModuleEnabled, requireExpenseModule };
