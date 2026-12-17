// ==========================================================
// Main Admin > Data Tools: per module (Travel requests, Employees,
// Vendors, ...) copy the data to a backup, clear it ("move to backup &
// clear" / "delete all"), restore it from the backup, and optionally
// start the IDs from 1 again. Meant for testing / data checks.
//
// Safety rules:
//   * Main Admin accounts are never deleted (Employees module).
//   * Everything for one action runs in ONE transaction: it either
//     fully happens or nothing changes.
//   * The delete order comes from the database's own foreign keys
//     (sys.foreign_keys), so child rows always go first.
//   * Rows in OTHER modules that point at the data being cleared:
//       optional link (NULL allowed) -> the link is cleared (row kept);
//       required link with rows      -> nothing is deleted and the
//                                       message says which module to
//                                       clear first.
//   * Backup = a copy of every table of the module into zz_bak_<table>
//     (same database), one backup per module; taking a new backup
//     replaces the old one. Restore replaces the module's current data
//     with the backup.
//   * Uploaded files on disk (tickets, attachments) are never touched.
//   * One table of a module can also be emptied on its own (clearTable):
//     the module's tables that MUST point at it are emptied with it,
//     optional links are cleared, and the module backup is not touched.
// ==========================================================
const { sql, connectDB } = require('../config/db');

const BACKUP_PREFIX = 'zz_bak_';
const BACKUP_INFO_TABLE = 'zz_bak_info';
const KEEP_MAIN_ADMINS = "role <> 'MainAdmin'";

// Order inside a module does not matter (it is worked out from the FKs).
const MODULES = [
  {
    key: 'requests',
    name: 'Travel requests & bookings',
    description: 'Travel requests, journeys, hotels, cars, group members, attachments, approvals, quotations, tickets, visa documents (and expense claims / settlements).',
    tables: ['tbl_travel_requests', 'tbl_travel_request_journey', 'tbl_travel_request_hotel', 'tbl_travel_request_cars',
      'tbl_travel_request_members', 'tbl_attachments', 'tbl_approval_log', 'tbl_quotations', 'tbl_tickets',
      'tbl_hr_service_approvals', 'tbl_request_service_tracks', 'tbl_visa_document_requests', 'tbl_expense_claims', 'tbl_expense_claim_items',
      'tbl_expense_claim_bills', 'tbl_settlements']
  },
  {
    key: 'notifications',
    name: 'Notifications',
    description: 'In-app / e-mail notification history and browser push subscriptions.',
    tables: ['tbl_notifications', 'tbl_push_subscriptions']
  },
  {
    key: 'audit',
    name: 'Audit log',
    description: 'History of who did what (logins, approvals, changes).',
    tables: ['tbl_audit_log']
  },
  {
    key: 'employees',
    name: 'Employees',
    description: 'Employee Master with password history, reset codes, saved documents and leave. Main Admin accounts are always KEPT.',
    tables: ['tbl_employees', 'tbl_password_history', 'tbl_password_otps', 'tbl_employee_saved_documents', 'tbl_user_leaves'],
    filters: { tbl_employees: KEEP_MAIN_ADMINS }
  },
  { key: 'vendors', name: 'Vendors', description: 'Vendor Master.', tables: ['tbl_vendors'] },
  { key: 'org', name: 'Org Master', description: 'Profit centers / organisation master.', tables: ['tbl_organization'] },
  {
    key: 'mapping',
    name: 'Admin / HR mapping',
    description: 'Admin / HR (and Finance) service mapping, its responsible persons / CC users, and alternates.',
    tables: ['tbl_hr_admin_service_mapping', 'tbl_hr_mapping_users', 'tbl_hr_mapping_cc', 'tbl_mapping_delegation']
  },
  {
    key: 'policies',
    name: 'Policies',
    description: 'Travel Policy, Hotel Budget Policy and grade mapping.',
    tables: ['tbl_travel_policy', 'tbl_hotel_budget_policy', 'tbl_grade_policy_mapping']
  },
  {
    key: 'workflows',
    name: 'Approval workflows',
    description: 'Normal and special approval workflows (back to the built-in default when cleared).',
    tables: ['tbl_approval_workflow', 'tbl_approval_workflow_rule', 'tbl_approval_workflow_rule_step']
  },
  {
    key: 'emailTemplates',
    name: 'Email templates',
    description: 'Edited e-mail text, logo / header / footer and stopped e-mails (back to the built-in text when cleared).',
    tables: ['tbl_email_templates', 'tbl_email_layout', 'tbl_email_template_status']
  }
];

