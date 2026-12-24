const { sql } = require('../config/db');
const { notify } = require('./notificationService');
const { resolveHRAdminsForRequest, notifyServiceTeams } = require('./hrRouting');
const { clearHrStep, hasBookingInWorkflow, releaseBookedTickets } = require('./hrBookingStep');
const { findMatchingRule } = require('./workflowRules');
const {
  OPTIONS_RESET, serviceLabel, mainServiceOf, servicesOfRequest, toServiceType, loadTracks, loadTrack, setTrack, deleteTrack,
  coveredServices
} = require('./serviceTracks');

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
 *
 * ONE WORKFLOW PER SERVICE (database/scripts/047): a request with e.g.
 * Train + Hotel + Car runs the Train, Hotel and Car workflows side by side,
 * each from its own tab. Each is approved / rejected / sent back on its
 * own; the tickets are released when every (not rejected) service is
 * approved. Steps carry tbl_approval_log.service_type; where each
 * service stands is in tbl_request_service_tracks (utils/serviceTracks.js).
 */

// 'Hotel' (046): the workflow of a request's hotel(s) (Hotel Required). Since
// 047 every service of a request — main mode, Hotel, add-on Car — runs ITS
// OWN workflow side by side (utils/serviceTracks.js).
const REQUEST_TYPES = Object.freeze(['Car', 'Train', 'Flight-Domestic', 'Flight-International', 'Hotel']);
const STAGES = Object.freeze(['Approval', 'Deviation']);
// Step types (database/scripts/043):
//   HROptions -> Admin / HR shares travel options with the traveler (optional;
//                the traveler picks one and sends it back) and confirms the
//                (tentative) amount. Above policy -> the Deviation steps are
//                inserted right after it (applyOptionsDeviation).
//   HRAdmin   -> Admin / HR books the tickets (hrBookingStep.js).
//   CMD       -> the active employee with the CMD role.
//   Self      -> Self Approval (database/scripts/048): the traveler approves
//                their own request — recorded as Approved automatically the
//                moment the step is reached (e.g. the CMD's own trips). Only
//                in a Special workflow for ONE named employee.
const WORKFLOW_ROLES = Object.freeze(['Manager', 'BusinessHead', 'CMD', 'HROptions', 'HRAdmin', 'SpecificUser', 'Self']);
const SELF_ROLE = 'Self';
const WORKFLOW_ROLE_LABELS = Object.freeze({
  HRAdmin: 'Admin / HR - Booking',
  HROptions: 'Admin / HR - Travel Options',
  Manager: 'Reporting Manager',
  BusinessHead: 'Business Head',
  CMD: 'CMD',
  SpecificUser: 'Specific Approver',
  Self: 'Self Approval',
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
    if (list.includes(SELF_ROLE)) {
      return 'Self Approval can only be used in a Special workflow for one specific user (Special workflows > Specific user).';
    }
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
           tr.current_approval_level, tr.selected_business_head_id, tr.hotel_required, tr.car_required,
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
    ...steps.map((s) => (s.role === 'SpecificUser' ? null : approverIdForRole(ctx, s.role))),
    steps.some((s) => s.role === SELF_ROLE) ? ctx.traveler_id : null
  ]);
  const ownTrip = new Set([...(ctx.traveler_ids || []), ctx.requester_user_id].filter(Boolean));
  const used = new Set();
  const usedBySpecific = new Set();

  return steps.map(({ role, userId }) => {
    const step = { role, approverId: null, approverName: null, action: 'Pending', comment: null };
    if (isHrRole(role)) return step;

    if (role === SELF_ROLE) {
      // Self Approval: the traveler (group: the lead traveler) approves
      // their own trip — recorded as Approved straight away.
      const person = people.get(ctx.traveler_id);
      if (!person) return { ...step, action: 'Skipped', comment: 'Skipped — Self Approval needs an employee traveler.' };
      return {
        ...step,
        approverId: person.id,
        approverName: person.employee_name,
        action: 'Approved',
        comment: `Self approval — ${person.employee_name} (${person.employee_code}) approves their own request.`
      };
    }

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
// `services`: only the teams of these services (one service's workflow).
async function notifyMappedHrAdmins(requestId, message, services = null) {
  return notifyServiceTeams(requestId, message, services ? { services } : {});
}

async function notifyTraveler(pool, ctx, message) {
  if (ctx.traveler_id) await notify(ctx.traveler_id, ctx.request_id, message);
  if (ctx.requester_user_id && ctx.requester_user_id !== ctx.traveler_id) {
    await notify(ctx.requester_user_id, ctx.request_id, message);
  }
}

// ---------------------------------------------------------------------------
// Request approval workflow — ONE WORKFLOW PER SERVICE (database/scripts/047)
//
// Every service of a request (its main mode, Hotel, add-on Car) follows the
// workflow of its own tab, side by side, recorded in tbl_approval_log rows
// tagged with service_type and in tbl_request_service_tracks (utils/
// serviceTracks.js). The request's status / approver_user_id /
// current_approval_level are a roll-up of its tracks (rollupRequest).
// ---------------------------------------------------------------------------

/** New approval round of one service: its shared options no longer hold. */
async function resetTravelOptions(pool, requestId, service) {
  try {
    await pool.request().input('id', sql.Int, requestId).input('svc', sql.VarChar, service).query(`
      IF OBJECT_ID('tbl_travel_option_messages', 'U') IS NOT NULL
        UPDATE tbl_travel_option_messages SET is_active = 0
        WHERE request_id = @id AND is_active = 1 AND (service_type = @svc OR service_type IS NULL);
    `);
  } catch (error) {
    if (error.number !== 207 && error.number !== 208) throw error; // 046 / 047 not run yet
  }
}

/**
 * Removes the not-yet-reached steps (after a reject / send-back, or before
 * a restart) — of one service's workflow, or (no service) of every one.
 */
async function cancelPendingSteps(pool, requestId, service = null) {
  const request = pool.request().input('id', sql.Int, requestId);
  if (service) request.input('svc', sql.VarChar, service);
  await request.query(`
    DELETE FROM tbl_approval_log WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending'
    ${service ? 'AND service_type = @svc' : ''}
  `);
}

const insertLogRow = (pool, requestId, service, row) => pool.request()
  .input('requestId', sql.Int, requestId)
  .input('level', sql.VarChar, row.role)
  .input('approverId', sql.Int, row.approverId)
  .input('action', sql.VarChar, row.action || 'Pending')
  .input('comment', sql.NVarChar, row.comment || null)
  .input('stage', sql.VarChar, row.stage || 'Approval')
  .input('svc', sql.VarChar, service)
  .query(`
    INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment, workflow_stage, service_type)
    VALUES (@requestId, @level, @approverId, @action, @comment, @stage, @svc)
  `);

/**
 * Starts (or restarts) the workflow of ONE service: writes every step of
 * that service's Approval workflow into tbl_approval_log ('Pending', or
 * 'Skipped' when nobody is set up for that role) and opens the first one.
 */
async function startServiceWorkflow(pool, ctx, service) {
  const requestId = ctx.request_id;
  await cancelPendingSteps(pool, requestId, service);
  // New round: earlier Admin / HR approvals of these bookings no longer hold.
  await clearHrStep(pool, requestId, 'reset', await coveredServices(pool, ctx, service));
  await resetTravelOptions(pool, requestId, service);

  const { steps, rule } = await getStepsForTraveler(pool, ctx.traveler_id, service, 'Approval');
  const resolved = await resolveSteps(pool, ctx, steps);
  if (rule) {
    // Shown on the request's timeline / approval history.
    resolved.forEach((step) => {
      const note = `Special workflow: ${rule.name}`;
      step.comment = step.comment ? `${step.comment} (${note})` : note;
    });
  }
  for (const step of resolved) {
    // eslint-disable-next-line no-await-in-loop
    await insertLogRow(pool, requestId, service, { role: step.role, approverId: step.approverId, action: step.action, comment: step.comment });
  }
  await setTrack(pool, requestId, service, {
    track_status: 'Pending Manager', current_approval_level: null, approver_user_id: null, sent_back_comment: null, ...OPTIONS_RESET
  }, { touch: true });
  const next = await activateNextStep(pool, requestId, service, { rollup: false });
  return { ...next, steps };
}

/**
 * Called when a request is submitted (new, from Draft, or re-submitted
 * after "Needs More Info"). Every service of the request gets its own
 * workflow (database/scripts/047):
 *   - first submission: every service starts;
 *   - re-submission: the services that were sent back, and services added
 *     since, start again — approved / rejected / still running ones are
 *     left as they are;
 *   - `services`: restart exactly these (the requester resubmits one
 *     service that was sent back).
 * A service no longer on the request loses its workflow.
 *
 * @returns {Promise<{level: string|null, approverName: string|null, done: boolean, service: string|null,
 *   services: Array<object>, status: string|null}>}
 */
async function startApprovalWorkflow(pool, requestId, { services = null } = {}) {
  const ctx = await loadRequestContext(pool, requestId);
  if (!ctx) throw new Error(`Travel request ${requestId} not found.`);

  const all = servicesOfRequest(ctx);
  const existing = await loadTracks(pool, requestId);
  for (const t of existing) {
    if (all.includes(t.service_type)) continue;
    // eslint-disable-next-line no-await-in-loop
    await cancelPendingSteps(pool, requestId, t.service_type);
    // eslint-disable-next-line no-await-in-loop
    await deleteTrack(pool, requestId, t.service_type);
  }
  // Steps written before 047 (no service): never opened again.
  await pool.request().input('id', sql.Int, requestId).query(`
    DELETE FROM tbl_approval_log WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending' AND service_type IS NULL
  `);
  const tracks = existing.filter((t) => all.includes(t.service_type));
  const byService = new Map(tracks.map((t) => [t.service_type, t]));

  let restart;
  if (Array.isArray(services)) restart = all.filter((s) => services.includes(s));
  else restart = all.filter((s) => !byService.has(s) || byService.get(s).track_status === 'Needs More Info');
  if (restart.length === 0 && tracks.length === 0) restart = all;

  const results = [];
  for (const service of restart) {
    // eslint-disable-next-line no-await-in-loop
    results.push({ service, ...(await startServiceWorkflow(pool, ctx, service)) });
  }
  const summary = await rollupRequest(pool, requestId);
  const first = results.find((r) => !r.done) || results[0] || { done: true, level: null, approverName: null };
  return {
    ...first,
    service: first.service || null,
    services: results.map((r) => ({ service: r.service, done: r.done, level: r.level, approverName: r.approverName })),
    status: summary ? summary.status : null
  };
}

/**
 * Opens the oldest still-'Pending' step of ONE service's workflow, or —
 * when none is left — marks that service approved. The request is then
 * rolled up (rollupRequest): when every service is approved it is ready
 * (tickets released together).
 */
async function activateNextStep(pool, requestId, service = null, { rollup = true } = {}) {
  const ctx = await loadRequestContext(pool, requestId);
  const svc = service || mainServiceOf(ctx);
  const svcName = serviceLabel(svc);
  const pending = await pool.request().input('id', sql.Int, requestId).input('svc', sql.VarChar, svc).query(`
    SELECT TOP 1 log_id, approval_level, approver_user_id
    FROM tbl_approval_log
    WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending' AND service_type = @svc
    ORDER BY log_id ASC
  `);
  const step = pending.recordset[0];

  if (!step) {
    await setTrack(pool, requestId, svc, { track_status: 'Approved', current_approval_level: null, approver_user_id: null }, { touch: true });
    const summary = rollup ? await rollupRequest(pool, requestId) : null;
    if (summary && !summary.done) {
      await notifyTraveler(pool, ctx, `The ${svcName} part of your request #${requestId} is fully approved. Your tickets / booking details are shown once every service on the request is approved.`);
    }
    return { done: true, service: svc, requestDone: Boolean(summary && summary.done), booked: Boolean(summary && summary.booked), level: null, approverName: null };
  }

  const isHr = isHrRole(step.approval_level);
  await setTrack(pool, requestId, svc, {
    track_status: isHr ? 'Pending HR' : 'Pending Manager',
    current_approval_level: step.approval_level,
    approver_user_id: isHr ? null : step.approver_user_id
  }, { touch: true });
  if (rollup) await rollupRequest(pool, requestId);

  const label = roleLabel(step.approval_level);
  const teams = await coveredServices(pool, ctx, svc);
  if (step.approval_level === 'HROptions') {
    await notifyMappedHrAdmins(requestId, `Request #${requestId} (${svcName}) from ${ctx.requester_code} has reached Admin / HR — share ${svcName} options with the traveler (optional) and confirm the amount.`, teams);
    return { done: false, service: svc, level: step.approval_level, approverName: 'Admin / HR' };
  }
  if (isHr) {
    await notifyMappedHrAdmins(requestId, `Request #${requestId} (${svcName}) from ${ctx.requester_code} has reached Admin / HR — book the ${svcName} part (ticket / details + amount), then approve.`, teams);
    return { done: false, service: svc, level: step.approval_level, approverName: 'Admin / HR' };
  }
  const alert = await optionsPolicyAlert(pool, requestId, svc);
  await notify(step.approver_user_id, Number(requestId), `Request #${requestId} (${svcName}) from ${ctx.requester_code} is awaiting your approval (${label}).${alert ? ` ${alert}` : ''}`);
  return { done: false, service: svc, level: step.approval_level, approverName: await employeeName(pool, step.approver_user_id) };
}

/**
 * The request's status from its services' workflows:
 *   every service rejected               -> 'Rejected'
 *   every (not rejected) service approved -> 'Ticket Uploaded' (booked in the
 *        workflow: tickets released to the traveler now) or 'HR Approved'
 *   otherwise, while a service waits:
 *     on an approver  -> 'Pending Manager' (approver_user_id / level = that step)
 *     on Admin / HR   -> 'Pending HR'
 *     only sent-back services left -> 'Needs More Info' (requester edits / resubmits)
 * @returns {Promise<{status: string, done: boolean, booked?: boolean}|null>} null = no tracks
 */
async function rollupRequest(pool, requestId) {
  const tracks = await loadTracks(pool, requestId);
  if (!tracks.length) return null;
  const row = (await pool.request().input('id', sql.Int, requestId)
    .query('SELECT status, approver_user_id, current_approval_level FROM tbl_travel_requests WHERE request_id = @id')).recordset[0];
  if (!row) return null;
  const wasOpen = ['Draft', 'Pending Manager', 'Pending HR', 'Needs More Info', 'Rejected'].includes(row.status);
  const active = tracks.filter((t) => t.track_status !== 'Rejected');

  const write = (status, approverId, level, optionsStatus) => pool.request()
    .input('id', sql.Int, requestId)
    .input('status', sql.VarChar, status)
    .input('approverId', sql.Int, approverId)
    .input('level', sql.VarChar, level)
    .input('opt', sql.VarChar, optionsStatus)
    .query(`
      UPDATE tbl_travel_requests
      SET current_step_since = CASE WHEN status = @status AND ISNULL(approver_user_id, 0) = ISNULL(@approverId, 0)
                                         AND ISNULL(current_approval_level, '') = ISNULL(@level, '')
                                    THEN current_step_since ELSE GETUTCDATE() END,
          status = @status, approver_user_id = @approverId, current_approval_level = @level, options_status = @opt
      WHERE request_id = @id
    `);

  if (active.length === 0) {
    if (row.status !== 'Rejected') await write('Rejected', null, null, null);
    return { status: 'Rejected', done: false };
  }

  if (active.every((t) => t.track_status === 'Approved')) {
    if (!wasOpen) return { status: row.status, done: true, already: true };
    // Booked inside the workflow -> the trip is ready: tickets become visible
    // to the traveler now (all services together). Otherwise Admin / HR books
    // after approval, as before.
    const booked = await hasBookingInWorkflow(pool, requestId);
    const status = booked ? 'Ticket Uploaded' : 'HR Approved';
    await write(status, null, null, null);
    const ctx = await loadRequestContext(pool, requestId);
    if (booked) {
      await releaseBookedTickets(pool, requestId);
      await notifyTraveler(pool, ctx, `Your booking is confirmed — request #${requestId} is fully approved and your tickets / booking details are now available.`);
      await notifyMappedHrAdmins(requestId, `Request #${requestId} is fully approved — the bookings are now visible to the traveler.`);
    } else {
      await notifyTraveler(pool, ctx, `Your request #${requestId} is fully approved — Admin / HR will now book it.`);
      await notifyMappedHrAdmins(requestId, `Request #${requestId} is fully approved and ready for booking.`);
    }
    return { status, done: true, booked };
  }

  const manager = active.find((t) => t.track_status === 'Pending Manager');
  const hr = active.find((t) => t.track_status === 'Pending HR');
  const shared = active.some((t) => t.track_status === 'Pending HR' && t.current_approval_level === 'HROptions' && t.options_status === 'Shared');
  let status = row.status;
  let approverId = null;
  let level = null;
  if (manager) {
    status = 'Pending Manager';
    approverId = manager.approver_user_id;
    level = manager.current_approval_level;
  } else if (hr) {
    status = 'Pending HR';
    level = hr.current_approval_level;
  } else if (active.some((t) => t.track_status === 'Needs More Info')) {
    status = 'Needs More Info';
  }
  await write(status, approverId, level, shared ? 'Shared' : null);
  return { status, done: false };
}

/**
 * A decision on the open step of ONE service's workflow:
 *   Approved      -> that service's next step (or that service is approved)
 *   Rejected      -> only that service stops (the request is Rejected only
 *                    when every service is)
 *   NeedsMoreInfo -> only that service waits for the requester, who replies
 *                    and resubmits it (resubmitService)
 * Record the step's own decision (resolveStageOrInsert) BEFORE calling.
 * @returns {Promise<{status: string, trackStatus: string, next: object|null}>}
 */
async function applyServiceDecision(pool, requestId, service, action, comment = null) {
  const ctx = await loadRequestContext(pool, requestId);
  const svc = service || mainServiceOf(ctx);
  if (action === 'Approved') {
    const next = await activateNextStep(pool, requestId, svc);
    const row = (await pool.request().input('id', sql.Int, requestId).query('SELECT status FROM tbl_travel_requests WHERE request_id = @id')).recordset[0];
    return { status: row.status, trackStatus: next.done ? 'Approved' : (isHrRole(next.level) ? 'Pending HR' : 'Pending Manager'), next };
  }
  await cancelPendingSteps(pool, requestId, svc);
  // Rejected: an above-policy booking of this service is rejected with it.
  // Sent back: Admin / HR approves these bookings again after re-submission.
  await clearHrStep(pool, requestId, action === 'Rejected' ? 'reject' : 'reset', await coveredServices(pool, ctx, svc));
  const trackStatus = action === 'NeedsMoreInfo' ? 'Needs More Info' : 'Rejected';
  await setTrack(pool, requestId, svc, {
    track_status: trackStatus,
    current_approval_level: null,
    approver_user_id: null,
    sent_back_comment: action === 'NeedsMoreInfo' ? String(comment || '').slice(0, 1000) : null
  }, { touch: true });
  const summary = await rollupRequest(pool, requestId);
  return { status: summary ? summary.status : trackStatus, trackStatus, next: null, requestDone: Boolean(summary && summary.done) };
}

/** The service whose workflow step `userId` acts on now ('Pending Manager' tracks), or null. */
async function pendingServicesFor(pool, requestId, userId, { any = false } = {}) {
  const tracks = await loadTracks(pool, requestId);
  return tracks.filter((t) => t.track_status === 'Pending Manager' && (any || t.approver_user_id === userId));
}

// ---------------------------------------------------------------------------
// Admin / HR Travel Options step (HROptions) -> policy check
// ---------------------------------------------------------------------------

const inr = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** One-line policy alert for approvers ("ABOVE POLICY ..."), or null when within policy / not checked. */
async function optionsPolicyAlert(pool, requestId, service) {
  const r = service ? await loadTrack(pool, requestId, service) : null;
  if (!r) return null;
  const what = serviceLabel(service);
  if (r.options_not_eligible) return `POLICY ALERT (${what}): the traveler is NOT ELIGIBLE for this travel mode as per policy (amount ${inr(r.options_amount)}) — kindly approve only if justified.`;
  if (r.options_deviation) return `POLICY ALERT (${what}): amount ${inr(r.options_amount)} is ABOVE the traveler's policy max of ${inr(r.options_policy_cap)} — kindly approve.`;
  return null;
}

/**
 * The Admin / HR Travel Options step of one service was completed with an
 * amount ABOVE policy (or a not-eligible grade): that service's Deviation
 * steps are inserted right after it, before its remaining Approval steps.
 * A deviation approver who already has a later step of this service's
 * workflow is not added twice — they see the policy alert at their own step.
 * Call BEFORE activateNextStep.
 * @returns {Promise<string[]>} labels of the inserted deviation approvers
 */
async function applyOptionsDeviation(pool, requestId, service) {
  const ctx = await loadRequestContext(pool, requestId);
  const svc = service || mainServiceOf(ctx);
  const { steps } = await getStepsForTraveler(pool, ctx.traveler_id, svc, 'Deviation');
  const resolved = await resolveSteps(pool, ctx, steps.filter((t) => !isHrRole(parseStep(t).role)));

  const tx = new sql.Transaction(pool);
  await tx.begin();
  const labels = [];
  try {
    const rest = (await new sql.Request(tx).input('id', sql.Int, requestId).input('svc', sql.VarChar, svc).query(`
      SELECT log_id, approval_level, approver_user_id, comment, workflow_stage
      FROM tbl_approval_log WITH (UPDLOCK, HOLDLOCK)
      WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending' AND service_type = @svc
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
      .input('svc', sql.VarChar, svc)
      .query(`INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment, workflow_stage, service_type)
              VALUES (@id, @level, @approver, @action, @comment, @stage, @svc)`);

    await new sql.Request(tx).input('id', sql.Int, requestId).input('svc', sql.VarChar, svc)
      .query("DELETE FROM tbl_approval_log WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending' AND service_type = @svc");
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

/** Deviation steps of the given services' workflows, without repeats. */
async function deviationTokens(pool, ctx, serviceTypes) {
  const lists = [];
  for (const type of [...new Set(serviceTypes.filter(Boolean))]) {
    // eslint-disable-next-line no-await-in-loop
    lists.push((await getStepsForTraveler(pool, ctx.traveler_id, type, 'Deviation')).steps);
  }
  return [...new Set(lists.flat())];
}

/**
 * Replaces the not-yet-reached steps of ONE service's workflow with that
 * service's Deviation workflow (`overServices`: the services booked above
 * policy — normally just this one; a request from before 047 may have its
 * hotel / car covered by the main service). Admin / HR steps are left out
 * — they just booked and approved. A role nobody is set up for is
 * 'Skipped'; when nobody at all can act, the Main Admin decides.
 * Call BEFORE activateNextStep.
 * @returns {Promise<string[]>} labels of the deviation approvers, in order
 */
async function applyDeviationRouting(pool, requestId, service, overServices = null) {
  const ctx = await loadRequestContext(pool, requestId);
  const svc = service || mainServiceOf(ctx);
  await cancelPendingSteps(pool, requestId, svc);
  const steps = await deviationTokens(pool, ctx, overServices && overServices.length ? overServices : [svc]);
  const labels = [];

  const resolved = await resolveSteps(pool, ctx, steps.filter((token) => !isHrRole(parseStep(token).role)));
  for (const step of resolved) {
    // eslint-disable-next-line no-await-in-loop
    await insertLogRow(pool, requestId, svc, { role: step.role, approverId: step.approverId, action: step.action, comment: step.comment, stage: 'Deviation' });
    if (step.action === 'Pending') labels.push(stepLabel(step));
  }

  if (labels.length === 0) {
    const admin = (await pool.request().query(
      "SELECT TOP 1 id FROM tbl_employees WHERE role = 'MainAdmin' AND is_active = 1 ORDER BY id"
    )).recordset[0];
    if (admin) {
      await insertLogRow(pool, requestId, svc, { role: 'MainAdmin', approverId: admin.id, action: 'Pending', stage: 'Deviation' });
      labels.push(roleLabel('MainAdmin'));
    }
  }
  return labels;
}

// ---------------------------------------------------------------------------
// Policy deviation on a booking amount (quotation)
// ---------------------------------------------------------------------------

/** Deviation steps (of `serviceType`'s workflow) that actually have someone to act, in order. */
async function resolvedDeviationSteps(pool, ctx, serviceType) {
  const steps = await deviationTokens(pool, ctx, [serviceType || mainServiceOf(ctx)]);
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

/** Service type of the quotation / ticket (its own service's Deviation workflow decides). */
async function serviceOfTarget(pool, ctx, target) {
  const { table, key } = DEVIATION_TARGETS[target.kind];
  try {
    const r = await pool.request().input('id', sql.Int, target.id)
      .query(`SELECT service_type FROM ${table} WHERE ${key} = @id`);
    const service = r.recordset[0]?.service_type;
    return service ? toServiceType(ctx, service) : mainServiceOf(ctx);
  } catch (error) {
    if (error.number === 207) return mainServiceOf(ctx);
    throw error;
  }
}

/**
 * A quotation / ticket above the policy limit: opens deviation step 1 of
 * its service's Deviation workflow. When no one in it is set up for this
 * traveler, the Main Admin decides.
 * @returns {Promise<{level: string, label: string}>}
 */
async function startDeviation(pool, requestId, target, message) {
  const ctx = await loadRequestContext(pool, requestId);
  const steps = await resolvedDeviationSteps(pool, ctx, await serviceOfTarget(pool, ctx, target));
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
  const steps = await resolvedDeviationSteps(pool, ctx, await serviceOfTarget(pool, ctx, target));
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

/**
 * Who will approve this booking, step by step — one route PER SERVICE
 * (database/scripts/047): the main mode, Hotel when `hotelRequired`, Car
 * when `carRequired`. `approval` / `deviation` (top level) are the main
 * service's; `services` lists every service's own route.
 */
async function previewWorkflow(pool, {
  requestType, travelerUserId, requesterUserId = null, bookingFor, memberEmployeeIds = [], selectedBusinessHeadId = null,
  hotelRequired = false, carRequired = false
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
    traveler_id: travelerUserId || null,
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

  const describe = (s) => {
    if (isHrRole(s.role)) return { role: s.role, label: roleLabel(s.role), approverName: 'Admin / HR (as per mapping)' };
    const skipped = s.action === 'Skipped';
    return {
      role: s.role,
      label: roleLabel(s.role),
      approverName: s.approverName,
      skipped: skipped && !s.approverId,
      duplicate: skipped && Boolean(s.approverId),
      autoApproved: s.action === 'Approved',
      note: s.comment
    };
  };

  // A Hotel request has only its hotel(s): the Hotel workflow.
  const type = REQUEST_TYPES.includes(requestType) ? requestType : 'Car';
  const types = [type];
  if (hotelRequired && !types.includes('Hotel')) types.push('Hotel');
  if (carRequired && !types.includes('Car') && type !== 'Hotel') types.push('Car');

  const services = [];
  for (const serviceType of types) {
    /* eslint-disable no-await-in-loop */
    const approvalSteps = await getStepsForTraveler(pool, travelerUserId, serviceType, 'Approval');
    const deviationSteps = await getStepsForTraveler(pool, travelerUserId, serviceType, 'Deviation');
    services.push({
      serviceType,
      label: serviceLabel(serviceType),
      approval: (await resolveSteps(pool, ctx, approvalSteps.steps)).map(describe),
      deviation: (await resolveSteps(pool, ctx, deviationSteps.steps)).map(describe),
      specialWorkflow: approvalSteps.rule?.name || deviationSteps.rule?.name || null
    });
    /* eslint-enable no-await-in-loop */
  }
  const main = services[0];
  return {
    requestType: type,
    approval: main.approval,
    deviation: main.deviation,
    services,
    groupNote,
    businessHeadTravelling,
    businessHeadPicked,
    // Name of the Special workflow used (null = normal workflow).
    specialWorkflow: services.map((s) => s.specialWorkflow).find(Boolean) || null
  };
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
 * Admin / HR wants the Business Head's OK before booking one service. The
 * open Admin / HR step of that service's workflow becomes a Business Head
 * step (workflow_stage 'HRReferral'), and the Admin / HR step comes again
 * right after it, followed by the rest of that workflow in its original
 * order. Business Head approves -> back to Admin / HR to book; rejects ->
 * that service stops.
 * @returns {Promise<{error?: string, approverName?: string}>}
 */
async function referHrStepToBusinessHead(pool, requestId, { service, hrUserId, hrName, comment }) {
  const note = `Sent by Admin / HR${hrName ? ` (${hrName})` : ''} for approval before booking: ${comment}`;
  const result = await referStepToBusinessHead(pool, requestId, {
    service, fromLevel: 'HRAdmin', byUserId: hrUserId, note, stage: 'HRReferral', notOpenError: 'This service is not at the Admin / HR step.'
  });
  return result.error ? result : { ...result, hrUserId };
}

/**
 * Escalation by the approver of the open step (Reporting Manager /
 * Specific Approver) of one service's workflow: it goes to the Business
 * Head and EVERY later step of that workflow waits (workflow_stage
 * 'Escalation'). The Business Head can only Approve the escalation (back
 * to the escalating step, then the rest in its order) or Reject it.
 */
async function escalateStepToBusinessHead(pool, requestId, { service, fromLevel, byUserId, byName, comment }) {
  const note = `Escalated by ${roleLabel(fromLevel)}${byName ? ` (${byName})` : ''}: ${comment}`;
  return referStepToBusinessHead(pool, requestId, {
    service, fromLevel, byUserId, note, stage: 'Escalation', notOpenError: 'This request is not at your approval step.'
  });
}

/**
 * The open step (`fromLevel`) of `service`'s workflow becomes a Business
 * Head step (`stage`); the same step comes again right after it, followed
 * by the rest of that workflow in its original order.
 */
async function referStepToBusinessHead(pool, requestId, { service, fromLevel, byUserId, note: noteText, stage, notOpenError }) {
  const bh = await businessHeadForRequest(pool, requestId);
  if (bh.error) return { error: bh.error };
  if (bh.id === byUserId) return { error: 'You are the Business Head of this traveler — approve or reject the request yourself.' };

  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const rows = (await new sql.Request(tx).input('id', sql.Int, requestId).input('svc', sql.VarChar, service).query(`
      SELECT log_id, approval_level, approver_user_id, comment, workflow_stage
      FROM tbl_approval_log WITH (UPDLOCK, HOLDLOCK)
      WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending' AND service_type = @svc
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
    // Re-insert so the order stays: Business Head -> the same step -> the rest.
    if (rest.length) {
      await new sql.Request(tx).input('id', sql.Int, requestId).input('svc', sql.VarChar, service)
        .query(`DELETE FROM tbl_approval_log WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending'
                AND service_type = @svc AND log_id > ${Number(hrRow.log_id)}`);
    }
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
        .input('svc', sql.VarChar, service)
        .query(`INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment, workflow_stage, service_type)
                VALUES (@id, @level, @approver, 'Pending', @comment, @stage, @svc)`);
    }
    await tx.commit();
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }

  const next = await activateNextStep(pool, requestId, service);
  return { approverName: next.approverName || bh.name };
}

/** Workflow stage of the open step of `service`'s workflow ('HRReferral' / 'Escalation' = sent to the Business Head), or null. */
async function openStepStage(pool, requestId, service) {
  const r = await pool.request().input('id', sql.Int, requestId).input('svc', sql.VarChar, service).query(`
    SELECT TOP 1 workflow_stage FROM tbl_approval_log
    WHERE request_id = @id AND claim_id IS NULL AND action = 'Pending' AND service_type = @svc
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
  rollupRequest,
  applyServiceDecision,
  pendingServicesFor,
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
