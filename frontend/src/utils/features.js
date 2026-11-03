/**
 * Feature switches (mirror backend/utils/features.js).
 *
 * Expense module — expense claims, Finance verification and
 * settlement. Off for now: a trip ends at "Trip Completed". Set
 * VITE_EXPENSE_MODULE_ENABLED=true in frontend/.env (and
 * EXPENSE_MODULE_ENABLED=true in backend/.env) to bring it back.
 */
export const EXPENSE_MODULE_ENABLED = String(import.meta.env.VITE_EXPENSE_MODULE_ENABLED || '').toLowerCase() === 'true';