const MODULE_BY_KEY = new Map(MODULES.map((m) => [m.key, m]));
const moduleOfTable = (table) => MODULES.find((m) => m.tables.includes(table)) || null;

/** Thrown for problems the Main Admin must fix first (HTTP 409). */
class DataToolError extends Error {}

const q = (name) => `[${String(name).replace(/]/g, ']]')}]`;

function requireModule(key) {
  const mod = MODULE_BY_KEY.get(key);
  if (!mod) throw new DataToolError('Unknown module.');
  return mod;
}

// ---------------------------------------------------------------- metadata

async function loadMeta(runner) {
  const [tables, fks, pks, idents, cols] = await Promise.all([
    runner.request().query("SELECT name FROM sys.tables WHERE is_ms_shipped = 0"),
    runner.request().query(`
      SELECT fk.name AS fk_name, tp.name AS child_table, cp.name AS child_column, cp.is_nullable,
             tr.name AS parent_table, cr.name AS parent_column
      FROM sys.foreign_keys fk
      JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
      JOIN sys.tables tp ON tp.object_id = fkc.parent_object_id
      JOIN sys.columns cp ON cp.object_id = fkc.parent_object_id AND cp.column_id = fkc.parent_column_id
      JOIN sys.tables tr ON tr.object_id = fkc.referenced_object_id
      JOIN sys.columns cr ON cr.object_id = fkc.referenced_object_id AND cr.column_id = fkc.referenced_column_id
    `),
    runner.request().query(`
      SELECT t.name AS table_name, c.name AS column_name
      FROM sys.indexes i
      JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
      JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
      JOIN sys.tables t ON t.object_id = i.object_id
      WHERE i.is_primary_key = 1
    `),
    runner.request().query(`
      SELECT t.name AS table_name, ic.name AS column_name, CONVERT(BIGINT, ic.last_value) AS last_value
      FROM sys.identity_columns ic JOIN sys.tables t ON t.object_id = ic.object_id
    `),
    runner.request().query(`
      SELECT t.name AS table_name, c.name AS column_name, c.is_computed, ty.name AS type_name
      FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id
      JOIN sys.types ty ON ty.user_type_id = c.user_type_id
      ORDER BY c.column_id
    `)
  ]);
  const existing = new Set(tables.recordset.map((r) => r.name));
  const pkOf = {};
  pks.recordset.forEach((r) => { (pkOf[r.table_name] = pkOf[r.table_name] || []).push(r.column_name); });
  const identityOf = {};
  idents.recordset.forEach((r) => { identityOf[r.table_name] = { column: r.column_name, lastValue: r.last_value }; });
  const columnsOf = {};
  cols.recordset.forEach((r) => {
    if (r.is_computed || r.type_name === 'timestamp') return;
    (columnsOf[r.table_name] = columnsOf[r.table_name] || []).push(r.column_name);
  });
  return { existing, fks: fks.recordset, pkOf, identityOf, columnsOf };
}

/** The module's tables that exist in this database. */
const presentTables = (mod, meta) => mod.tables.filter((t) => meta.existing.has(t));

/**
 * Tables in delete order (children first) using the FKs between them.
 * Self references are ignored for ordering.
 */
