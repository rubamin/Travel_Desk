// ==========================================================
// Main Admin > Data Tools (utils/dataTools.js): per module copy to a
// backup, move to backup & clear, delete all, restore from the backup,
// and start IDs from 1. Clearing / restoring needs the typed
// confirmation word, and every action is written to the audit log.
// ==========================================================
const { recordAudit } = require('../../utils/auditLog');
const dataTools = require('../../utils/dataTools');

const CONFIRM_WORDS = Object.freeze({ clear: 'DELETE', restore: 'RESTORE' });

function sendError(res, error, what) {
  if (error instanceof dataTools.DataToolError) return res.status(409).json({ message: error.message });
  console.error(`Data tools: failed to ${what}:`, error);
  return res.status(500).json({ message: `Server error while trying to ${what}: ${error.message}` });
}

const total = (counts) => Object.values(counts || {}).reduce((a, b) => a + b, 0);
const moduleName = (key) => dataTools.MODULES.find((m) => m.key === key)?.name || key;

/** GET /api/admin/data-tools */
const getOverview = async (req, res) => {
  try {
    return res.json({ modules: await dataTools.overview(), confirmWords: CONFIRM_WORDS });
  } catch (error) {
    return sendError(res, error, 'load the modules');
  }
};

/** POST /api/admin/data-tools/:module/backup — copy only, nothing deleted. */
const backup = async (req, res) => {
  try {
    const copied = await dataTools.backupModule(req.params.module, req.user.userId);
    await recordAudit(null, req.user.userId, 'DataToolsBackup', null, `${req.params.module}: ${total(copied)} row(s)`).catch(() => {});
    return res.json({ message: `${moduleName(req.params.module)}: ${total(copied)} row(s) copied to the backup. Nothing was deleted.` });
  } catch (error) {
    return sendError(res, error, 'copy the data to the backup');
  }
};

/**
 * POST /api/admin/data-tools/:module/clear
 * Body: { confirm: 'DELETE', backupFirst: bool, resetIds: bool }
 */
const clear = async (req, res) => {
  const { confirm, backupFirst = false, resetIds = false } = req.body || {};
  if (confirm !== CONFIRM_WORDS.clear) {
    return res.status(400).json({ message: `Type ${CONFIRM_WORDS.clear} to confirm.` });
  }
  try {
    const result = await dataTools.clearModule(req.params.module, { backupFirst: Boolean(backupFirst), resetIds: Boolean(resetIds) }, req.user.userId);
    const deleted = total(result.deleted);
    await recordAudit(null, req.user.userId, 'DataToolsClear', null,
      `${req.params.module}: deleted ${deleted} row(s)${backupFirst ? ', backup taken' : ''}${resetIds ? ', IDs reset' : ''}`).catch(() => {});
    const parts = [`${moduleName(req.params.module)}: ${deleted} row(s) deleted`];
    if (result.backedUp) parts.push(`${total(result.backedUp)} row(s) copied to the backup first`);
    if (resetIds) parts.push('new IDs start from 1');
    if (result.unlinked.length) parts.push(`links cleared in ${[...new Set(result.unlinked)].join(', ')}`);
    return res.json({ message: `${parts.join('; ')}.`, result });
  } catch (error) {
    return sendError(res, error, 'clear the module');
  }
};

/**
 * POST /api/admin/data-tools/:module/tables/:table/clear
 * Body: { confirm: 'DELETE', resetIds: bool }  (no backup is taken)
 */
const clearOneTable = async (req, res) => {
  const { confirm, resetIds = false } = req.body || {};
  if (confirm !== CONFIRM_WORDS.clear) {
    return res.status(400).json({ message: `Type ${CONFIRM_WORDS.clear} to confirm.` });
  }
  const { module: key, table } = req.params;
  try {
    const result = await dataTools.clearTable(key, table, { resetIds: Boolean(resetIds) });
    const deleted = total(result.deleted);
    const detail = Object.entries(result.deleted).map(([t, n]) => `${t}: ${n}`).join(', ');
    await recordAudit(null, req.user.userId, 'DataToolsClear', null,
      `${key} / ${table}: deleted ${deleted} row(s) (${detail})${resetIds ? ', IDs reset' : ''}`).catch(() => {});
    const parts = [`${table}: ${deleted} row(s) deleted`];
    if (result.tables.length > 1) parts.push(`also emptied ${result.tables.filter((t) => t !== table).join(', ')}`);
    if (resetIds) parts.push('new IDs start from 1');
    if (result.unlinked.length) parts.push(`links cleared in ${[...new Set(result.unlinked)].join(', ')}`);
    return res.json({ message: `${parts.join('; ')}.`, result });
  } catch (error) {
    return sendError(res, error, 'clear the table');
  }
};

/** POST /api/admin/data-tools/:module/restore  Body: { confirm: 'RESTORE' } */
const restore = async (req, res) => {
  if (req.body?.confirm !== CONFIRM_WORDS.restore) {
    return res.status(400).json({ message: `Type ${CONFIRM_WORDS.restore} to confirm.` });
  }
  try {
    const result = await dataTools.restoreModule(req.params.module);
    const restored = total(result.restored);
    await recordAudit(null, req.user.userId, 'DataToolsRestore', null, `${req.params.module}: ${restored} row(s)`).catch(() => {});
    return res.json({ message: `${moduleName(req.params.module)}: replaced with the backup (${restored} row(s) restored).`, result });
  } catch (error) {
    return sendError(res, error, 'restore the backup');
  }
};

module.exports = { getOverview, backup, clear, clearOneTable, restore };
