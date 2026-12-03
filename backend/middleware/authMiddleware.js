const { verifyVendorToken, SCOPE } = require('../utils/jwt');
const { SessionError, resolveSession } = require('../utils/userSession');
const { AUTH_ERROR_CODES } = require('../utils/passwordConstants');

function extractBearerToken(req) {
  const header = req.headers.authorization || req.headers.Authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim();
}

function sendSessionError(res, error) {
  if (error instanceof SessionError) {
    return res.status(error.status).json({ message: error.message, ...(error.code ? { code: error.code } : {}) });
  }
  console.error('Session check failed:', error);
  return res.status(500).json({ message: 'Server error while checking your session.' });
}

async function loadSession(req, res) {
  const token = extractBearerToken(req);

  if (!token) {
    res.status(401).json({ message: 'Authentication token missing.' });
    return null;
  }

  try {
    return await resolveSession(token);
  } catch (error) {
    sendSessionError(res, error);
    return null;
  }
}

/**
 * Verifies a normal employee/BusinessHead/HRAdmin/MainAdmin session
 * and attaches { userId, employeeId, role } to req.user.
 * Use on every route that requires a logged-in, non-vendor user.
 * A person who must set a new password first gets 403
 * PASSWORD_CHANGE_REQUIRED here on every route.
 */
async function authenticate(req, res, next) {
  const session = await loadSession(req, res);
  if (!session) return undefined;

  if (session.passwordChangeRequired) {
    return res.status(403).json({
      code: AUTH_ERROR_CODES.PASSWORD_CHANGE_REQUIRED,
      message: 'You must set a new password before continuing.'
    });
  }

  req.user = session.user;
  return next();
}

/**
 * Like `authenticate`, but also lets in a person who must set a new
 * password first (only for the password routes and /auth/me).
 * Sets req.passwordChangeRequired.
 */
async function authenticatePasswordRoute(req, res, next) {
  const session = await loadSession(req, res);
  if (!session) return undefined;

  req.user = session.user;
  req.passwordChangeRequired = session.passwordChangeRequired;
  return next();
}

/**
 * Route-level RBAC guard. Usage: authorize('HRAdmin', 'MainAdmin')
 * Must be used after `authenticate` (it reads req.user.role).
 */
function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !req.user.role) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ message: 'You do not have permission to perform this action.' });
    }

    return next();
  };
}

/**
 * Verifies a vendor SESSION token (issued after /api/vendor/verify-link)
 * and attaches { requestId, vendorId, vendorCode } to req.vendorSession.
 * Use on any route a vendor calls after their link has been verified
 * (e.g. submitting a quotation or uploading a ticket).
 */
/**
 * Blocks the Main Admin from raising travel requests / drafts / expense
 * claims — it only organises the system (utils/rbac.js REQUEST_ROLES).
 */
function requireRequestRole(req, res, next) {
  // eslint-disable-next-line global-require
  const { canRaiseRequests } = require('../utils/rbac');
  if (!req.user || !canRaiseRequests(req.user.role)) {
    return res.status(403).json({ message: 'The Main Admin only manages the system and cannot raise travel requests or claims.' });
  }
  return next();
}

function authenticateVendorSession(req, res, next) {
  const token = extractBearerToken(req);

  if (!token) {
    return res.status(401).json({ message: 'Vendor session token missing.' });
  }

  try {
    const decoded = verifyVendorToken(token);

    if (decoded.scope !== SCOPE.VENDOR_SESSION) {
      return res.status(403).json({ message: 'This token is not a valid vendor session token.' });
    }

    req.vendorSession = {
      requestId: decoded.requestId,
      vendorId: decoded.vendorId,
      vendorCode: decoded.vendorCode,
      // The one booking (service) this session is for; null on old links.
      service: decoded.service || null
    };

    return next();
  } catch (error) {
    return res.status(401).json({ message: 'Invalid or expired vendor session. Ask for a new link.' });
  }
}

/**
 * Guards a vendor-session route by request id, ensuring the vendor
 * session's scoped requestId matches the :requestId route param — a
 * vendor session for request #12 can never be replayed against #13.
 */
function requireVendorSessionMatchesRequestId(paramName = 'requestId') {
  return (req, res, next) => {
    const routeRequestId = Number(req.params[paramName]);

    if (!req.vendorSession || Number(req.vendorSession.requestId) !== routeRequestId) {
      return res.status(403).json({ message: 'This vendor session is not valid for this request.' });
    }

    return next();
  };
}

module.exports = {
  authenticate,
  authenticatePasswordRoute,
  authorize,
  requireRequestRole,
  authenticateVendorSession,
  requireVendorSessionMatchesRequestId
};
