const { sql, connectDB } = require('../../config/db');
const { findProfitCenter, notInOrgMasterMessage } = require('../../utils/orgLookup');

// 'ALL' stays the wildcard; anything else must be an Org Master profit center.
async function resolveMappingProfitCenter(pool, value) {
  const trimmed = (value || '').trim();
  if (trimmed.toUpperCase() === 'ALL') return 'ALL';
  return findProfitCenter(pool, trimmed);
}
const { parsePagination, buildPaginatedResponse } = require('../../utils/pagination');
const { SERVICE_TYPES } = require('../../utils/serviceTypes');
const { resolveHRAdminsForRequest } = require('../../utils/hrRouting');
const { ROLES } = require('../../utils/rbac');
const { listDelegations, saveDelegation, removeDelegation } = require('../../utils/mappingDelegation');

// HR Admin mappings use the travel service types; Finance users get a
// 'Finance' mapping per profit center (which claims they verify / pay).
const FINANCE_MAPPING_TYPE = 'Finance';
const MAPPING_TYPES = Object.freeze([...SERVICE_TYPES, FINANCE_MAPPING_TYPE]);
const roleForMappingType = (type) => (type === FINANCE_MAPPING_TYPE ? ROLES.FINANCE : ROLES.HR_ADMIN);

/**
 * GET /api/admin/hr-admin-mapping
 */
const listMappings = async (req, res) => {
  try {
    const pool = await connectDB();    const { page, pageSize, offset } = parsePagination(req.query);

    const countResult = await pool.request().query('SELECT COUNT(*) AS totalCount FROM tbl_hr_admin_service_mapping');

    const listRequest = pool.request();
    listRequest.input('offset', sql.Int, offset);
    listRequest.input('pageSize', sql.Int, pageSize);
    const listResult = await listRequest.query(`
      SELECT
        m.mapping_id, m.user_id, m.service_type, m.profit_center_or_location, m.is_active, m.created_at,
        e.employee_code, e.employee_name, e.official_email, e.role
      FROM tbl_hr_admin_service_mapping m
      INNER JOIN tbl_employees e ON e.id = m.user_id
      ORDER BY m.mapping_id
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `);

    return res.status(200).json(
      buildPaginatedResponse({
        page,
        pageSize,
        totalCount: countResult.recordset[0].totalCount,
        rows: listResult.recordset
      })
    );
  } catch (error) {
    console.error('Failed to list HR Admin service mappings:', error);
    return res.status(500).json({ message: 'Server error while listing Admin / HR service mappings.' });
  }
};

/**
 * HR Admin users may only hold travel service mappings; Finance users
 * may only hold 'Finance' mappings.
 */
async function assertUserCanHoldMapping(pool, userId, serviceType) {
  const request = pool.request();
  request.input('userId', sql.Int, userId);
  const result = await request.query(`
    SELECT id, role, is_active FROM tbl_employees WHERE id = @userId
  `);

  if (result.recordset.length === 0) {
    return 'That user does not exist.';
  }
  const neededRole = roleForMappingType(serviceType);
  if (result.recordset[0].role !== neededRole) {
    return serviceType === FINANCE_MAPPING_TYPE
      ? 'Only employees with the Finance role can be given a Finance mapping.'
      : 'Only employees with the HRAdmin role can be assigned a travel service mapping.';
  }
  if (!result.recordset[0].is_active) {
    return 'That user account is inactive.';
  }
  return null;
}

/**
 * POST /api/admin/hr-admin-mapping
 * Body: { user_id, service_type, profit_center_or_location }
 */
