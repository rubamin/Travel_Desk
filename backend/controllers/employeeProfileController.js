const { sql, connectDB } = require('../config/db');
const { getEmployeeProfileById } = require('../utils/employeeProfile');
const { ageSql } = require('../utils/age');
const { canBookOnBehalf, allowedOnBehalfTargetRoles, GROUP_APPROVER_SQL, ROLES, ROLE_LABELS } = require('../utils/rbac');
const {
  SAVED_DOCUMENT_TYPES,
  getSavedDocumentsForUser,
  upsertSavedDocument,
  deleteSavedDocument
} = require('../utils/savedDocuments');

/**
 * GET /api/employees/:id/profile
 * Powers Step 1 auto-fill. Any logged-in user may fetch their OWN
 * profile (Self); fetching someone else's profile (On Behalf Of) is
 * allowed for any login role now that "Book on Behalf" is open to
 * everyone (see rbac.js: canBookOnBehalf) — the actual target list is
 * restricted to MD/Business Head in searchEmployees below.
 *
 * Also includes `savedDocuments` — whichever employee's identity this
 * profile represents (self, or the on-behalf target), so the booking
 * form can auto-fetch their saved Aadhaar/Passport/Other Govt ID
 * instead of requiring them to re-upload it (see BookTravel.jsx).
 */
const getEmployeeProfile = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const profile = await getEmployeeProfileById(pool, id);

    if (!profile) {
      return res.status(404).json({ message: 'Employee not found.' });
    }

    const isOwnProfile = profile.id === req.user.userId;
    if (!isOwnProfile && !canBookOnBehalf(req.user.role)) {
      return res.status(403).json({ message: 'You can only view your own profile.' });
    }

    profile.savedDocuments = await getSavedDocumentsForUser(pool, profile.id);

    return res.status(200).json({ profile });
  } catch (error) {
    console.error('Failed to load employee profile:', error);
    return res.status(500).json({ message: 'Server error while loading employee profile.' });
  }
};

/**
 * GET /api/employees/search?q=...&purpose=...
 * One typeahead endpoint, three pickers on the booking form. `purpose`
 * decides which employees can come back — always enforced here,
 * server-side, so it can't be bypassed by calling the API directly:
 *
 *   onbehalf (default) -> "On Behalf Of" target: only MD (MainAdmin) /
 *                         Business Head — see allowedOnBehalfTargetRoles().
 *   traveler           -> Group Booking companion: any active employee
 *                         except the logged-in user (who is already in
 *                         the group as the requester).
 *   approver           -> Group Booking approver: Reporting Manager / Business Head /
 *                         MainAdmin, excluding the logged-in user — see
 *                         allowedGroupApproverRoles().
 */
/**
 * Why a booking-form search found nobody: the typed person exists but
 * can't be picked here (role / inactive / yourself), or isn't in
 * Employee Master at all.
 */
async function searchMissHint(pool, q, purpose, selfId) {
  const match = (await pool.request()
    .input('searchLike', sql.NVarChar, `%${q}%`)
    .query(`
      SELECT TOP 1 id, employee_code, employee_name, role, is_active
      FROM tbl_employees
      WHERE employee_name LIKE @searchLike OR employee_code LIKE @searchLike OR official_email LIKE @searchLike
      ORDER BY is_active DESC, employee_name
    `)).recordset[0];

  const allowedRoles = allowedOnBehalfTargetRoles().map((r) => ROLE_LABELS[r] || r).join(' / ');
  if (!match) {
    return purpose === 'onbehalf'
      ? `"${q}" is not in Employee Master. The On Behalf Of option is only for employees with the role ${allowedRoles}.`
      : `"${q}" is not in your Employee Master. Check the name / code, add them as a Visitor, or ask the Main Admin to add the employee.`;
  }
  const who = `${match.employee_name} (${match.employee_code})`;
  if (!match.is_active) return `${who} is inactive in Employee Master and cannot be selected.`;
  if (purpose === 'onbehalf') {
    return `${who} is ${ROLE_LABELS[match.role] || match.role || 'an employee'} — the On Behalf Of option is only for employees with the role ${allowedRoles}.`;
  }
  if (match.id === selfId) return `${who} is you — you are already Traveler 1 of this group.`;
  if (match.role === ROLES.MAIN_ADMIN) return `${who} is the Main Admin and cannot be added as a traveler.`;
  return `"${q}" is not in your Employee Master.`;
}