function deleteOrder(tables, meta) {
  const set = new Set(tables);
  const remaining = new Set(tables);
  const order = [];
  while (remaining.size > 0) {
    // A table can go when no other remaining table references it.
    const ready = [...remaining].filter((t) => !meta.fks.some((fk) => fk.parent_table === t
      && fk.child_table !== t && remaining.has(fk.child_table) && set.has(fk.child_table)));
    if (ready.length === 0) { order.push(...remaining); break; } // cycle: let the DB decide
    ready.forEach((t) => { order.push(t); remaining.delete(t); });
  }
  return order;
}

/**
 * Which rows of `table` a clear deletes:
 *   { all: true }   - every row
 *   { where: sql }  - only these rows
 *   { none: true }  - none
 * Only the Employees module is filtered (Main Admins stay). Its own child
 * tables lose the rows that MUST point at a deleted employee; a child
 * table with only optional links to employees keeps its rows (the links
 * are cleared instead).
 */
function deleteSpec(mod, table, meta) {
  if (!mod.filters) return { all: true };
  if (mod.filters[table]) return { where: mod.filters[table] };
  const links = meta.fks.filter((fk) => fk.child_table === table && fk.parent_table !== table && mod.filters[fk.parent_table]);
  if (links.length === 0) return { all: true };
  const required = links.filter((fk) => !fk.is_nullable);
  if (required.length === 0) return { none: true };
  return {
    where: required
      .map((fk) => `${q(fk.child_column)} IN (SELECT ${q(fk.parent_column)} FROM ${q(fk.parent_table)} WHERE ${mod.filters[fk.parent_table]})`)
      .join(' OR ')
  };
}

/** Sub-select of `column` for the rows of `table` a clear deletes (null = none). */
function goingRowsSql(mod, table, meta, column) {
  const spec = deleteSpec(mod, table, meta);
  if (spec.none) return null;
  return `SELECT ${q(column)} FROM ${q(table)}${spec.where ? ` WHERE ${spec.where}` : ''}`;
}

// ---------------------------------------------------------------- one table

/**
 * `table` plus the module's tables whose rows MUST point at it (required
 * links, followed down), in the module's order.
 */
function withDependents(table, tables, meta) {
  const set = new Set([table]);
  let grew = true;
  while (grew) {
    grew = false;
    meta.fks.forEach((fk) => {
      if (set.has(fk.parent_table) && !fk.is_nullable && tables.includes(fk.child_table) && !set.has(fk.child_table)) {
        set.add(fk.child_table);
        grew = true;
      }
    });
  }
  return tables.filter((t) => set.has(t));
}

/** The module cut down to some of its tables (its filters only where they apply). */
function subModule(mod, tables) {
  const filters = mod.filters
    ? Object.fromEntries(Object.entries(mod.filters).filter(([t]) => tables.includes(t)))
    : {};
  return { ...mod, tables, filters: Object.keys(filters).length ? filters : undefined };
}

// ---------------------------------------------------------------- clear

/**
 * Plans the links into rows that will be deleted:
 *   setNull  - optional links (outside the module, or optional links of a
 *              filtered module's own tables) -> UPDATE ... SET col = NULL
 *   blockers - required links from other modules with rows -> stop
 */
async function planReferences(runner, mod, tables, meta) {
  const tableSet = new Set(tables);
  const setNull = [];
  const blockers = [];
  for (const fk of meta.fks) {
    if (!tableSet.has(fk.parent_table)) continue;
    const going = goingRowsSql(mod, fk.parent_table, meta, fk.parent_column);
    if (!going) continue;
    const childInModule = tableSet.has(fk.child_table);
    const selfRef = fk.child_table === fk.parent_table;
    const childSpec = childInModule ? deleteSpec(mod, fk.child_table, meta) : null;
    // The referencing rows are deleted too (whole table, or the same
    // filter): the delete order takes care of it.
    if (childInModule && childSpec.all) continue;
    if (selfRef && !mod.filters) continue;
    if (childInModule && !selfRef && !fk.is_nullable) continue; // deleted by deleteSpec
    const where = `${q(fk.child_column)} IN (${going})`;
    if (fk.is_nullable) {
      setNull.push({ table: fk.child_table, column: fk.child_column, where });
    } else if (!childInModule || selfRef) {
      // eslint-disable-next-line no-await-in-loop
      const count = (await runner.request().query(`SELECT COUNT(*) AS n FROM ${q(fk.child_table)} WHERE ${where}`)).recordset[0].n;
      if (count > 0) {
        const other = moduleOfTable(fk.child_table);
        blockers.push({ table: fk.child_table, rows: count, module: other ? other.name : fk.child_table });
      }
    }
  }
  return { setNull, blockers };
}