const createMapping = async (req, res) => {
  const { user_id, service_type, profit_center_or_location } = req.body || {};

  if (!user_id || !service_type || !profit_center_or_location) {
    return res.status(400).json({ message: 'user_id, service_type, and profit_center_or_location are required.' });
  }

  if (!MAPPING_TYPES.includes(service_type)) {
    return res.status(400).json({ message: `Invalid service_type. Allowed: ${MAPPING_TYPES.join(', ')}` });
  }

  try {
    const pool = await connectDB();
    const roleError = await assertUserCanHoldMapping(pool, user_id, service_type);
    if (roleError) {
      return res.status(400).json({ message: roleError });
    }

    const location = await resolveMappingProfitCenter(pool, profit_center_or_location);
    if (!location) {
      return res.status(400).json({ message: notInOrgMasterMessage(profit_center_or_location) });
    }

    const request = pool.request();
    request.input('user_id', sql.Int, user_id);
    request.input('service_type', sql.VarChar, service_type);
    request.input('location', sql.NVarChar, location);

    const result = await request.query(`
      INSERT INTO tbl_hr_admin_service_mapping (user_id, service_type, profit_center_or_location)
      OUTPUT INSERTED.mapping_id
      VALUES (@user_id, @service_type, @location)
    `);

    return res.status(201).json({ message: 'Mapping created.', mappingId: result.recordset[0].mapping_id });
  } catch (error) {
    // Filtered unique index (service_type, profit_center_or_location) WHERE is_active=1
    if (error.number === 2601 || error.number === 2627) {
      return res.status(409).json({
        message: 'An active mapping already exists for this ServiceType + Location. Deactivate it first if you want to reassign.'
      });
    }
    console.error('Failed to create HR Admin service mapping:', error);
    return res.status(500).json({ message: 'Server error while creating mapping.' });
  }
};

/**
 * PUT /api/admin/hr-admin-mapping/:id
 */
const updateMapping = async (req, res) => {
  const { id } = req.params;
  const { user_id, service_type, profit_center_or_location, is_active } = req.body || {};

  if (!user_id || !service_type || !profit_center_or_location) {
    return res.status(400).json({ message: 'user_id, service_type, and profit_center_or_location are required.' });
  }

  if (!MAPPING_TYPES.includes(service_type)) {
    return res.status(400).json({ message: `Invalid service_type. Allowed: ${MAPPING_TYPES.join(', ')}` });
  }

  try {
    const pool = await connectDB();
    const roleError = await assertUserCanHoldMapping(pool, user_id, service_type);
    if (roleError) {
      return res.status(400).json({ message: roleError });
    }

    const location = await resolveMappingProfitCenter(pool, profit_center_or_location);
    if (!location) {
      return res.status(400).json({ message: notInOrgMasterMessage(profit_center_or_location) });
    }

    const request = pool.request();
    request.input('id', sql.Int, id);
    request.input('user_id', sql.Int, user_id);
    request.input('service_type', sql.VarChar, service_type);
    request.input('location', sql.NVarChar, location);
    request.input('is_active', sql.Bit, is_active === undefined ? 1 : Boolean(is_active));

    const result = await request.query(`
      UPDATE tbl_hr_admin_service_mapping
      SET user_id = @user_id, service_type = @service_type,
          profit_center_or_location = @location, is_active = @is_active
      OUTPUT INSERTED.mapping_id
      WHERE mapping_id = @id
    `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Mapping not found.' });
    }

    return res.status(200).json({ message: 'Mapping updated.' });
  } catch (error) {
    if (error.number === 2601 || error.number === 2627) {
      return res.status(409).json({
        message: 'An active mapping already exists for this ServiceType + Location.'
      });
    }
    console.error('Failed to update HR Admin service mapping:', error);
    return res.status(500).json({ message: 'Server error while updating mapping.' });
  }
};

/**
 * DELETE /api/admin/hr-admin-mapping/:id
 * Soft delete (is_active = 0) — frees up the ServiceType+Location slot
 * for a new mapping without losing the history of who used to own it.
 */
const deactivateMapping = async (req, res) => {
  const { id } = req.params;

  try {
    const pool = await connectDB();
    const request = pool.request();
    request.input('id', sql.Int, id);
    const result = await request.query(`
      UPDATE tbl_hr_admin_service_mapping SET is_active = 0
      OUTPUT INSERTED.mapping_id
      WHERE mapping_id = @id
    `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Mapping not found.' });
    }

    return res.status(200).json({ message: 'Mapping deactivated.' });
  } catch (error) {
    console.error('Failed to deactivate HR Admin service mapping:', error);
    return res.status(500).json({ message: 'Server error while deactivating mapping.' });
  }
};

/**
 * GET /api/admin/hr-admin-mapping/resolve/:requestId
 * Preview endpoint over resolveHRAdminsForRequest() — lets MainAdmin/
 * HRAdmin sanity-check routing for a real request from the UI. The
 * approval/booking modules will call resolveHRAdminsForRequest()
 * directly rather than going through this HTTP endpoint.
 */