const searchEmployees = async (req, res) => {
  const q = (req.query.q || '').trim();
  const purpose = ['onbehalf', 'traveler', 'approver', 'admin'].includes(req.query.purpose) ? req.query.purpose : 'onbehalf';
  // admin: Main Admin screens (Approval Workflow): every employee, active
  // AND inactive, with is_active so the picker shows the status.
  if (purpose === 'admin' && req.user.role !== ROLES.MAIN_ADMIN) {
    return res.status(403).json({ message: 'Only the Main Admin can search all employees.' });
  }

  // The booking form's drop-downs (On Behalf Of, Group Booking traveler)
  // open with the full list before anything is typed (browse = 1).
  const browse = req.query.browse === '1' && (purpose === 'onbehalf' || purpose === 'traveler');
  if (q.length < 2 && !(browse && q.length === 0)) {
    return res.status(200).json({ rows: [] });
  }

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('searchLike', sql.NVarChar, `%${q}%`);
    request.input('selfId', sql.Int, req.user.userId);

    let roleClause = '';
    let selfClause = '';
    if (purpose === 'onbehalf') {
      const roles = allowedOnBehalfTargetRoles();
      roles.forEach((role, index) => request.input(`role${index}`, sql.NVarChar, role));
      roleClause = `AND role IN (${roles.map((_, index) => `@role${index}`).join(', ')})`;
    } else if (purpose === 'approver') {
      // Group approver: Business Head, CMD, or anyone who is a Reporting Manager.
      roleClause = `AND ${GROUP_APPROVER_SQL('tbl_employees')}`;
    }
    if (purpose === 'traveler' || purpose === 'approver') {
      // Main Admin only organises the system: never a traveler / approver.
      selfClause = "AND id <> @selfId AND role <> 'MainAdmin'";
    }

    const result = await request.query(`
      SELECT TOP ${browse ? 500 : 20} id, employee_code, employee_name, name_as_per_aadhaar, official_email, mobile_number, designation, department, role,
             is_active, ${ageSql('date_of_birth')} AS age_years
      FROM tbl_employees
      WHERE ${purpose === 'admin' ? '1 = 1' : 'is_active = 1'}
        ${roleClause}
        ${selfClause}
        AND (employee_name LIKE @searchLike OR employee_code LIKE @searchLike OR official_email LIKE @searchLike)
      ORDER BY is_active DESC, employee_name
    `);

    const rows = result.recordset;
    // Nothing found: say WHY, so the user isn't left guessing.
    const hint = rows.length === 0 && q.length >= 2 && (purpose === 'onbehalf' || purpose === 'traveler')
      ? await searchMissHint(pool, q, purpose, req.user.userId)
      : null;
    return res.status(200).json({ rows, hint });
  } catch (error) {
    console.error('Failed to search employees:', error);
    // Fallback to an empty result list rather than a hard 500 — the
    // typeahead can just show "no matches" instead of an error toast.
    return res.status(200).json({ rows: [] });
  }
};

const PREFERENCE_FIELDS = [
  // name_as_per_aadhaar: auto-fills "Booking Name (as per Aadhaar)" on
  // train journeys / Group Booking traveler rows (BookTravel.jsx).
  'name_as_per_aadhaar',
  'frequent_flyer_number', 'passport_number', 'aadhaar_number',
  'other_govt_id_type', 'other_govt_id_number'
  // Seat / Meal / Class preferences are no longer collected (removed
  // from My Profile); the DB columns are left in place for old data.
];

