// Every date and time in this app is India time (Asia/Kolkata): booking
// times typed on the forms ("2026-11-05T07:00") are read as IST, and
// anything the server formats is IST. Must run before anything else
// creates a Date. Moments are stored in SQL Server as UTC
// (GETUTCDATE(), mssql useUTC) and the frontend shows them in IST.
process.env.TZ = 'Asia/Kolkata';

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const dotenv = require('dotenv');
const authRoutes = require('./routes/authRoutes');
const requestRoutes = require('./routes/requestRoutes');
const vendorRoutes = require('./routes/vendorRoutes');
const employeeRoutes = require('./routes/employeeRoutes');
const hrVendorRoutes = require('./routes/hrVendorRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const expenseClaimRoutes = require('./routes/expenseClaimRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const reportRoutes = require('./routes/reportRoutes');
const lookupRoutes = require('./routes/lookupRoutes');
const routingRoutes = require('./routes/routingRoutes');
const workflowRoutes = require('./routes/workflowRoutes');
const { startFlightReminderJob } = require('./jobs/flightReminderJob');
const { startApprovalReminderJob } = require('./jobs/approvalReminderJob');
const employeeMasterRoutes = require('./routes/masterData/employeeRoutes');
const vendorMasterRoutes = require('./routes/masterData/vendorMasterRoutes');
const hrAdminMappingRoutes = require('./routes/masterData/hrAdminMappingRoutes');
const orgMasterRoutes = require('./routes/masterData/orgRoutes');
const hotelBudgetPolicyRoutes = require('./routes/masterData/hotelBudgetPolicyRoutes');
const travelPolicyRoutes = require('./routes/masterData/travelPolicyRoutes');
const emailTemplateRoutes = require('./routes/masterData/emailTemplateRoutes');
const dataToolsRoutes = require('./routes/masterData/dataToolsRoutes');
const uploadTemplateRoutes = require('./routes/masterData/uploadTemplateRoutes');
const { connectDB, closeDB } = require('./config/db');
const { resolveSession } = require('./utils/userSession');
const { attachSocketServer } = require('./utils/notificationService');
const { warnIfLocalOnly } = require('./utils/appUrl');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5002;

app.use(cors());
// Travel options are rich text with pasted images / PDFs inside (data: URIs),
// so these two routes accept bigger bodies than the 100 KB default.
app.use(['/api/requests/:id/options/share', '/api/requests/:id/options/select'], express.json({ limit: '30mb' }));
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/requests', requestRoutes);
app.use('/api/vendor', vendorRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/hr', hrVendorRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/expense-claims', expenseClaimRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/lookups', lookupRoutes);
app.use('/api/admin/routing', routingRoutes);
app.use('/api/workflows', workflowRoutes);
app.use('/api/admin/employees', employeeMasterRoutes);
app.use('/api/admin/vendors', vendorMasterRoutes);
app.use('/api/admin/hr-admin-mapping', hrAdminMappingRoutes);
app.use('/api/admin/org', orgMasterRoutes);
app.use('/api/admin/hotel-budget-policy', hotelBudgetPolicyRoutes);
app.use('/api/admin/travel-policy', travelPolicyRoutes);
app.use('/api/admin/email-templates', emailTemplateRoutes);
app.use('/api/admin/data-tools', dataToolsRoutes);
app.use('/api/admin/templates', uploadTemplateRoutes);

// Optional local-only UAT kit (backend/uat/ is gitignored). Not present
// on other machines / production, where this does nothing.
try {
  app.use('/api/uat', require('./uat/uatRoutes'));
  console.log('[uat] UAT testing API enabled at /api/uat (local kit).');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND' || !String(error.message).includes('uatRoutes')) throw error;
}

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.use((req, res) => {
  res.status(404).json({ message: 'Route not found.' });
});

// Global error handler — keeps any uncaught error response shape consistent
// and prevents stack traces from leaking to the client.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(err.status || 500).json({ message: err.message || 'Internal server error.' });
});

connectDB().catch((error) => {
  console.error('Database connection failed at startup:', error);
});

// Socket.IO is attached to the same underlying HTTP server as Express
// (rather than a separate listener/port) so the frontend can reach both
// the REST API and the realtime channel on one origin.
const server = http.createServer(app);

const io = new Server(server, {
  // Reflect the caller's origin: Travel Desk may be opened as
  // localhost:5175 on the server itself and as <LAN-IP>:5175 from other
  // PCs. Every socket is still authenticated with the session JWT below.
  cors: {
    origin: true
  }
});

// Per-connection auth: the client hands over the same employee session
// JWT authController.js issued on login, checked exactly like
// authMiddleware.js's `authenticate` for REST routes (see
// utils/userSession.js). Vendor-scoped tokens and the limited
// password-change token are rejected.
io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token || socket.handshake.query?.token;

  if (!token) {
    return next(new Error('Authentication token missing.'));
  }

  try {
    const session = await resolveSession(token);

    if (session.passwordChangeRequired) {
      return next(new Error('Set a new password before connecting.'));
    }

    socket.user = session.user;
    return next();
  } catch (error) {
    return next(new Error('Invalid or expired token.'));
  }
});

// One room per user (`user:<userId>`) — this is exactly the room
// notificationService.js's notify() emits 'notification:new' into, so
// every tab/device a user has open gets it in realtime.
io.on('connection', (socket) => {
  socket.join(`user:${socket.user.userId}`);
  console.log(`[socket.io] User ${socket.user.userId} connected (${socket.id}).`);

  socket.on('disconnect', () => {
    console.log(`[socket.io] User ${socket.user.userId} disconnected (${socket.id}).`);
  });
});

attachSocketServer(io);

server.listen(PORT, () => {
  console.log(`Backend running on port ${PORT}`);
  warnIfLocalOnly();
});

startFlightReminderJob();
startApprovalReminderJob();

// Close the single shared SQL pool only on actual process shutdown --
// never per-request (see backend/config/db.js for why).
process.on('SIGINT', async () => { await closeDB(); process.exit(0); });
process.on('SIGTERM', async () => { await closeDB(); process.exit(0); });