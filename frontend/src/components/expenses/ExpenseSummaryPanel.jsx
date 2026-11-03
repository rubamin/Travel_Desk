import React from 'react';

const formatMoney = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

const SummaryRow = ({ label, value, emphasize }) => (
  <div className="d-flex justify-content-between py-1 border-bottom">
    <span className={emphasize ? 'fw-semibold' : 'text-muted'}>{label}</span>
    <span className={emphasize ? 'fw-bold' : ''}>{formatMoney(value)}</span>
  </div>
);

/**
 * `summary` is the object returned by GET /api/expense-claims/:id
 * (backend/utils/expenseClaims.js: buildExpenseSummary).
 */
const ExpenseSummaryPanel = ({ summary }) => {
  if (!summary) return null;

  return (
    <div className="card border-0 shadow-sm">
      <div className="card-body">
        <h6 className="fw-semibold mb-3">Expense Summary Details</h6>
        <SummaryRow label="Trip Cost (approved budget)" value={summary.tripCost} />
        <SummaryRow label="Advance Given" value={summary.advanceGiven} />
        <SummaryRow label="Total Claimed" value={summary.totalClaimed} emphasize />
        <SummaryRow label="Advance Used" value={summary.advanceUsed} />
        <SummaryRow label="Remaining Advance" value={summary.remainingAdvance} />
        <div className="d-flex justify-content-between py-1">
          <span className="fw-semibold">Actual Total Cost</span>
          <span className="fw-bold">{formatMoney(summary.actualTotalCost)}</span>
        </div>
        {summary.reimbursementDue > 0 && (
          <div className="alert alert-success mt-3 mb-0 py-2 small">
            Reimbursement due to employee: <strong>{formatMoney(summary.reimbursementDue)}</strong>
          </div>
        )}
        {summary.remainingAdvance > 0 && summary.reimbursementDue === 0 && (
          <div className="alert alert-warning mt-3 mb-0 py-2 small">
            Unused advance to be recovered: <strong>{formatMoney(summary.remainingAdvance)}</strong>
          </div>
        )}
      </div>
    </div>
  );
};

export default ExpenseSummaryPanel;
