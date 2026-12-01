import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import DateInput from '../common/DateInput';
import { formatDateTime, isoDateToDisplay, todayIso } from '../../utils/dateFormat';
import { useColumnFilters, FilterRow, filterRows } from '../common/ColumnFilters';
import TableFooter from '../common/TableFooter';

const STATUS_BADGE = {
  'On leave now': 'bg-warning text-dark',
  Upcoming: 'bg-info text-dark',
  Completed: 'bg-success',
  Cancelled: 'bg-secondary'
};

const emptyForm = { from_date: '', to_date: '', reason: '' };

/**
 * My Profile -> My Leave (Admin / HR and Finance users).
 * While a leave covers today, everything mapped to the user goes to the
 * alternate the Main Admin picked (Admin / HR Mapping screen); from the
 * day after, it is theirs again. Each leave lists what came in meanwhile.
 */
const MyLeavePanel = () => {
  const [data, setData] = useState(null);
  const cf = useColumnFilters();
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [warning, setWarning] = useState('');
  const [error, setError] = useState('');
  const [openLeaveId, setOpenLeaveId] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/employees/me/leaves');
      setData(res.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load your leaves.');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleAdd = async (e) => {
    e.preventDefault();
    setMessage('');
    setWarning('');
    setError('');
    if (!form.from_date || !form.to_date) { setError('Select From and To dates.'); return; }
    if (form.from_date > form.to_date) { setError('From date cannot be after To date.'); return; }
    setSaving(true);
    try {
      const res = await api.post('/employees/me/leaves', form);
      setMessage(res.data.message);
      setWarning(res.data.warning || '');
      setForm(emptyForm);
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to add the leave.');
    } finally {
      setSaving(false);
    }
  };

  const handleEnd = async (leave) => {
    const question = leave.status === 'On leave now'
      ? 'End this leave today? Your requests will come to you again from today.'
      : `Cancel your leave ${isoDateToDisplay(leave.from_date)} – ${isoDateToDisplay(leave.to_date)}?`;
    if (!window.confirm(question)) return;
    setMessage('');
    setWarning('');
    setError('');
    try {
      const res = await api.delete(`/employees/me/leaves/${leave.leave_id}`);
      setMessage(res.data.message);
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update the leave.');
    }
  };

  const today = data?.today || todayIso();
  const alt = data?.alternate;

  const shownLeaves = filterRows(data?.leaves || [], cf.debounced, {
    from: (lv) => isoDateToDisplay(lv.from_date), to: (lv) => isoDateToDisplay(lv.to_date),
    days: (lv) => lv.days, reason: (lv) => lv.reason, status: (lv) => lv.status
  }, ['status']);

  return (
    <div className="card border-0 shadow-sm mt-4">
      <div className="card-body">
        <h6 className="fw-semibold mb-1">My Leave</h6>
        <p className="text-muted small mb-3">
          Add the days you are away. During those days every request mapped to you goes to your alternate;
          from the next day it comes back to you. Below each leave you can see what came in while you were away.
        </p>

        {data && (
          <div className={`alert py-2 small ${alt && alt.active ? 'alert-light border' : 'alert-warning'}`}>
            {alt
              ? <>Your alternate: <strong>{alt.name}</strong> ({alt.code}){!alt.active && ' — inactive, ask Main Admin to pick another one'}</>
              : 'No alternate is set for you yet — ask Main Admin to set one on the Admin / HR Mapping screen. Until then requests keep coming to you on leave days.'}
            {!data.mapped && <div className="mt-1">You have no active mapping right now, so nothing is routed to you.</div>}
          </div>
        )}

        {error && <div className="alert alert-danger py-2 small">{error}</div>}
        {message && <div className="alert alert-success py-2 small">{message}</div>}
        {warning && <div className="alert alert-warning py-2 small">{warning}</div>}

        <form className="row g-2 align-items-end mb-3" onSubmit={handleAdd}>
          <div className="col-md-3">
            <label className="form-label small mb-1">From</label>
            <DateInput name="from_date" value={form.from_date} min={today} onChange={(e) => setForm((p) => ({ ...p, from_date: e.target.value }))} required />
          </div>
          <div className="col-md-3">
            <label className="form-label small mb-1">To</label>
            <DateInput name="to_date" value={form.to_date} min={form.from_date || today} onChange={(e) => setForm((p) => ({ ...p, to_date: e.target.value }))} required />
          </div>
          <div className="col-md-4">
            <label className="form-label small mb-1">Reason <span className="text-muted">(optional)</span></label>
            <input className="form-control" maxLength={200} value={form.reason} onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))} />
          </div>
          <div className="col-md-2">
            <button className="btn btn-primary w-100" type="submit" disabled={saving}>{saving ? 'Saving...' : 'Add Leave'}</button>
          </div>
        </form>

        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead className="table-light">
              <tr>
                <th>Sr. No</th>
                <th>From</th>
                <th>To</th>
                <th>Days</th>
                <th>Reason</th>
                <th>Status</th>
                <th>Came in while away</th>
                <th></th>
              </tr>
              <FilterRow columns={[null, { key: 'from', placeholder: 'dd-mm-yyyy' }, { key: 'to', placeholder: 'dd-mm-yyyy' }, { key: 'days' }, { key: 'reason' }, { key: 'status', options: [...new Set((data?.leaves || []).map((lv) => lv.status))] }, null, null]} {...cf.rowProps} />
            </thead>
            <tbody>
              {shownLeaves.map((lv, index) => (
                <React.Fragment key={lv.leave_id}>
                  <tr className={lv.is_cancelled ? 'text-muted' : ''}>
                    <td className="text-muted">{index + 1}</td>
                    <td>{isoDateToDisplay(lv.from_date)}</td>
                    <td>{isoDateToDisplay(lv.to_date)}</td>
                    <td>{lv.days}</td>
                    <td className="small">{lv.reason || '—'}</td>
                    <td><span className={`badge ${STATUS_BADGE[lv.status] || 'bg-secondary'}`}>{lv.status}</span></td>
                    <td>
                      {lv.status === 'Upcoming' || lv.is_cancelled ? <span className="text-muted">—</span> : (
                        <button
                          type="button"
                          className="btn btn-sm btn-link p-0"
                          onClick={() => setOpenLeaveId(openLeaveId === lv.leave_id ? null : lv.leave_id)}
                          disabled={lv.item_count === 0}
                        >
                          {lv.item_count} {lv.item_count === 1 ? 'item' : 'items'}{lv.item_count > 0 && (openLeaveId === lv.leave_id ? ' ▲' : ' ▼')}
                        </button>
                      )}
                    </td>
                    <td className="text-end">
                      {!lv.is_cancelled && lv.status !== 'Completed' && (
                        <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => handleEnd(lv)}>
                          {lv.status === 'On leave now' ? "I'm back" : 'Cancel'}
                        </button>
                      )}
                    </td>
                  </tr>
                  {openLeaveId === lv.leave_id && lv.items.length > 0 && (
                    <tr>
                      <td colSpan={8} className="bg-light">
                        <table className="table table-sm mb-0">
                          <thead>
                            <tr><th>Sr. No</th><th>#</th><th>Requested by</th><th>Service</th><th>Profit Center</th><th>Came in</th><th>Status now</th></tr>
                          </thead>
                          <tbody>
                            {lv.items.map((it, itIndex) => (
                              <tr key={`${it.kind}-${it.id}`}>
                                <td className="text-muted">{itIndex + 1}</td>
                                <td><Link to={it.link}>{it.kind === 'claim' ? `Claim #${it.id}` : `#${it.id}`}</Link></td>
                                <td>{it.who || '—'}</td>
                                <td className="small">{it.services.join(', ')}{it.route ? <div className="text-muted">{it.route}</div> : null}</td>
                                <td>{it.profit_center}</td>
                                <td className="small">{formatDateTime(it.at)}</td>
                                <td><span className="badge bg-light text-dark border">{it.status}</span></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {lv.item_count > lv.items.length && (
                          <div className="small text-muted mt-1">Showing the first {lv.items.length} of {lv.item_count}.</div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
              {data && data.leaves.length === 0 && (
                <tr><td colSpan={8} className="text-center text-muted py-3">No leave added yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {data && <TableFooter total={shownLeaves.length} unfilteredTotal={data.leaves.length} filtered={cf.active} />}
      </div>
    </div>
  );
};

export default MyLeavePanel;
