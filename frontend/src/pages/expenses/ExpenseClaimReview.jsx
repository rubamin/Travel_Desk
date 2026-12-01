import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../../services/api';
import ExpenseSummaryPanel from '../../components/expenses/ExpenseSummaryPanel';
import { formatDate, formatDateTime, todayIso } from '../../utils/dateFormat';
import FileActions from '../../components/common/FileActions';
import TableFooter from '../../components/common/TableFooter';
import DateInput from '../../components/common/DateInput';
import { requestFileUrl } from '../../utils/fileAccess';
import { rupees } from '../../utils/currency';

const todayText = () => todayIso(); // India date

/**
 * Expense claim review — Manager, Finance and MainAdmin.
 * Workflow: Pending Manager -> Pending Finance (Finance verifies; may
 * approve a lower amount) -> Finance Approved (Finance records the
 * payment) -> Settled. What the current user may do comes from the
 * backend's `permissions` (Finance must be mapped to the request's
 * profit center).
 */
const ExpenseClaimReview = () => {
  const { id } = useParams();
  const navigate = useNavigate();

  const [data, setData] = useState(null);
  const [comment, setComment] = useState('');
  const [approvedAmount, setApprovedAmount] = useState('');
  const [payment, setPayment] = useState({ paymentMode: 'NEFT', paymentReference: '', paymentDate: todayText(), remarks: '' });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await api.get(`/expense-claims/${id}`);
      setData(response.data);
      setApprovedAmount(String(response.data.claim.total_claimed ?? ''));
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load the expense claim.');
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fn();
      setMessage(response.data.message);
      setComment('');
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const managerDecide = (action) => {
    if (action !== 'Approved' && !comment) { setError('A comment is required when rejecting or requesting more info.'); return; }
    run(() => api.post(`/expense-claims/${id}/manager-decision`, { action, comment }));
  };

  const financeDecide = (action) => {
    const claimed = Number(data.claim.total_claimed || 0);
    const approved = Number(approvedAmount || claimed);
    if (action !== 'Approved' && !comment) { setError('A comment is required when rejecting or sending back.'); return; }
    if (action === 'Approved' && approved < claimed && !comment) { setError('Add a comment explaining why less than the claimed amount is approved.'); return; }
    if (action === 'Approved' && data.claim.policy_deviation && !comment) { setError('This claim has a hotel policy deviation — add a comment to approve it.'); return; }
    run(() => api.post(`/expense-claims/${id}/finance-decision`, {
      action,
      comment,
      approvedAmount: action === 'Approved' ? approved : undefined
    }));
  };

  const settle = (e) => {
    e.preventDefault();
    run(() => api.post(`/expense-claims/${id}/settle`, payment));
  };

  if (error && !data) return <div className="p-4"><div className="alert alert-danger">{error}</div></div>;
  if (!data) return <div className="p-4 text-muted">Loading...</div>;

  const { claim, items, approvalLog, summary, settlement, permissions = {}, paymentModes = [] } = data;
  const deviationItems = items.filter((i) => i.is_deviation);

  return (
    <div className="p-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h2 className="fw-bold mb-1">Review Expense Claim #{id}</h2>
          <p className="text-muted mb-0">
            Status: <strong>{claim.status}</strong>
            {data.profitCenter && <> · Profit Center: <strong>{data.profitCenter}</strong></>}
          </p>
        </div>
        <button className="btn btn-outline-secondary" onClick={() => navigate(`/requests/${claim.request_id}`)} type="button">
          Back to Request
        </button>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}

      {claim.policy_deviation ? (
        <div className="alert alert-warning">
          <div className="fw-semibold">Policy Deviation — hotel above entitlement</div>
          {deviationItems[0]?.deviation_reason && <div className="small">{deviationItems[0].deviation_reason}</div>}
        </div>
      ) : null}

      <div className="row g-4">
        <div className="col-lg-8">
          <div className="card border-0 shadow-sm mb-4">
            <div className="card-body">
              <h6 className="fw-semibold mb-3">Line Items</h6>
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead><tr><th>Sr. No</th><th>Type</th><th>Description</th><th>Amount</th><th>Bills</th></tr></thead>
                  <tbody>
                    {items.map((item, index) => (
                      <tr key={item.item_id} className={item.is_deviation ? 'table-warning' : ''}>
                        <td className="text-muted">{index + 1}</td>
                        <td>
                          {item.expense_type}
                          {item.is_deviation ? <div><span className="badge bg-warning text-dark">Above entitlement</span></div> : null}
                        </td>
                        <td>{item.description || '—'}</td>
                        <td>
                          {rupees(item.amount)}
                          {item.policy_cap !== null && item.policy_cap !== undefined && item.expense_type === 'Hotel' && (
                            <div className="small text-muted">Hotel limit: {rupees(item.policy_cap)}</div>
                          )}
                        </td>
                        <td>
                          {item.bills.length === 0 && <span className="text-muted small">No bills</span>}
                          {item.bills.map((b) => (
                            <div key={b.bill_id} className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
                              <span className="small">{b.original_name || 'Bill'}</span>
                              <FileActions url={requestFileUrl(claim.request_id, 'bill', b.bill_id)} filename={b.original_name || 'bill'} />
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <TableFooter className="mt-2" total={items.length} />
            </div>
          </div>

          {approvalLog.length > 0 && (
            <div className="card border-0 shadow-sm mb-4">
              <div className="card-body">
                <h6 className="fw-semibold mb-3">Approval History</h6>
                <ul className="list-unstyled mb-0 small">
                  {approvalLog.map((a) => (
                    <li key={a.log_id} className="mb-1">
                      <strong>{a.approval_level}</strong> — {a.action} by {a.approver_name || 'Unknown'} on {formatDateTime(a.acted_at)}
                      {a.comment && <div className="text-muted">"{a.comment}"</div>}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {permissions.canManagerAct && (
            <div className="card border-0 shadow-sm mb-4">
              <div className="card-body">
                <h6 className="fw-semibold mb-3">Manager Decision</h6>
                <textarea className="form-control mb-3" rows="2" placeholder="Comment (required for reject / needs more info)" value={comment} onChange={(e) => setComment(e.target.value)} />
                <div className="d-flex gap-2">
                  <button className="btn btn-success" disabled={busy} onClick={() => managerDecide('Approved')} type="button">Approve → Finance</button>
                  <button className="btn btn-outline-warning" disabled={busy} onClick={() => managerDecide('NeedsMoreInfo')} type="button">Needs More Info</button>
                  <button className="btn btn-outline-danger" disabled={busy} onClick={() => managerDecide('Rejected')} type="button">Reject</button>
                </div>
              </div>
            </div>
          )}

          {permissions.canFinanceAct && (
            <div className="card border-0 shadow-sm mb-4">
              <div className="card-body">
                <h6 className="fw-semibold mb-3">Finance Verification</h6>
                <div className="row g-3 mb-3">
                  <div className="col-md-4">
                    <label className="form-label">Claimed</label>
                    <input className="form-control" value={rupees(claim.total_claimed)} disabled />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Approved Amount</label>
                    <input type="number" step="0.01" min="0" max={claim.total_claimed} className="form-control" value={approvedAmount} onChange={(e) => setApprovedAmount(e.target.value)} />
                    <div className="form-text">Lower it to disallow part of the claim.</div>
                  </div>
                </div>
                <textarea
                  className="form-control mb-3"
                  rows="2"
                  placeholder={claim.policy_deviation ? 'Comment (required — this claim has a policy deviation)' : 'Comment (required to reject, send back, or approve a lower amount)'}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
                <div className="d-flex gap-2">
                  <button className="btn btn-success" disabled={busy} onClick={() => financeDecide('Approved')} type="button">Approve for Payment</button>
                  <button className="btn btn-outline-warning" disabled={busy} onClick={() => financeDecide('NeedsMoreInfo')} type="button">Send Back to Employee</button>
                  <button className="btn btn-outline-danger" disabled={busy} onClick={() => financeDecide('Rejected')} type="button">Reject</button>
                </div>
              </div>
            </div>
          )}

          {permissions.canSettle && (
            <form className="card border-0 shadow-sm mb-4" onSubmit={settle}>
              <div className="card-body">
                <h6 className="fw-semibold mb-3">Record Payment (Settle)</h6>
                <div className="row g-3">
                  <div className="col-md-3">
                    <label className="form-label">Mode</label>
                    <select className="form-select" value={payment.paymentMode} onChange={(e) => setPayment((p) => ({ ...p, paymentMode: e.target.value }))}>
                      {paymentModes.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div className="col-md-5">
                    <label className="form-label">Reference (UTR / Cheque No.)</label>
                    <input className="form-control" value={payment.paymentReference} onChange={(e) => setPayment((p) => ({ ...p, paymentReference: e.target.value }))} required={!['Payroll', 'Cash'].includes(payment.paymentMode)} />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Payment Date</label>
                    <DateInput name="paymentDate" value={payment.paymentDate} onChange={(e) => setPayment((p) => ({ ...p, paymentDate: e.target.value }))} required />
                  </div>
                  <div className="col-12">
                    <label className="form-label">Remarks</label>
                    <input className="form-control" value={payment.remarks} onChange={(e) => setPayment((p) => ({ ...p, remarks: e.target.value }))} />
                  </div>
                </div>
                <div className="small text-muted mt-2">
                  Payable to employee: <strong>{rupees(settlement?.reimbursement_amount)}</strong>
                  {settlement?.advance_adjusted ? <> · Advance adjusted: {rupees(settlement.advance_adjusted)}</> : null}
                </div>
                <button className="btn btn-primary mt-3" type="submit" disabled={busy}>Mark as Settled</button>
              </div>
            </form>
          )}

          {claim.status === 'Pending Finance' && !permissions.canFinanceAct && (
            <div className="alert alert-info">This claim is awaiting Finance verification.</div>
          )}
          {claim.status === 'Finance Approved' && !permissions.canSettle && (
            <div className="alert alert-info">Verified by Finance — payment is pending.</div>
          )}
        </div>

        <div className="col-lg-4">
          <ExpenseSummaryPanel summary={summary} />
          {settlement && (
            <div className="card border-0 shadow-sm mt-4">
              <div className="card-body small">
                <h6 className="fw-semibold mb-2">Settlement</h6>
                <div>Status: <strong>{settlement.status}</strong></div>
                <div>Approved: {rupees(settlement.approved_amount)} {settlement.finance_approved_by_name && <>by {settlement.finance_approved_by_name}</>}</div>
                <div>Payable to employee: {rupees(settlement.reimbursement_amount)}</div>
                <div>Advance adjusted: {rupees(settlement.advance_adjusted)}</div>
                {settlement.status === 'Settled' && (
                  <>
                    <div>Paid via {settlement.payment_mode}{settlement.payment_reference ? ` · ${settlement.payment_reference}` : ''}</div>
                    <div>Payment date: {formatDate(settlement.payment_date)}{settlement.settled_by_name ? ` · by ${settlement.settled_by_name}` : ''}</div>
                  </>
                )}
                {settlement.remarks && <div className="text-muted mt-1">"{settlement.remarks}"</div>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ExpenseClaimReview;