const resolveMappingForRequest = async (req, res) => {
  const { requestId } = req.params;

  try {
    const resolution = await resolveHRAdminsForRequest(Number(requestId));
    return res.status(200).json(resolution);
  } catch (error) {
    console.error('Failed to resolve HR Admins for request:', error);
    return res.status(error.status || 500).json({ message: error.message || 'Server error while resolving Admin / HR.' });
  }
};

/**
 * GET /api/admin/hr-admin-mapping/grouped
 * One row per user with their ACTIVE services + profit centers — what
 * the multi-select Add / Edit form works with.
 */
const listGroupedMappings = async (req, res) => {
  try {
    const pool = await connectDB();
    const result = await pool.request().query(`
      SELECT m.user_id, m.service_type, m.profit_center_or_location,
             e.employee_code, e.employee_name, e.role, e.is_active AS user_active
      FROM tbl_hr_admin_service_mapping m
      INNER JOIN tbl_employees e ON e.id = m.user_id
      WHERE m.is_active = 1
      ORDER BY e.employee_name, m.service_type, m.profit_center_or_location
    `);

    const byUser = new Map();
    for (const row of result.recordset) {
      if (!byUser.has(row.user_id)) {
        byUser.set(row.user_id, {
          user_id: row.user_id,
          employee_code: row.employee_code,
          employee_name: row.employee_name,
          role: row.role,
          user_active: Boolean(row.user_active),
          service_types: new Set(),
          profit_centers: new Set(),
          combinations: 0
        });
      }
      const entry = byUser.get(row.user_id);
      entry.service_types.add(row.service_type);
      entry.profit_centers.add(row.profit_center_or_location);
      entry.combinations += 1;
    }

    const delegations = await listDelegations(pool);
    const rows = [...byUser.values()].map((u) => ({
      ...u,
      alternate: delegations.get(u.user_id) || null,
      service_types: [...u.service_types],
      profit_centers: [...u.profit_centers],
      // A user's mapping is a full grid only if every service x profit
      // center pair is active; otherwise the edit form shows the union.
      is_full_grid: u.combinations === u.service_types.size * u.profit_centers.size
    }));
    return res.status(200).json({ rows });
  } catch (error) {
    console.error('Failed to list grouped mappings:', error);
    return res.status(500).json({ message: 'Server error while listing mappings.' });
  }
};

/**
 * GET /api/admin/hr-admin-mapping/assignable-users
 * Active HRAdmin and Finance users for the mapping form's user picker.
 */
const listAssignableUsers = async (req, res) => {
  try {
    const pool = await connectDB();
    const result = await pool.request().query(`
      SELECT id, employee_code, employee_name, role
      FROM tbl_employees
      WHERE is_active = 1 AND role IN ('HRAdmin', 'Finance')
      ORDER BY role, employee_name
    `);
    return res.status(200).json({ rows: result.recordset });
  } catch (error) {
    console.error('Failed to list assignable users:', error);
    return res.status(500).json({ message: 'Server error while listing users.' });
  }
};

/**
 * PUT /api/admin/hr-admin-mapping/user/:userId
 * Body: { service_types: string[], profit_centers: string[], mode: 'replace' | 'add' }
 *
 * Multi-select Add / Edit for ONE user: every service x profit center
 * combination becomes one active mapping row.
 *   mode 'add'     -> adds the combinations, keeps everything else the user has.
 *   mode 'replace' -> the user ends up with exactly these combinations
 *                     (others are deactivated, never hard-deleted).
 * Finance users take service_types ['Finance'] only; HR Admins take
 * travel service types only.
 * If any combination is already actively owned by ANOTHER user, nothing
 * is changed and the conflicts are returned (409) — the same one-owner-
 * per-(service, profit center) rule as before.
 */
