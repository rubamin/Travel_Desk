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
const { listDelegations, getLeaveStatuses, saveDelegation, removeDelegation } = require('../../utils/mappingDelegation');
const {
  GROUP_MAPPING_TYPE, MIGRATION_MESSAGE: PEOPLE_MIGRATION_MESSAGE, mappingPeopleReady, loadMappingPeople, saveMappingPeople
} = require('../../utils/mappingMembers');

// HR Admin mappings use the travel service types plus 'Group' (Group
// Booking: every service of a Group request — database/scripts/044);
// Finance users get a 'Finance' mapping per profit center (which claims
// they verify / pay).
const FINANCE_MAPPING_TYPE = 'Finance';
const MAPPING_TYPES = Object.freeze([...SERVICE_TYPES, GROUP_MAPPING_TYPE, FINANCE_MAPPING_TYPE]);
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
  // An inactive user may be mapped (the screen shows the status); the
  // work waits for them until they are activated.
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
 * HRAdmin and Finance users (active and inactive, with is_active) for
 * the mapping form's user pickers; active ones first.
 */
const listAssignableUsers = async (req, res) => {
  try {
    const pool = await connectDB();
    const result = await pool.request().query(`
      SELECT id, employee_code, employee_name, official_email, role, is_active
      FROM tbl_employees
      WHERE role IN ('HRAdmin', 'Finance')
      ORDER BY role, is_active DESC, employee_name
    `);
    return res.status(200).json({ rows: result.recordset });
  } catch (error) {
    console.error('Failed to list assignable users:', error);
    return res.status(500).json({ message: 'Server error while listing users.' });
  }
};

/**
 * GET /api/admin/hr-admin-mapping/cc-users
 * Active employees (any role) for the mapping form's CC users picker.
 */