async function rowCounts(runner, tables) {
  const counts = {};
  for (const t of tables) {
    // eslint-disable-next-line no-await-in-loop
    counts[t] = (await runner.request().query(`SELECT COUNT(*) AS n FROM ${q(t)}`)).recordset[0].n;
  }
  return counts;
}

/** Next ID starts at 1 (or after the rows that stay, e.g. Main Admins). */
async function resetIdentities(tx, tables, meta) {
  for (const t of tables) {
    const ident = meta.identityOf[t];
    if (!ident) continue;
    // eslint-disable-next-line no-await-in-loop
    const max = (await new sql.Request(tx).query(`SELECT ISNULL(MAX(${q(ident.column)}), 0) AS m FROM ${q(t)}`)).recordset[0].m;
    // A table that never had a row already starts at its seed (1).
    if (ident.lastValue === null && max === 0) continue;
    // eslint-disable-next-line no-await-in-loop
    await new sql.Request(tx).query(`DBCC CHECKIDENT ('${t.replace(/'/g, "''")}', RESEED, ${Number(max)}) WITH NO_INFOMSGS`);
  }
}

async function clearInTx(tx, mod, tables, meta) {
  const plan = await planReferences(tx, mod, tables, meta);
  if (plan.blockers.length > 0) {
    const modules = [...new Set(plan.blockers.map((b) => b.module))];
    throw new DataToolError(`Nothing was deleted: ${modules.join(', ')} still use this data `
      + `(${plan.blockers.map((b) => `${b.table}: ${b.rows} row(s)`).join('; ')}). Clear ${modules.join(', ')} first.`);
  }
  for (const s of plan.setNull) {
    // eslint-disable-next-line no-await-in-loop
    await new sql.Request(tx).query(`UPDATE ${q(s.table)} SET ${q(s.column)} = NULL WHERE ${s.where}`);
  }
  const deleted = {};
  for (const t of deleteOrder(tables, meta)) {
    const spec = deleteSpec(mod, t, meta);
    if (spec.none) { deleted[t] = 0; continue; }
    // eslint-disable-next-line no-await-in-loop
    const result = await new sql.Request(tx).query(`DELETE FROM ${q(t)}${spec.where ? ` WHERE ${spec.where}` : ''}`);
    deleted[t] = result.rowsAffected[0] || 0;
  }
  return { deleted, unlinked: plan.setNull.map((s) => `${s.table}.${s.column}`) };
}

// ---------------------------------------------------------------- backup

async function ensureBackupInfo(runner) {
  await runner.request().query(`
    IF OBJECT_ID('${BACKUP_INFO_TABLE}', 'U') IS NULL
      CREATE TABLE ${BACKUP_INFO_TABLE} (
        module_key VARCHAR(40) NOT NULL,
        table_name VARCHAR(128) NOT NULL,
        row_count INT NOT NULL,
        created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
        created_by INT NULL,
        CONSTRAINT PK_zz_bak_info PRIMARY KEY (module_key, table_name)
      );
  `);
}

