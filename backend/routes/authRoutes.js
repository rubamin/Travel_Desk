const express = require('express');
const {
  login,
  me,
  setInitialPassword,
  changePassword,
  forgotPassword,
  resetPassword
} = require('../controllers/authController');
const { authenticate, authenticatePasswordRoute } = require('../middleware/authMiddleware');

const router = express.Router();

router.post('/login', login);
router.get('/me', authenticatePasswordRoute, me);
router.post('/set-password', authenticatePasswordRoute, setInitialPassword);
router.post('/change-password', authenticate, changePassword);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

module.exports = router;