/**
 * PUT /api/employees/me/preferences
 * Self-service update of the "My Profile" saved-preference fields
 * only — identity/org fields (name, grade, role, managers, ...) are
 * MainAdmin-only via the Employee Master screen
 * (backend/controllers/masterData/employeeController.js).
 */
const updateOwnPreferences = async (req, res) => {
  const updates = {};
  for (const field of PREFERENCE_FIELDS) {
    if (field in req.body) {
      const value = typeof req.body[field] === 'string' ? req.body[field].trim().replace(/\s+/g, ' ') : req.body[field];
      updates[field] = value || null;
    }
  }
  if (updates.name_as_per_aadhaar && updates.name_as_per_aadhaar.length > 150) {
    return res.status(400).json({ message: 'Name as per Aadhaar can be at most 150 characters.' });
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ message: 'No recognized preference fields were provided.' });
  }

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('id', sql.Int, req.user.userId);
    const setClauses = [];
    for (const [field, value] of Object.entries(updates)) {
      request.input(field, sql.NVarChar, value);
      setClauses.push(`${field} = @${field}`);
    }

    await request.query(`UPDATE tbl_employees SET ${setClauses.join(', ')} WHERE id = @id`);

    const profile = await getEmployeeProfileById(pool, req.user.userId);
    return res.status(200).json({ message: 'Preferences updated.', profile });
  } catch (error) {
    console.error('Failed to update preferences:', error);
    return res.status(500).json({ message: 'Server error while updating preferences.' });
  }
};

/**
 * GET /api/employees/me/documents
 * Lists the current user's saved documents (My Profile > Saved Travel
 * Preferences). Metadata only — file bytes are never sent back here.
 */
const listOwnSavedDocuments = async (req, res) => {
  try {
    const pool = await connectDB();
    const documents = await getSavedDocumentsForUser(pool, req.user.userId);
    return res.status(200).json({ documents });
  } catch (error) {
    console.error('Failed to list saved documents:', error);
    return res.status(500).json({ message: 'Server error while listing saved documents.' });
  }
};

/**
 * POST /api/employees/me/documents
 * multipart/form-data: `document` (single file) + `document_type`
 * (Aadhaar | Passport | OtherGovtId). Uploading again for a type
 * already on file replaces it.
 */
const uploadOwnSavedDocument = async (req, res) => {
  const { document_type: documentType } = req.body || {};
  const file = req.file;

  if (!documentType || !SAVED_DOCUMENT_TYPES.includes(documentType)) {
    return res.status(400).json({ message: `document_type must be one of: ${SAVED_DOCUMENT_TYPES.join(', ')}.` });
  }
  if (!file) {
    return res.status(400).json({ message: 'A document file is required.' });
  }

  try {
    const pool = await connectDB();
    const documents = await upsertSavedDocument(pool, req.user.userId, documentType, file);
    return res.status(200).json({ message: 'Document saved.', documents });
  } catch (error) {
    if (error.status === 400) {
      return res.status(400).json({ message: error.message });
    }
    console.error('Failed to save document:', error);
    return res.status(500).json({ message: 'Server error while saving the document.' });
  }
};

/**
 * DELETE /api/employees/me/documents/:documentType
 */
const removeOwnSavedDocument = async (req, res) => {
  const { documentType } = req.params;

  try {
    const pool = await connectDB();
    const deleted = await deleteSavedDocument(pool, req.user.userId, documentType);
    if (!deleted) {
      return res.status(404).json({ message: 'No saved document of that type was found.' });
    }
    return res.status(200).json({ message: 'Document removed.' });
  } catch (error) {
    console.error('Failed to remove saved document:', error);
    return res.status(500).json({ message: 'Server error while removing the document.' });
  }
};

module.exports = {
  getEmployeeProfile,
  searchEmployees,
  updateOwnPreferences,
  listOwnSavedDocuments,
  uploadOwnSavedDocument,
  removeOwnSavedDocument
};