const saveUserMappings = async (req, res) => {
  const userId = Number(req.params.userId);
  const mode = req.body?.mode === 'add' ? 'add' : 'replace';
  const serviceTypes = [...new Set((req.body?.service_types || []).map((v) => String(v).trim()).filter(Boolean))];
  const rawProfitCenters = [...new Set((req.body?.profit_centers || []).map((v) => String(v).trim()).filter(Boolean))];

  if (!userId) return res.status(400).json({ message: 'userId is required.' });
  if (mode === 'add' && (serviceTypes.length === 0 || rawProfitCenters.length === 0)) {
    return res.status(400).json({ message: 'Select at least one service and one profit center.' });
  }
  const invalid = serviceTypes.filter((t) => !MAPPING_TYPES.includes(t));
  if (invalid.length) return res.status(400).json({ message: `Invalid service type(s): ${invalid.join(', ')}.` });
  if (serviceTypes.includes(FINANCE_MAPPING_TYPE) && serviceTypes.length > 1) {
    return res.status(400).json({ message: 'A Finance mapping cannot be combined with travel service types.' });
  }

  try {
    const pool = await connectDB();

    if (serviceTypes.length > 0) {
      const roleError = await assertUserCanHoldMapping(pool, userId, serviceTypes[0]);
      if (roleError) return res.status(400).json({ message: roleError });
    } else {
      const exists = await pool.request().input('id', sql.Int, userId).query('SELECT id FROM tbl_employees WHERE id = @id');
      if (exists.recordset.length === 0) return res.status(400).json({ message: 'That user does not exist.' });
    }

    // Normalize every profit center against Org Master ('ALL' stays the wildcard).
    const profitCenters = [];
    for (const pc of rawProfitCenters) {
      // eslint-disable-next-line no-await-in-loop
      const resolved = await resolveMappingProfitCenter(pool, pc);
      if (!resolved) return res.status(400).json({ message: notInOrgMasterMessage(pc) });
      if (!profitCenters.includes(resolved)) profitCenters.push(resolved);
    }

    const desired = [];
    for (const st of serviceTypes) for (const pc of profitCenters) desired.push({ service_type: st, pc });

    const allRows = (await pool.request().query(`
      SELECT m.mapping_id, m.user_id, m.service_type, m.profit_center_or_location, m.is_active, e.employee_name
      FROM tbl_hr_admin_service_mapping m
      INNER JOIN tbl_employees e ON e.id = m.user_id
    `)).recordset;

    const key = (st, pc) => `${st}||${pc}`;
    const conflicts = desired
      .map((d) => allRows.find((r) => r.is_active && r.user_id !== userId && key(r.service_type, r.profit_center_or_location) === key(d.service_type, d.pc)))
      .filter(Boolean)
      .map((r) => ({ service_type: r.service_type, profit_center: r.profit_center_or_location, owner: r.employee_name, mapping_id: r.mapping_id }));
    if (conflicts.length > 0) {
      return res.status(409).json({
        message: `${conflicts.length} combination(s) are already mapped to someone else — deactivate those first, or untick them. Nothing was saved.`,
        conflicts
      });
    }

    const mine = allRows.filter((r) => r.user_id === userId);
    const desiredKeys = new Set(desired.map((d) => key(d.service_type, d.pc)));
    let added = 0;
    let reactivated = 0;
    let deactivated = 0;

    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      for (const d of desired) {
        const existing = mine.find((r) => key(r.service_type, r.profit_center_or_location) === key(d.service_type, d.pc));
        if (existing && existing.is_active) continue;
        if (existing) {
          // eslint-disable-next-line no-await-in-loop
          await new sql.Request(transaction).input('id', sql.Int, existing.mapping_id)
            .query('UPDATE tbl_hr_admin_service_mapping SET is_active = 1 WHERE mapping_id = @id');
          reactivated += 1;
        } else {
          // eslint-disable-next-line no-await-in-loop
          await new sql.Request(transaction)
            .input('userId', sql.Int, userId)
            .input('serviceType', sql.VarChar, d.service_type)
            .input('pc', sql.NVarChar, d.pc)
            .query(`
              INSERT INTO tbl_hr_admin_service_mapping (user_id, service_type, profit_center_or_location)
              VALUES (@userId, @serviceType, @pc)
            `);
          added += 1;
        }
      }

      if (mode === 'replace') {
        for (const r of mine) {
          if (r.is_active && !desiredKeys.has(key(r.service_type, r.profit_center_or_location))) {
            // eslint-disable-next-line no-await-in-loop
            await new sql.Request(transaction).input('id', sql.Int, r.mapping_id)
              .query('UPDATE tbl_hr_admin_service_mapping SET is_active = 0 WHERE mapping_id = @id');
            deactivated += 1;
          }
        }
      }
      await transaction.commit();
    } catch (txError) {
      await transaction.rollback();
      throw txError;
    }

    return res.status(200).json({
      message: `Mapping saved — ${added} added, ${reactivated} re-activated${mode === 'replace' ? `, ${deactivated} removed` : ''}.`,
      added,
      reactivated,
      deactivated
    });
  } catch (error) {
    if (error.number === 2601 || error.number === 2627) {
      return res.status(409).json({ message: 'One of these combinations was just mapped to someone else. Reload and try again.' });
    }
    console.error('Failed to save user mappings:', error);
    return res.status(500).json({ message: 'Server error while saving mappings.' });
  }
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * PUT /api/admin/hr-admin-mapping/user/:userId/alternate
 * Body: { delegate_user_id, from_date: 'YYYY-MM-DD', to_date: 'YYYY-MM-DD' }
 * Optional alternate for a mapped user: from from_date to to_date (both
 * included) everything mapped to the user goes to the alternate instead
 * (utils/mappingDelegation.js). The alternate must be an active user with
 * the same role (Admin / HR for Admin / HR, Finance for Finance).
 */