const listCcCandidates = async (req, res) => {
  try {
    const pool = await connectDB();
    const result = await pool.request().query(`
      SELECT id, employee_code, employee_name, official_email, role, is_active
      FROM tbl_employees
      WHERE is_active = 1
      ORDER BY employee_name
    `);
    return res.status(200).json({ rows: result.recordset, ready: await mappingPeopleReady(pool) });
  } catch (error) {
    console.error('Failed to list CC users:', error);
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

// ---------------------------------------------------------------------
// Contact-sheet view (Service | Profit Centers | Responsible Person |
// Email ID | Alternate). One row = one Service + Responsible Person with
// ALL its profit centers together; underneath it is still one
// tbl_hr_admin_service_mapping row per Service x Profit Center, so
// routing (utils/hrRouting.js) and access checks are unchanged.
// ---------------------------------------------------------------------

// Row order of the sheet.
const SERVICE_ORDER = ['Car', 'Flight-Domestic', 'Flight-International', 'Hotel', 'Train', GROUP_MAPPING_TYPE, FINANCE_MAPPING_TYPE];

const MULTI_PRIMARY_MIGRATION_MESSAGE = 'Run database/scripts/046_hotel_workflow_option_messages_multi_primary.sql first to allow more than one Primary.';

const toIdList = (value) => [...new Set((Array.isArray(value) ? value : [])
  .map(Number).filter((n) => Number.isInteger(n) && n > 0))];

/**
 * GET /api/admin/hr-admin-mapping/service-groups
 */
const listServiceGroups = async (req, res) => {
  try {
    const pool = await connectDB();
    const result = await pool.request().query(`
      SELECT m.mapping_id, m.user_id, m.service_type, m.profit_center_or_location,
             e.employee_code, e.employee_name, e.official_email, e.role, e.is_active AS user_active
      FROM tbl_hr_admin_service_mapping m
      INNER JOIN tbl_employees e ON e.id = m.user_id
      WHERE m.is_active = 1
    `);

    // Other Responsible Persons + CC users of each row (044; empty before).
    const people = await loadMappingPeople(pool, result.recordset.map((r) => r.mapping_id));
    // Extra primaries (046: more than one Primary) and non-primary persons.
    const extraPrimariesOf = (row) => (people.get(row.mapping_id)?.users || [])
      .filter((u) => u.is_primary && u.user_id !== row.user_id);
    const othersOf = (row) => (people.get(row.mapping_id)?.users || [])
      .filter((u) => !u.is_primary && u.user_id !== row.user_id);
    const ccOf = (row) => (people.get(row.mapping_id)?.cc || []).filter((c) => c.user_id !== row.user_id);
    const idsKey = (list) => list.map((p) => p.user_id).sort((a, b) => a - b).join(',');

    // One sheet row = service + the same people (primaries, others, CC).
    const groups = new Map();
    for (const row of result.recordset) {
      const extraPrimaries = extraPrimariesOf(row);
      const others = othersOf(row);
      const cc = ccOf(row);
      const groupKey = `${row.service_type}||${row.user_id}||${idsKey(extraPrimaries)}||${idsKey(others)}||${idsKey(cc)}`;
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          group_key: groupKey,
          service_type: row.service_type,
          user_id: row.user_id,
          employee_code: row.employee_code,
          employee_name: row.employee_name,
          official_email: row.official_email,
          role: row.role,
          user_active: Boolean(row.user_active),
          extraPrimaries,
          others,
          cc_users: cc,
          mapping_ids: [],
          profit_centers: []
        });
      }
      const g = groups.get(groupKey);
      g.mapping_ids.push(row.mapping_id);
      g.profit_centers.push(row.profit_center_or_location);
    }

    const delegations = await listDelegations(pool);
    const leaves = await getLeaveStatuses(pool);
    const orderOf = (t) => {
      const i = SERVICE_ORDER.indexOf(t);
      return i === -1 ? SERVICE_ORDER.length : i;
    };
    const rows = [...groups.values()]
      .map((g) => ({
        ...g,
        profit_centers: g.profit_centers.sort((a, b) => (a === 'ALL' ? -1 : b === 'ALL' ? 1 : a.localeCompare(b))),
        alternate: delegations.get(g.user_id) || null,
        leave: leaves.get(g.user_id) || null,
        // Every Responsible Person, primaries first (row user_id = first
        // primary), with their own alternate / leave.
        responsible: [
          { user_id: g.user_id, employee_code: g.employee_code, employee_name: g.employee_name, official_email: g.official_email, is_active: g.user_active, is_primary: true },
          ...g.extraPrimaries.map((u) => ({ user_id: u.user_id, employee_code: u.employee_code, employee_name: u.employee_name, official_email: u.official_email, is_active: u.is_active, is_primary: true })),
          ...g.others.map((u) => ({ user_id: u.user_id, employee_code: u.employee_code, employee_name: u.employee_name, official_email: u.official_email, is_active: u.is_active, is_primary: false }))
        ].map((p) => ({ ...p, alternate: delegations.get(p.user_id) || null, leave: leaves.get(p.user_id) || null })),
        primary_user_ids: [g.user_id, ...g.extraPrimaries.map((u) => u.user_id)],
        other_user_ids: g.others.map((u) => u.user_id),
        cc_user_ids: g.cc_users.map((c) => c.user_id)
      }))
      .map(({ extraPrimaries, ...g }) => g)
      .sort((a, b) => orderOf(a.service_type) - orderOf(b.service_type)
        || a.employee_name.localeCompare(b.employee_name));

    return res.status(200).json({ rows, people_ready: await mappingPeopleReady(pool) });
  } catch (error) {
    console.error('Failed to list mapping service groups:', error);
    return res.status(500).json({ message: 'Server error while listing mappings.' });
  }
};

