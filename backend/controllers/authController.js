const bcrypt = require('bcryptjs');
const { sql, connectDB } = require('../config/db');
const { LOGIN_ROLES } = require('../utils/rbac');
const { recordAudit } = require('../utils/auditLog');
const { issueSessionToken } = require('../utils/userSession');
const { withTransaction } = require('../utils/transaction');
const {
  findAccountById,
  findAccountByEmail,
  findNewPasswordProblems,
  describePasswordProblems,
  replacePassword
} = require('../utils/passwordService');
const { INVALID_OTP_MESSAGE, isOtpFormat, canIssueOtp, issueOtp, checkOtp, markOtpUsed } = require('../utils/passwordOtp');
const { sendPasswordOtpEmail, sendPasswordChangedEmail } = require('../utils/authEmails');
const { AUTH_AUDIT_ACTIONS } = require('../utils/passwordConstants');

const FORGOT_PASSWORD_REPLY = {
  message: 'If an account exists for that email, a 6-digit code has been sent to it.'
};

// Defensive backstop for role values that should already have been
// fixed at the data layer by database/scripts/002_normalize_roles.sql
// / 015_reverify_role_values.sql, but weren't (or drift again some
// other way). Trims whitespace and maps a few known bad spellings to
// their canonical RBAC string (backend/utils/rbac.js) before the
// LOGIN_ROLES.includes() guard runs, so a bad DB value degrades to a
// clean 403 instead of silently breaking role-gated UI.
const ROLE_NORMALIZATION_MAP = {
  'HR Admin': 'HRAdmin',
  'Main Admin': 'MainAdmin',
  'Business Head': 'BusinessHead'
};

// True when someone reports to this employee — they then approve those
// people's travel requests / expense claims (Approval Inbox).
const IS_MANAGER_SQL = `CASE WHEN EXISTS (
  SELECT 1 FROM tbl_employees r WHERE r.reporting_manager_id = tbl_employees.id AND r.is_active = 1
) THEN 1 ELSE 0 END AS is_manager`;

/** A request problem with the HTTP status to return. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function normalizeRole(rawRole) {
  const trimmed = typeof rawRole === 'string' ? rawRole.trim() : rawRole;
  return ROLE_NORMALIZATION_MAP[trimmed] || trimmed;
}

async function findLoginAccount(email) {
  const account = await findAccountByEmail(email);
  return account ? { ...account, role: normalizeRole(account.role) } : null;
}

async function findLoginAccountById(id) {
  const account = await findAccountById(id);
  return account ? { ...account, role: normalizeRole(account.role) } : null;
}

function canUsePassword(account) {
  return Boolean(account && account.is_active && LOGIN_ROLES.includes(account.role));
}

async function loadUserProfile(id) {
  const request = (await connectDB()).request();
  request.input('id', sql.Int, id);
  const result = await request.query(`
    SELECT TOP 1 id, employee_code, employee_name, official_email, role, must_change_password, ${IS_MANAGER_SQL}
    FROM tbl_employees
    WHERE id = @id
  `);
  const employee = result.recordset[0];
  if (!employee) return null;

  return {
    userId: employee.id,
    employeeId: employee.employee_code,
    employeeName: employee.employee_name,
    officialEmail: employee.official_email,
    role: normalizeRole(employee.role),
    isManager: Boolean(employee.is_manager),
    mustChangePassword: Boolean(employee.must_change_password)
  };
}

/** Replies with a fresh token for the account plus its profile. */
async function sendSession(res, account, message) {
  return res.status(200).json({
    message,
    token: issueSessionToken(account),
    user: await loadUserProfile(account.id)
  });
}

function newPasswordInputError(newPassword, confirmPassword) {
  if (!newPassword) return 'A new password is required.';
  if (newPassword !== confirmPassword) return 'The new password and the repeated password do not match.';
  return null;
}

/**
 * Checks the new password against every rule. Throws HttpError(400)
 * listing what failed.
 */
async function assertNewPasswordAllowed(account, newPassword) {
  const problems = await findNewPasswordProblems(account, newPassword);
  if (problems.length > 0) {
    throw new HttpError(400, describePasswordProblems(problems));
  }
}

