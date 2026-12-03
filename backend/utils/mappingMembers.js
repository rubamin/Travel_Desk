const { sql, connectDB } = require('../config/db');

/**
 * Responsible Persons + CC users of an Admin / HR mapping row
 * (database/scripts/044_mapping_multi_responsible_cc_group.sql).
 *
 *  - tbl_hr_mapping_users: every Responsible Person of a mapping, one or
 *    more is_primary (046 drops the "one primary" index).
 *    tbl_hr_admin_service_mapping.user_id is kept = the FIRST primary, so
 *    code that reads m.user_id keeps working.
 *  - tbl_hr_mapping_cc: CC users (get the in-app notification + are CC'd
 *    on the e-mail; can view, never act).
 *
 * Until 044 has been run everything here falls back to "one person per
 * mapping, no CC" (the tables are simply treated as empty).
 */

const GROUP_MAPPING_TYPE = 'Group';
const missingObject = (error) => error && (error.number === 208 || error.number === 207);

// "Ready" is cached for the process; "not ready" is re-checked at most
// once a minute, so running 044 needs no restart.
let peopleReady = false;
let lastCheckAt = 0;
let checking = null;
const RECHECK_MS = 60 * 1000;

async function mappingPeopleReady(pool) {
  if (peopleReady) return true;
  if (Date.now() - lastCheckAt < RECHECK_MS) return false;
  if (!checking) {
    checking = (async () => {
      try {
        const p = pool || await connectDB();
        const result = await p.request().query(`
          SELECT CASE WHEN OBJECT_ID('tbl_hr_mapping_users', 'U') IS NOT NULL
                       AND OBJECT_ID('tbl_hr_mapping_cc', 'U') IS NOT NULL THEN 1 ELSE 0 END AS ok
        `);
        peopleReady = result.recordset[0].ok === 1;
      } catch (error) {
        peopleReady = false;
      } finally {
        lastCheckAt = Date.now();
        checking = null;
      }
      return peopleReady;
    })();
  }
  return checking;
}

/** Last known state, without waiting (starts a background re-check when due). */
function mappingPeopleReadyCached() {
  if (!peopleReady && Date.now() - lastCheckAt >= RECHECK_MS) {
    mappingPeopleReady().catch(() => {});
  }
  return peopleReady;
}

const MIGRATION_MESSAGE = 'Run database/scripts/044_mapping_multi_responsible_cc_group.sql first (more than one Responsible Person, CC users and Group Booking).';

function inList(request, ids, prefix) {
  return ids.map((id, i) => {
    request.input(`${prefix}${i}`, sql.Int, id);
    return `@${prefix}${i}`;
  }).join(', ');
}

/**
 * People of the given mapping rows, by mapping_id:
 *   { users: [{ user_id, is_primary, employee_name, employee_code, official_email, is_active }],
 *     cc:    [{ user_id, employee_name, employee_code, official_email, is_active }] }
 * users are primary first, then by name. Empty lists before 044.
 */
async function loadMappingPeople(pool, mappingIds) {
  const ids = [...new Set((mappingIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const map = new Map(ids.map((id) => [id, { users: [], cc: [] }]));
  if (ids.length === 0 || !(await mappingPeopleReady(pool))) return map;

  try {
    // Chunk to stay well under the 2100-parameter limit.
    for (let start = 0; start < ids.length; start += 1000) {
      const chunk = ids.slice(start, start + 1000);
      const usersReq = pool.request();
      const usersIn = inList(usersReq, chunk, 'm');
      // eslint-disable-next-line no-await-in-loop
      const users = (await usersReq.query(`
        SELECT u.mapping_id, u.user_id, u.is_primary,
               e.employee_name, e.employee_code, e.official_email, e.role, e.is_active
        FROM tbl_hr_mapping_users u
        INNER JOIN tbl_employees e ON e.id = u.user_id
        WHERE u.mapping_id IN (${usersIn})
        ORDER BY u.mapping_id, u.is_primary DESC, e.employee_name
      `)).recordset;
      users.forEach((r) => map.get(r.mapping_id)?.users.push({
        user_id: r.user_id,
        is_primary: Boolean(r.is_primary),
        employee_name: r.employee_name,
        employee_code: r.employee_code,
        official_email: r.official_email,
        role: r.role,
        is_active: Boolean(r.is_active)
      }));

      const ccReq = pool.request();
      const ccIn = inList(ccReq, chunk, 'm');
      // eslint-disable-next-line no-await-in-loop
      const cc = (await ccReq.query(`
        SELECT c.mapping_id, c.user_id, e.employee_name, e.employee_code, e.official_email, e.is_active
        FROM tbl_hr_mapping_cc c
        INNER JOIN tbl_employees e ON e.id = c.user_id
        WHERE c.mapping_id IN (${ccIn})
        ORDER BY c.mapping_id, e.employee_name
      `)).recordset;
      cc.forEach((r) => map.get(r.mapping_id)?.cc.push({
        user_id: r.user_id,
        employee_name: r.employee_name,
        employee_code: r.employee_code,
        official_email: r.official_email,
        is_active: Boolean(r.is_active)
      }));
    }
  } catch (error) {
    if (!missingObject(error)) throw error;
  }
  return map;
}

/**
 * Replaces the Responsible Persons + CC users of one mapping row (inside
 * the caller's transaction). `primaryIds` (or the old single `primaryId`)
 * are inserted with is_primary = 1 — the first must equal the row's
 * user_id; `otherIds` with is_primary = 0. No-op before 044.
 */
async function saveMappingPeople(transaction, mappingId, { primaryIds, primaryId, otherIds = [], ccIds = [] }) {
  const run = (query, inputs = {}) => {
    const r = new sql.Request(transaction);
    r.input('mappingId', sql.Int, mappingId);
    Object.entries(inputs).forEach(([name, value]) => r.input(name, sql.Int, value));
    return r.query(query);
  };
  const primaries = [...new Set((Array.isArray(primaryIds) && primaryIds.length ? primaryIds : [primaryId]).map(Number))]
    .filter(Boolean);
  const others = [...new Set(otherIds.map(Number))].filter((id) => id && !primaries.includes(id));
  const ccs = [...new Set(ccIds.map(Number))].filter((id) => id && !primaries.includes(id) && !others.includes(id));

  await run('DELETE FROM tbl_hr_mapping_users WHERE mapping_id = @mappingId');
  for (const id of primaries) {
    // eslint-disable-next-line no-await-in-loop
    await run('INSERT INTO tbl_hr_mapping_users (mapping_id, user_id, is_primary) VALUES (@mappingId, @userId, 1)', { userId: id });
  }
  for (const id of others) {
    // eslint-disable-next-line no-await-in-loop
    await run('INSERT INTO tbl_hr_mapping_users (mapping_id, user_id, is_primary) VALUES (@mappingId, @userId, 0)', { userId: id });
  }
  await run('DELETE FROM tbl_hr_mapping_cc WHERE mapping_id = @mappingId');
  for (const id of ccs) {
    // eslint-disable-next-line no-await-in-loop
    await run('INSERT INTO tbl_hr_mapping_cc (mapping_id, user_id) VALUES (@mappingId, @userId)', { userId: id });
  }
}

module.exports = {
  GROUP_MAPPING_TYPE,
  MIGRATION_MESSAGE,
  mappingPeopleReady,
  mappingPeopleReadyCached,
  loadMappingPeople,
  saveMappingPeople
};
