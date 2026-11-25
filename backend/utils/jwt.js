const jwt = require('jsonwebtoken');
const { SESSION_TOKEN_VERSION, PASSWORD_CHANGE_TOKEN_EXPIRY } = require('./passwordConstants');

const USER_TOKEN_SECRET = process.env.JWT_SECRET || 'traveldesk_secret';
const USER_TOKEN_EXPIRY = process.env.JWT_EXPIRES_IN || '8h';

// Vendor tokens intentionally use a separate secret so a leaked/rotated
// employee secret can never be used to mint (or a vendor token can never
// be reused as) a normal employee session token, and vice-versa.
const VENDOR_TOKEN_SECRET = process.env.VENDOR_JWT_SECRET || `${USER_TOKEN_SECRET}_vendor`;

// The "link" token is what gets emailed to the vendor — it needs to
// survive long enough for them to actually open the email.
const VENDOR_LINK_EXPIRY = process.env.VENDOR_LINK_EXPIRES_IN || '48h';

// The "session" token is issued after the link is verified, and scopes a
// short working session for the vendor to actually fill in the quotation
// or upload the ticket.
const VENDOR_SESSION_EXPIRY = process.env.VENDOR_SESSION_EXPIRES_IN || '30m';

const SCOPE = Object.freeze({
  VENDOR_LINK: 'vendor-link',
  VENDOR_SESSION: 'vendor-session',
  PASSWORD_CHANGE: 'password-change'
});

/**
 * Sign a normal user session JWT.
 * Payload: { userId, employeeId, role, ver, pwdAt } - `ver` rejects
 * tokens from before the secure-login update, `pwdAt` (the account's
 * password_changed_at as a number) ends the session once the password
 * changes. See utils/userSession.js.
 */
function signUserToken({ userId, employeeId, role, passwordStamp }) {
  return jwt.sign(
    { userId, employeeId, role, ver: SESSION_TOKEN_VERSION, pwdAt: passwordStamp },
    USER_TOKEN_SECRET,
    { expiresIn: USER_TOKEN_EXPIRY }
  );
}

/**
 * Sign the limited, short-lived token issued when the person must set a
 * new password first: it only opens the password routes.
 */
function signPasswordChangeToken({ userId, employeeId, role, passwordStamp }) {
  return jwt.sign(
    { scope: SCOPE.PASSWORD_CHANGE, userId, employeeId, role, ver: SESSION_TOKEN_VERSION, pwdAt: passwordStamp },
    USER_TOKEN_SECRET,
    { expiresIn: PASSWORD_CHANGE_TOKEN_EXPIRY }
  );
}

function verifyUserToken(token) {
  return jwt.verify(token, USER_TOKEN_SECRET);
}

/**
 * Sign the single-purpose link token that gets emailed to a vendor.
 * Scoped tightly to one RequestID + one VendorID — it cannot be reused
 * for any other request or any other vendor.
 */
// `service` (Flight / Train / Car / Hotel ...) ties the link to ONE booking
// of the request: a vendor who quotes for several bookings of the same
// request gets one link per booking, and each link shows only its own.
// (Links sent before this have no service and still open.)
function signVendorLinkToken({ requestId, vendorId, vendorCode, service = null }) {
  return jwt.sign(
    { scope: SCOPE.VENDOR_LINK, requestId, vendorId, vendorCode, service },
    VENDOR_TOKEN_SECRET,
    { expiresIn: VENDOR_LINK_EXPIRY }
  );
}

/**
 * Sign the short-lived working-session token handed back to the vendor's
 * browser once their emailed link has been verified.
 */
function signVendorSessionToken({ requestId, vendorId, vendorCode, service = null }) {
  return jwt.sign(
    { scope: SCOPE.VENDOR_SESSION, requestId, vendorId, vendorCode, service },
    VENDOR_TOKEN_SECRET,
    { expiresIn: VENDOR_SESSION_EXPIRY }
  );
}

function verifyVendorToken(token) {
  return jwt.verify(token, VENDOR_TOKEN_SECRET);
}

module.exports = {
  SCOPE,
  signUserToken,
  signPasswordChangeToken,
  verifyUserToken,
  signVendorLinkToken,
  signVendorSessionToken,
  verifyVendorToken
};
