const express = require('express');
const {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  getPushPublicKey,
  subscribePush,
  unsubscribePush,
  sendTestPush
} = require('../controllers/notificationController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { LOGIN_ROLES } = require('../utils/rbac');

const router = express.Router();

router.use(authenticate, authorize(...LOGIN_ROLES));

router.get('/', listNotifications);

// Desktop (Web Push) notifications — fixed paths, registered before the
// '/:id' param routes so they're never swallowed by them.
router.get('/push/public-key', getPushPublicKey);
router.post('/push/subscribe', subscribePush);
router.post('/push/unsubscribe', unsubscribePush);
router.post('/push/test', sendTestPush);

// Fixed path before the more general '/:id/read' so it's never
// swallowed by the param route.
router.post('/read-all', markAllNotificationsRead);
router.post('/:id/read', markNotificationRead);
router.delete('/:id', deleteNotification);

module.exports = router;
