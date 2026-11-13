const { sql, connectDB } = require('../config/db');
const { ROLES } = require('../utils/rbac');
const { listMyLeaves, addLeave, endLeave } = require('../utils/userLeaves');
const { notify } = require('../utils/notificationService');

// 'YYYY-MM-DD' -> 'dd/mm/yyyy' (app-wide display format).
const isoDateToDisplay = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
};

// Only users who can be mapped (Admin / HR, Finance) have a leave that
// moves work to an alternate.
const LEAVE_ROLES = [ROLES.HR_ADMIN, ROLES.FINANCE];

const migrationHint = (error) => (error.number === 208
  ? 'Run database/scripts/033_leave_based_alternate.sql first.'
  : null);

function guard(req, res) {
  if (!LEAVE_ROLES.includes(req.user.role)) {
    res.status(403).json({ message: 'Leave is only for Admin / HR and Finance users.' });
    return false;
  }
  return true;
}

/** GET /api/employees/me/leaves */
const getMyLeaves = async (req, res) => {
  if (!guard(req, res)) return undefined;
  try {
    const pool = await connectDB();
    return res.status(200).json(await listMyLeaves(pool, req.user));
  } catch (error) {
    console.error('Failed to list leaves:', error);
    return res.status(500).json({ message: migrationHint(error) || 'Server error while loading your leaves.' });
  }
};

/** POST /api/employees/me/leaves  Body: { from_date, to_date, reason } */
const createMyLeave = async (req, res) => {
  if (!guard(req, res)) return undefined;
  try {
    const pool = await connectDB();
    const { from_date: from, to_date: to } = req.body || {};
    const result = await addLeave(pool, req.user, req.body || {});
    const period = `${isoDateToDisplay(from)} to ${isoDateToDisplay(to)}`;

    // Tell the alternate in advance (in-app + e-mail).
    if (result.alternate?.delegate_active) {
      const me = (await pool.request().input('id', sql.Int, req.user.userId)
        .query('SELECT employee_name FROM tbl_employees WHERE id = @id')).recordset[0]?.employee_name || 'Your colleague';
      notify(result.alternate.delegate_user_id, null,
        `${me} will be on leave from ${period}. You are their alternate: during those days every Travel Desk request / claim mapped to them comes to you.`)
        .catch((e) => console.error('Leave notification failed (non-fatal):', e));
    }

    return res.status(201).json({
      message: result.alternate?.delegate_active
        ? `Leave added (${period}). During these days your requests go to ${result.alternate.delegate_name}; from the next day they come back to you.`
        : `Leave added (${period}).`,
      warning: result.warning,
      leaveId: result.leaveId
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error('Failed to add leave:', error);
    return res.status(500).json({ message: migrationHint(error) || 'Server error while adding the leave.' });
  }
};

/** DELETE /api/employees/me/leaves/:id — cancel an upcoming leave / end an ongoing one today. */
const endMyLeave = async (req, res) => {
  if (!guard(req, res)) return undefined;
  try {
    const pool = await connectDB();
    return res.status(200).json(await endLeave(pool, req.user, Number(req.params.id)));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error('Failed to end leave:', error);
    return res.status(500).json({ message: migrationHint(error) || 'Server error while updating the leave.' });
  }
};

module.exports = { getMyLeaves, createMyLeave, endMyLeave };