/** The "password changed" notice is informational: a failure is only logged. */
async function notifyPasswordChanged(account) {
  try {
    await sendPasswordChangedEmail({ name: account.employee_name, email: account.official_email });
  } catch (error) {
    console.error('Failed to send the password-changed notice:', error.message);
  }
}

/**
 * Saves the new password (own choice, so no forced change afterwards),
 * writes the audit row and returns the account as it now is.
 */
async function saveOwnPassword(account, newPassword, auditAction, extraWork) {
  const passwordChangedAt = await withTransaction(async (tx) => {
    if (extraWork) await extraWork(tx);
    const changedAt = await replacePassword(tx, { account, newPassword, mustChange: false });
    await recordAudit(null, account.id, auditAction, null, null, tx);
    return changedAt;
  });
  await notifyPasswordChanged(account);
  return { ...account, must_change_password: false, password_changed_at: passwordChangedAt };
}

function sendError(res, error, logMessage, fallbackMessage) {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error(logMessage, error);
  return res.status(500).json({ message: fallbackMessage });
}

/**
 * POST /api/auth/login
 * Validates email + password against tbl_employees (this project's
 * "Users" table — Employee/BusinessHead/HRAdmin/MainAdmin/Finance all log in
 * here; Vendor is NOT a login role, see vendorAuthController.js).
 * An account that must set a new password first gets the limited
 * 30-minute token (user.mustChangePassword = true).
 */
const login = async (req, res) => {
  const { official_email, password } = req.body || {};

  if (!official_email || !password) {
    return res.status(400).json({ message: 'Official email and password are required.' });
  }

  try {
    const account = await findLoginAccount(official_email);
    const isPasswordValid = account ? await bcrypt.compare(password, account.password) : false;

    if (!isPasswordValid) {
      if (account) await recordAudit(null, account.id, AUTH_AUDIT_ACTIONS.LOGIN_FAILED);
      return res.status(401).json({ message: 'Invalid email or password.' });
    }
    if (!account.is_active) {
      return res.status(403).json({ message: 'This account is not active. Please contact your administrator.' });
    }
    if (!LOGIN_ROLES.includes(account.role)) {
      return res.status(403).json({ message: 'This account type cannot log in with a password.' });
    }

    await recordAudit(null, account.id, AUTH_AUDIT_ACTIONS.LOGIN, null,
      account.must_change_password ? 'Must set a new password' : null);

    return sendSession(res, account,
      account.must_change_password ? 'Please set a new password to continue.' : 'Login successful');
  } catch (error) {
    return sendError(res, error, 'Login failed:', 'Server error during login.');
  }
};

/**
 * GET /api/auth/me
 * Returns the currently authenticated user's profile. Lets the frontend
 * rehydrate the AuthContext on page refresh from a stored token alone.
 */
const me = async (req, res) => {
  try {
    const user = await loadUserProfile(req.user.userId);

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    return res.status(200).json({ user: { ...user, mustChangePassword: req.passwordChangeRequired } });
  } catch (error) {
    return sendError(res, error, 'Failed to load current user:', 'Server error while loading profile.');
  }
};

/**
 * POST /api/auth/set-password
 * Body: { new_password, confirm_password }
 * First sign-in (new account or after an admin reset): only callable
 * with the limited token from login. Returns a normal session token.
 */
const setInitialPassword = async (req, res) => {
  const { new_password, confirm_password } = req.body || {};

  if (!req.passwordChangeRequired) {
    return res.status(400).json({ message: 'Your password is already set. Use "Change password" instead.' });
  }
  const inputError = newPasswordInputError(new_password, confirm_password);
  if (inputError) {
    return res.status(400).json({ message: inputError });
  }

  try {
    const account = await findLoginAccountById(req.user.userId);
    await assertNewPasswordAllowed(account, new_password);
    const updated = await saveOwnPassword(account, new_password, AUTH_AUDIT_ACTIONS.PASSWORD_SET_FIRST_SIGN_IN);
    return sendSession(res, updated, 'Your new password is set.');
  } catch (error) {
    return sendError(res, error, 'Failed to set the first password:', 'Server error while setting your password.');
  }
};

