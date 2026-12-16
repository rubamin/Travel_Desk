const { sql } = require('../config/db');
const { notify } = require('./notificationService');
const { resolveHRAdminsForRequest, notifyServiceTeams } = require('./hrRouting');
const { clearHrStep, hasBookingInWorkflow, releaseBookedTickets } = require('./hrBookingStep');
const { findMatchingRule } = require('./workflowRules');

/**
 * Dynamic Approval Workflow (tbl_approval_workflow — see
 * database/scripts/025_profit_center_4digit_dynamic_workflow.sql).
 *
 * The Main Admin sets, per request type, two ordered approver lists:
 *   Approval  — the request goes through these one by one after it is
 *               submitted (e.g. Admin / HR -> Manager -> Business Head:
 *               Admin / HR approves first, then Manager, then Business Head).
 *   Deviation — when Admin / HR enters a booking amount (finalizes a
 *               quotation) above the traveler's policy limit, the
 *               booking goes to these people one by one before it is
 *               finalized. A ticket booked WITHOUT a quotation above the
 *               limit goes through the same steps (the ticket itself
 *               stays usable meanwhile — ticketsController.js).
 *
 * Each step names a ROLE, resolved against the traveler's Employee
 * Master record:
 *   Manager      -> reporting_manager_id (only while that manager is active)
 *                   — exactly the Reporting Manager set in Employee Master,
 *                   never anyone else
 *   BusinessHead -> business_head_id, ONLY when that person has the
 *                   Business Head role (otherwise the step is skipped
 *                   with a note — it never goes to an ordinary employee)
 * (There is no HOD — see 024 / 026.)
 *   HRAdmin      -> the Admin / HR mapped to the request's service and
 *                   profit center (Admin / HR Mapping screen; their
 *                   alternate while one is in force — mappingDelegation.js)
 *   SpecificUser -> one named person picked by the Main Admin (database/
 *                   scripts/030), written as the step token 'User:<id>'.
 *                   Skipped when that person is inactive, is a traveler or
 *                   the requester (nobody approves their own trip), or
 *                   already approves an earlier step.
 * Group Booking: the approvers are resolved automatically from ALL
 * employee travelers in the group (resolveGroupApprovers, below):
 *   Manager      -> the senior-most "upper person" of the travelers:
 *                   each traveler's Reporting Manager (skipping anyone
 *                   who is also travelling); if one of them reports up
 *                   to another, the higher one; otherwise their nearest
 *                   common senior in the reporting chain — never above
 *                   the Business Head (no common senior below the BH ->
 *                   the Business Head approves).
 *   BusinessHead -> the travelers' Business Head (the higher one when
 *                   they differ).
 * When the same person comes out for both steps, they approve once —
 * the later step is 'Skipped'.
 *
 * Request status while a step is open (unchanged values, so every
 * existing list / filter keeps working):
 *   Admin / HR step       -> 'Pending HR'
 *   any other step        -> 'Pending Manager' (Manager or Business Head);
 *                            tbl_travel_requests.approver_user_id = who acts now
 *   all steps approved    -> 'HR Approved'  (shown as "Approved — Ready for Booking")
 * tbl_travel_requests.current_approval_level says which role acts now.
 *
 * Admin / HR books INSIDE the workflow (database/scripts/028,
 * utils/hrBookingStep.js): at the Admin / HR step every mapped HR books
 * their service and then approves. When all have approved, the booked
 * amounts are checked against policy — within policy the remaining
 * Approval steps continue; above policy the remaining steps are replaced
 * by the Deviation workflow (applyDeviationRouting). When the last step
 * is approved the request goes straight to 'Ticket Uploaded' and the
 * tickets become visible to the traveler.
 */

// 'Hotel' (046): not a booking type of its own — its steps are ADDED to a
// Train / Flight request that has Hotel Required (mergeHotelSteps).
const REQUEST_TYPES = Object.freeze(['Car', 'Train', 'Flight-Domestic', 'Flight-International', 'Hotel']);
const STAGES = Object.freeze(['Approval', 'Deviation']);
// Step types (database/scripts/043):
//   HROptions -> Admin / HR shares travel options with the traveler (optional;
//                the traveler picks one and sends it back) and confirms the
//                (tentative) amount. Above policy -> the Deviation steps are
//                inserted right after it (applyOptionsDeviation).
//   HRAdmin   -> Admin / HR books the tickets (hrBookingStep.js).
//   CMD       -> the active employee with the CMD role.
const WORKFLOW_ROLES = Object.freeze(['Manager', 'BusinessHead', 'CMD', 'HROptions', 'HRAdmin', 'SpecificUser']);
const WORKFLOW_ROLE_LABELS = Object.freeze({
  HRAdmin: 'Admin / HR - Booking',
  HROptions: 'Admin / HR - Travel Options',
  Manager: 'Reporting Manager',
  BusinessHead: 'Business Head',
  CMD: 'CMD',
  SpecificUser: 'Specific Approver',
  MainAdmin: 'Main Admin'
});
// Admin / HR steps (no named approver: resolved from the Admin / HR Mapping).
const HR_STEP_ROLES = Object.freeze(['HRAdmin', 'HROptions']);
const isHrRole = (role) => HR_STEP_ROLES.includes(role);
const SPECIFIC_USER_PREFIX = 'User:';
// Used when nothing is configured for a request type (or the table
// doesn't exist yet) — the behaviour before workflows were configurable.
const DEFAULT_WORKFLOW = Object.freeze({ Approval: ['Manager', 'HRAdmin'], Deviation: ['BusinessHead'] });
// Per request type, when nothing is saved for it (same as database/scripts/043).
const DEFAULT_WORKFLOWS = Object.freeze({
  Car: { Approval: ['Manager', 'HRAdmin'], Deviation: ['BusinessHead'] },
  Train: { Approval: ['HROptions', 'Manager', 'HRAdmin'], Deviation: ['Manager'] },
  'Flight-Domestic': { Approval: ['Manager', 'HROptions', 'HRAdmin'], Deviation: ['BusinessHead'] },
  'Flight-International': { Approval: ['BusinessHead', 'CMD', 'HROptions', 'HRAdmin'], Deviation: ['CMD'] },
  Hotel: { Approval: ['Manager', 'HRAdmin'], Deviation: ['BusinessHead'] }
});

/**
 * Hotel Required: the Hotel workflow's steps that the request's own
 * workflow does not already have are inserted before its first Admin / HR
 * - Booking step (or at the end). Returns the merged list and the indexes
 * of the added (hotel) steps.
 */
function mergeHotelSteps(mainSteps, hotelSteps) {
  const merged = [...mainSteps];
  const extra = hotelSteps.filter((t) => !mainSteps.includes(t));
  if (extra.length === 0) return { steps: merged, hotelIndexes: new Set() };
  const at = merged.indexOf('HRAdmin');
  const pos = at === -1 ? merged.length : at;
  merged.splice(pos, 0, ...extra);
  return { steps: merged, hotelIndexes: new Set(extra.map((_, i) => pos + i)) };
}

/** Deviation steps of the main type and / or Hotel, without repeats. */
async function deviationTokens(pool, ctx, { main = true, hotel = false } = {}) {
  const lists = [];
  if (main) lists.push((await getStepsForTraveler(pool, ctx.traveler_id, requestTypeOf(ctx), 'Deviation')).steps);
  if (hotel) lists.push((await getStepsForTraveler(pool, ctx.traveler_id, 'Hotel', 'Deviation')).steps);
  return [...new Set(lists.flat())];
}
const defaultSteps = (type, stage) => [...((DEFAULT_WORKFLOWS[type] || DEFAULT_WORKFLOW)[stage])];
const MAX_STEPS = 6;

