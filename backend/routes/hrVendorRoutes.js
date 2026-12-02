const express = require('express');
const {
  getEligibleVendors,
  sendToVendors,
  listQuotations,
  finalizeQuotation,
  manualQuotationEntry,
  quotationBhDecision,
  listQuotationDeviations
} = require('../controllers/hrVendorController');
const {
  uploadTicketByHR, deleteTicketByHR, approveTicket, listTicketDeviations, ticketDeviationDecision
} = require('../controllers/ticketsController');
const { requestVisaDocs } = require('../controllers/visaController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { uploadTicketFile } = require('../middleware/uploadMiddleware');
const { ROLES, LOGIN_ROLES } = require('../utils/rbac');

const router = express.Router();

// authenticate applies to every route below; per-request handling
// rights (an HRAdmin must actually be mapped to this request's
// service slice; MainAdmin can act on any) are further checked
// inside each controller via assertHRAdminHandlesRequest /
// assertCanViewQuotations. Authorization is per-route (not a blanket
// router.use) because listQuotations also allows the approver, read-only.
router.use(authenticate);

router.get('/requests/:id/eligible-vendors', authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN), getEligibleVendors);
router.post('/requests/:id/send-to-vendors', authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN), sendToVendors);
// Any login role: the controller lets through the mapped HR, the request's
// approver (Reporting Manager, view only), and the traveler's Business Head.
router.get('/requests/:id/quotations', authorize(...LOGIN_ROLES), listQuotations);
router.post('/requests/:id/quotations/:quoteId/finalize', authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN), finalizeQuotation);
router.post('/requests/:id/quotations/manual', authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN), manualQuotationEntry);

// Quotation above the policy limit -> the request type's deviation
// workflow decides (Reporting Manager / Business Head / Admin / HR, in
// the order Main Admin set). Any login role: the controllers only let
// through the approver of the open step (mayDecideQuoteDeviation).
router.get('/quotation-deviations', authorize(...LOGIN_ROLES), listQuotationDeviations);
router.post('/requests/:id/quotations/:quoteId/bh-decision', authorize(...LOGIN_ROLES), quotationBhDecision);

// "No vendor needed" path (Taxi) and HR-on-behalf-of-vendor uploads.
router.post('/requests/:id/upload-ticket', authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN), uploadTicketFile, uploadTicketByHR);
router.delete('/requests/:id/tickets/:ticketId', authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN), deleteTicketByHR);
router.post('/requests/:id/tickets/:ticketId/approve', authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN), approveTicket);

// Booking amount entered by Admin / HR (no quotation) above the policy
// limit -> same deviation workflow as a quotation. Any login role: the
// controller only lets through the approver of the open step.
router.get('/ticket-deviations', authorize(...LOGIN_ROLES), listTicketDeviations);
router.post('/requests/:id/tickets/:ticketId/deviation-decision', authorize(...LOGIN_ROLES), ticketDeviationDecision);
router.post('/requests/:id/request-visa-docs', authorize(ROLES.HR_ADMIN, ROLES.MAIN_ADMIN), requestVisaDocs);

module.exports = router;