/**
 * POST /api/auth/change-password
 * Body: { current_password, new_password, confirm_password }
 * Authenticated. Re-verifies the current password before allowing the
 * change — a lost/stolen session token alone should never be enough to
 * take over the account's credentials. Returns a new session token,
 * because the change ends every older session.
 */
const changePassword = async (req, res) => {
  const { current_password, new_password, confirm_password } = req.body || {};

  if (!current_password) {
    return res.status(400).json({ message: 'Current password is required.' });
  }
  const inputError = newPasswordInputError(new_password, confirm_password);
  if (inputError) {
    return res.status(400).json({ message: inputError });
  }

  try {
    const account = await findLoginAccountById(req.user.userId);
    if (!account) {
      return res.status(404).json({ message: 'User not found.' });
    }
    if (!(await bcrypt.compare(current_password, account.password))) {
      return res.status(400).json({ message: 'Current password is incorrect.' });
    }

    await assertNewPasswordAllowed(account, new_password);
    const updated = await saveOwnPassword(account, new_password, AUTH_AUDIT_ACTIONS.PASSWORD_CHANGED);
    return sendSession(res, updated, 'Password changed successfully.');
  } catch (error) {
    return sendError(res, error, 'Failed to change password:', 'Server error while changing your password.');
  }
};

async function sendForgotPasswordOtp(account) {
  await withTransaction(async (tx) => {
    const code = await issueOtp(tx, account.id);
    await recordAudit(null, account.id, AUTH_AUDIT_ACTIONS.PASSWORD_OTP_SENT, null, null, tx);
    await sendPasswordOtpEmail({ name: account.employee_name, email: account.official_email, code });
  });
}

/**
 * POST /api/auth/forgot-password
 * Body: { official_email }
 * Always responds with the same message whether or not the email
 * exists (or a code was rate-limited), so this endpoint can never be
 * used to find valid accounts. If the account exists, a 6-digit code is
 * emailed; only its bcrypt hash is stored (utils/passwordOtp.js).
 */
const forgotPassword = async (req, res) => {
  const { official_email } = req.body || {};

  if (!official_email) {
    return res.status(400).json({ message: 'Official email is required.' });
  }

  try {
    const account = await findLoginAccount(official_email);
    if (canUsePassword(account) && await canIssueOtp(account.id)) {
      await sendForgotPasswordOtp(account);
    }
  } catch (error) {
    console.error('Failed to process forgot-password request:', error);
  }

  return res.status(200).json(FORGOT_PASSWORD_REPLY);
};

/**
 * POST /api/auth/reset-password
 * Body: { official_email, otp, new_password, confirm_password }
 * Verifies the emailed code, then sets the new password. The person
 * signs in with it afterwards.
 */
const resetPassword = async (req, res) => {
  const { official_email, otp, new_password, confirm_password } = req.body || {};

  if (!official_email || !isOtpFormat(otp)) {
    return res.status(400).json({ message: 'Enter your official email and the 6-digit code from the email.' });
  }
  const inputError = newPasswordInputError(new_password, confirm_password);
  if (inputError) {
    return res.status(400).json({ message: inputError });
  }

  try {
    const account = await findLoginAccount(official_email);
    if (!canUsePassword(account)) {
      return res.status(400).json({ message: INVALID_OTP_MESSAGE });
    }

    const otpCheck = await checkOtp(account.id, otp);
    if (otpCheck.error) {
      return res.status(400).json({ message: otpCheck.error });
    }

    await assertNewPasswordAllowed(account, new_password);
    await saveOwnPassword(account, new_password, AUTH_AUDIT_ACTIONS.PASSWORD_RESET_BY_OTP, async (tx) => {
      if (!(await markOtpUsed(tx, otpCheck.otpId))) throw new HttpError(400, INVALID_OTP_MESSAGE);
    });

    return res.status(200).json({ message: 'Your password has been reset. Sign in with your new password.' });
  } catch (error) {
    return sendError(res, error, 'Failed to reset password:', 'Server error while resetting your password.');
  }
};

module.exports = { login, me, setInitialPassword, changePassword, forgotPassword, resetPassword };
