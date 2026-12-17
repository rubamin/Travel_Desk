const express = require('express');
const {
  listRequests,
  getRequestById,
  getRequestHistory,
  createTravelRequest,
  updateTravelRequest,
  deleteTravelRequest,
  submitTravelRequest,
  saveFormDraft,
  getFormDraft,
  uploadDraftFiles,
  deleteDraftFile,
  getDashboardSummary
} = require('../controllers/requestController');
const { listTicketsForRequest, getHrStep } = require('../controllers/ticketsController');
const { listRequestFiles, getRequestFile } = require('../controllers/fileController');
const { markRequestCompleted, createExpenseClaim, getClaimForRequest } = require('../controllers/expenseClaimController');
const {
  managerDecision, hrDecision, bhDecision, resubmitService
} = require('../controllers/approvalController');
const { getVisaDocumentStatus, uploadVisaDocuments } = require('../controllers/visaController');
const {
  getOptions, policyCheck, shareOptions, selectOption, completeOptions, optionsDecision
} = require('../controllers/travelOptionsController');
const { authenticate, authorize, requireRequestRole } = require('../middleware/authMiddleware');
const { uploadRequestAttachments, uploadVisaDocuments: uploadVisaDocumentsMiddleware } = require('../middleware/uploadMiddleware');
const { LOGIN_ROLES } = require('../utils/rbac');
const { requireExpenseModule } = require('../utils/features');

const router = express.Router();

// Any logged-in Employee/BusinessHead/HRAdmin/MainAdmin/Finance. Vendors
// never reach this route — they only ever hold a scoped link/session
// token (see vendorRoutes.js).
router.use(authenticate, authorize(...LOGIN_ROLES));

router.get('/', listRequests);
// multipart/form-data: requestData (JSON) + aadhaar (1 file) + attachments (0+)
// Main Admin cannot raise / draft / submit requests (it only organises).
router.post('/', requireRequestRole, uploadRequestAttachments, createTravelRequest);
// Save as Draft at any step / auto-save of the Book Travel form (JSON).
router.get('/summary', getDashboardSummary);
router.put('/draft-form', requireRequestRole, saveFormDraft);
router.get('/:id/draft-form', getFormDraft);
// Files picked on Book Travel, kept with the draft.
router.post('/:id/draft-files', requireRequestRole, uploadRequestAttachments, uploadDraftFiles);
router.delete('/:id/draft-files/:attachmentId', requireRequestRole, deleteDraftFile);
router.get('/:id', getRequestById);
router.put('/:id', updateTravelRequest);
router.delete('/:id', deleteTravelRequest);
router.post('/:id/submit', requireRequestRole, submitTravelRequest);
router.post('/:id/manager-decision', managerDecision);
router.post('/:id/hr-decision', hrDecision);
// One workflow per service (database/scripts/047): the requester replies to a
// service that was sent back, and that service's workflow starts again.
router.post('/:id/services/:service/resubmit', resubmitService);
// Admin / HR: Business Head approves first, then back to Admin / HR to book.
// "Send to Business Head for approval" by Admin / HR was removed (Dec 2026).
router.post('/:id/hr-refer-bh', (req, res) => res.status(410).json({ message: 'Sending to the Business Head from Admin / HR is no longer available.' }));
router.post('/:id/bh-decision', bhDecision);
router.get('/:id/history', getRequestHistory);
// Admin / HR Travel Options step (workflow step HROptions).
router.get('/:id/options', getOptions);
router.get('/:id/options/policy-check', policyCheck);
router.post('/:id/options/share', shareOptions);
router.post('/:id/options/select', selectOption);
router.post('/:id/options/complete', completeOptions);
router.post('/:id/options/decision', optionsDecision);
router.get('/:id/visa-documents', getVisaDocumentStatus);
router.post('/:id/visa-documents', uploadVisaDocumentsMiddleware, uploadVisaDocuments);
router.get('/:id/tickets', listTicketsForRequest);
router.get('/:id/hr-step', getHrStep);
// Every uploaded document / ticket / bill on a request: list, view, download.
router.get('/:id/files', listRequestFiles);
router.get('/:id/files/:kind/:fileId', getRequestFile);
router.post('/:id/mark-completed', markRequestCompleted);
// Expense claims: refused (404) while EXPENSE_MODULE_ENABLED is off.
router.post('/:id/expense-claim', requireExpenseModule, requireRequestRole, createExpenseClaim);
router.get('/:id/expense-claim', requireExpenseModule, getClaimForRequest);

module.exports = router;