const roleLabel = (role) => WORKFLOW_ROLE_LABELS[role] || role;

/**
 * A workflow step as stored in the lists: a role code, or 'User:<id>' for
 * a Specific User step. -> { role, userId }
 */
function parseStep(token) {
  const text = String(token || '');
  if (text.startsWith(SPECIFIC_USER_PREFIX)) {
    const userId = Number(text.slice(SPECIFIC_USER_PREFIX.length));
    return { role: 'SpecificUser', userId: Number.isInteger(userId) && userId > 0 ? userId : null };
  }
  return { role: text, userId: null };
}

const stepToken = (role, userId) => (role === 'SpecificUser' ? `${SPECIFIC_USER_PREFIX}${userId}` : role);

function requestTypeOf(row) {
  if (!row) return null;
  if (row.trip_mode === 'Flight') return row.flight_scope === 'International' ? 'Flight-International' : 'Flight-Domestic';
  return row.trip_mode;
}

// ---------------------------------------------------------------------------
// Workflow master
// ---------------------------------------------------------------------------

async function getAllWorkflows(pool) {
  const result = { };
  REQUEST_TYPES.forEach((type) => { result[type] = { Approval: [], Deviation: [], isDefault: { Approval: true, Deviation: true } }; });
  let rows = [];
  try {
    rows = (await pool.request().query(`
      SELECT request_type, stage, step_order, approver_role, approver_user_id
      FROM tbl_approval_workflow
      ORDER BY request_type, stage, step_order
    `)).recordset;
  } catch (error) {
    if (error.number !== 208 && error.number !== 207) throw error; // 208 = table missing -> defaults
    if (error.number === 207) {
      // 030 not applied yet: no Specific User steps.
      rows = (await pool.request().query(`
        SELECT request_type, stage, step_order, approver_role, NULL AS approver_user_id
        FROM tbl_approval_workflow
        ORDER BY request_type, stage, step_order
      `)).recordset;
    }
  }
  rows.forEach((r) => {
    if (!result[r.request_type] || !STAGES.includes(r.stage)) return;
    result[r.request_type][r.stage].push(stepToken(r.approver_role, r.approver_user_id));
    result[r.request_type].isDefault[r.stage] = false;
  });
  REQUEST_TYPES.forEach((type) => {
    STAGES.forEach((stage) => {
      if (result[type][stage].length === 0) result[type][stage] = defaultSteps(type, stage);
    });
  });
  return result;
}

async function getWorkflowSteps(pool, requestType, stage) {
  const all = await getAllWorkflows(pool);
  return all[requestType] ? all[requestType][stage] : defaultSteps(requestType, stage);
}

/**
 * The steps for one traveler: a matching Special workflow
 * (utils/workflowRules.js — specific user / post / department / role)
 * replaces the normal one; otherwise the normal workflow of the type.
 * A special rule with no Deviation steps uses the normal Deviation steps.
 * @returns {Promise<{steps: string[], rule: object|null}>}
 */
async function getStepsForTraveler(pool, travelerUserId, requestType, stage) {
  const rule = await findMatchingRule(pool, travelerUserId, requestType);
  const ruleSteps = rule ? (stage === 'Approval' ? rule.approval : rule.deviation) : [];
  if (rule && ruleSteps.length > 0) return { steps: ruleSteps, rule };
  return { steps: await getWorkflowSteps(pool, requestType, stage), rule: null };
}

/** Returns an error message, or null when the lists are valid. */
function validateWorkflowInput({ approval, deviation, requestTypes }) {
  if (!Array.isArray(requestTypes) || requestTypes.length === 0) return 'Pick at least one request type.';
  const badType = requestTypes.find((t) => !REQUEST_TYPES.includes(t));
  if (badType) return `Unknown request type "${badType}".`;
  for (const [name, list] of [['Approval', approval], ['Policy Deviation', deviation]]) {
    if (!Array.isArray(list) || list.length === 0) return `${name} workflow needs at least one approver.`;
    if (list.length > MAX_STEPS) return `${name} workflow can have at most ${MAX_STEPS} steps.`;
    const badRole = list.find((token) => {
      const step = parseStep(token);
      return !WORKFLOW_ROLES.includes(step.role) || (step.role === 'SpecificUser' && !step.userId);
    });
    if (badRole) return `Unknown approver "${badRole}" in the ${name} workflow.`;
  }
  return null;
}

/** Every Specific User id in the given step lists. */
const specificUserIds = (...lists) => [...new Set(lists.flat()
  .map(parseStep)
  .filter((s) => s.role === 'SpecificUser' && s.userId)
  .map((s) => s.userId))];