async function backupInTx(tx, mod, tables, userId) {
  await ensureBackupInfo({ request: () => new sql.Request(tx) });
  await new sql.Request(tx).input('m', sql.VarChar(40), mod.key).query(`DELETE FROM ${BACKUP_INFO_TABLE} WHERE module_key = @m`);
  const copied = {};
  for (const t of tables) {
    const bak = `${BACKUP_PREFIX}${t}`;
    // eslint-disable-next-line no-await-in-loop
    await new sql.Request(tx).query(`
      IF OBJECT_ID('${bak}', 'U') IS NOT NULL DROP TABLE ${q(bak)};
      SELECT * INTO ${q(bak)} FROM ${q(t)};
    `);
    // eslint-disable-next-line no-await-in-loop
    const n = (await new sql.Request(tx).query(`SELECT COUNT(*) AS n FROM ${q(bak)}`)).recordset[0].n;
    copied[t] = n;
    // eslint-disable-next-line no-await-in-loop
    await new sql.Request(tx)
      .input('m', sql.VarChar(40), mod.key).input('t', sql.VarChar(128), t)
      .input('n', sql.Int, n).input('u', sql.Int, userId || null)
      .query(`INSERT INTO ${BACKUP_INFO_TABLE} (module_key, table_name, row_count, created_by) VALUES (@m, @t, @n, @u)`);
  }
  return copied;
}

async function backupInfo(pool) {
  try {
    const rows = (await pool.request().query(`
      SELECT b.module_key, b.table_name, b.row_count, b.created_at, e.employee_name AS created_by_name
      FROM ${BACKUP_INFO_TABLE} b LEFT JOIN tbl_employees e ON e.id = b.created_by
    `)).recordset;
    return rows;
  } catch (error) {
    return []; // no backup taken yet
  }
}

async function restoreInTx(tx, mod, tables, meta) {
  const info = (await new sql.Request(tx).input('m', sql.VarChar(40), mod.key)
    .query(`SELECT table_name FROM ${BACKUP_INFO_TABLE} WHERE module_key = @m`)).recordset.map((r) => r.table_name);
  const toRestore = tables.filter((t) => info.includes(t) && meta.existing.has(`${BACKUP_PREFIX}${t}`));
  if (toRestore.length === 0) throw new DataToolError('There is no backup of this module yet.');

  const cleared = await clearInTx(tx, mod, tables, meta);
  const restored = {};
  // Parents first = reverse delete order.
  for (const t of deleteOrder(toRestore, meta).reverse()) {
    const bak = `${BACKUP_PREFIX}${t}`;
    const liveCols = meta.columnsOf[t] || [];
    const bakCols = new Set(meta.columnsOf[bak] || []);
    const cols = liveCols.filter((c) => bakCols.has(c));
    const pk = meta.pkOf[t] || [];
    const selfCols = meta.fks.filter((fk) => fk.child_table === t && fk.parent_table === t).map((fk) => fk.child_column);
    const ident = meta.identityOf[t];
    const select = cols.map((c) => (selfCols.includes(c) ? `NULL AS ${q(c)}` : `b.${q(c)}`)).join(', ');
    const notExists = pk.length
      ? ` WHERE NOT EXISTS (SELECT 1 FROM ${q(t)} x WHERE ${pk.map((c) => `x.${q(c)} = b.${q(c)}`).join(' AND ')})`
      : '';
    const insert = `INSERT INTO ${q(t)} (${cols.map(q).join(', ')}) SELECT ${select} FROM ${q(bak)} b${notExists};`;
    const identityOn = ident && cols.includes(ident.column);
    // eslint-disable-next-line no-await-in-loop
    const result = await new sql.Request(tx).query(identityOn
      ? `SET IDENTITY_INSERT ${q(t)} ON; ${insert} SET IDENTITY_INSERT ${q(t)} OFF;`
      : insert);
    restored[t] = result.rowsAffected.reduce((a, b) => a + b, 0);
    // Self links (e.g. Reporting Manager) after every row is back.
    if (selfCols.length && pk.length) {
      // eslint-disable-next-line no-await-in-loop
      await new sql.Request(tx).query(`
        UPDATE x SET ${selfCols.map((c) => `${q(c)} = b.${q(c)}`).join(', ')}
        FROM ${q(t)} x JOIN ${q(bak)} b ON ${pk.map((c) => `x.${q(c)} = b.${q(c)}`).join(' AND ')}
      `);
    }
  }
  return { restored, unlinked: cleared.unlinked };
}