/**
 * PUT /api/admin/hr-admin-mapping/service-group
 * Body: {
 *   mapping_ids: number[],   // rows of the sheet row being edited ([] = new row)
 *   service_type: string,
 *   primary_user_ids?: number[], // one or more Primary Responsible Persons (046);
 *                            // the first is stored as the row's user_id
 *   user_id?: number,        // old clients: the single Primary
 *   other_user_ids?: number[], // other (non-primary) Responsible Persons (same role; 044)
 *   cc_user_ids?: number[],    // CC users (any active employee; 044)
 *   profit_centers: string[]
 * }
 * Finance rows keep one person and no CC.
 * Afterwards the sheet row is exactly: this service, this person, these
 * profit centers. Old rows of the edited sheet row that are no
 * longer wanted are deactivated (never hard-deleted). A profit center
 * already actively mapped for this service in ANOTHER sheet row is a
 * conflict (409) and nothing is saved — one owner per Service + Profit
 * Center, as before.
 */
const saveServiceGroup = async (req, res) => {
  const mappingIds = toIdList(req.body?.mapping_ids);
  const serviceType = String(req.body?.service_type || '').trim();
  const legacyUserId = Number(req.body?.user_id) || 0;
  const sentPrimaries = toIdList(req.body?.primary_user_ids);
  let primaryIds = sentPrimaries.length ? sentPrimaries : (legacyUserId ? [legacyUserId] : []);
  const userId = primaryIds[0] || 0;
  const rawProfitCenters = [...new Set((req.body?.profit_centers || []).map((v) => String(v).trim()).filter(Boolean))];

  if (!serviceType || !MAPPING_TYPES.includes(serviceType)) {
    return res.status(400).json({ message: `Select a service. Allowed: ${MAPPING_TYPES.join(', ')}` });
  }
  if (!userId) return res.status(400).json({ message: 'Mark at least one Responsible Person as Primary.' });
  if (rawProfitCenters.length === 0) return res.status(400).json({ message: 'Select at least one profit center.' });
  const isFinance = serviceType === FINANCE_MAPPING_TYPE;
  // Finance rows keep one person.
  if (isFinance) primaryIds = [userId];
  const otherIds = isFinance ? [] : toIdList(req.body?.other_user_ids).filter((id) => !primaryIds.includes(id));
  const ccIds = isFinance ? [] : toIdList(req.body?.cc_user_ids).filter((id) => !primaryIds.includes(id) && !otherIds.includes(id));
  const extraPrimaryIds = primaryIds.slice(1);

  try {
    const pool = await connectDB();
    const roleError = await assertUserCanHoldMapping(pool, userId, serviceType);
    if (roleError) return res.status(400).json({ message: roleError });

    const peopleReady = await mappingPeopleReady(pool);
    if (!peopleReady && (extraPrimaryIds.length || otherIds.length || ccIds.length || serviceType === GROUP_MAPPING_TYPE)) {
      return res.status(400).json({ message: PEOPLE_MIGRATION_MESSAGE });
    }
    for (const otherId of [...extraPrimaryIds, ...otherIds]) {
      // eslint-disable-next-line no-await-in-loop
      const otherError = await assertUserCanHoldMapping(pool, otherId, serviceType);
      if (otherError) return res.status(400).json({ message: `Responsible Person: ${otherError}` });
    }
    if (ccIds.length) {
      const ccReq = pool.request();
      const params = ccIds.map((id, i) => { ccReq.input(`cc${i}`, sql.Int, id); return `@cc${i}`; });
      const found = (await ccReq.query(`SELECT id FROM tbl_employees WHERE id IN (${params.join(', ')})`)).recordset.length;
      if (found !== ccIds.length) return res.status(400).json({ message: 'A selected CC user does not exist.' });
    }

    const profitCenters = [];
    for (const pc of rawProfitCenters) {
      // eslint-disable-next-line no-await-in-loop
      const resolved = await resolveMappingProfitCenter(pool, pc);
      if (!resolved) return res.status(400).json({ message: notInOrgMasterMessage(pc) });
      if (!profitCenters.includes(resolved)) profitCenters.push(resolved);
    }

    const sameService = (await pool.request()
      .input('serviceType', sql.VarChar, serviceType)
      .query(`
        SELECT m.mapping_id, m.user_id, m.profit_center_or_location, m.is_active, e.employee_name
        FROM tbl_hr_admin_service_mapping m
        INNER JOIN tbl_employees e ON e.id = m.user_id
        WHERE m.service_type = @serviceType
      `)).recordset;

    // The sheet row being edited (rows of another service are ignored).
    const editing = new Set(sameService.filter((r) => mappingIds.includes(r.mapping_id)).map((r) => r.mapping_id));

    const conflicts = sameService
      .filter((r) => r.is_active && !editing.has(r.mapping_id) && profitCenters.includes(r.profit_center_or_location))
      .map((r) => ({ service_type: serviceType, profit_center: r.profit_center_or_location, owner: r.employee_name, mapping_id: r.mapping_id }));
    if (conflicts.length > 0) {
      return res.status(409).json({
        message: `${conflicts.length} profit center(s) are already mapped for ${serviceType} in another row — remove them there first, or untick them here. Nothing was saved.`,
        conflicts
      });
    }

    let added = 0;
    let kept = 0;
    let removed = 0;
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      const run = (query, inputs) => {
        const r = new sql.Request(transaction);
        Object.entries(inputs).forEach(([name, [type, value]]) => r.input(name, type, value));
        return r.query(query);
      };

      // 1. Free the slots first (filtered unique index on active rows):
      //    every edited row that is not "this person + a wanted profit center".
      const keepIds = new Map(); // profit center -> mapping_id kept
      for (const r of sameService.filter((x) => editing.has(x.mapping_id))) {
        const wanted = r.user_id === userId && profitCenters.includes(r.profit_center_or_location)
          && !keepIds.has(r.profit_center_or_location);
        if (wanted) {
          keepIds.set(r.profit_center_or_location, r.mapping_id);
        } else if (r.is_active) {
          // eslint-disable-next-line no-await-in-loop
          await run('UPDATE tbl_hr_admin_service_mapping SET is_active = 0 WHERE mapping_id = @id', { id: [sql.Int, r.mapping_id] });
          removed += 1;
        }
      }

      // 2. Every wanted profit center: keep / re-activate / insert.
      const finalIds = [];
      for (const pc of profitCenters) {
        const reuseId = keepIds.get(pc)
          || sameService.find((r) => !r.is_active && r.user_id === userId && r.profit_center_or_location === pc)?.mapping_id;
        if (reuseId) {
          // eslint-disable-next-line no-await-in-loop
          await run('UPDATE tbl_hr_admin_service_mapping SET is_active = 1 WHERE mapping_id = @id', { id: [sql.Int, reuseId] });
          finalIds.push(reuseId);
          if (keepIds.has(pc)) kept += 1; else added += 1;
        } else {
          // eslint-disable-next-line no-await-in-loop
          const inserted = await run(`
            INSERT INTO tbl_hr_admin_service_mapping (user_id, service_type, profit_center_or_location)
            OUTPUT INSERTED.mapping_id
            VALUES (@userId, @serviceType, @pc)
          `, { userId: [sql.Int, userId], serviceType: [sql.VarChar, serviceType], pc: [sql.NVarChar, pc] });
          finalIds.push(inserted.recordset[0].mapping_id);
          added += 1;
        }
      }

      // 3. Responsible Persons (primary + others) and CC users of every row (044).
      if (peopleReady) {
        for (const mappingId of finalIds) {
          // eslint-disable-next-line no-await-in-loop
          await saveMappingPeople(transaction, mappingId, { primaryIds, otherIds, ccIds });
        }
      }
      await transaction.commit();
    } catch (txError) {
      await transaction.rollback();
      throw txError;
    }

    return res.status(200).json({
      message: `Mapping saved — ${profitCenters.length} profit center(s) for ${serviceType}${added ? `, ${added} added` : ''}${removed ? `, ${removed} removed` : ''}.`,
      added,
      kept,
      removed
    });
  } catch (error) {
    if ((error.number === 2601 || error.number === 2627)
      && (/UX_hr_mapping_users_one_primary|tbl_hr_mapping_users/i.test(error.message || ''))) {
      return res.status(400).json({ message: MULTI_PRIMARY_MIGRATION_MESSAGE });
    }
    if (error.number === 2601 || error.number === 2627) {
      return res.status(409).json({ message: 'One of these profit centers was just mapped for this service by someone else. Reload and try again.' });
    }
    // 547: CK_hr_mapping_service_type without 'Group'; 208: people tables missing.
    if ((error.number === 547 && /CK_hr_mapping_service_type/.test(error.message || '')) || error.number === 208) {
      return res.status(400).json({ message: PEOPLE_MIGRATION_MESSAGE });
    }
    console.error('Failed to save mapping row:', error);
    return res.status(500).json({ message: 'Server error while saving the mapping.' });
  }
};

