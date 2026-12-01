import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api';
import { formatDateTime } from '../../utils/dateFormat';
import { useColumnFilters, FilterRow, filterRows } from '../../components/common/ColumnFilters';
import TableFooter from '../../components/common/TableFooter';

// Main Admin > Data Tools (backend/utils/dataTools.js).
// For testing and data checks: per module copy the data to a backup,
// move it to the backup and clear the module, delete it, restore the
// backup, and start IDs from 1 again. Main Admin accounts are never
// deleted. Uploaded files on disk are not touched.

const errorText = (err, fallback) => err.response?.data?.message || fallback;

const ACTIONS = {
  move: {
    title: 'Move to backup & clear',
    button: 'btn-warning',
    word: 'DELETE',
    text: 'All data of this module is COPIED to the backup and then DELETED from the module. You can bring it back with "Restore backup". This replaces any older backup of this module.'
  },
  delete: {
    title: 'Delete all (no backup)',
    button: 'btn-danger',
    word: 'DELETE',
    text: 'All data of this module is DELETED. No backup is taken, so it cannot be brought back (unless an older backup exists).'
  },
  table: {
    title: 'Delete table data',
    button: 'btn-danger',
    word: 'DELETE',
    text: 'All rows of this ONE table are DELETED. No backup is taken (use "Copy to backup" on the module first if you may need them back). Other tables of the module are not touched, except the ones listed below that need these rows.'
  },
  restore: {
    title: 'Restore backup',
    button: 'btn-success',
    word: 'RESTORE',
    text: 'The CURRENT data of this module is deleted and replaced with the backup.'
  }
};