// ---------------------------------------------------------------- public API

async function runInTransaction(work) {
  const pool = await connectDB();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const result = await work(tx);
    await tx.commit();
    return result;
  } catch (error) {
    try { await tx.rollback(); } catch (e) { /* already rolled back */ }
    if (error.number === 547) {
      throw new DataToolError(`Nothing was changed: other data still points at these rows (${error.message}). `
        + 'Clear the module that uses it first.');
    }
    throw error;
  }
}

/** Every module with its row counts and backup details. */
async function overview() {
  const pool = await connectDB();
  const meta = await loadMeta(pool);
  const backups = await backupInfo(pool);
  const result = [];
  for (const mod of MODULES) {
    const tables = presentTables(mod, meta);
    // eslint-disable-next-line no-await-in-loop
    const counts = await rowCounts(pool, tables);
    const modBackups = backups.filter((b) => b.module_key === mod.key);
    result.push({
      key: mod.key,
      name: mod.name,
      description: mod.description,
      tables: tables.map((t) => ({
        table: t,
        rows: counts[t],
        backupRows: modBackups.find((b) => b.table_name === t)?.row_count ?? null,
        // Emptying this table alone also empties these (they need its rows).
        alsoClears: withDependents(t, tables, meta).filter((x) => x !== t)
      })),
      totalRows: Object.values(counts).reduce((a, b) => a + b, 0),
      backup: modBackups.length ? {
        createdAt: modBackups[0].created_at,
        createdByName: modBackups[0].created_by_name || null,
        totalRows: modBackups.reduce((a, b) => a + b.row_count, 0)
      } : null
    });
  }
  return result;
}

async function backupModule(key, userId) {
  const mod = requireModule(key);
  const meta = await loadMeta(await connectDB());
  const tables = presentTables(mod, meta);
  return runInTransaction((tx) => backupInTx(tx, mod, tables, userId));
}

/**
 * Clears a module. options.backupFirst = "move to backup & clear";
 * options.resetIds = next IDs start from 1.
 */
async function clearModule(key, { backupFirst = false, resetIds = false } = {}, userId) {
  const mod = requireModule(key);
  const meta = await loadMeta(await connectDB());
  const tables = presentTables(mod, meta);
  return runInTransaction(async (tx) => {
    const backedUp = backupFirst ? await backupInTx(tx, mod, tables, userId) : null;
    const result = await clearInTx(tx, mod, tables, meta);
    if (resetIds) await resetIdentities(tx, tables, meta);
    return { ...result, backedUp };
  });
}

/**
 * Empties one table of a module (and the module tables that need its
 * rows). No backup is taken. options.resetIds = next IDs start from 1.
 */
async function clearTable(key, table, { resetIds = false } = {}) {
  const mod = requireModule(key);
  const meta = await loadMeta(await connectDB());
  const tables = presentTables(mod, meta);
  if (!tables.includes(table)) throw new DataToolError('This table is not part of the module.');
  const subset = withDependents(table, tables, meta);
  const sub = subModule(mod, subset);
  return runInTransaction(async (tx) => {
    const result = await clearInTx(tx, sub, subset, meta);
    if (resetIds) await resetIdentities(tx, subset, meta);
    return { ...result, tables: subset };
  });
}

async function restoreModule(key, { resetIds = false } = {}) {
  const mod = requireModule(key);
  const meta = await loadMeta(await connectDB());
  const tables = presentTables(mod, meta);
  return runInTransaction(async (tx) => {
    const result = await restoreInTx(tx, mod, tables, meta);
    if (resetIds) await resetIdentities(tx, tables, meta);
    return result;
  });
}

module.exports = {
  MODULES, DataToolError, overview, backupModule, clearModule, clearTable, restoreModule,
  // for tests only
  _internal: { deleteSpec, deleteOrder, planReferences, withDependents, subModule, MODULE_BY_KEY }
};