/**
 * POST /api/admin/hr-admin-mapping/service-group/remove
 * Body: { mapping_ids: number[] } — deactivates one whole sheet row.
 */
const removeServiceGroup = async (req, res) => {
  const mappingIds = toIdList(req.body?.mapping_ids);
  if (mappingIds.length === 0) return res.status(400).json({ message: 'Nothing to remove.' });

  try {
    const pool = await connectDB();
    const request = pool.request();
    const params = mappingIds.map((id, i) => {
      request.input(`id${i}`, sql.Int, id);
      return `@id${i}`;
    });
    const result = await request.query(`
      UPDATE tbl_hr_admin_service_mapping SET is_active = 0
      OUTPUT INSERTED.mapping_id
      WHERE is_active = 1 AND mapping_id IN (${params.join(', ')})
    `);
    return res.status(200).json({ message: `Mapping removed (${result.recordset.length} profit center(s)).` });
  } catch (error) {
    console.error('Failed to remove mapping row:', error);
    return res.status(500).json({ message: 'Server error while removing the mapping.' });
  }
};

/**
 * PUT /api/admin/hr-admin-mapping/user/:userId/alternate
 * Body: { delegate_user_id }
 * The alternate of a mapped user — no dates. Whenever the user is on leave
 * (they add it themselves from My Profile, tbl_user_leaves) everything
 * mapped to them goes to the alternate (utils/mappingDelegation.js). The
 * alternate must be an active user with the same role (Admin / HR for
 * Admin / HR, Finance for Finance).
 */