const saveAlternate = async (req, res) => {
  const userId = Number(req.params.userId);
  const delegateUserId = Number(req.body?.delegate_user_id);
  const fromDate = String(req.body?.from_date || '');
  const toDate = String(req.body?.to_date || '');

  if (!userId || !delegateUserId) return res.status(400).json({ message: 'Select the alternate user.' });
  if (userId === delegateUserId) return res.status(400).json({ message: 'The alternate must be a different user.' });
  if (!ISO_DATE.test(fromDate) || !ISO_DATE.test(toDate)) return res.status(400).json({ message: 'From and To dates are required.' });
  if (fromDate > toDate) return res.status(400).json({ message: 'From date cannot be after To date.' });

  try {
    const pool = await connectDB();
    const users = (await pool.request()
      .input('userId', sql.Int, userId)
      .input('delegateId', sql.Int, delegateUserId)
      .query('SELECT id, role, is_active, employee_name FROM tbl_employees WHERE id IN (@userId, @delegateId)')).recordset;
    const user = users.find((u) => u.id === userId);
    const delegate = users.find((u) => u.id === delegateUserId);
    if (!user) return res.status(404).json({ message: 'That user does not exist.' });
    if (!delegate || !delegate.is_active) return res.status(400).json({ message: 'The alternate user does not exist or is inactive.' });
    if (![ROLES.HR_ADMIN, ROLES.FINANCE].includes(user.role)) {
      return res.status(400).json({ message: 'Only Admin / HR and Finance users can have an alternate.' });
    }
    if (delegate.role !== user.role) {
      return res.status(400).json({
        message: user.role === ROLES.FINANCE
          ? 'The alternate of a Finance user must also have the Finance role.'
          : 'The alternate of an Admin / HR user must also have the HRAdmin role.'
      });
    }

    await saveDelegation(pool, { userId, delegateUserId, fromDate, toDate, updatedBy: req.user.userId });
    return res.status(200).json({ message: `${delegate.employee_name} will handle ${user.employee_name}'s mappings from ${fromDate} to ${toDate}.` });
  } catch (error) {
    if (error.number === 208) {
      return res.status(500).json({ message: 'Run database/scripts/030_bh_pick_specific_approver_mapping_alternate.sql first.' });
    }
    console.error('Failed to save mapping alternate:', error);
    return res.status(500).json({ message: 'Server error while saving the alternate user.' });
  }
};

/**
 * DELETE /api/admin/hr-admin-mapping/user/:userId/alternate
 */
const deleteAlternate = async (req, res) => {
  try {
    const pool = await connectDB();
    const removed = await removeDelegation(pool, Number(req.params.userId));
    if (!removed) return res.status(404).json({ message: 'This user has no alternate.' });
    return res.status(200).json({ message: 'Alternate removed.' });
  } catch (error) {
    console.error('Failed to remove mapping alternate:', error);
    return res.status(500).json({ message: 'Server error while removing the alternate user.' });
  }
};

module.exports = {
  SERVICE_TYPES,
  saveAlternate,
  deleteAlternate,
  MAPPING_TYPES,
  listGroupedMappings,
  listAssignableUsers,
  saveUserMappings,
  listMappings,
  createMapping,
  updateMapping,
  deactivateMapping,
  resolveMappingForRequest
};