const ConfirmDialog = ({ module, action, table, onCancel, onDone }) => {
  const info = ACTIONS[action];
  const [typed, setTyped] = useState('');
  const [resetIds, setResetIds] = useState(action !== 'restore');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      let response;
      if (action === 'restore') {
        response = await api.post(`/admin/data-tools/${module.key}/restore`, { confirm: typed });
      } else if (action === 'table') {
        response = await api.post(`/admin/data-tools/${module.key}/tables/${encodeURIComponent(table.table)}/clear`, { confirm: typed, resetIds });
      } else {
        response = await api.post(`/admin/data-tools/${module.key}/clear`, { confirm: typed, backupFirst: action === 'move', resetIds });
      }
      onDone(response.data.message);
    } catch (err) {
      setError(errorText(err, 'The action failed. Nothing was changed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal d-block" tabIndex={-1} role="dialog" style={{ backgroundColor: 'rgba(15,23,42,0.5)' }}>
      <div className="modal-dialog modal-dialog-centered" role="document">
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title">{info.title}: {table ? table.table : module.name}</h5>
            <button type="button" className="btn-close" aria-label="Close" onClick={onCancel} disabled={busy} />
          </div>
          <div className="modal-body">
            <p className="mb-2">{info.text}</p>
            <ul className="small text-muted mb-3">
              {table ? (
                <>
                  <li>Module: <strong>{module.name}</strong> · rows in this table now: <strong>{table.rows}</strong></li>
                  {table.alsoClears?.length > 0 && (
                    <li className="text-danger">Also emptied (their rows need this table): <strong>{table.alsoClears.map((t) => {
                      const other = module.tables.find((x) => x.table === t);
                      return `${t} (${other ? other.rows : 0})`;
                    }).join(', ')}</strong></li>
                  )}
                </>
              ) : (
              <li>Rows now: <strong>{module.totalRows}</strong>{module.backup && <> · backup: <strong>{module.backup.totalRows}</strong> row(s) from {formatDateTime(module.backup.createdAt)}</>}</li>
              )}
              {module.key === 'employees' && <li>Main Admin accounts are always kept.</li>}
              <li>Links from other modules to this data are cleared; if another module still NEEDS this data, nothing is deleted and you are told which module to clear first.</li>
              <li>Uploaded files on disk are not deleted.</li>
            </ul>
            {action !== 'restore' && (
              <div className="form-check mb-3">
                <input className="form-check-input" type="checkbox" id="reset-ids" checked={resetIds} onChange={(e) => setResetIds(e.target.checked)} />
                <label className="form-check-label" htmlFor="reset-ids">Start IDs from 1 again (new records get ID 1, 2, 3 ...)</label>
              </div>
            )}
            <label className="form-label" htmlFor="confirm-word">Type <strong>{info.word}</strong> to confirm</label>
            <input id="confirm-word" className="form-control" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
            {error && <div className="alert alert-danger mt-3 mb-0 small">{error}</div>}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
            <button type="button" className={`btn ${info.button}`} onClick={run} disabled={busy || typed !== info.word}>
              {busy ? 'Working…' : info.title}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const DataTools = () => {
  const [modules, setModules] = useState(null);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [dialog, setDialog] = useState(null); // { module, action, table? }
  const [busyKey, setBusyKey] = useState('');
  const [openKey, setOpenKey] = useState('');
  const cf = useColumnFilters();

  const load = useCallback(async () => {
    try {
      const response = await api.get('/admin/data-tools');
      setModules(response.data.modules || []);
    } catch (err) {
      setMessage({ type: 'danger', text: errorText(err, 'Failed to load the modules.') });
      setModules([]);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const visibleModules = filterRows(modules || [], cf.debounced, {
    module: (m) => `${m.name} ${m.description} ${m.tables.map((t) => t.table).join(' ')}`,
    rows: (m) => m.totalRows,
    backup: (m) => (m.backup ? 'Has backup' : 'No backup')
  }, ['backup']);

  const backup = async (mod) => {
    if (mod.backup && !window.confirm(`Replace the existing backup of ${mod.name} (${mod.backup.totalRows} rows from ${formatDateTime(mod.backup.createdAt)}) with a new copy?`)) return;
    setBusyKey(mod.key);
    setMessage({ type: '', text: '' });
    try {
      const response = await api.post(`/admin/data-tools/${mod.key}/backup`);
      setMessage({ type: 'success', text: response.data.message });
      load();
    } catch (err) {
      setMessage({ type: 'danger', text: errorText(err, 'Failed to copy the data.') });
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="p-4">
      <h2 className="fw-bold mb-1">Data Tools</h2>
      <p className="text-muted mb-3" style={{ maxWidth: 820 }}>
        For testing and data checks. For each module you can copy the data to a backup, move it to the backup and empty the
        module, delete it, or restore the backup — and start IDs from 1 again. Open &quot;Show tables&quot; to delete the data of one
        table only. Every action is all-or-nothing and is written
        to the audit log.
      </p>
      <div className="alert alert-warning small" style={{ maxWidth: 820 }}>
        <strong>Careful:</strong> this works on the real database of this server. Take a backup before clearing.
        Clear in this order when emptying everything: <em>Travel requests → Notifications → Audit log → Admin / HR mapping
        → Employees</em> (masters like Vendors, Org, Policies can be cleared any time). Main Admin accounts are never deleted.
      </div>

      {message.text && <div className={`alert alert-${message.type}`}>{message.text}</div>}

      {modules === null ? <p className="text-muted">Loading…</p> : (
        <div className="card border-0 shadow-sm">
          <div className="table-responsive">
            <table className="table align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>Sr. No</th>
                  <th style={{ width: '30%' }}>Module</th>
                  <th className="text-end">Rows now</th>
                  <th>Backup</th>
                  <th className="text-end">Actions</th>
                </tr>
                <FilterRow columns={[null, { key: 'module', placeholder: 'Module / table' }, { key: 'rows' }, { key: 'backup', options: ['Has backup', 'No backup'] }, null]} {...cf.rowProps} />
              </thead>
              <tbody>
                {visibleModules.map((mod, index) => (
                  <React.Fragment key={mod.key}>
                    <tr>
                      <td className="text-muted">{index + 1}</td>
                      <td>
                        <div className="fw-semibold">{mod.name}</div>
                        <div className="small text-muted">{mod.description}</div>
                        <button type="button" className="btn btn-link btn-sm px-0" onClick={() => setOpenKey(openKey === mod.key ? '' : mod.key)}>
                          {openKey === mod.key ? 'Hide tables' : `Show ${mod.tables.length} table(s)`}
                        </button>
                      </td>
                      <td className="text-end fw-semibold">{mod.totalRows}</td>
                      <td className="small">
                        {mod.backup
                          ? <>{mod.backup.totalRows} row(s)<br /><span className="text-muted">{formatDateTime(mod.backup.createdAt)}{mod.backup.createdByName ? ` · ${mod.backup.createdByName}` : ''}</span></>
                          : <span className="text-muted">No backup</span>}
                      </td>
                      <td className="text-end">
                        <div className="d-flex flex-wrap justify-content-end gap-1">
                          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => backup(mod)} disabled={busyKey === mod.key}>
                            {busyKey === mod.key ? 'Copying…' : 'Copy to backup'}
                          </button>
                          <button type="button" className="btn btn-sm btn-warning" onClick={() => setDialog({ module: mod, action: 'move' })}>Move to backup &amp; clear</button>
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setDialog({ module: mod, action: 'delete' })}>Delete all</button>
                          <button type="button" className="btn btn-sm btn-outline-success" onClick={() => setDialog({ module: mod, action: 'restore' })} disabled={!mod.backup}>Restore backup</button>
                        </div>
                      </td>
                    </tr>
                    {openKey === mod.key && (
                      <tr>
                        <td colSpan={5} className="bg-light">
                          <table className="table table-sm mb-0 small">
                            <thead><tr><th>Sr. No</th><th>Table</th><th className="text-end">Rows now</th><th className="text-end">In backup</th><th className="text-end">Action</th></tr></thead>
                            <tbody>
                              {mod.tables.map((t, tIndex) => (
                                <tr key={t.table}>
                                  <td className="text-muted">{tIndex + 1}</td>
                                  <td>
                                    <code>{t.table}</code>
                                    {t.alsoClears?.length > 0 && <div className="text-muted">Deleting also empties: {t.alsoClears.join(', ')}</div>}
                                  </td>
                                  <td className="text-end">{t.rows}</td>
                                  <td className="text-end">{t.backupRows ?? '—'}</td>
                                  <td className="text-end">
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-danger py-0"
                                      onClick={() => setDialog({ module: mod, action: 'table', table: t })}
                                      disabled={t.rows === 0 && !(t.alsoClears || []).some((x) => mod.tables.find((y) => y.table === x)?.rows)}
                                    >
                                      Delete
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <TableFooter className="px-3 pb-3" total={visibleModules.length} unfilteredTotal={modules.length} filtered={cf.active} />
        </div>
      )}

      {dialog && (
        <ConfirmDialog
          module={dialog.module}
          action={dialog.action}
          table={dialog.table}
          onCancel={() => setDialog(null)}
          onDone={(text) => { setDialog(null); setMessage({ type: 'success', text }); load(); }}
        />
      )}
    </div>
  );
};

export default DataTools;
