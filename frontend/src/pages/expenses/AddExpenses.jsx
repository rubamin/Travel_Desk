import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import ExpenseSummaryPanel from '../../components/expenses/ExpenseSummaryPanel';
import ApprovalRoutePanel from '../../components/booking/ApprovalRoutePanel';
import FileDropzone from '../../components/booking/FileDropzone';
import FileActions from '../../components/common/FileActions';
import TableFooter from '../../components/common/TableFooter';
import { requestFileUrl } from '../../utils/fileAccess';

const EXPENSE_TYPES = ['Taxi', 'Meals', 'Hotel', 'Fuel', 'Toll/Parking', 'Miscellaneous'];

const emptyRow = () => ({ expenseType: 'Taxi', description: '', amount: '', bills: [] });

const AddExpenses = () => {
  const { id: requestId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [claimId, setClaimId] = useState(null);
  const [claim, setClaim] = useState(null);
  const [profile, setProfile] = useState(null);
  const [newRow, setNewRow] = useState(emptyRow());
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const loadClaim = useCallback(async (currentClaimId) => {
    const response = await api.get(`/expense-claims/${currentClaimId}`);
    setClaim(response.data);
  }, []);

  const init = useCallback(async () => {
    setError('');
    try {
      let resolvedClaimId;
      try {
        const existing = await api.get(`/requests/${requestId}/expense-claim`);
        resolvedClaimId = existing.data.claimId;
      } catch (err) {
        if (err.response?.status === 404) {
          const created = await api.post(`/requests/${requestId}/expense-claim`);
          resolvedClaimId = created.data.claimId;
        } else {
          throw err;
        }
      }
      setClaimId(resolvedClaimId);
      await loadClaim(resolvedClaimId);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load the expense claim.');
    }
  }, [requestId, loadClaim]);

  useEffect(() => { init(); }, [init]);

  useEffect(() => {
    if (!user?.userId) return;
    api.get(`/employees/${user.userId}/profile`).then((res) => setProfile(res.data.profile)).catch(() => {});
  }, [user]);

  const handleRowChange = (field, value) => setNewRow((prev) => ({ ...prev, [field]: value }));

  const handleAddRow = async (e) => {
    e.preventDefault();
    if (!newRow.expenseType || !newRow.amount) {
      setError('Expense Type and Amount are required.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('expenseType', newRow.expenseType);
      formData.append('description', newRow.description);
      formData.append('amount', newRow.amount);
      newRow.bills.forEach((file) => formData.append('bills', file));

      await api.post(`/expense-claims/${claimId}/items`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setNewRow(emptyRow());
      await loadClaim(claimId);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to add line item.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveItem = async (itemId) => {
    if (!window.confirm('Remove this line item?')) return;
    try {
      await api.delete(`/expense-claims/${claimId}/items/${itemId}`);
      await loadClaim(claimId);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to remove line item.');
    }
  };

  const handleSubmit = async () => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const response = await api.post(`/expense-claims/${claimId}/submit`);
      setMessage(`${response.data.message} Routed to ${response.data.approver.name} (${response.data.approver.level}).`);
      await loadClaim(claimId);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to submit expense claim.');
    } finally {
      setBusy(false);
    }
  };

  if (error && !claim) {
    return <div className="p-4"><div className="alert alert-danger">{error}</div></div>;
  }

  if (!claim) {
    return <div className="p-4 text-muted">Loading...</div>;
  }

  const isDraft = claim.claim.status === 'Draft';

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Add Expenses / Upload Bills</h2>
          <p className="text-muted mb-0">Request #{requestId} · Claim #{claimId} · Status: <strong>{claim.claim.status}</strong></p>
        </div>
        <button className="btn btn-outline-secondary" onClick={() => navigate(`/requests/${requestId}`)} type="button">
          Back to Request
        </button>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}

      {claim.claim.policy_deviation ? (
        <div className="alert alert-warning">
          <div className="fw-semibold">Hotel above your entitlement — this will be flagged as a policy deviation.</div>
          <div className="small">{claim.items.find((i) => i.is_deviation)?.deviation_reason}</div>
          <div className="small">You can still submit; your manager and Finance will review it.</div>
        </div>
      ) : null}

      <div className="row g-4">
        <div className="col-lg-8">
          <div className="card border-0 shadow-sm mb-4">
            <div className="card-body">
              <h6 className="fw-semibold mb-3">Line Items</h6>

              <div className="table-responsive mb-3">
                <table className="table table-sm align-middle">
                  <thead>
                    <tr><th>Sr. No</th><th>Type</th><th>Description</th><th>Amount</th><th>Bills</th><th></th></tr>
                  </thead>
                  <tbody>
                    {claim.items.map((item, index) => (
                      <tr key={item.item_id} className={item.is_deviation ? 'table-warning' : ''}>
                        <td className="text-muted">{index + 1}</td>
                        <td>
                          {item.expense_type}
                          {item.is_deviation ? <div><span className="badge bg-warning text-dark">Above entitlement</span></div> : null}
                        </td>
                        <td>{item.description || '—'}</td>
                        <td>
                          ₹{Number(item.amount).toLocaleString('en-IN')}
                          {item.expense_type === 'Hotel' && item.policy_cap !== null && item.policy_cap !== undefined && (
                            <div className="small text-muted">Hotel limit: ₹{Number(item.policy_cap).toLocaleString('en-IN')}</div>
                          )}
                        </td>
                        <td>
                          {item.bills.length === 0 && <span className="text-muted small">No bills</span>}
                          {item.bills.map((b) => (
                            <div key={b.bill_id} className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
                              <span className="small">{b.original_name || 'Bill'}</span>
                              <FileActions url={requestFileUrl(requestId, 'bill', b.bill_id)} filename={b.original_name || 'bill'} />
                            </div>
                          ))}
                        </td>
                        <td className="text-end">
                          {isDraft && (
                            <button className="btn btn-sm btn-outline-danger" onClick={() => handleRemoveItem(item.item_id)} type="button">Remove</button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {claim.items.length === 0 && (
                      <tr><td colSpan={6} className="text-center text-muted py-3">No line items yet.</td></tr>
                    )}
                  </tbody>
                </table>
                <TableFooter className="mt-1" total={claim.items.length} />
              </div>

              {isDraft && (
                <form className="border rounded p-3" onSubmit={handleAddRow}>
                  <h6 className="small fw-semibold text-muted mb-2">Add Row</h6>
                  <div className="row g-2">
                    <div className="col-md-3">
                      <select className="form-select" value={newRow.expenseType} onChange={(e) => handleRowChange('expenseType', e.target.value)}>
                        {EXPENSE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </div>
                    <div className="col-md-4">
                      <input className="form-control" placeholder="Description" value={newRow.description} onChange={(e) => handleRowChange('description', e.target.value)} />
                    </div>
                    <div className="col-md-3">
                      <input type="number" step="0.01" className="form-control" placeholder="Amount" value={newRow.amount} onChange={(e) => handleRowChange('amount', e.target.value)} />
                    </div>
                    <div className="col-md-2">
                      <button className="btn btn-primary w-100" type="submit" disabled={busy}>Add</button>
                    </div>
                    <div className="col-12">
                      <FileDropzone label="Bill(s) for this row" multiple files={newRow.bills} onChange={(files) => handleRowChange('bills', files)} />
                    </div>
                  </div>
                </form>
              )}
            </div>
          </div>

          {profile && <ApprovalRoutePanel profile={profile} />}
        </div>

        <div className="col-lg-4">
          <ExpenseSummaryPanel summary={claim.summary} />

          {isDraft && (
            <button className="btn btn-primary w-100 mt-3" onClick={handleSubmit} disabled={busy || claim.items.length === 0} type="button">
              {busy ? 'Submitting...' : 'Submit Claim'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default AddExpenses;