/** Employees by id: Map<id, {id, employee_name, employee_code, role, is_active}>. */
async function employeesById(pool, ids) {
  const list = [...new Set((ids || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (list.length === 0) return new Map();
  const rows = (await pool.request().query(`
    SELECT id, employee_name, employee_code, role, is_active FROM tbl_employees WHERE id IN (${list.join(',')})
  `)).recordset;
  return new Map(rows.map((r) => [r.id, r]));
}

/** Specific User steps: an error message when one is missing / inactive, else null. */
async function validateSpecificUsers(pool, { approval, deviation }) {
  const ids = specificUserIds(approval, deviation);
  const people = await employeesById(pool, ids);
  const missing = ids.find((id) => !people.get(id));
  if (missing) return `The specific approver (user #${missing}) does not exist.`;
  const inactive = ids.map((id) => people.get(id)).find((p) => !p.is_active);
  if (inactive) return `${inactive.employee_name} is inactive and cannot be a specific approver.`;
  return null;
}

/** Names of the Specific Users used in the workflows: { [id]: 'Name (CODE)' }. */
async function workflowUserNames(pool, workflows) {
  const lists = Object.values(workflows).flatMap((w) => [w.Approval, w.Deviation]);
  const people = await employeesById(pool, specificUserIds(...lists));
  const names = {};
  people.forEach((p, id) => { names[id] = `${p.employee_name} (${p.employee_code})${p.is_active ? '' : ' — inactive'}`; });
  return names;
}

/** Replaces the workflow of every type in `requestTypes` with the same lists. */
async function saveWorkflow(pool, { requestTypes, approval, deviation }, userId) {
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    for (const type of requestTypes) {
      // eslint-disable-next-line no-await-in-loop
      await new sql.Request(transaction).input('type', sql.VarChar, type)
        .query('DELETE FROM tbl_approval_workflow WHERE request_type = @type');
      const stages = [['Approval', approval], ['Deviation', deviation]];
      for (const [stage, list] of stages) {
        for (let i = 0; i < list.length; i += 1) {
          const step = parseStep(list[i]);
          // eslint-disable-next-line no-await-in-loop
          await new sql.Request(transaction)
            .input('type', sql.VarChar, type)
            .input('stage', sql.VarChar, stage)
            .input('stepOrder', sql.Int, i + 1)
            .input('role', sql.VarChar, step.role)
            .input('approverUserId', sql.Int, step.userId)
            .input('userId', sql.Int, userId || null)
            .query(`
              INSERT INTO tbl_approval_workflow (request_type, stage, step_order, approver_role, approver_user_id, updated_by)
              VALUES (@type, @stage, @stepOrder, @role, @approverUserId, @userId)
            `);
        }
      }
    }
    await transaction.commit();
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Who is the approver for a role
// ---------------------------------------------------------------------------

/** The active employee with the CMD role (lowest id when there are several), or null. */
async function activeCmdId(pool) {
  const r = await pool.request().query("SELECT TOP 1 id FROM tbl_employees WHERE role = 'CMD' AND is_active = 1 ORDER BY id");
  return r.recordset[0]?.id || null;
}

async function loadRequestContext(pool, requestId) {
  const result = await pool.request().input('id', sql.Int, requestId).query(`
    SELECT tr.request_id, tr.requester_code, tr.target_employee_code, tr.booking_for, tr.status,
           tr.trip_mode, tr.flight_scope, tr.approver_user_id, tr.group_approver_user_id,
           tr.current_approval_level, tr.selected_business_head_id, tr.hotel_required,
           trav.id AS traveler_id, trav.business_head_id,
           CASE WHEN rm.is_active = 1 AND rm.id <> trav.id THEN rm.id END AS reporting_manager_id,
           req.id AS requester_user_id
    FROM tbl_travel_requests tr
    LEFT JOIN tbl_employees trav ON trav.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
    LEFT JOIN tbl_employees rm ON rm.id = trav.reporting_manager_id
    LEFT JOIN tbl_employees req ON req.employee_code = tr.requester_code
    WHERE tr.request_id = @id
  `);
  const ctx = result.recordset[0] || null;
  if (!ctx) return null;
  ctx.cmd_id = await activeCmdId(pool);
  ctx.traveler_ids = [ctx.traveler_id].filter(Boolean);
  if (ctx.booking_for === 'Group') {
    // Group: Manager / Business Head come from every employee traveler.
    const members = await pool.request().input('id', sql.Int, requestId).query(`
      SELECT employee_id FROM tbl_travel_request_members
      WHERE request_id = @id AND member_type = 'Employee' AND employee_id IS NOT NULL
    `);
    const travelerIds = [ctx.traveler_id, ...members.recordset.map((m) => m.employee_id)];
    ctx.traveler_ids = travelerIds.filter(Boolean);
    const group = await resolveGroupApprovers(pool, travelerIds, {
      leadTravelerId: ctx.traveler_id,
      selectedBusinessHeadId: ctx.selected_business_head_id
    });
    ctx.group_manager_id = group.managerId;
    ctx.group_business_head_id = group.businessHeadId;
  }
  return ctx;
}

// ---------------------------------------------------------------------------
// Group Booking: who approves for a group of travelers
// ---------------------------------------------------------------------------

/**
 * Resolves the approvers of a group booking from its employee travelers.
 *
 * HIGHEST GRADE RULE (business rule, Dec 2026): the traveler with the
 * highest grade decides — their Reporting Manager and their Business Head
 * approve. Grade codes are SAP codes like "901-901"; a SMALLER number is a
 * HIGHER grade. A tie goes to the lead traveler (requester), then to the
 * first one listed. When that Reporting Manager is travelling too, the
 * next active, non-travelling person up their chain approves. Travelers
 * with no grade come last. (Older fallback rules below are used only
 * when no traveler has a grade.)
 *
 *   Business Head -> the travelers' Business Heads (active, not travelling).
 *                    One -> that one. Several -> the one the others report
 *                    up to (higher position); otherwise the lead traveler's
 *                    (requester's) Business Head — never anyone above a BH.
 *   Manager       -> each traveler's first "upper person" in the reporting
 *                    chain who is active and NOT travelling (so a manager
 *                    travelling with their team is approved by their own
 *                    manager). One -> that one. Several -> the one the
 *                    others report up to (the higher position), else their
 *                    nearest common senior. The search never goes above
 *                    the Business Head: no common senior below the BH, or
 *                    the result is above the BH -> the Business Head.
 *
 * Business Head travelling (one of the travelers is a Business Head —
 * role BusinessHead, or set as anyone's Business Head): the requester
 * picks the Business Head who approves (`selectedBusinessHeadId`, from
 * listBusinessHeads). That pick is the group's Business Head, and the
 * Reporting Manager search is capped at them as above.
 *
 * @param {object} pool
 * @param {number[]} travelerIds employee ids of every traveler (visitors left out)
 * @param {{leadTravelerId?: number, selectedBusinessHeadId?: number}} [options]
 * @returns {Promise<{managerId: number|null, businessHeadId: number|null,
 *   managerName: string|null, businessHeadName: string|null, managerNote: string|null,
 *   businessHeadTravelling: boolean, businessHeadPicked: boolean}>}
 */
async function resolveGroupApprovers(pool, travelerIds, { leadTravelerId = null, selectedBusinessHeadId = null } = {}) {
  const empty = {
    managerId: null,
    businessHeadId: null,
    managerName: null,
    businessHeadName: null,
    managerNote: null,
    businessHeadTravelling: false,
    businessHeadPicked: false
  };
  const ids = [...new Set((travelerIds || []).map(Number).filter(Boolean))];
  if (ids.length === 0) return empty;

  const rows = (await pool.request().query(`
    SELECT id, employee_name, grade, role, reporting_manager_id, business_head_id, is_active FROM tbl_employees
  `)).recordset;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const travelers = new Set(ids);
  const usable = (id) => Boolean(id) && Boolean(byId.get(id)?.is_active) && !travelers.has(id);
  const headIds = new Set(rows.filter((r) => r.is_active && r.business_head_id && r.business_head_id !== r.id).map((r) => r.business_head_id));
  const isBusinessHead = (id) => byId.get(id)?.role === 'BusinessHead' || headIds.has(id);
  const businessHeadTravelling = ids.some(isBusinessHead);
  const picked = Number(selectedBusinessHeadId) || null;
  const businessHeadPicked = businessHeadTravelling && usable(picked) && isBusinessHead(picked);

  // Everyone above `id` in the reporting chain, nearest first (cycle-safe).
  const chainCache = new Map();
  const chainOf = (id) => {
    if (chainCache.has(id)) return chainCache.get(id);
    const out = [];
    const seen = new Set([id]);
    let cur = byId.get(id)?.reporting_manager_id;
    while (cur && !seen.has(cur) && out.length < 50) {
      out.push(cur);
      seen.add(cur);
      cur = byId.get(cur)?.reporting_manager_id;
    }
    chainCache.set(id, out);
    return out;
  };
  const isAbove = (upper, lower) => chainOf(lower).includes(upper);

  /**
   * The senior-most of `candidates`: one of them that all the others
   * report up to, else the nearest common senior (searched up the first
   * candidate's chain, stopping at — and including — anyone in `stopAt`).
   */
  const seniorMost = (candidates, stopAt = new Set(), { commonSenior = true } = {}) => {
    const list = [...new Set(candidates.filter(Boolean))];
    if (list.length === 0) return null;
    if (list.length === 1) return list[0];
    const top = list.find((c) => list.every((o) => o === c || isAbove(c, o)));
    if (top) return top;
    if (!commonSenior) return null;
    for (const node of chainOf(list[0])) {
      if (usable(node) && list.every((o) => o === node || isAbove(node, o))) return node;
      if (stopAt.has(node)) break;
    }
    return null;
  };

  // ---- Highest grade traveler decides (see the doc above) ----------------
  const gradeRank = (id) => {
    const m = String(byId.get(id)?.grade || '').match(/\d+/);
    return m ? Number(m[0]) : Number.POSITIVE_INFINITY;
  };
  const lead = Number(leadTravelerId) || null;
  const ranked = ids.filter((id) => byId.get(id))
    .map((id, index) => ({ id, rank: gradeRank(id), index }))
    .sort((a, b) => a.rank - b.rank || (a.id === lead ? -1 : 0) - (b.id === lead ? -1 : 0) || a.index - b.index);
  const top = ranked[0] && Number.isFinite(ranked[0].rank) ? ranked[0].id : null;
  if (top) {
    const topRow = byId.get(top);
    const topBh = topRow.business_head_id;
    const topBhUsable = usable(topBh);
    // The top traveler's own Business Head travels / is missing while a
    // Business Head is in the group -> the requester picks one.
    const mustPick = !topBhUsable && businessHeadTravelling;
    const bhId = businessHeadPicked ? picked : (topBhUsable ? topBh : null);
    const mgrId = chainOf(top).find(usable) || null;
    let managerIdTop = mgrId;
    if (managerIdTop && bhId && managerIdTop !== bhId && isAbove(managerIdTop, bhId)) managerIdTop = bhId; // never above the BH
    return {
      managerId: managerIdTop || null,
      businessHeadId: bhId || null,
      managerName: managerIdTop ? byId.get(managerIdTop)?.employee_name || null : null,
      businessHeadName: bhId ? byId.get(bhId)?.employee_name || null : null,
      managerNote: `Approvers taken from ${topRow.employee_name} (highest grade in the group: ${topRow.grade}).`,
      businessHeadTravelling: mustPick || (businessHeadTravelling && businessHeadPicked),
      businessHeadPicked,
      topTravelerId: top,
      topTravelerName: topRow.employee_name
    };
  }

  // Business Head (picked by the requester when a Business Head travels)
  const bhCandidates = businessHeadPicked
    ? [picked]
    : ids.map((t) => byId.get(t)?.business_head_id).filter(usable);
  let businessHeadId = seniorMost(bhCandidates, new Set(), { commonSenior: false });
  if (!businessHeadId && bhCandidates.length) {
    const leadBh = byId.get(Number(leadTravelerId))?.business_head_id;
    businessHeadId = usable(leadBh) ? leadBh : bhCandidates[0];
  }

  // Reporting Manager (capped at the Business Head)
  const managerCandidates = ids
    .map((t) => chainOf(t).find(usable))
    .filter(Boolean);
  const stopAt = new Set([...bhCandidates, businessHeadId].filter(Boolean));
  let managerId = seniorMost(managerCandidates, stopAt);
  let managerNote = null;
  if (managerCandidates.length > 1 && !managerId) {
    managerId = businessHeadId || null;
    managerNote = 'The travelers have no common Reporting Manager below the Business Head.';
  } else if (managerId && businessHeadId && managerId !== businessHeadId && isAbove(managerId, businessHeadId)) {
    managerId = businessHeadId; // never above the Business Head
    // Expected when the requester picked the Business Head (one is travelling).
    if (!businessHeadPicked) managerNote = 'The common senior of the travelers is above the Business Head.';
  }

  return {
    managerId: managerId || null,
    businessHeadId: businessHeadId || null,
    managerName: managerId ? byId.get(managerId)?.employee_name || null : null,
    businessHeadName: businessHeadId ? byId.get(businessHeadId)?.employee_name || null : null,
    managerNote,
    businessHeadTravelling,
    businessHeadPicked
  };
}

/**
 * Business Heads a Group Booking requester can pick when a Business Head
 * travels: active employees with the Business Head role (only), except
 * the travelers.
 */
async function listBusinessHeads(pool, excludeIds = []) {
  const exclude = new Set(excludeIds.map(Number));
  const rows = (await pool.request().query(`
    SELECT e.id, e.employee_code, e.employee_name, e.designation, e.department
    FROM tbl_employees e
    WHERE e.is_active = 1 AND e.role = 'BusinessHead'
    ORDER BY e.employee_name
  `)).recordset;
  return rows.filter((r) => !exclude.has(r.id));
}

/**
 * The user id that acts for `role` on this request (null = nobody set up).
 * Admin / HR is resolved from the mapping at the time of action, not here.
 * Group Booking: resolved from all travelers (resolveGroupApprovers).
 */
function approverIdForRole(ctx, role) {
  const isGroup = ctx.booking_for === 'Group';
  if (role === 'Manager') return (isGroup ? ctx.group_manager_id : ctx.reporting_manager_id) || null;
  if (role === 'BusinessHead') return (isGroup ? ctx.group_business_head_id : ctx.business_head_id) || null;
  if (role === 'CMD') return ctx.cmd_id || null;
  return null;
}

/**
 * Works out who acts at each step of `tokens` for this request:
 *   [{ role, approverId, approverName, action: 'Pending'|'Skipped', comment }]
 * Admin / HR steps have no approverId (resolved from the mapping when
 * they open). A step is 'Skipped' when nobody is set up for it, when a
 * Specific User is inactive or is a traveler / the requester, or when
 * the same person already approves an earlier step — they approve once
 * (Group Booking: Manager AND Business Head; any request: a Specific
 * User who is also the Manager / Business Head).
 */
async function resolveSteps(pool, ctx, tokens) {
  const isGroup = ctx.booking_for === 'Group';
  const steps = tokens.map(parseStep);
  const people = await employeesById(pool, [
    ...specificUserIds(tokens),
    ...steps.map((s) => (s.role === 'SpecificUser' ? null : approverIdForRole(ctx, s.role)))
  ]);
  const ownTrip = new Set([...(ctx.traveler_ids || []), ctx.requester_user_id].filter(Boolean));
  const used = new Set();
  const usedBySpecific = new Set();

  return steps.map(({ role, userId }) => {
    const step = { role, approverId: null, approverName: null, action: 'Pending', comment: null };
    if (isHrRole(role)) return step;

    if (role === 'SpecificUser') {
      const person = people.get(userId);
      step.approverName = person?.employee_name || null;
      if (!person || !person.is_active) {
        return { ...step, action: 'Skipped', comment: `Skipped — the specific approver ${person ? `${person.employee_name} ` : ''}is no longer active.` };
      }
      if (ownTrip.has(userId)) {
        return { ...step, action: 'Skipped', comment: `Skipped — ${person.employee_name} (specific approver) cannot approve their own trip / request.` };
      }
      step.approverId = userId;
    } else {
      step.approverId = approverIdForRole(ctx, role);
      const person = people.get(step.approverId);
      step.approverName = person?.employee_name || null;
      // Business Head step: only a person with the Business Head role.
      if (role === 'BusinessHead' && person && person.role !== 'BusinessHead') {
        return {
          ...step,
          approverId: null,
          action: 'Skipped',
          comment: `Skipped — ${person.employee_name} is set as Business Head in Employee Master but does not have the Business Head role.`
        };
      }
      if (!step.approverId && role === 'CMD') {
        return { ...step, action: 'Skipped', comment: 'Skipped — no active employee has the CMD role (Employee Master).' };
      }
      if (step.approverId && role === 'CMD' && ownTrip.has(step.approverId)) {
        return { ...step, approverId: null, action: 'Skipped', comment: 'Skipped — the CMD is travelling on / created this request.' };
      }
      if (!step.approverId) {
        return {
          ...step,
          action: 'Skipped',
          comment: isGroup
            ? `Skipped — no ${roleLabel(role)} is set for the group's travelers in Employee Master.`
            : `Skipped — no ${roleLabel(role)} is set for the traveler in Employee Master.`
        };
      }
    }

    const id = step.approverId;
    if (used.has(id) && (isGroup || role === 'SpecificUser' || usedBySpecific.has(id))) {
      return { ...step, action: 'Skipped', comment: 'Skipped — the same person already approves this request at an earlier step.' };
    }
    used.add(id);
    if (role === 'SpecificUser') usedBySpecific.add(id);
    return step;
  });
}

/** "Business Head" / "Specific Approver (Name)" — for messages. */
const stepLabel = (step) => (step.role === 'SpecificUser' && step.approverName
  ? `${roleLabel(step.role)} (${step.approverName})`
  : roleLabel(step.role));

async function employeeName(pool, userId) {
  if (!userId) return null;
  const r = await pool.request().input('id', sql.Int, userId).query('SELECT employee_name FROM tbl_employees WHERE id = @id');
  return r.recordset[0]?.employee_name || null;
}

// Every Responsible Person of the mapping (+ CC users) — utils/hrRouting.js.
async function notifyMappedHrAdmins(requestId, message) {
  return notifyServiceTeams(requestId, message);
}

async function notifyTraveler(pool, ctx, message) {
  if (ctx.traveler_id) await notify(ctx.traveler_id, ctx.request_id, message);
  if (ctx.requester_user_id && ctx.requester_user_id !== ctx.traveler_id) {
    await notify(ctx.requester_user_id, ctx.request_id, message);
  }
}

// ---------------------------------------------------------------------------
// Request approval workflow
// ---------------------------------------------------------------------------

/** New approval round: shared options and the confirmed amount no longer hold. */
async function resetTravelOptions(pool, requestId) {
  try {
    await pool.request().input('id', sql.Int, requestId).query(`
      UPDATE tbl_travel_options SET is_active = 0 WHERE request_id = @id AND is_active = 1;
      IF OBJECT_ID('tbl_travel_option_messages', 'U') IS NOT NULL
        UPDATE tbl_travel_option_messages SET is_active = 0 WHERE request_id = @id AND is_active = 1;
      UPDATE tbl_travel_requests
      SET options_status = NULL, options_amount = NULL, options_policy_cap = NULL, options_policy_basis = NULL,
          options_deviation = NULL, options_not_eligible = NULL
      WHERE request_id = @id;
    `);
  } catch (error) {
    if (error.number !== 207 && error.number !== 208) throw error; // 043 not run yet
  }
}

/** Removes the not-yet-reached steps (after a reject / send-back, or before a restart). */
async function cancelPendingSteps(pool, requestId) {
  await pool.request().input('id', sql.Int, requestId).query(`
    DELETE FROM tbl_approval_log WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending'
  `);
}

/**
 * Called when a request is submitted (new, from Draft, or re-submitted
 * after "Needs More Info"). Writes every step of the request type's
 * Approval workflow into tbl_approval_log ('Pending', or 'Skipped' when
 * nobody is set up for that role), then opens the first step.
 *
 * @returns {Promise<{level: string|null, approverName: string|null, done: boolean, steps: string[]}>}
 */
async function startApprovalWorkflow(pool, requestId) {
  const ctx = await loadRequestContext(pool, requestId);
  if (!ctx) throw new Error(`Travel request ${requestId} not found.`);

  await cancelPendingSteps(pool, requestId);
  // New round: earlier Admin / HR approvals of their bookings no longer hold.
  await clearHrStep(pool, requestId, 'reset');
  await resetTravelOptions(pool, requestId);
  const main = await getStepsForTraveler(pool, ctx.traveler_id, requestTypeOf(ctx), 'Approval');
  const { rule } = main;
  let { steps } = main;
  let hotelIndexes = new Set();
  if (ctx.hotel_required) {
    const hotel = await getStepsForTraveler(pool, ctx.traveler_id, 'Hotel', 'Approval');
    ({ steps, hotelIndexes } = mergeHotelSteps(steps, hotel.steps));
  }
  const resolved = await resolveSteps(pool, ctx, steps);
  resolved.forEach((step, i) => {
    if (!hotelIndexes.has(i)) return;
    step.comment = step.comment ? `${step.comment} (Hotel workflow)` : 'Hotel workflow';
  });
  if (rule) {
    // Shown on the request's timeline / approval history.
    resolved.forEach((step) => {
      const note = `Special workflow: ${rule.name}`;
      step.comment = step.comment ? `${step.comment} (${note})` : note;
    });
  }

  for (const step of resolved) {
    // eslint-disable-next-line no-await-in-loop
    await pool.request()
      .input('requestId', sql.Int, requestId)
      .input('level', sql.VarChar, step.role)
      .input('approverId', sql.Int, step.approverId)
      .input('action', sql.VarChar, step.action)
      .input('comment', sql.NVarChar, step.comment)
      .query(`
        INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment, workflow_stage)
        VALUES (@requestId, @level, @approverId, @action, @comment, 'Approval')
      `);
  }

  const next = await activateNextStep(pool, requestId);
  return { ...next, steps };
}

/**
 * Opens the oldest still-'Pending' step of the request, or — when none
 * is left — marks the request approved and ready for Admin / HR booking.
 */
async function activateNextStep(pool, requestId) {
  const ctx = await loadRequestContext(pool, requestId);
  const pending = await pool.request().input('id', sql.Int, requestId).query(`
    SELECT TOP 1 log_id, approval_level, approver_user_id
    FROM tbl_approval_log
    WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending'
    ORDER BY log_id ASC
  `);
  const step = pending.recordset[0];

  if (!step) {
    // Booked at the Admin / HR step -> the trip is ready: tickets become
    // visible to the traveler now. Otherwise (no Admin / HR step in the
    // workflow) Admin / HR books after approval, as before.
    const booked = await hasBookingInWorkflow(pool, requestId);
    await pool.request()
      .input('id', sql.Int, requestId)
      .input('status', sql.VarChar, booked ? 'Ticket Uploaded' : 'HR Approved')
      .query(`
        UPDATE tbl_travel_requests
        SET status = @status, approver_user_id = NULL, current_approval_level = NULL, current_step_since = GETUTCDATE()
        WHERE request_id = @id
      `);
    if (booked) {
      await releaseBookedTickets(pool, requestId);
      await notifyTraveler(pool, ctx, `Your booking is confirmed — request #${requestId} is fully approved and your tickets / booking details are now available.`);
      await notifyMappedHrAdmins(requestId, `Request #${requestId} is fully approved — the bookings are now visible to the traveler.`);
    } else {
      await notifyTraveler(pool, ctx, `Your request #${requestId} is fully approved — Admin / HR will now book it.`);
      await notifyMappedHrAdmins(requestId, `Request #${requestId} is fully approved and ready for booking.`);
    }
    return { done: true, booked, level: null, approverName: null };
  }

  const isHr = isHrRole(step.approval_level);
  await pool.request()
    .input('id', sql.Int, requestId)
    .input('status', sql.VarChar, isHr ? 'Pending HR' : 'Pending Manager')
    .input('approverId', sql.Int, isHr ? null : step.approver_user_id)
    .input('level', sql.VarChar, step.approval_level)
    .query(`
      UPDATE tbl_travel_requests
      SET status = @status, approver_user_id = @approverId, current_approval_level = @level, current_step_since = GETUTCDATE()
      WHERE request_id = @id
    `);

  const label = roleLabel(step.approval_level);
  if (step.approval_level === 'HROptions') {
    await notifyMappedHrAdmins(requestId, `Request #${requestId} from ${ctx.requester_code} has reached Admin / HR — share travel options with the traveler (optional) and confirm the amount.`);
    return { done: false, level: step.approval_level, approverName: 'Admin / HR' };
  }
  if (isHr) {
    await notifyMappedHrAdmins(requestId, `Request #${requestId} from ${ctx.requester_code} has reached Admin / HR — book your part (ticket / details + amount), then approve.`);
    return { done: false, level: step.approval_level, approverName: 'Admin / HR' };
  }
  const alert = await optionsPolicyAlert(pool, requestId);
  await notify(step.approver_user_id, Number(requestId), `Request #${requestId} from ${ctx.requester_code} is awaiting your approval (${label}).${alert ? ` ${alert}` : ''}`);
  return { done: false, level: step.approval_level, approverName: await employeeName(pool, step.approver_user_id) };
}

// ---------------------------------------------------------------------------
// Admin / HR Travel Options step (HROptions) -> policy check
// ---------------------------------------------------------------------------

const inr = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** One-line policy alert for approvers ("ABOVE POLICY ..."), or null when within policy / not checked. */
async function optionsPolicyAlert(pool, requestId) {
  try {
    const r = (await pool.request().input('id', sql.Int, requestId).query(`
      SELECT options_amount, options_policy_cap, options_deviation, options_not_eligible
      FROM tbl_travel_requests WHERE request_id = @id
    `)).recordset[0];
    if (!r) return null;
    if (r.options_not_eligible) return `POLICY ALERT: the traveler is NOT ELIGIBLE for this travel mode as per policy (amount ${inr(r.options_amount)}) — kindly approve only if justified.`;
    if (r.options_deviation) return `POLICY ALERT: amount ${inr(r.options_amount)} is ABOVE the traveler's policy max of ${inr(r.options_policy_cap)} — kindly approve.`;
    return null;
  } catch (error) {
    if (error.number === 207) return null; // 043 not run yet
    throw error;
  }
}

/**
 * The Admin / HR Travel Options step was approved with an amount ABOVE
 * policy (or a not-eligible grade): the request type's Deviation steps
 * are inserted right after it, before the remaining Approval steps.
 * A deviation approver who already has a later step of this request
 * (e.g. Train: the Reporting Manager comes next anyway) is not added
 * twice — they see the policy alert at their own step.
 * Call BEFORE activateNextStep.
 * @returns {Promise<string[]>} labels of the inserted deviation approvers
 */
async function applyOptionsDeviation(pool, requestId) {
  const ctx = await loadRequestContext(pool, requestId);
  const { steps } = await getStepsForTraveler(pool, ctx.traveler_id, requestTypeOf(ctx), 'Deviation');
  const resolved = await resolveSteps(pool, ctx, steps.filter((t) => !isHrRole(parseStep(t).role)));

  const tx = new sql.Transaction(pool);
  await tx.begin();
  const labels = [];
  try {
    const rest = (await new sql.Request(tx).input('id', sql.Int, requestId).query(`
      SELECT log_id, approval_level, approver_user_id, comment, workflow_stage
      FROM tbl_approval_log WITH (UPDLOCK, HOLDLOCK)
      WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending'
      ORDER BY log_id ASC
    `)).recordset;
    const later = new Set(rest.map((r) => r.approver_user_id).filter(Boolean));
    const insert = (r, stage) => new sql.Request(tx)
      .input('id', sql.Int, requestId)
      .input('level', sql.VarChar, r.approval_level)
      .input('approver', sql.Int, r.approver_user_id)
      .input('action', sql.VarChar, r.action || 'Pending')
      .input('comment', sql.NVarChar, r.comment)
      .input('stage', sql.VarChar, stage)
      .query(`INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment, workflow_stage)
              VALUES (@id, @level, @approver, @action, @comment, @stage)`);

    await new sql.Request(tx).input('id', sql.Int, requestId)
      .query("DELETE FROM tbl_approval_log WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending'");
    for (const step of resolved) {
      const duplicate = step.action === 'Pending' && later.has(step.approverId);
      const row = {
        approval_level: step.role,
        approver_user_id: step.approverId,
        action: duplicate ? 'Skipped' : step.action,
        comment: duplicate ? 'Policy deviation — approves at their own step of this request (policy alert shown there).' : step.comment
      };
      // eslint-disable-next-line no-await-in-loop
      await insert(row, 'Deviation');
      if (row.action === 'Pending') labels.push(stepLabel(step));
    }
    for (const r of rest) {
      // eslint-disable-next-line no-await-in-loop
      await insert({ ...r, action: 'Pending' }, r.workflow_stage || 'Approval');
    }
    await tx.commit();
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }
  return labels;
}

// ---------------------------------------------------------------------------
// Admin / HR step done with a booking above policy -> Deviation workflow
// ---------------------------------------------------------------------------

/**
 * Replaces the not-yet-reached steps of the request with the request
 * type's Deviation workflow (Admin / HR steps left out — they just
 * booked and approved). A role nobody is set up for is 'Skipped'; when
 * nobody at all can act, the Main Admin decides.
 * Call BEFORE activateNextStep.
 * @returns {Promise<string[]>} labels of the deviation approvers, in order
 */
async function applyDeviationRouting(pool, requestId, { main = true, hotel = false } = {}) {
  const ctx = await loadRequestContext(pool, requestId);
  await cancelPendingSteps(pool, requestId);
  const steps = await deviationTokens(pool, ctx, { main, hotel });
  const labels = [];

  const insert = async (role, approverId, action, comment) => pool.request()
    .input('requestId', sql.Int, requestId)
    .input('level', sql.VarChar, role)
    .input('approverId', sql.Int, approverId)
    .input('action', sql.VarChar, action)
    .input('comment', sql.NVarChar, comment)
    .query(`
      INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment, workflow_stage)
      VALUES (@requestId, @level, @approverId, @action, @comment, 'Deviation')
    `);

  // Admin / HR steps left out: they just booked + approved.
  const resolved = await resolveSteps(pool, ctx, steps.filter((token) => !isHrRole(parseStep(token).role)));
  for (const step of resolved) {
    // eslint-disable-next-line no-await-in-loop
    await insert(step.role, step.approverId, step.action, step.comment);
    if (step.action === 'Pending') labels.push(stepLabel(step));
  }

  if (labels.length === 0) {
    const admin = (await pool.request().query(
      "SELECT TOP 1 id FROM tbl_employees WHERE role = 'MainAdmin' AND is_active = 1 ORDER BY id"
    )).recordset[0];
    if (admin) {
      await insert('MainAdmin', admin.id, 'Pending', null);
      labels.push(roleLabel('MainAdmin'));
    }
  }
  return labels;
}

// ---------------------------------------------------------------------------
// Policy deviation on a booking amount (quotation)
// ---------------------------------------------------------------------------

/** Deviation steps that actually have someone to act, in order. */
async function resolvedDeviationSteps(pool, ctx, { hotel = false } = {}) {
  // A hotel quotation / booking uses the Hotel workflow's deviation approvers.
  const steps = await deviationTokens(pool, ctx, { main: !hotel, hotel });
  const resolved = await resolveSteps(pool, ctx, steps);
  return resolved
    .map((s, index) => ({ stepNo: index + 1, role: s.role, userId: s.approverId, action: s.action }))
    .filter((s) => s.action === 'Pending');
}

// What a deviation is on: a vendor quotation, or a ticket / document
// entry Admin / HR booked without a quotation (database/scripts/027).
const DEVIATION_TARGETS = Object.freeze({
  quote: { table: 'tbl_quotations', key: 'quote_id' },
  ticket: { table: 'tbl_tickets', key: 'ticket_id' }
});

async function openDeviationStep(pool, ctx, target, step, message) {
  const { table, key } = DEVIATION_TARGETS[target.kind];
  await pool.request()
    .input('id', sql.Int, target.id)
    .input('stepNo', sql.Int, step.stepNo)
    .input('level', sql.VarChar, step.role)
    .input('approverId', sql.Int, step.userId)
    .query(`
      UPDATE ${table}
      SET deviation_step_no = @stepNo, deviation_level = @level, deviation_approver_user_id = @approverId
      WHERE ${key} = @id
    `);
  if (isHrRole(step.role)) return notifyMappedHrAdmins(ctx.request_id, message);
  if (step.role === 'MainAdmin') {
    const admins = await pool.request().query("SELECT id FROM tbl_employees WHERE role = 'MainAdmin' AND is_active = 1");
    for (const a of admins.recordset) {
      // eslint-disable-next-line no-await-in-loop
      await notify(a.id, ctx.request_id, message);
    }
    return admins.recordset.map((a) => a.id);
  }
  await notify(step.userId, ctx.request_id, message);
  return [step.userId];
}

/**
 * A quotation above the policy limit: opens deviation step 1. When no
 * one in the Deviation workflow is set up for this traveler, the Main
 * Admin decides.
 * @returns {Promise<{level: string, label: string}>}
 */
/** Is the quotation / ticket for the Hotel service? */
async function isHotelTarget(pool, target) {
  const { table, key } = DEVIATION_TARGETS[target.kind];
  try {
    const r = await pool.request().input('id', sql.Int, target.id)
      .query(`SELECT service_type FROM ${table} WHERE ${key} = @id`);
    return r.recordset[0]?.service_type === 'Hotel';
  } catch (error) {
    if (error.number === 207) return false;
    throw error;
  }
}

async function startDeviation(pool, requestId, target, message) {
  const ctx = await loadRequestContext(pool, requestId);
  const steps = await resolvedDeviationSteps(pool, ctx, { hotel: await isHotelTarget(pool, target) });
  const first = steps[0] || { stepNo: 1, role: 'MainAdmin', userId: null };
  await openDeviationStep(pool, ctx, target, first, `${message} — your approval is needed (policy deviation).`);
  return { level: first.role, label: roleLabel(first.role) };
}

/**
 * After a deviation step approved: opens the next step, if any.
 * `row` carries deviation_level / deviation_step_no of the open step.
 * @returns {Promise<{done: boolean, level?: string, label?: string}>}
 */
async function advanceDeviation(pool, requestId, target, row, message) {
  const ctx = await loadRequestContext(pool, requestId);
  // No level = sent before deviation workflows (Business Head only).
  if (!row.deviation_level || row.deviation_level === 'MainAdmin') return { done: true };
  const steps = await resolvedDeviationSteps(pool, ctx, { hotel: await isHotelTarget(pool, target) });
  const next = steps.find((s) => s.stepNo > Number(row.deviation_step_no || 0));
  if (!next) return { done: true };
  await openDeviationStep(pool, ctx, target, next, `${message} — your approval is needed (policy deviation).`);
  return { done: false, level: next.role, label: roleLabel(next.role) };
}

const startQuoteDeviation = (pool, requestId, quoteId, message) =>
  startDeviation(pool, requestId, { kind: 'quote', id: quoteId }, message);
const advanceQuoteDeviation = (pool, requestId, quote, message) =>
  advanceDeviation(pool, requestId, { kind: 'quote', id: quote.quote_id }, quote, message);
const startTicketDeviation = (pool, requestId, ticketId, message) =>
  startDeviation(pool, requestId, { kind: 'ticket', id: ticketId }, message);
const advanceTicketDeviation = (pool, requestId, ticket, message) =>
  advanceDeviation(pool, requestId, { kind: 'ticket', id: ticket.ticket_id }, ticket, message);

// ---------------------------------------------------------------------------
// Preview (Book Travel review step)
// ---------------------------------------------------------------------------

async function previewWorkflow(pool, {
  requestType, travelerUserId, requesterUserId = null, bookingFor, memberEmployeeIds = [], selectedBusinessHeadId = null,
  hotelRequired = false
}) {
  const travelerResult = travelerUserId
    ? await pool.request().input('id', sql.Int, travelerUserId).query(`
        SELECT e.id, e.business_head_id,
               CASE WHEN rm.is_active = 1 AND rm.id <> e.id THEN rm.id END AS reporting_manager_id
        FROM tbl_employees e
        LEFT JOIN tbl_employees rm ON rm.id = e.reporting_manager_id
        WHERE e.id = @id
      `)
    : { recordset: [] };
  const t = travelerResult.recordset[0] || {};
  const ctx = {
    booking_for: bookingFor,
    cmd_id: await activeCmdId(pool),
    reporting_manager_id: t.reporting_manager_id,
    business_head_id: t.business_head_id,
    traveler_ids: [travelerUserId].filter(Boolean),
    requester_user_id: requesterUserId
  };
  let groupNote = null;
  let businessHeadTravelling = false;
  let businessHeadPicked = false;
  if (bookingFor === 'Group') {
    const travelerIds = [travelerUserId, ...memberEmployeeIds];
    const group = await resolveGroupApprovers(pool, travelerIds, { leadTravelerId: travelerUserId, selectedBusinessHeadId });
    ctx.group_manager_id = group.managerId;
    ctx.group_business_head_id = group.businessHeadId;
    ctx.traveler_ids = travelerIds.filter(Boolean);
    groupNote = group.managerNote;
    businessHeadTravelling = group.businessHeadTravelling;
    businessHeadPicked = group.businessHeadPicked;
  }

  const type = REQUEST_TYPES.includes(requestType) && requestType !== 'Hotel' ? requestType : 'Car';
  const approvalSteps = await getStepsForTraveler(pool, travelerUserId, type, 'Approval');
  const deviationSteps = await getStepsForTraveler(pool, travelerUserId, type, 'Deviation');
  if (hotelRequired) {
    const hotel = await getStepsForTraveler(pool, travelerUserId, 'Hotel', 'Approval');
    approvalSteps.steps = mergeHotelSteps(approvalSteps.steps, hotel.steps).steps;
    const hotelDev = await getStepsForTraveler(pool, travelerUserId, 'Hotel', 'Deviation');
    deviationSteps.steps = [...new Set([...deviationSteps.steps, ...hotelDev.steps])];
  }
  const describe = (s) => {
    if (isHrRole(s.role)) return { role: s.role, label: roleLabel(s.role), approverName: 'Admin / HR (as per mapping)' };
    const skipped = s.action === 'Skipped';
    return {
      role: s.role,
      label: roleLabel(s.role),
      approverName: s.approverName,
      skipped: skipped && !s.approverId,
      duplicate: skipped && Boolean(s.approverId),
      note: s.comment
    };
  };
  const approval = (await resolveSteps(pool, ctx, approvalSteps.steps)).map(describe);
  const deviation = (await resolveSteps(pool, ctx, deviationSteps.steps)).map(describe);
  // Name of the Special workflow used (null = normal workflow).
  const specialWorkflow = approvalSteps.rule?.name || deviationSteps.rule?.name || null;
  return { requestType: type, approval, deviation, groupNote, businessHeadTravelling, businessHeadPicked, specialWorkflow };
}

// ---------------------------------------------------------------------------
// Admin / HR sends the request to the Business Head BEFORE booking
// ---------------------------------------------------------------------------

/**
 * The traveler's Business Head (Group: the group's), as the Business Head
 * step of the workflow would pick them. `error` says why nobody can act.
 * @returns {Promise<{id: number|null, name: string|null, error: string|null}>}
 */
async function businessHeadForRequest(pool, requestId) {
  const ctx = await loadRequestContext(pool, requestId);
  if (!ctx) return { id: null, name: null, error: 'Travel request not found.' };
  const bhId = approverIdForRole(ctx, 'BusinessHead');
  if (!bhId) {
    return { id: null, name: null, error: `No Business Head is set for the ${ctx.booking_for === 'Group' ? "group's travelers" : 'traveler'} in Employee Master.` };
  }
  const person = (await employeesById(pool, [bhId])).get(bhId);
  if (!person || !person.is_active) return { id: null, name: person?.employee_name || null, error: 'The Business Head is not active.' };
  if (person.role !== 'BusinessHead') {
    return { id: null, name: person.employee_name, error: `${person.employee_name} is set as Business Head in Employee Master but does not have the Business Head role.` };
  }
  const ownTrip = new Set([...(ctx.traveler_ids || []), ctx.requester_user_id].filter(Boolean));
  if (ownTrip.has(bhId)) return { id: null, name: person.employee_name, error: 'The Business Head is travelling on / created this request.' };
  return { id: bhId, name: person.employee_name, error: null };
}

/**
 * Admin / HR wants the Business Head's OK before booking. The open Admin /
 * HR step becomes a Business Head step (workflow_stage 'HRReferral'), and
 * the Admin / HR step comes again right after it, followed by the rest of
 * the workflow in its original order. Business Head approves -> back to
 * Admin / HR to book; rejects / sends back -> as any other step.
 * @returns {Promise<{error?: string, approverName?: string}>}
 */
async function referHrStepToBusinessHead(pool, requestId, { hrUserId, hrName, comment }) {
  const note = `Sent by Admin / HR${hrName ? ` (${hrName})` : ''} for approval before booking: ${comment}`;
  const result = await referStepToBusinessHead(pool, requestId, {
    fromLevel: 'HRAdmin', byUserId: hrUserId, note, stage: 'HRReferral', notOpenError: 'This request is not at the Admin / HR step.'
  });
  return result.error ? result : { ...result, hrUserId };
}

/**
 * Escalation by the approver of the open step (Reporting Manager /
 * Specific Approver): the request goes to the Business Head and EVERY
 * later step waits (workflow_stage 'Escalation'). The Business Head can
 * only Approve the escalation (the request comes back to the escalating
 * step, then the rest of the workflow in its order) or Reject it (the
 * request stops).
 */
async function escalateStepToBusinessHead(pool, requestId, { fromLevel, byUserId, byName, comment }) {
  const note = `Escalated by ${roleLabel(fromLevel)}${byName ? ` (${byName})` : ''}: ${comment}`;
  return referStepToBusinessHead(pool, requestId, {
    fromLevel, byUserId, note, stage: 'Escalation', notOpenError: 'This request is not at your approval step.'
  });
}

/**
 * The open step (`fromLevel`) becomes a Business Head step (`stage`);
 * the same step comes again right after it, followed by the rest of the
 * workflow in its original order.
 */
async function referStepToBusinessHead(pool, requestId, { fromLevel, byUserId, note: noteText, stage, notOpenError }) {
  const bh = await businessHeadForRequest(pool, requestId);
  if (bh.error) return { error: bh.error };
  if (bh.id === byUserId) return { error: 'You are the Business Head of this traveler — approve or reject the request yourself.' };

  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const rows = (await new sql.Request(tx).input('id', sql.Int, requestId).query(`
      SELECT log_id, approval_level, approver_user_id, comment, workflow_stage
      FROM tbl_approval_log WITH (UPDLOCK, HOLDLOCK)
      WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending'
      ORDER BY log_id ASC
    `)).recordset;
    if (!rows.length || rows[0].approval_level !== fromLevel) {
      await tx.rollback();
      return { error: notOpenError };
    }
    const [hrRow, ...rest] = rows;
    const note = String(noteText).slice(0, 500);
    await new sql.Request(tx)
      .input('logId', sql.Int, hrRow.log_id)
      .input('bh', sql.Int, bh.id)
      .input('note', sql.NVarChar, note)
      .input('stage', sql.VarChar, stage)
      .query(`UPDATE tbl_approval_log SET approval_level = 'BusinessHead', approver_user_id = @bh, comment = @note, workflow_stage = @stage
              WHERE log_id = @logId`);
    // Re-insert so the order stays: Business Head -> Admin / HR -> the rest.
    if (rest.length) {
      await new sql.Request(tx).input('id', sql.Int, requestId)
        .query(`DELETE FROM tbl_approval_log WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending' AND log_id > ${Number(hrRow.log_id)}`);
    }
    // The escalating step itself comes back after the Business Head.
    const reinsert = [{
      approval_level: hrRow.approval_level,
      approver_user_id: fromLevel === 'HRAdmin' ? null : hrRow.approver_user_id,
      comment: fromLevel === 'HRAdmin' ? null : hrRow.comment,
      workflow_stage: hrRow.workflow_stage
    }, ...rest];
    for (const r of reinsert) {
      // eslint-disable-next-line no-await-in-loop
      await new sql.Request(tx)
        .input('id', sql.Int, requestId)
        .input('level', sql.VarChar, r.approval_level)
        .input('approver', sql.Int, r.approver_user_id)
        .input('comment', sql.NVarChar, r.comment)
        .input('stage', sql.VarChar, r.workflow_stage)
        .query(`INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment, workflow_stage)
                VALUES (@id, @level, @approver, 'Pending', @comment, @stage)`);
    }
    await tx.commit();
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }

  const next = await activateNextStep(pool, requestId);
  return { approverName: next.approverName || bh.name };
}

/** Workflow stage of the open step ('HRReferral' / 'Escalation' = sent to the Business Head), or null. */
async function openStepStage(pool, requestId) {
  const r = await pool.request().input('id', sql.Int, requestId).query(`
    SELECT TOP 1 workflow_stage FROM tbl_approval_log
    WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending'
    ORDER BY log_id ASC
  `);
  return r.recordset[0]?.workflow_stage || null;
}
const BH_REFERRAL_STAGES = Object.freeze(['HRReferral', 'Escalation']);

module.exports = {
  REQUEST_TYPES,
  STAGES,
  WORKFLOW_ROLES,
  WORKFLOW_ROLE_LABELS,
  DEFAULT_WORKFLOW,
  DEFAULT_WORKFLOWS,
  HR_STEP_ROLES,
  isHrRole,
  applyOptionsDeviation,
  optionsPolicyAlert,
  roleLabel,
  requestTypeOf,
  parseStep,
  getAllWorkflows,
  getWorkflowSteps,
  getStepsForTraveler,
  MAX_STEPS,
  validateWorkflowInput,
  validateSpecificUsers,
  workflowUserNames,
  saveWorkflow,
  loadRequestContext,
  cancelPendingSteps,
  startApprovalWorkflow,
  activateNextStep,
  applyDeviationRouting,
  startQuoteDeviation,
  advanceQuoteDeviation,
  startTicketDeviation,
  advanceTicketDeviation,
  previewWorkflow,
  resolveGroupApprovers,
  listBusinessHeads,
  notifyMappedHrAdmins,
  businessHeadForRequest,
  referHrStepToBusinessHead,
  escalateStepToBusinessHead,
  openStepStage,
  BH_REFERRAL_STAGES
};