const saveAlternate = async (req, res) => {
  const userId = Number(req.params.userId);
  const delegateUserId = Number(req.body?.delegate_user_id);

  if (!userId || !delegateUserId) return res.status(400).json({ message: 'Select the alternate user.' });
  if (userId === delegateUserId) return res.status(400).json({ message: 'The alternate must be a different user.' });

  try {
    const pool = await connectDB();
    const users = (await pool.request()
      .input('userId', sql.Int, userId)
      .input('delegateId', sql.Int, delegateUserId)
      .query('SELECT id, role, is_active, employee_name FROM tbl_employees WHERE id IN (@userId, @delegateId)')).recordset;
    const user = users.find((u) => u.id === userId);
    const delegate = users.find((u) => u.id === delegateUserId);
    if (!user) return res.status(404).json({ message: 'That user does not exist.' });
    // An inactive alternate may be saved: while inactive, the work simply stays with the user (utils/mappingDelegation.js).
    if (!delegate) return res.status(400).json({ message: 'The alternate user does not exist.' });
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

    await saveDelegation(pool, { userId, delegateUserId, updatedBy: req.user.userId });
    return res.status(200).json({
      message: `${delegate.employee_name} is ${user.employee_name}'s alternate — they handle ${user.employee_name}'s work whenever ${user.employee_name} is on leave.`
    });
  } catch (error) {
    if (error.number === 208 || error.number === 515) {
      return res.status(500).json({ message: 'Run database/scripts/033_leave_based_alternate.sql first.' });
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
  listServiceGroups,
  saveServiceGroup,
  removeServiceGroup,
  saveAlternate,
  deleteAlternate,
  MAPPING_TYPES,
  listGroupedMappings,
  listAssignableUsers,
  listCcCandidates,
  saveUserMappings,
  listMappings,
  createMapping,
  updateMapping,
  deactivateMapping,
  resolveMappingForRequest
};
